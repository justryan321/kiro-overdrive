#!/usr/bin/env python3
"""
incorta_schema_extract.py - used by the Kiro command /incorta-schema-extract.

Reads an Incorta schema export (folder or .zip holding tenant.xml, schemas/<id>_schema.xml
and schemas/<id>_loader.xml) and writes, for each schema in it:

  Incorta/Schema/<staging|fact|business>/<schema name>/
      <table>.sql        one per Incorta table: CREATE OR REPLACE TABLE ... AS <Incorta query>
      schema-joins.md    joins between Incorta tables (Joins tab, incl. other schemas)
                         and the joins inside each table's query

Python standard library only. Installed by Kiro Overdrive to ~/.kiro/scripts/. Run from the Kiro project root.

  python ~/.kiro/scripts/incorta_schema_extract.py inspect "<export>"
  python ~/.kiro/scripts/incorta_schema_extract.py plan    "<export>" --type staging
  python ~/.kiro/scripts/incorta_schema_extract.py write   "<export>" --type staging
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

# --------------------------------------------------------------------------- types

INCORTA_TO_DATABRICKS = {
    "string": "STRING",
    "text": "STRING",
    "date": "DATE",
    "timestamp": "TIMESTAMP",
    "double": "DOUBLE",
    "long": "BIGINT",
    "integer": "INT",
    "boolean": "BOOLEAN",
    "null": "STRING",
}


def databricks_type(col: dict) -> str:
    t = (col.get("type") or "string").lower()
    if t == "decimal":
        p, s = col.get("precision") or "38", col.get("scale") or "10"
        return f"DECIMAL({p},{s})"
    return INCORTA_TO_DATABRICKS.get(t, "STRING")


# --------------------------------------------------------------------------- reading the export


def open_export(path: Path) -> tuple[Path, tempfile.TemporaryDirectory | None]:
    """Return a folder holding the export. Unzips into a temp folder if given a zip."""
    if path.is_file() and path.suffix.lower() == ".zip":
        tmp = tempfile.TemporaryDirectory(prefix="incorta_export_")
        with zipfile.ZipFile(path) as z:
            for member in z.namelist():  # refuse paths that escape the folder
                target = Path(tmp.name, member).resolve()
                if not str(target).startswith(str(Path(tmp.name).resolve())):
                    raise SystemExit(f"Unsafe path in zip: {member}")
            z.extractall(tmp.name)
        return Path(tmp.name), tmp
    if path.is_dir():
        return path, None
    raise SystemExit(f"Not a folder or .zip: {path}")


def find_schema_pairs(root: Path) -> list[dict]:
    """Find (schema xml, loader xml) pairs. Prefer tenant.xml; fall back to file names."""
    pairs = []
    tenant_files = list(root.rglob("tenant.xml"))
    tenant_name = None
    if tenant_files:
        tenant = tenant_files[0]
        troot = ET.parse(tenant).getroot()
        tenant_name = troot.get("name")
        xi = "{http://www.w3.org/2001/XInclude}include"
        for sd in troot.iter("schema-definition"):
            entry = {"id": sd.get("id"), "name": sd.get("name"), "tenant": tenant_name}
            for part, key in (("schema-data", "schema"), ("loader-data", "loader")):
                node = sd.find(part)
                inc = node.find(xi) if node is not None else None
                if inc is not None:
                    entry[key] = (tenant.parent / inc.get("href")).resolve()
            pairs.append(entry)
    if not pairs:  # no tenant.xml: pair *_schema.xml with *_loader.xml
        for s in root.rglob("*_schema.xml"):
            loader = s.with_name(s.name.replace("_schema.xml", "_loader.xml"))
            pairs.append({"id": s.name.split("_")[0], "name": None, "tenant": tenant_name,
                          "schema": s, "loader": loader if loader.exists() else None})
    return pairs


def parse_schema_xml(path: Path) -> dict:
    root = ET.parse(path).getroot()
    schema = {"name": root.get("name"), "label": root.get("label"), "tables": {}, "joins": [],
              "other_elements": []}
    tables_node = root.find("tables")
    for t in (tables_node if tables_node is not None else []):
        cols = []
        for c in t.findall("column"):
            col = {k: c.get(k) for k in ("name", "label", "type", "function", "index",
                                         "physicalName", "length", "precision", "scale")}
            extra = c.find("extraAttributes")
            col["reserved"] = bool(extra is not None and (extra.findtext("reserved") or "") == "true")
            col["formula"] = c.get("formula") or (c.findtext("formula") or None)  # formula columns
            cols.append(col)
        schema["tables"][t.get("name")] = {
            "name": t.get("name"),
            "attrs": dict(t.attrib),
            "columns": cols,
        }
    # Schema-level joins. Incorta keeps them in the schema file; tag and attribute names can
    # vary by version, so pick up any element whose tag mentions "join" and keep all attributes.
    for el in root.iter():
        if el is root or "join" not in el.tag.lower() or el.tag.lower().endswith("joins"):
            continue
        j = dict(el.attrib)
        j["_tag"] = el.tag
        j["_children"] = [dict(ch.attrib, _tag=ch.tag, _text=(ch.text or "").strip())
                          for ch in el]
        schema["joins"].append(j)
    # Report other top-level sections we do not translate (aliases, formula tables, ...)
    for child in root:
        if child.tag not in ("tables",) and "join" not in child.tag.lower():
            schema["other_elements"].append(child.tag)
    return schema


def parse_loader_xml(path: Path | None) -> dict:
    out = {}
    if not path or not path.exists():
        return out
    root = ET.parse(path).getroot()
    for ds in root.iter("dataset"):
        props = {p.get("name"): (p.text or "") for p in ds.findall("property")}
        table = (ds.get("table") or "").split(".")[-1]
        # SQL tables keep it in "query"; materialized views usually in "script"/"sql"
        sql = props.get("query") or props.get("script") or props.get("sql") or ""
        out.setdefault(table, []).append({
            "id": ds.get("id"),
            "source": ds.get("source"),
            "type": ds.get("type"),
            "subType": ds.get("subType"),
            "incremental": props.get("incremental") == "true",
            "incremental_query": props.get("queryUpdate") or "",
            "language": props.get("language") or ("sql" if ds.get("type") == "sql" else None),
            "query": sql,
        })
    return out


# --------------------------------------------------------------------------- SQL analysis

KEYWORDS_END_ON = {"JOIN", "LEFT", "RIGHT", "INNER", "FULL", "CROSS", "WHERE", "GROUP",
                   "ORDER", "UNION", "HAVING", "LIMIT", "QUALIFY", "WINDOW"}


def split_comments(sql: str) -> tuple[str, list[str]]:
    """Blank out comments (keeping offsets) and return the commented-out lines."""
    out, comments, i, n = list(sql), [], 0, len(sql)
    in_str = None
    while i < n:
        ch = sql[i]
        if in_str:
            if ch == in_str:
                in_str = None
            i += 1
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
        elif sql.startswith("--", i):
            j = sql.find("\n", i)
            j = n if j == -1 else j
            comments.append(sql[i + 2:j].strip())
            for k in range(i, j):
                out[k] = " "
            i = j
            continue
        elif sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            j = n if j == -1 else j + 2
            comments.append(sql[i + 2:j - 2].strip())
            for k in range(i, j):
                if out[k] != "\n":
                    out[k] = " "
            i = j
            continue
        i += 1
    return "".join(out), comments


def depth_map(sql: str) -> list[int]:
    d, depths, in_str = 0, [], None
    for ch in sql:
        if in_str:
            if ch == in_str:
                in_str = None
        elif ch in ("'", '"', "`"):
            in_str = ch
        elif ch == "(":
            d += 1
        elif ch == ")":
            d -= 1
        depths.append(d)
    return depths


def matching_paren(sql: str, open_idx: int) -> int:
    d = 0
    for k in range(open_idx, len(sql)):
        if sql[k] == "(":
            d += 1
        elif sql[k] == ")":
            d -= 1
            if d == 0:
                return k
    return len(sql) - 1


def find_ctes(sql: str) -> list[dict]:
    m = re.match(r"\s*WITH\s+", sql, re.I)
    if not m:
        return []
    ctes, pos = [], m.end()
    while True:
        cm = re.match(r"\s*,?\s*([A-Za-z_]\w*)\s+AS\s*\(", sql[pos:], re.I)
        if not cm:
            break
        open_idx = pos + cm.end() - 1
        close_idx = matching_paren(sql, open_idx)
        ctes.append({"name": cm.group(1), "start": open_idx, "end": close_idx})
        pos = close_idx + 1
    return ctes


TABLE_REF = re.compile(
    r"\b(?P<kind>(?:(?:LEFT|RIGHT|FULL)(?:\s+OUTER)?|INNER|CROSS)?\s*JOIN|FROM)\s+"
    r"(?P<target>\(|[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)", re.I)
ALIAS = re.compile(r"\s*(?:AS\s+)?([A-Za-z_]\w*)", re.I)
NOT_ALIAS = {"ON", "WHERE", "GROUP", "ORDER", "LEFT", "RIGHT", "INNER", "FULL", "CROSS", "JOIN",
             "UNION", "LIMIT", "HAVING", "USING", "SELECT", "QUALIFY", "WINDOW"}


def scan_on_clause(sql: str, start: int) -> tuple[str, str]:
    """Return ('ON'|'USING'|'', condition text) starting right after a table reference."""
    m = re.match(r"\s*(ON|USING)\b", sql[start:], re.I)
    if not m:
        return "", ""
    i, d = start + m.end(), 0
    begin = i
    while i < len(sql):
        ch = sql[i]
        if ch == "(":
            d += 1
        elif ch == ")":
            if d == 0:
                break
            d -= 1
        elif d == 0 and ch.isalpha() and (i == 0 or not (sql[i - 1].isalnum() or sql[i - 1] == "_")):
            w = re.match(r"[A-Za-z_]+", sql[i:]).group(0)
            if w.upper() in KEYWORDS_END_ON:
                break
            i += len(w)
            continue
        i += 1
    return m.group(1).upper(), " ".join(sql[begin:i].split())


def analyse_sql(raw_sql: str) -> dict:
    sql, comments = split_comments(raw_sql)
    depths = depth_map(sql)
    ctes = find_ctes(sql)
    cte_names = {c["name"].lower() for c in ctes}

    def scope_of(pos: int) -> str:
        for c in ctes:
            if c["start"] <= pos <= c["end"]:
                return c["name"]
        return "final select"

    refs, joins, skip = [], [], []
    for m in TABLE_REF.finditer(sql):
        if any(a <= m.start() <= b for a, b in skip):
            continue  # inside a subquery already recorded with its parent join
        kind = " ".join(m.group("kind").upper().split())
        if kind == "JOIN":
            kind = "INNER JOIN"
        target, after = m.group("target"), m.end()
        subquery_tables = []
        if target == "(":
            close = matching_paren(sql, m.start("target"))
            inner = sql[m.start("target") + 1:close]
            if not re.match(r"\s*SELECT\b", inner, re.I):
                continue
            subquery_tables = [r.group("target") for r in TABLE_REF.finditer(inner)
                               if r.group("target") != "("]
            target_name, after = "(subquery)", close + 1
            skip.append((m.start("target"), close))
        else:
            target_name = target
        alias = None
        am = ALIAS.match(sql[after:])
        if am and am.group(1).upper() not in NOT_ALIAS:
            alias = am.group(1)
            after += am.end()
        ref = {"kind": kind, "table": target_name, "alias": alias, "scope": scope_of(m.start()),
               "is_cte": target_name.lower() in cte_names, "subquery_tables": subquery_tables}
        refs.append(ref)
        if kind != "FROM":
            how, cond = scan_on_clause(sql, after)
            ref.update(join_type=kind, condition_type=how, condition=cond)
            joins.append(ref)
        else:
            ref.update(join_type="FROM", condition_type="", condition="")

    # Physical source tables (not CTEs)
    sources = []
    for r in refs:
        for t in ([r["table"]] if r["table"] != "(subquery)" else []) + r["subquery_tables"]:
            if t.lower() not in cte_names and t.lower() not in {x.lower() for x in sources}:
                sources.append(t)

    # UNION branches at top level
    unions = [m.start() for m in re.finditer(r"\bUNION(\s+ALL)?\b", sql, re.I)
              if depths[m.start()] == 0]

    # Output columns of the final (first top-level) SELECT after the CTEs
    body_start = ctes[-1]["end"] + 1 if ctes else 0
    out_cols = final_select_columns(sql, body_start, depths)

    # Fixed date filters (literal dates outside comments) - often forgotten after go-live
    literal_dates = sorted(set(re.findall(r"'?\b(20\d{2}-?\d{2}-?\d{2})\b'?", sql)))
    commented_code = [c for c in comments
                      if re.match(r"\s*(select|from|where|and|or|union|join|left|inner|,)\b", c, re.I)
                      or re.search(r"(<>|>=|<=|=|\bin\s*\()", c, re.I)]
    return {
        "ctes": [c["name"] for c in ctes],
        "source_tables": sources,
        "joins": joins,
        "steps": [r for r in refs if r.get("join_type")],  # FROM + JOINs in query order
        "union_branches": len(unions) + 1,
        "output_columns": out_cols,
        "literal_dates": literal_dates,
        "commented_code": commented_code,
    }


def final_select_columns(sql: str, start: int, depths: list[int]) -> list[str]:
    m = None
    for cand in re.finditer(r"\bSELECT\b", sql[start:], re.I):
        if depths[start + cand.start()] == 0:
            m = cand
            break
    if not m:
        return []
    s = start + m.end()
    f = None
    for cand in re.finditer(r"\bFROM\b", sql[s:], re.I):
        if depths[s + cand.start()] == 0:
            f = s + cand.start()
            break
    select_list = sql[s:f] if f else sql[s:]
    select_list = re.sub(r"^\s*DISTINCT\b", "", select_list, flags=re.I)
    parts, d, cur = [], 0, ""
    for ch in select_list:
        if ch == "(":
            d += 1
        elif ch == ")":
            d -= 1
        if ch == "," and d == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    parts.append(cur)
    names = []
    for p in parts:
        p = " ".join(p.split())
        if not p:
            continue
        am = re.search(r"\bAS\s+([A-Za-z_]\w*)\s*$", p, re.I) or \
            re.search(r"(?:^|[\s)])([A-Za-z_]\w*)\s*$", p)
        name = am.group(1) if am else p
        if "." in name:
            name = name.split(".")[-1]
        names.append(name)
    return names




# --------------------------------------------------------------------------- schema-level joins

REF3 = re.compile(r"^[A-Za-z_][\w$]*\.[A-Za-z_][\w$]*\.[A-Za-z_][\w$]*$")
CHILD_HINTS = ("child", "from", "source", "left", "foreign", "fk")
PARENT_HINTS = ("parent", "to", "target", "right", "primary", "pk", "reference")


def parse_schema_joins(path: Path, schema_name: str) -> list[dict]:
    """Collect join definitions from the schema file (the Incorta Joins tab).

    Incorta does not document the XML tags, so this looks for any element whose tag contains
    'join' (but not the '<joins>' container) and reads schema.table.column references from its
    attributes and child elements. Attribute names decide which side is child or parent; if
    they give no hint, references are paired in the order they appear.
    """
    root = ET.parse(path).getroot()
    found = []

    def walk(el):
        for ch in el:
            tag = ch.tag.split("}")[-1].lower()
            if "join" in tag and tag != "joins":
                found.append(ch)  # do not descend: its children are its conditions
            else:
                walk(ch)

    walk(root)
    joins = []
    for el in found:
        child, parent, unsided = [], [], []
        jtype, jfilter = None, None
        for node in el.iter():
            items = list(node.attrib.items())
            if node is not el and (node.text or "").strip():
                items.append((node.tag, node.text.strip()))
            for key, val in items:
                k = key.lower()
                if k in ("type", "jointype", "join_type", "kind"):
                    jtype = val
                elif "filter" in k:
                    jfilter = val
                elif REF3.match(val.strip()):
                    v = val.strip()
                    if any(h in k for h in CHILD_HINTS):
                        child.append(v)
                    elif any(h in k for h in PARENT_HINTS):
                        parent.append(v)
                    else:
                        unsided.append(v)
                elif "filter" in node.tag.lower():
                    jfilter = val
        if not child and not parent and len(unsided) >= 2:
            child, parent = unsided[0::2], unsided[1::2]
        else:
            for v in unsided:
                (child if len(child) <= len(parent) else parent).append(v)
        pairs = list(zip(child, parent))
        tables = sorted({".".join(r.split(".")[:2]) for r in child + parent})
        joins.append({
            "conditions": [{"child": c, "parent": p} for c, p in pairs],
            "child_table": ".".join(child[0].split(".")[:2]) if child else None,
            "parent_table": ".".join(parent[0].split(".")[:2]) if parent else None,
            "type": jtype or "left outer (Incorta default)",
            "filter": jfilter,
            "tables": tables,
            "external_tables": [t for t in tables if t.split(".")[0].lower() != schema_name.lower()],
            "raw": ET.tostring(el, encoding="unicode").strip(),
            "understood": bool(pairs),
        })
    return joins


# --------------------------------------------------------------------------- building

def clean_query(q: str) -> str:
    return q.strip().rstrip(";").rstrip()


def md_escape(s: str) -> str:
    return (s or "").replace("|", "\\|")


def short(t: str) -> str:
    return t.split(".")[-1]


def load_schemas(export: Path) -> list[dict]:
    root, tmp = open_export(export)
    try:
        pairs = find_schema_pairs(root)
        if not pairs:
            raise SystemExit("No Incorta schema files found (expected tenant.xml or *_schema.xml).")
        schemas = []
        for pair in pairs:
            schema = parse_schema_xml(pair["schema"])
            loader = parse_loader_xml(pair.get("loader"))
            name = schema["name"] or pair["name"]
            tables = {}
            for tname, table in schema["tables"].items():
                datasets = loader.get(tname, [])
                ds = datasets[0] if datasets else None
                analysis = analyse_sql(ds["query"]) if ds and ds["query"].strip() else None
                tables[tname] = {"table": table, "datasets": datasets, "ds": ds,
                                 "analysis": analysis, "warnings": table_warnings(table, datasets, analysis)}
            schemas.append({"name": name, "id": pair.get("id"), "tenant": pair.get("tenant"),
                            "tables": tables, "joins": parse_schema_joins(pair["schema"], name),
                            "untranslated": schema["other_elements"]})
        return schemas
    finally:
        if tmp:
            tmp.cleanup()


def table_warnings(table: dict, datasets: list, analysis: dict | None) -> list[str]:
    w = []
    if not datasets:
        w.append("No SQL dataset in the loader (alias, formula, Analyzer/SQL table or materialized "
                 "view). The SQL file only creates the empty table.")
    if len(datasets) > 1:
        w.append(f"{len(datasets)} datasets feed this table; the SQL file uses the first.")
    if datasets and datasets[0]["incremental"]:
        w.append("Incremental load is on; the SQL file rebuilds the full table.")
    if analysis:
        declared = {c["name"].lower() for c in table["columns"] if not c["reserved"]}
        produced = {c.lower() for c in analysis["output_columns"]}
        if produced and declared - produced:
            w.append("In Incorta but not in the query: " + ", ".join(sorted(declared - produced)))
        if produced and produced - declared:
            w.append("In the query but not kept in Incorta: " + ", ".join(sorted(produced - declared)))
        if analysis["literal_dates"]:
            w.append("Fixed dates in the query: " + ", ".join(analysis["literal_dates"]))
    return w


def table_sql(schema: dict, tname: str, info: dict, target: str, stype: str) -> str:
    table, ds, a = info["table"], info["ds"], info["analysis"]
    cols = [c for c in table["columns"] if not c["reserved"]]
    head = [f"-- Incorta table: {schema['name']}.{tname}  ({stype} schema)"]
    if ds:
        head.append(f"-- Built from: SQL dataset on {ds['source']}, "
                    f"{'incremental' if ds['incremental'] else 'full'} load")
    if a:
        head.append("-- Reads: " + (", ".join(a["source_tables"]) or "(none found)"))
        head.append(f"-- Joins inside query: {len(a['joins'])}"
                    + (" (see schema-joins.md)" if a["joins"] else ""))
    head.append("-- Columns: " + ", ".join(f"{c['name']} {databricks_type(c)}" for c in cols))
    for w in info["warnings"]:
        head.append(f"-- Note: {w}")
    head.append("-- Generated by /incorta-schema-extract. Re-run it after a new export instead of "
                "editing by hand.")
    fq = f"{target}.{tname}"
    if not (ds and a):
        body = ",\n".join(f"  `{c['name']}` {databricks_type(c)}" for c in cols)
        return "\n".join(head) + f"\nCREATE TABLE IF NOT EXISTS {fq} (\n{body}\n);\n"
    query = clean_query(ds["query"])
    produced = {c.lower() for c in a["output_columns"]}
    if cols and all(c["name"].lower() in produced for c in cols):
        casts = ",\n  ".join(f"CAST(src.`{c['name']}` AS {databricks_type(c)}) AS `{c['name']}`"
                             for c in cols)
        body = (f"-- Outer SELECT applies Incorta's column order and types.\n"
                f"SELECT\n  {casts}\nFROM (\n{query}\n) AS src")
    else:
        body = query
    return "\n".join(head) + f"\nCREATE OR REPLACE TABLE {fq} AS\n{body};\n"


def schema_joins_md(schema: dict, stype: str) -> str:
    name, tables, joins = schema["name"], schema["tables"], schema["joins"]

    def disp(ref: str) -> str:  # drop this schema's prefix; keep it for other schemas
        return ref.split(".", 1)[1] if ref and ref.split(".")[0].lower() == name.lower() else ref

    n_query_joins = sum(len((i["analysis"] or {}).get("joins", [])) for i in tables.values())
    external = sorted({t for j in joins for t in j["external_tables"]})
    L = [f"# {name}: joins", "",
         f"Incorta {stype} schema `{name}` with {len(tables)} tables. It has "
         f"{len(joins)} join(s) between tables (Incorta's Joins tab) and {n_query_joins} "
         "join(s) inside the table queries.", ""]

    # 1. Joins tab
    L += ["## Joins between tables (Incorta Joins tab)", ""]
    if not joins:
        L += ["None. No joins are defined between these tables in Incorta, so the Joins tab "
              "is empty. Each table is built on its own by its query (section 3).", ""]
    else:
        L += ["Incorta joins are left outer joins from the child (many) table to the parent "
              "(one) table, unless a type is given.", "",
              "| # | Child table | Parent table | Condition | Type | Filter |",
              "|---|---|---|---|---|---|"]
        for i, j in enumerate(joins, 1):
            cond = " AND ".join(f"{disp(c['child'])} = {disp(c['parent'])}" for c in j["conditions"]) or "(not read, see raw XML)"
            L.append(f"| {i} | `{disp(j['child_table']) or '?'}` | `{disp(j['parent_table']) or '?'}` | "
                     f"`{md_escape(cond)}` | {j['type']} | {md_escape(j['filter'] or '')} |")
        L += ["", "```mermaid", "flowchart LR"]
        ids = {}
        for j in joins:
            for t in j["tables"]:
                ids.setdefault(t, f"t{len(ids)}")
        for t, i in ids.items():
            ext = t.split(".")[0].lower() != name.lower()
            L.append(f'  {i}["{t}"]' if ext else f'  {i}(["{short(t)}"])')
        for j in joins:
            if j["child_table"] and j["parent_table"]:
                cols = ", ".join(short(c["child"]) for c in j["conditions"])
                L.append(f"  {ids[j['child_table']]} -->|{cols}| {ids[j['parent_table']]}")
        L += ["```", "", "Rounded boxes are tables in this schema; square boxes are in other schemas.", ""]
        if not all(j["understood"] for j in joins):
            L += ["Some joins could not be read automatically. Their raw XML is below.", ""]
        L += ["<details><summary>Raw join XML from the export</summary>", "", "```xml"]
        L += [j["raw"] for j in joins] + ["```", "", "</details>", ""]

    # 2. Tables outside this schema
    L += ["## Tables from other schemas used in joins", ""]
    if external:
        L += ["These tables are not created by this schema's SQL files. Extract their schema too "
              "to have them in Kiro.", ""]
        for t in external:
            used = [f"`{disp(j['child_table'])}` → `{disp(j['parent_table'])}`" for j in joins if t in j["tables"]]
            L.append(f"- `{t}`: " + "; ".join(used))
    else:
        L.append("None.")
    L.append("")

    # 3. Joins inside each query
    L += ["## Joins inside each table's query", "",
          "Each table's SQL file builds it from Databricks tables. Read each block top to bottom: "
          "the FROM row is the starting table of that step (CTE), and each JOIN adds to it.", ""]
    for tname, info in tables.items():
        a = info["analysis"]
        L.append(f"### {tname}")
        L.append("")
        if not a:
            L += ["No query (see the note in its SQL file).", ""]
            continue
        L.append("Reads: " + (", ".join(f"`{s}`" for s in a["source_tables"]) or "none")
                 + (f". UNION ALL of {a['union_branches']} queries." if a["union_branches"] > 1 else "."))
        L.append("")
        if not a["joins"]:
            L += ["No joins." if a["union_branches"] == 1 else
                  "No joins; each UNION branch reads one table.", ""]
            continue
        L += ["| Step | Join | Table | Alias | Condition |", "|---|---|---|---|---|"]
        for j in a["steps"]:
            tbl = j["table"]
            tbl = ("subquery on " + ", ".join(f"`{t}`" for t in j["subquery_tables"])) if tbl == "(subquery)" \
                else f"`{tbl}`" + (" (CTE)" if j["is_cte"] else "")
            cond = (j["condition_type"] + " " + j["condition"]).strip()
            L.append(f"| {j['scope']} | {j['join_type']} | {tbl} | {j['alias'] or ''} | "
                     + (f"`{md_escape(cond)}`" if cond else "") + " |")
        L.append("")

    # 4. Shared sources
    users = {}
    for tname, info in tables.items():
        for s in (info["analysis"] or {}).get("source_tables", []):
            users.setdefault(s.lower(), (s, []))[1].append(tname)
    shared = [(s, ts) for s, ts in users.values() if len(ts) > 1]
    L += ["## Databricks tables used by more than one Incorta table", ""]
    L += [f"- `{s}`: " + ", ".join(f"`{t}`" for t in ts) for s, ts in shared] or ["None."]
    return "\n".join(L) + "\n"


def target_dir(root: Path, stype: str, schema_name: str) -> Path:
    return root / "Incorta" / "Schema" / stype / schema_name


def plan_for(schema: dict, root: Path, stype: str) -> dict:
    d = target_dir(root, stype, schema["name"])
    files = [f"{t}.sql" for t in schema["tables"]] + ["schema-joins.md"]
    existing = sorted(p.name for p in d.iterdir() if p.is_file()) if d.exists() else []
    return {"schema": schema["name"], "folder": d.as_posix(), "folder_exists": d.exists(),
            "files": files,
            "will_overwrite": [f for f in files if f in existing],
            "will_create": [f for f in files if f not in existing],
            "left_untouched": [f for f in existing if f not in files]}


def summary_md(schema: dict, plan: dict, stype: str, target: str) -> str:
    tables, joins = schema["tables"], schema["joins"]
    L = [f"## {schema['name']} ({stype})", "",
         f"Folder: `{plan['folder']}`", "",
         f"- Created: {len(plan['will_create'])} file(s)"
         + (": " + ", ".join(plan["will_create"]) if plan["will_create"] else ""),
         f"- Overwritten: {len(plan['will_overwrite'])} file(s)"
         + (": " + ", ".join(plan["will_overwrite"]) if plan["will_overwrite"] else "")]
    if plan["left_untouched"]:
        L.append("- Already in the folder and not from this export (left as is): "
                 + ", ".join(plan["left_untouched"]))
    L += ["", f"Tables are created as `{target}.<table>`.", "",
          "| Table | Columns | Reads from | Joins in query |", "|---|---|---|---|"]
    for t, info in tables.items():
        a = info["analysis"] or {}
        ncol = len([c for c in info["table"]["columns"] if not c["reserved"]])
        srcs = ", ".join(short(s) for s in a.get("source_tables", [])) or "—"
        L.append(f"| {t}.sql | {ncol} | {srcs} | {len(a.get('joins', []))} |")
    ext = sorted({t for j in joins for t in j["external_tables"]})
    L += ["", f"schema-joins.md: {len(joins)} join(s) between tables"
          + (f", {len(ext)} table(s) from other schemas ({', '.join(ext)})" if ext else "")
          + f", {sum(len((i['analysis'] or {}).get('joins', [])) for i in tables.values())} join(s) inside queries."]
    notes = [f"- {t}: {w}" for t, i in tables.items() for w in i["warnings"]]
    if schema["untranslated"]:
        notes.append("- Sections in the export not translated: " + ", ".join(schema["untranslated"]))
    if notes:
        L += ["", "Worth checking:"] + notes
    return "\n".join(L) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("action", choices=["inspect", "plan", "write"])
    ap.add_argument("export", type=Path, help="Incorta export folder or .zip")
    ap.add_argument("--type", choices=["staging", "fact", "business"])
    ap.add_argument("--root", type=Path, default=Path("."), help="Kiro project root (default: here)")
    ap.add_argument("--target", default=None,
                    help="catalog.schema for CREATE TABLE (default: the Incorta schema name)")
    args = ap.parse_args()
    export = args.export.expanduser()
    if not export.exists():
        raise SystemExit(f"Not found: {export}")
    schemas = load_schemas(export)

    if args.action == "inspect":
        print(json.dumps([{"schema": s["name"], "schema_id": s["id"], "tenant": s["tenant"],
                           "tables": list(s["tables"]), "joins_between_tables": len(s["joins"])}
                          for s in schemas], indent=2))
        return
    if not args.type:
        raise SystemExit("--type staging|fact|business is required for plan and write")
    plans = [plan_for(s, args.root, args.type) for s in schemas]
    if args.action == "plan":
        print(json.dumps(plans, indent=2))
        return
    out = []
    for s, plan in zip(schemas, plans):
        d = Path(plan["folder"])
        d.mkdir(parents=True, exist_ok=True)
        target = args.target or s["name"]
        for tname, info in s["tables"].items():
            (d / f"{tname}.sql").write_text(table_sql(s, tname, info, target, args.type), encoding="utf-8")
        (d / "schema-joins.md").write_text(schema_joins_md(s, args.type), encoding="utf-8")
        out.append(summary_md(s, plan, args.type, target))
    print("\n".join(out))


if __name__ == "__main__":
    main()
