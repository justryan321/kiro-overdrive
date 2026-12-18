#!/usr/bin/env python3
"""
incorta_schema_extract.py - used by the Kiro command /incorta-schema-extract.

Reads an Incorta schema export (folder or .zip holding tenant.xml, schemas/<id>_schema.xml
and schemas/<id>_loader.xml) and writes, for each schema in it:

  Incorta/Schema/<staging|fact|business>/<schema name>/
      <table>.sql        one per Incorta table: CREATE OR REPLACE TABLE ... AS <Incorta query>
      schema-joins.md    joins between Incorta tables (Joins tab, incl. other schemas)
                         and the joins inside each table's query

A business schema export (business views, no loader) gets one <view>.sql per business view instead:
CREATE OR REPLACE VIEW over the physical tables it reads, with Incorta formulas translated to SQL.
Formulas that use dashboard variables ($pv_...) or aggregates go at the end of the file as an
example query, because a view can't hold them.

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
            views = parse_business_views(pair["schema"])
            if views and not schema["tables"]:
                schemas.append({"name": name, "id": pair.get("id"), "tenant": pair.get("tenant"), "kind": "business",
                                "views": [analyse_business_view(v, name) for v in views], "tables": {}, "joins": [],
                                "untranslated": [t for t in schema["other_elements"] if t != "businessViews"]})
                continue
            tables = {}
            for tname, table in schema["tables"].items():
                datasets = loader.get(tname, [])
                ds = datasets[0] if datasets else None
                analysis = analyse_sql(ds["query"]) if ds and ds["query"].strip() else None
                tables[tname] = {"table": table, "datasets": datasets, "ds": ds,
                                 "analysis": analysis, "warnings": table_warnings(table, datasets, analysis)}
            schemas.append({"name": name, "id": pair.get("id"), "tenant": pair.get("tenant"), "kind": "physical",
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
    names = [v["name"] for v in schema["views"]] if schema["kind"] == "business" else list(schema["tables"])
    files = [f"{t}.sql" for t in names] + ["schema-joins.md"]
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



# --------------------------------------------------------------------------- business schemas
#
# A business schema has no tables or SQL of its own. Each business view lists columns that either
# point at a column of a physical schema table (source="schema.table.column") or are an Incorta
# formula. Formulas can use dashboard variables ($pv_...) and aggregates (sum(...)) over the view's
# own columns, which a Databricks view can't hold, so those are written as example query SQL.

AGGREGATES = {"sum", "avg", "average", "count", "distinct", "distinctcount", "min", "max", "median",
              "stdev", "stdevp", "variance", "aggregate", "countdistinct"}

FORMULA_TOKEN = re.compile(r"""
    (?P<str>'(?:[^']|'')*'|"(?:[^"])*")
  | (?P<var>\$[A-Za-z_]\w*)
  | (?P<num>\d+(?:\.\d+)?)
  | (?P<ident>[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)
  | (?P<op><=|>=|<>|!=|=|<|>|\+|-|\*|/|%)
  | (?P<lp>\()
  | (?P<rp>\))
  | (?P<comma>,)
  | (?P<ws>\s+)
""", re.X)


def formula_tokens(text: str) -> list:
    out, pos = [], 0
    while pos < len(text):
        m = FORMULA_TOKEN.match(text, pos)
        if not m:
            out.append(("other", text[pos]))
            pos += 1
            continue
        pos = m.end()
        if m.lastgroup != "ws":
            out.append((m.lastgroup, m.group()))
    return out


def formula_tree(tokens: list) -> list:
    """Nested nodes: ('call', name, [arg nodes...]), ('group', nodes), (kind, text)."""
    def seq(i):
        nodes = []
        while i < len(tokens):
            kind, text = tokens[i]
            if kind in ("rp", "comma"):
                return nodes, i
            if kind == "ident" and i + 1 < len(tokens) and tokens[i + 1][0] == "lp":
                args, i = call_args(i + 2)
                nodes.append(("call", text, args))
                continue
            if kind == "lp":
                inner, i = seq(i + 1)
                nodes.append(("group", inner))
                i += 1  # the ')'
                continue
            nodes.append((kind, text))
            i += 1
        return nodes, i

    def call_args(i):
        args = []
        if i < len(tokens) and tokens[i][0] == "rp":
            return args, i + 1
        while i < len(tokens):
            a, i = seq(i)
            args.append(a)
            if i < len(tokens) and tokens[i][0] == "comma":
                i += 1
                continue
            return args, i + 1  # the ')'
        return args, i

    nodes, _ = seq(0)
    return nodes


class FormulaSQL:
    """Render an Incorta formula tree as Databricks SQL.

    ref(schema, table, column) decides how a column reference is written."""

    def __init__(self, ref, var_prefix=":"):
        self.ref = ref
        self.var_prefix = var_prefix
        self.variables, self.aggregates, self.view_refs = set(), set(), set()

    def nodes(self, nodes, ind=0):
        parts = [self.node(n, ind) for n in nodes]
        text = ""
        for p in parts:
            text += ("" if not text or text.endswith("(") else " ") + p
        return text

    def node(self, n, ind):
        kind = n[0]
        if kind == "call":
            return self.call(n[1], n[2], ind)
        if kind == "group":
            return "(" + self.nodes(n[1], ind) + ")"
        text = n[1]
        if kind == "str":
            body = text[1:-1]
            return "'" + (body.replace("'", "''") if text[0] == '"' else body) + "'"
        if kind == "var":
            self.variables.add(text[1:])
            return self.var_prefix + text[1:]
        if kind == "ident":
            parts = text.split(".")
            if len(parts) == 3:
                return self.ref(*parts)
            if text.lower() in ("true", "false", "null"):
                return text.upper()
        return text

    def call(self, name, args, ind):
        low = name.lower()
        pad, pad2 = "  " * ind, "  " * (ind + 1)
        if low == "case" or low == "if":
            rendered = [self.nodes(a, ind + 1) for a in args]
            pairs, rest = rendered[:len(rendered) // 2 * 2], rendered[len(rendered) // 2 * 2:]
            lines = [f"\n{pad2}WHEN {pairs[k]} THEN {pairs[k + 1]}" for k in range(0, len(pairs), 2)]
            if rest:
                lines.append(f"\n{pad2}ELSE {rest[0]}")
            return "CASE" + "".join(lines) + f"\n{pad}END"
        if low in ("and", "or"):
            return "(" + f" {low.upper()} ".join(self.nodes(a, ind) for a in args) + ")"
        if low == "not":
            return "NOT (" + self.nodes(args[0], ind) + ")" if args else "NOT"
        if low in AGGREGATES:
            self.aggregates.add(low)
        fn = {"average": "AVG", "distinct": "COUNT(DISTINCT", "distinctcount": "COUNT(DISTINCT",
              "countdistinct": "COUNT(DISTINCT"}.get(low, name.upper())
        inner = ", ".join(self.nodes(a, ind) for a in args)
        return f"{fn} {inner})" if fn.startswith("COUNT(DISTINCT") else f"{fn}({inner})"


def parse_business_views(path: Path) -> list:
    root = ET.parse(path).getroot()
    views = []
    for bv in root.iter("businessView"):
        cols = []
        for c in bv.findall("column"):
            fmt = c.find("defaultFormat")
            cols.append({"name": c.get("name"), "label": c.get("label"), "function": c.get("function"),
                         "source": c.get("source"), "formula": c.get("formula"),
                         "format": fmt.get("value") if fmt is not None else None})
        views.append({"name": bv.get("name"), "order": int(bv.get("viewOrder") or 0), "columns": cols})
    views.sort(key=lambda v: v["order"])
    return views


def analyse_business_view(view: dict, schema_name: str) -> dict:
    """Work out source tables, aliases, and how each formula column can be written."""
    tables = []
    for c in view["columns"]:
        refs = [c["source"]] if c["source"] else re.findall(
            r"\b([A-Za-z_]\w*\.[A-Za-z_]\w*)\.[A-Za-z_]\w*\b", c["formula"] or "")
        for r in refs:
            t = ".".join(r.split(".")[:2]) if r.count(".") >= 2 else r
            if t.split(".")[0].lower() != schema_name.lower() and t not in tables:
                tables.append(t)
    alias = {t: f"t{i + 1}" for i, t in enumerate(tables)}
    exposed = {}  # physical schema.table.column -> view column name
    for c in view["columns"]:
        if c["source"]:
            exposed.setdefault(c["source"].lower(), c["name"])
    names = {c["name"].lower() for c in view["columns"]}

    def in_view(s, t, col):  # inside CREATE VIEW: physical refs go to their table alias
        if s.lower() == schema_name.lower():
            if t.lower() == view["name"].lower():
                return col
            r.view_refs.add(t)
            return f"{t}.{col}"
        return f"{alias.get(f'{s}.{t}', s + '.' + t)}.{col}"

    def on_view(s, t, col):  # in a query over the view: use the view's own column names
        if s.lower() == schema_name.lower():
            if t.lower() == view["name"].lower():
                return col
            q.view_refs.add(t)
            return f"{t}.{col}"
        name = exposed.get(f"{s}.{t}.{col}".lower())
        if name is None:
            q.view_refs.add(f"{s}.{t} (column {col} is not in the view)")
            return f"{s}.{t}.{col}"
        return name

    out = []
    for c in view["columns"]:
        entry = dict(c)
        if c["formula"]:
            tree = formula_tree(formula_tokens(c["formula"]))
            r = FormulaSQL(in_view)
            sql_view = r.nodes(tree, 1)
            q = FormulaSQL(on_view)
            sql_query = q.nodes(tree, 1)
            sql_fn = FormulaSQL(on_view, var_prefix="").nodes(tree, 2)
            if q.aggregates:
                kind = "measure"
            elif q.variables:
                kind = "variables"
            elif r.view_refs:
                kind = "other-view"
            else:
                kind = "row"
            uses = sorted({m.lower() for m in re.findall(r"\b[A-Za-z_]\w*\.[A-Za-z_]\w*\.([A-Za-z_]\w*)\b", c["formula"])})
            entry.update(kind=kind, sql_view=sql_view, sql_query=sql_query, sql_fn=sql_fn, variables=sorted(q.variables),
                         numeric=c["function"] == "measure" and "'" not in sql_view and "CONCAT" not in sql_view.upper(),
                         other_views=sorted(r.view_refs | q.view_refs), uses=uses,
                         uses_formulas=[u for u in uses if u in names and
                                        any(x["name"].lower() == u and x["formula"] for x in view["columns"])])
        else:
            entry["kind"] = "source"
        out.append(entry)

    # literal values each dashboard variable is compared with
    var_values = {}
    for c in view["columns"]:
        for var, val in re.findall(r"\$(\w+)\s*=\s*'([^']*)'", c["formula"] or ""):
            var_values.setdefault(var, [])
            if val not in var_values[var]:
                var_values[var].append(val)
    return {"name": view["name"], "columns": out, "tables": tables, "alias": alias, "var_values": var_values}


def business_view_sql(schema_name: str, v: dict, target: str) -> str:
    """One file per business view. It creates:
    - the view: columns from tables and the formulas a plain view can hold;
    - <view>_fn(...): a SQL table function taking the dashboard variables, adding the formulas that use them;
    - <view>_summary: the aggregate formulas (sum(...) etc.), totalled at the view's own level of detail.
    _fn and _summary are only created when the view has those formulas."""
    cols = v["columns"]
    name = v["name"]
    src = [c for c in cols if c["kind"] == "source"]
    row = [c for c in cols if c["kind"] == "row"]
    var = [c for c in cols if c["kind"] == "variables"]
    meas = [c for c in cols if c["kind"] == "measure"]
    other = [c for c in cols if c["kind"] == "other-view"]
    view_fq, fn_fq, sum_fq = f"{target}.{name}", f"{target}.{name}_fn", f"{target}.{name}_summary"
    params = sorted({x for c in var + meas for x in c["variables"]})
    values = lambda k: " / ".join(f"'{x}'" for x in v["var_values"].get(k, [])) or "any value"
    sig = ", ".join(params)
    sample = ", ".join(f"{k} => " + (f"'{v['var_values'][k][0]}'" if v["var_values"].get(k) else "'…'") for k in params)

    objects = [f"view {view_fq}"]
    if var:
        objects.append(f"table function {fn_fq}({sig}): adds " + ", ".join(c["name"] for c in var))
    if meas:
        objects.append((f"table function {sum_fq}({sig})" if params else f"view {sum_fq}")
                       + ": " + ", ".join(c["name"] for c in meas))
    head = [f"-- Incorta business view: {schema_name}.{name}  (business schema)",
            "-- Reads: " + (", ".join(v["tables"]) or "(no tables)"),
            f"-- Columns: {len(src)} from tables, {len(row) + len(var) + len(meas) + len(other)} formulas.",
            "-- Creates:"] + [f"--   {o}" for o in objects]
    if params:
        head.append("-- Dashboard variables become function parameters: "
                    + "; ".join(f"{k} ({values(k)})" for k in params) + ".")
    if len(v["tables"]) > 1:
        head.append("-- Note: this view reads more than one table. Fill in each join condition from the "
                    "physical schema's Joins tab (see schema-joins.md); the SQL won't run until you do.")
    head.append("-- Generated by /incorta-schema-extract. Re-run it after a new export instead of editing by hand.")

    # 1. the view
    sel = []
    for c in cols:
        if c["kind"] == "source":
            s, t, col = c["source"].split(".", 2) if c["source"].count(".") >= 2 else ("", c["source"], "")
            sel.append(f"  {v['alias'].get(f'{s}.{t}', s + '.' + t)}.{col} AS {c['name']}")
        elif c["kind"] == "row":
            sel.append(f"  -- formula: {c['label']}\n  {c['sql_view']} AS {c['name']}")
    frm = []
    for i, t in enumerate(v["tables"]):
        a = v["alias"][t]
        frm.append(f"FROM {t} AS {a}" if i == 0 else f"LEFT JOIN {t} AS {a}\n  ON <fill in the join condition from Incorta>")
    parts = [f"CREATE OR REPLACE VIEW {view_fq} AS\nSELECT\n" + ",\n".join(sel) + "\n"
             + "\n".join(frm or ["-- no source tables"]) + ";"]

    # 2. formulas that use dashboard variables: a table function with one parameter per variable
    if var:
        pdecl = ",\n".join(f"  {k} STRING COMMENT 'Incorta ${k}: {values(k).replace(chr(39), '')}'" for k in params)
        fsel = ",\n".join(f"    -- formula: {c['label']}\n    {c['sql_fn']} AS {c['name']}" for c in var)
        parts.append(f"-- Every column of the view, plus the formulas that use dashboard variables.\n"
                     f"CREATE OR REPLACE FUNCTION {fn_fq}(\n{pdecl}\n)\nRETURNS TABLE\n"
                     f"COMMENT 'Incorta business view {schema_name}.{name} with its dashboard-variable formulas'\n"
                     f"RETURN\n  SELECT\n    *,\n{fsel}\n  FROM {view_fq};")

    # 3. aggregate formulas: totalled at the view's own level of detail
    if meas:
        dims = [c["name"] for c in cols if c["kind"] in ("source", "row")
                and (c["function"] in ("dimension", "key") or (c["kind"] == "row" and not c.get("numeric")))]
        sums = [c["name"] for c in cols if (c["kind"] == "source" and c["function"] == "measure")
                or (c["kind"] == "row" and c.get("numeric")) or c["kind"] == "variables"]
        ssel = [f"    {d}" for d in dims] + [f"    SUM({m}) AS {m}" for m in sums] + \
               [f"    -- formula: {c['label']}\n    {c['sql_fn']} AS {c['name']}" for c in meas]
        source = f"{fn_fq}({sig})" if var else view_fq
        group = f"\n  GROUP BY {', '.join(dims)}" if dims else ""
        query = "  SELECT\n" + ",\n".join(ssel) + f"\n  FROM {source}{group}"
        note = ("-- Aggregate formulas, totalled by " + (", ".join(dims) if dims else "all rows") + ". For a week or month,\n"
                "-- group the rows again and use the same formula: don't add up or average these ratios.\n")
        if params:
            pdecl = ",\n".join(f"  {k} STRING" for k in params)
            parts.append(note + f"CREATE OR REPLACE FUNCTION {sum_fq}(\n{pdecl}\n)\nRETURNS TABLE\n"
                         f"COMMENT 'Aggregate formulas of Incorta business view {schema_name}.{name}'\n"
                         f"RETURN\n{query};")
        else:
            parts.append(note + f"CREATE OR REPLACE VIEW {sum_fq} AS\n{query.replace(chr(10) + '  ', chr(10)).lstrip()};")

    tail = []
    if var or meas:
        tail += ["", "-- How to use them:"]
        if var:
            tail.append(f"--   SELECT * FROM {fn_fq}({sample});")
        if meas:
            tail.append(f"--   SELECT * FROM {sum_fq}({sample});" if params else f"--   SELECT * FROM {sum_fq};")
        if params:
            tail.append("-- In a Databricks dashboard, add a parameter for each variable and pass it in: "
                        + f"{fn_fq if var else sum_fq}(" + ", ".join(f"{k} => :{k}" for k in params) + ").")
    if other:
        tail += ["", "-- Formulas that use another business view (Incorta joins them for you; here they need a join):"]
        for c in other:
            tail.append(f"-- {c['name']}: uses " + ", ".join(c["other_views"]))
            tail += ["--   " + line for line in c["sql_view"].split("\n")]
    return "\n".join(head) + "\n" + "\n\n".join(parts) + "\n" + ("\n".join(tail) + "\n" if tail else "")


def find_extracted(root: Path, physical_schema: str) -> str | None:
    base = root / "Incorta" / "Schema"
    for t in ("staging", "fact", "business"):
        d = base / t / physical_schema
        if d.is_dir():
            return d.as_posix()
    return None


def business_joins_md(schema: dict, root: Path) -> str:
    name, views = schema["name"], schema["views"]
    phys = sorted({t.split(".")[0] for v in views for t in v["tables"]})
    multi = [v for v in views if len(v["tables"]) > 1]
    L = [f"# {name}: joins", "",
         f"Incorta business schema `{name}` with {len(views)} views. A business schema has no tables or SQL of its "
         "own: each view picks columns from tables in physical schemas and adds formulas. Incorta joins those "
         "tables using the joins defined in the physical schemas, so a business view has no joins of its own.", ""]

    L += ["## Tables each view reads", "", "| View | Reads | Columns from tables | Formulas |", "|---|---|---|---|"]
    for v in views:
        n_src = sum(1 for c in v["columns"] if c["kind"] == "source")
        n_f = len(v["columns"]) - n_src
        L.append(f"| `{v['name']}` | " + (", ".join(f"`{t}`" for t in v["tables"]) or "—") + f" | {n_src} | {n_f} |")
    L += ["", "```mermaid", "flowchart LR"]
    ids = {}
    for v in views:
        for t in v["tables"]:
            ids.setdefault(t, f"t{len(ids)}")
    for t, i in ids.items():
        L.append(f'  {i}["{t}"]')
    for k, v in enumerate(views):
        L.append(f'  v{k}(["{v["name"]}"])')
        for t in v["tables"]:
            L.append(f"  {ids[t]} --> v{k}")
    L += ["```", ""]

    L += ["## Joins between tables", ""]
    if not multi:
        L += ["None needed. Every view reads a single table.", ""]
    else:
        L += ["These views read more than one table. Incorta joins them with the joins in the physical schemas; "
              "the SQL files have a `<fill in the join condition>` placeholder for each one.", "",
              "| View | Tables to join |", "|---|---|"]
        L += [f"| `{v['name']}` | " + " + ".join(f"`{t}`" for t in v["tables"]) + " |" for v in multi]
        L.append("")
    other = sorted({(v["name"], o) for v in views for c in v["columns"] if c["kind"] != "source" for o in c.get("other_views", [])})
    if other:
        L += ["Formulas that use another business view:", ""] + [f"- `{a}` uses `{b}`" for a, b in other] + [""]

    L += ["## Physical schemas behind it", ""]
    for p in phys:
        found = find_extracted(root, p)
        L.append(f"- `{p}`: " + (f"extracted in this project at `{found}/` (its `schema-joins.md` has the joins)." if found
                                  else "not extracted here yet. Run `/incorta-schema-extract` on its export to see how its tables are built and joined."))
    L.append("")

    L += ["## Formulas", "",
          "Where each formula ends up: **the view** (it needs nothing else), **`<view>_fn`** (it uses dashboard variables, "
          "so it's in a table function that takes them as parameters), **`<view>_summary`** (it adds up rows, so it's "
          "totalled at the view's level of detail), **other view** (it uses another business view; listed at the end of "
          "the file).", ""]
    kind_label = {"row": "the view", "variables": "`_fn`", "measure": "`_summary`", "other-view": "other view"}
    for v in views:
        fs = [c for c in v["columns"] if c["kind"] != "source"]
        if not fs:
            continue
        L += [f"### {v['name']}", "", "| Column | Lives in | Uses |", "|---|---|---|"]
        for c in fs:
            uses = ", ".join(f"`{u}`" for u in c["uses"]) + (" · " + ", ".join(f"`${x}`" for x in c["variables"]) if c["variables"] else "")
            L.append(f"| `{c['name']}` | {kind_label[c['kind']]} | {md_escape(uses)} |")
        L.append("")

    allvars = {}
    for v in views:
        for k, vals in v["var_values"].items():
            allvars.setdefault(k, {"values": [], "views": []})
            allvars[k]["values"] += [x for x in vals if x not in allvars[k]["values"]]
            allvars[k]["views"].append(v["name"])
    L += ["## Dashboard variables", ""]
    if allvars:
        L += ["Incorta fills these in from the dashboard. In Databricks they're parameters of the view's `_fn` and "
              "`_summary` functions, with the same names.", "",
              "| Variable | Values the formulas check | Used in |", "|---|---|---|"]
        for k, d in allvars.items():
            L.append(f"| `${k}` → `{k}` | " + ", ".join(f"`{x}`" for x in d["values"]) + " | " + ", ".join(f"`{x}`" for x in d["views"]) + " |")
    else:
        L.append("None.")
    return "\n".join(L) + "\n"


def business_summary_md(schema: dict, plan: dict, target: str, root: Path) -> str:
    views = schema["views"]
    L = [f"## {schema['name']} (business)", "", f"Folder: `{plan['folder']}`", "",
         f"- Created: {len(plan['will_create'])} file(s)" + (": " + ", ".join(plan["will_create"]) if plan["will_create"] else ""),
         f"- Overwritten: {len(plan['will_overwrite'])} file(s)" + (": " + ", ".join(plan["will_overwrite"]) if plan["will_overwrite"] else "")]
    if plan["left_untouched"]:
        L.append("- Already in the folder and not from this export (left as is): " + ", ".join(plan["left_untouched"]))
    L += ["", f"Views are created as `{target}.<view>`.", "",
          "| File | Reads from | From tables | Formulas in the view | In `_fn` | In `_summary` |", "|---|---|---|---|---|---|"]
    for v in views:
        k = lambda kind: sum(1 for c in v["columns"] if c["kind"] == kind)
        L.append(f"| {v['name']}.sql | " + (", ".join(short(t) for t in v["tables"]) or "—")
                 + f" | {k('source')} | {k('row')} | {k('variables')} | {k('measure')} |")
    notes = []
    for v in views:
        if len(v["tables"]) > 1:
            notes.append(f"- {v['name']}: reads {len(v['tables'])} tables; fill in the join conditions before running it.")
        if any(c["kind"] == "other-view" for c in v["columns"]):
            notes.append(f"- {v['name']}: has formulas that use another business view; they're at the end of its file.")
    phys = sorted({t.split(".")[0] for v in views for t in v["tables"]})
    missing = [p for p in phys if not find_extracted(root, p)]
    if missing:
        notes.append("- Physical schemas not extracted in this project yet: " + ", ".join(missing)
                     + ". Extract them to see how their tables are built.")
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
        print(json.dumps([{"schema": s["name"], "schema_id": s["id"], "tenant": s["tenant"], "kind": s["kind"],
                           **({"views": [v["name"] for v in s["views"]],
                               "physical_schemas": sorted({t.split(".")[0] for v in s["views"] for t in v["tables"]}),
                               "formulas": sum(1 for v in s["views"] for c in v["columns"] if c["kind"] != "source")}
                              if s["kind"] == "business" else
                              {"tables": list(s["tables"]), "joins_between_tables": len(s["joins"])})}
                          for s in schemas], indent=2))
        return
    if not args.type:
        raise SystemExit("--type staging|fact|business is required for plan and write")
    for sc in schemas:
        if sc["kind"] == "business" and args.type != "business":
            raise SystemExit(f"{sc['name']} is a business schema (business views, no tables), so use --type business.")
        if sc["kind"] == "physical" and args.type == "business":
            raise SystemExit(f"{sc['name']} is a physical schema (tables built by SQL), so use --type staging or --type fact.")
    plans = [plan_for(s, args.root, args.type) for s in schemas]
    if args.action == "plan":
        print(json.dumps(plans, indent=2))
        return
    out = []
    for s, plan in zip(schemas, plans):
        d = Path(plan["folder"])
        d.mkdir(parents=True, exist_ok=True)
        target = args.target or s["name"]
        if s["kind"] == "business":
            for v in s["views"]:
                (d / f"{v['name']}.sql").write_text(business_view_sql(s["name"], v, target), encoding="utf-8")
            (d / "schema-joins.md").write_text(business_joins_md(s, args.root), encoding="utf-8")
            out.append(business_summary_md(s, plan, target, args.root))
            continue
        for tname, info in s["tables"].items():
            (d / f"{tname}.sql").write_text(table_sql(s, tname, info, target, args.type), encoding="utf-8")
        (d / "schema-joins.md").write_text(schema_joins_md(s, args.type), encoding="utf-8")
        out.append(summary_md(s, plan, args.type, target))
    print("\n".join(out))


if __name__ == "__main__":
    main()
