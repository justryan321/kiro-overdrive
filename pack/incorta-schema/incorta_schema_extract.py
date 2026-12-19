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
         "join(s) inside the table queries.", "",
         "![Schema map](schema-map.svg)", "",
         "Open `schema-map.html` in a browser for the interactive map: click or search a table to see what it reads, "
         "its joins and its columns.", ""]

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
        L += ["", "In the schema map, joins between tables are the orange arcs and lines; tables in other schemas have dashed borders.", ""]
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
    files = [f"{t}.sql" for t in names] + ["schema-joins.md", "schema-map.svg", "schema-map.html"]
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
            r = FormulaSQL(in_view, var_prefix="$")
            sql_view = r.nodes(tree, 1)
            q = FormulaSQL(on_view)
            sql_query = q.nodes(tree, 1)
            sql_fn = FormulaSQL(on_view, var_prefix="$").nodes(tree, 1)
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
                         # a measure is a number unless it builds text: CONCAT, or a CASE that returns quoted text
                         numeric=c["function"] == "measure" and "CONCAT" not in sql_view.upper()
                         and not re.search(r"\b(THEN|ELSE)\s+'", sql_view) and not re.fullmatch(r"\s*'.*'\s*", sql_view),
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
    - the view: columns from tables and every formula that works row by row, including ones that use
      dashboard variables. Those are referenced as Incorta names them ($pv_...), because Incorta defines them;
    - <view>_summary: the aggregate formulas (sum(...) etc.), totalled at the view's own level of detail.
      Only created when the view has them."""
    cols = v["columns"]
    name = v["name"]
    src = [c for c in cols if c["kind"] == "source"]
    inview = [c for c in cols if c["kind"] in ("row", "variables")]
    meas = [c for c in cols if c["kind"] == "measure"]
    other = [c for c in cols if c["kind"] == "other-view"]
    view_fq, sum_fq = f"{target}.{name}", f"{target}.{name}_summary"
    variables = sorted({x for c in inview + meas for x in c["variables"]})
    values = lambda k: " / ".join(f"'{x}'" for x in v["var_values"].get(k, [])) or "any value"

    head = [f"-- Incorta business view: {schema_name}.{name}  (business schema)",
            "-- Reads: " + (", ".join(v["tables"]) or "(no tables)"),
            f"-- Columns: {len(src)} from tables, {len(inview)} {'formula' if len(inview) == 1 else 'formulas'} in the view"
            + (f", {len(meas)} aggregate {'formula' if len(meas) == 1 else 'formulas'} in {name}_summary" if meas else "") + "."]
    if variables:
        head.append("-- Uses Incorta variables, referenced by name and defined in Incorta: "
                    + "; ".join(f"${k} ({values(k)})" for k in variables) + ".")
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
        elif c["kind"] in ("row", "variables"):
            sel.append(f"  -- formula: {c['label']}\n  {c['sql_view']} AS {c['name']}")
    frm = []
    for i, t in enumerate(v["tables"]):
        a = v["alias"][t]
        frm.append(f"FROM {t} AS {a}" if i == 0 else f"LEFT JOIN {t} AS {a}\n  ON <fill in the join condition from Incorta>")
    parts = [f"CREATE OR REPLACE VIEW {view_fq} AS\nSELECT\n" + ",\n".join(sel) + "\n"
             + "\n".join(frm or ["-- no source tables"]) + ";"]

    # 2. aggregate formulas: totalled at the view's own level of detail
    if meas:
        dims = [c["name"] for c in cols if c["kind"] in ("source", "row", "variables")
                and (c["function"] in ("dimension", "key") or (c["kind"] != "source" and not c.get("numeric")))]
        sums = [c["name"] for c in cols if (c["kind"] == "source" and c["function"] == "measure")
                or (c["kind"] in ("row", "variables") and c.get("numeric") and c["function"] == "measure")]
        ssel = [f"  {d}" for d in dims] + [f"  SUM({m}) AS {m}" for m in sums] + \
               [f"  -- formula: {c['label']}\n  {c['sql_fn']} AS {c['name']}" for c in meas]
        group = f"\nGROUP BY {', '.join(dims)}" if dims else ""
        parts.append("-- Aggregate formulas, totalled by " + (", ".join(dims) if dims else "all rows") + ". For a week or month,\n"
                     "-- group the view's rows again and use the same formula: don't add up or average these ratios.\n"
                     f"CREATE OR REPLACE VIEW {sum_fq} AS\nSELECT\n" + ",\n".join(ssel) + f"\nFROM {view_fq}{group};")

    tail = []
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
         "tables using the joins defined in the physical schemas, so a business view has no joins of its own.", "",
         "![Schema map](schema-map.svg)", "",
         "Open `schema-map.html` in a browser for the interactive map: click or search a view to see what it reads "
         "and each of its columns and formulas.", ""]

    L += ["## Tables each view reads", "", "| View | Reads | Columns from tables | Formulas |", "|---|---|---|---|"]
    for v in views:
        n_src = sum(1 for c in v["columns"] if c["kind"] == "source")
        n_f = len(v["columns"]) - n_src
        L.append(f"| `{v['name']}` | " + (", ".join(f"`{t}`" for t in v["tables"]) or "—") + f" | {n_src} | {n_f} |")
    L.append("")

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
          "Where each formula ends up: **the view** (it works row by row, including formulas that use dashboard "
          "variables), **`<view>_summary`** (it adds up rows, so it's totalled at the view's level of detail), "
          "**other view** (it uses another business view; listed at the end of the file).", ""]
    kind_label = {"row": "the view", "variables": "the view", "measure": "`_summary`", "other-view": "other view"}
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
        L += ["These are defined in Incorta, which fills them in from the dashboard. The SQL references them by the "
              "same name and doesn't create them.", "",
              "| Variable | Values the formulas check | Used in |", "|---|---|---|"]
        for k, d in allvars.items():
            L.append(f"| `${k}` | " + ", ".join(f"`{x}`" for x in d["values"]) + " | " + ", ".join(f"`{x}`" for x in d["views"]) + " |")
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
          "| File | Reads from | From tables | Formulas in the view | In `_summary` |", "|---|---|---|---|---|"]
    for v in views:
        k = lambda kind: sum(1 for c in v["columns"] if c["kind"] == kind)
        L.append(f"| {v['name']}.sql | " + (", ".join(short(t) for t in v["tables"]) or "—")
                 + f" | {k('source')} | {k('row') + k('variables')} | {k('measure')} |")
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



# --------------------------------------------------------------------------- schema map (svg + html)
#
# schema-map.svg: a static picture shown at the top of schema-joins.md. It needs no extension to show in
#   Kiro's Markdown preview, on GitHub or in a browser.
# schema-map.html: the same picture in a browser page. Click or search a table to highlight what it reads
#   and joins, and see its columns, joins and formulas in a side panel. Self-contained: no internet needed.

MAP_INK, MAP_MUTED, MAP_LINE, MAP_SOFT = "#13233A", "#46566B", "#C9D3DE", "#EEF3F7"
MAP_BLUE, MAP_BLUE_BG, MAP_TEAL, MAP_TEAL_BG = "#1C4FC4", "#E6EDFC", "#0B6B62", "#DFF2EF"
MAP_ORANGE, MAP_VIOLET = "#AD3F08", "#6B27D9"
MAP_FONT = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
MAP_MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"


def _xml(s) -> str:
    return (str(s if s is not None else "").replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def physical_map(schema: dict, stype: str) -> dict:
    name, tables, joins = schema["name"], schema["tables"], schema["joins"]
    nodes, edges, by_id = [], [], {}

    def add(node):
        if node["id"] not in by_id:
            by_id[node["id"]] = node
            nodes.append(node)
        return by_id[node["id"]]

    def internal(ref):  # schema.table -> node id
        s, t = ref.split(".", 1)
        if s.lower() == name.lower():
            return add({"id": "t:" + t, "col": 1, "kind": "table", "label": t, "sub": "", "title": f"{name}.{t}",
                        "details": {"type": "table", "name": t, "columns": [], "reads": [], "steps": [], "warnings": []}})["id"]
        return add({"id": "x:" + ref.lower(), "col": 2, "kind": "external", "label": t, "sub": s, "title": ref,
                    "details": {"type": "external", "full": ref, "joins": []}})["id"]

    for tname, info in tables.items():
        a = info["analysis"] or {}
        steps = []
        for j in a.get("steps", []):
            tbl = j["table"] if j["table"] != "(subquery)" else "subquery on " + ", ".join(j["subquery_tables"])
            steps.append([j["scope"], j["join_type"], tbl + (" (CTE)" if j.get("is_cte") else ""), j["alias"] or "",
                          (j["condition_type"] + " " + j["condition"]).strip()])
        n_src, n_j = len(a.get("source_tables", [])), len(a.get("joins", []))
        add({"id": "t:" + tname, "col": 1, "kind": "table", "label": tname,
             "sub": f"{n_src} source{'s' if n_src != 1 else ''} · {n_j} join{'s' if n_j != 1 else ''}" if a else "no query",
             "title": f"{name}.{tname}",
             "details": {"type": "table", "name": tname, "file": f"{tname}.sql",
                         "columns": [[c["name"], databricks_type(c), c["function"] or ""] for c in info["table"]["columns"] if not c["reserved"]],
                         "reads": a.get("source_tables", []), "steps": steps, "unions": a.get("union_branches", 1),
                         "warnings": info["warnings"]}})
        for s in a.get("source_tables", []):
            key = s.lower()
            parts = s.split(".")
            src = add({"id": "s:" + key, "col": 0, "kind": "source", "label": parts[-1], "sub": ".".join(parts[:-1]),
                       "title": s, "details": {"type": "source", "full": s, "usedBy": []}})
            if tname not in src["details"]["usedBy"]:
                src["details"]["usedBy"].append(tname)
            edges.append({"from": src["id"], "to": "t:" + tname, "kind": "reads"})
    for j in joins:
        if not (j["child_table"] and j["parent_table"]):
            continue
        a, b = internal(j["child_table"]), internal(j["parent_table"])
        cond = " AND ".join(f"{c['child'].split('.', 1)[1] if c['child'].split('.')[0].lower() == name.lower() else c['child']} = "
                            f"{c['parent'].split('.', 1)[1] if c['parent'].split('.')[0].lower() == name.lower() else c['parent']}"
                            for c in j["conditions"])
        e = {"from": a, "to": b, "kind": "join", "label": cond, "type": j["type"], "filter": j["filter"] or ""}
        edges.append(e)
        for nid in (a, b):
            d = by_id[nid]["details"]
            d.setdefault("joins", []).append([by_id[a]["label"], by_id[b]["label"], cond, j["type"], j["filter"] or ""])
    for n in nodes:
        if n["kind"] == "source":
            n["shared"] = len(n["details"]["usedBy"]) > 1
    n_q = sum(len((i["analysis"] or {}).get("joins", [])) for i in tables.values())
    return {"schema": name, "kind": "physical", "stype": stype, "nodes": nodes, "edges": edges,
            "middle": "Incorta tables",
            "summary": f"{stype} schema · {len(tables)} tables · {len(joins)} join{'s' if len(joins) != 1 else ''} between tables · {n_q} inside queries"}


def business_map(schema: dict, root: Path) -> dict:
    name, views = schema["name"], schema["views"]
    nodes, edges, by_id = [], [], {}
    view_names = {v["name"].lower(): v["name"] for v in views}
    where = {"source": "from a table", "row": "formula in the view", "variables": "formula in the view",
             "measure": "in _summary", "other-view": "uses another view"}
    for v in views:
        n_src = sum(1 for c in v["columns"] if c["kind"] == "source")
        n_f = len(v["columns"]) - n_src
        cols = []
        for c in v["columns"]:
            expr = c["source"] if c["kind"] == "source" else (c.get("sql_fn") if c["kind"] == "measure" else c.get("sql_view"))
            cols.append([c["name"], where[c["kind"]], expr or "", c["label"] or ""])
        node = {"id": "v:" + v["name"], "col": 1, "kind": "view", "label": v["name"],
                "sub": f"{n_src} from tables · {n_f} formula{'s' if n_f != 1 else ''}", "title": f"{name}.{v['name']}",
                "details": {"type": "view", "name": v["name"], "file": f"{v['name']}.sql", "reads": v["tables"],
                            "columns": cols, "variables": sorted(v["var_values"]),
                            "summary": any(c["kind"] == "measure" for c in v["columns"])}}
        nodes.append(node)
        by_id[node["id"]] = node
    for v in views:
        for t in v["tables"]:
            key = t.lower()
            if "s:" + key not in by_id:
                parts = t.split(".")
                found = find_extracted(root, parts[0])
                by_id["s:" + key] = {"id": "s:" + key, "col": 0, "kind": "source", "label": parts[-1], "sub": parts[0],
                                     "title": t, "details": {"type": "source", "full": t, "usedBy": [],
                                                             "extracted": found}}
                nodes.append(by_id["s:" + key])
            by_id["s:" + key]["details"]["usedBy"].append(v["name"])
            edges.append({"from": "s:" + key, "to": "v:" + v["name"], "kind": "reads"})
        for c in v["columns"]:
            for o in c.get("other_views", []):
                target = view_names.get(o.lower())
                if target and target != v["name"]:
                    edges.append({"from": "v:" + v["name"], "to": "v:" + target, "kind": "uses", "label": c["name"]})
    for n in nodes:
        if n["kind"] == "source":
            n["shared"] = len(n["details"]["usedBy"]) > 1
    n_f = sum(1 for v in views for c in v["columns"] if c["kind"] != "source")
    return {"schema": name, "kind": "business", "stype": "business", "nodes": nodes, "edges": edges,
            "middle": "Business views",
            "summary": f"business schema · {len(views)} views · {n_f} formulas · reads {len({t for v in views for t in v['tables']})} tables"}


def layout_map(g: dict, top: int = 136) -> dict:
    NH, ROW, TOP, PAD = 48, 62, top, 28
    cols = {k: [n for n in g["nodes"] if n["col"] == k] for k in (0, 1, 2)}

    def neighbours(n, other):
        pos = {m["id"]: i / max(1, len(other) - 1) for i, m in enumerate(other)}
        ys = [pos[e["to"]] for e in g["edges"] if e["from"] == n["id"] and e["to"] in pos] + \
             [pos[e["from"]] for e in g["edges"] if e["to"] == n["id"] and e["from"] in pos]
        return sum(ys) / len(ys) if ys else 0.5

    # barycentre sweeps: sort each side by the average position of what it connects to, so lines stay short
    original = {n["id"]: i for i, n in enumerate(cols[1])}
    for _ in range(6):
        cols[0].sort(key=lambda n: (neighbours(n, cols[1]), n["label"].lower()))
        if cols[0]:
            cols[1].sort(key=lambda n: (neighbours(n, cols[0]), original[n["id"]]))
    cols[0].sort(key=lambda n: (neighbours(n, cols[1]), n["label"].lower()))
    cols[2].sort(key=lambda n: (neighbours(n, cols[1]), n["label"].lower()))

    def width(ns, minimum):
        return max([minimum] + [int(max(len(n["label"]) * 7.7, len(n["sub"]) * 6.5)) + 34 for n in ns])
    w = {0: width(cols[0], 150), 1: width(cols[1], 190), 2: width(cols[2], 150)}
    mid = {n["id"] for n in cols[1]}
    has_arcs = any(e["kind"] in ("join", "uses") and e["from"] in mid and e["to"] in mid for e in g["edges"])
    x = {}
    cur = PAD
    for k in (0, 1, 2):
        if not cols[k]:
            continue
        x[k] = cur
        cur += w[k] + (110 if has_arcs and k == 1 else 0) + 150
    width_total = max(cur - 150 + PAD, 560)
    n_max = max(len(c) for c in cols.values())
    inner = n_max * ROW - (ROW - NH)
    for k, ns in cols.items():
        if not ns:
            continue
        step = (inner + (ROW - NH)) / len(ns)
        for i, n in enumerate(ns):
            n["x"], n["y"], n["w"], n["h"] = x[k], TOP + i * step + (step - NH) / 2, w[k], NH
    return {"width": int(width_total), "height": int(TOP + inner + 40), "x": x, "w": w, "cols": cols, "top": TOP}


def map_svg(g: dict, interactive: bool = False) -> str:
    L = layout_map(g, top=76 if interactive else 136)
    by_id = {n["id"]: n for n in g["nodes"]}
    W, H = L["width"], L["height"]
    size = (f'width="100%" style="max-width:{int(W * 1.35)}px;min-width:{int(W * 0.8)}px;height:auto"' if interactive
            else f'width="{W}" height="{H}"')
    ly = 31 if interactive else 91  # legend row
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" {size} '
           f'font-family="{_xml(MAP_FONT)}" role="img" aria-labelledby="map-title map-desc"'
           + (' class="map"' if interactive else "") + ">",
           f'<title id="map-title">{_xml(g["schema"])}: schema map</title>',
           f'<desc id="map-desc">{_xml(g["summary"])}. Lines run from the tables each one reads to the {_xml(g["middle"].lower())}.</desc>',
           "<defs>"]
    for nm, col in (("gray", "#8794A6"), ("teal", MAP_TEAL), ("orange", MAP_ORANGE), ("violet", MAP_VIOLET), ("blue", MAP_BLUE)):
        out.append(f'<marker id="arrow-{nm}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
                   f'orient="auto-start-reverse"><path d="M1 1 L9 5 L1 9" fill="none" stroke="{col}" stroke-width="1.6" '
                   f'stroke-linecap="round" stroke-linejoin="round"/></marker>')
    out.append("</defs>")
    if not interactive:
        out.append(f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 1}" rx="14" fill="#FFFFFF" stroke="{MAP_LINE}"/>')
        out.append(f'<text x="28" y="40" font-size="19" font-weight="700" fill="{MAP_INK}">{_xml(g["schema"])}</text>')
        out.append(f'<text x="28" y="62" font-size="13" fill="{MAP_MUTED}">{_xml(g["summary"])}</text>')
    # column headings
    heads = {0: "Reads from", 1: g["middle"], 2: "Other schemas"}
    for k, xx in L["x"].items():
        out.append(f'<text x="{xx}" y="{L["top"] - 14}" font-size="12" font-weight="600" letter-spacing="0.4" '
                   f'fill="{MAP_MUTED}">{_xml(heads[k].upper())}</text>')
    # legend, top right
    legend = [("box", "#F6F8FA", MAP_LINE, "Databricks table"), ("box", MAP_TEAL_BG, MAP_TEAL, "Read by more than one"),
              ("box", MAP_BLUE_BG, MAP_BLUE, "Incorta view" if g["kind"] == "business" else "Incorta table")]
    if any(e["kind"] == "join" for e in g["edges"]):
        legend.append(("line", MAP_ORANGE, None, "Join between tables"))
    if any(n["kind"] == "external" for n in g["nodes"]):
        legend.append(("dash", "#FFFFFF", "#8794A6", "Other schema"))
    lx = 28
    for kind, fill, stroke, label in legend:
        if kind == "line":
            out.append(f'<line x1="{lx}" y1="{ly}" x2="{lx + 16}" y2="{ly}" stroke="{fill}" stroke-width="2"/>')
        else:
            dash = ' stroke-dasharray="3 2"' if kind == "dash" else ""
            out.append(f'<rect x="{lx}" y="{ly - 7}" width="16" height="14" rx="3" fill="{fill}" stroke="{stroke}"{dash}/>')
        out.append(f'<text x="{lx + 22}" y="{ly}" font-size="12" fill="{MAP_MUTED}" dominant-baseline="central">{_xml(label)}</text>')
        lx += 22 + int(len(label) * 6.6) + 22

    def edge_attrs(e):
        attrs = f'data-from="{_xml(e["from"])}" data-to="{_xml(e["to"])}" data-kind="{e["kind"]}"' if interactive else ""
        return attrs

    # where each line meets a box: spread along the edge, ordered by the box at the other end
    ports = {}
    for side in ("in", "out"):
        groups = {}
        for k, e in enumerate(g["edges"]):
            a, b = by_id.get(e["from"]), by_id.get(e["to"])
            if not a or not b or a["col"] == b["col"]:
                continue
            left, right = (a, b) if a["col"] < b["col"] else (b, a)
            mine, other = (right, left) if side == "in" else (left, right)
            groups.setdefault(mine["id"], []).append((other["y"], k))
        for nid, lst in groups.items():
            lst.sort()
            n = by_id[nid]
            span = n["h"] - 16
            for idx, (_, k) in enumerate(lst):
                ports[(k, side)] = n["y"] + 8 + (span * (idx + 0.5) / len(lst))

    # lines first, so boxes sit on top of them
    out.append('<g class="edges">')
    for k, e in enumerate(g["edges"]):
        a, b = by_id.get(e["from"]), by_id.get(e["to"])
        if not a or not b:
            continue
        if a["col"] == b["col"]:  # an arc on the right of the column
            xr = a["x"] + a["w"]
            ya, yb = a["y"] + a["h"] / 2, b["y"] + b["h"] / 2
            bulge = 34 + min(70, abs(ya - yb) * 0.22)
            d = f"M{xr + 2:.1f} {ya:.1f} C{xr + bulge:.1f} {ya:.1f} {xr + bulge:.1f} {yb:.1f} {xr + 4:.1f} {yb:.1f}"
        else:
            if a["col"] > b["col"]:
                a, b = b, a
            x1, y1 = a["x"] + a["w"], ports.get((k, "out"), a["y"] + a["h"] / 2)
            x2, y2 = b["x"], ports.get((k, "in"), b["y"] + b["h"] / 2)
            mx = (x1 + x2) / 2
            d = f"M{x1 + 2:.1f} {y1:.1f} C{mx:.1f} {y1:.1f} {mx:.1f} {y2:.1f} {x2 - 4:.1f} {y2:.1f}"
        if e["kind"] == "join":
            style = f'stroke="{MAP_ORANGE}" stroke-width="2" marker-end="url(#arrow-orange)"'
        elif e["kind"] == "uses":
            style = f'stroke="{MAP_VIOLET}" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#arrow-violet)"'
        elif by_id[e["from"]].get("shared"):
            style = f'stroke="{MAP_TEAL}" stroke-width="1.6" marker-end="url(#arrow-teal)"'
        else:
            style = 'stroke="#A9B4C2" stroke-width="1.3" marker-end="url(#arrow-gray)"'
        tip = f'<title>{_xml(by_id[e["from"]]["label"])} → {_xml(by_id[e["to"]]["label"])}' + \
              (f': {_xml(e.get("label"))}' if e.get("label") else "") + "</title>"
        out.append(f'<path d="{d}" fill="none" {style} {edge_attrs(e)}>{tip}</path>')
    out.append("</g>")

    out.append('<g class="nodes">')
    for n in g["nodes"]:
        if n["kind"] in ("table", "view"):
            fill, stroke, title_col, sub_col, dash = MAP_BLUE_BG, MAP_BLUE, "#0E2E7A", "#3A5BA8", ""
        elif n["kind"] == "external":
            fill, stroke, title_col, sub_col, dash = "#FFFFFF", "#8794A6", MAP_INK, MAP_MUTED, ' stroke-dasharray="4 3"'
        elif n.get("shared"):
            fill, stroke, title_col, sub_col, dash = MAP_TEAL_BG, MAP_TEAL, "#064A42", "#2F6F67", ""
        else:
            fill, stroke, title_col, sub_col, dash = "#F6F8FA", MAP_LINE, MAP_INK, MAP_MUTED, ""
        attrs = (f' class="node" data-id="{_xml(n["id"])}" tabindex="0" role="button" '
                 f'aria-label="{_xml(n["title"])}"') if interactive else ""
        cx = n["x"] + 16
        out.append(f'<g{attrs}><title>{_xml(n["title"])}</title>'
                   f'<rect x="{n["x"]:.1f}" y="{n["y"]:.1f}" width="{n["w"]}" height="{n["h"]}" rx="9" fill="{fill}" stroke="{stroke}" stroke-width="1.2"{dash}/>'
                   f'<text x="{cx:.1f}" y="{n["y"] + 20:.1f}" font-size="13.5" font-weight="600" fill="{title_col}">{_xml(n["label"])}</text>'
                   f'<text x="{cx:.1f}" y="{n["y"] + 37:.1f}" font-size="11.5" fill="{sub_col}">{_xml(n["sub"])}</text></g>')
    out.append("</g></svg>")
    return "\n".join(out) + "\n"


MAP_HTML_CSS = """
:root{--ink:#13233A;--muted:#46566B;--line:#C9D3DE;--soft:#EEF3F7;--blue:#1C4FC4;--teal:#0B6B62;--orange:#AD3F08;--violet:#6B27D9}
*{box-sizing:border-box}
body{margin:0;background:#E9EEF3;color:var(--ink);font-family:FONT;font-size:15px;line-height:1.5}
header{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;padding:14px 24px;background:var(--ink);color:#fff}
header h1{margin:0;font-size:18px;font-weight:600}
header .sum{color:#C9D3DE;font-size:13px}
header .grow{flex:1 1 auto}
#q{width:280px;max-width:100%;padding:8px 12px;border-radius:8px;border:1px solid #5B6B80;background:#1E3150;color:#fff;font:inherit;font-size:14px}
#q::placeholder{color:#AEBACA}
#q:focus-visible,button:focus-visible,.node:focus-visible{outline:3px solid #8FB4FF;outline-offset:2px}
button{font:inherit}
#clear{padding:7px 12px;border-radius:8px;border:1px solid #5B6B80;background:transparent;color:#fff;cursor:pointer}
main{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:20px;padding:20px 24px;align-items:start}
@media (max-width:1000px){main{grid-template-columns:1fr}}
.mapwrap{overflow:auto;border-radius:14px;background:#fff;box-shadow:0 8px 24px -18px rgba(19,35,58,.6)}
.mapwrap svg{display:block}
.node{cursor:pointer}
.node:hover rect{stroke-width:2.2}
svg.focus .node{opacity:.22}
svg.focus .node.on,svg.focus .node.sel{opacity:1}
svg.focus .node.sel rect{stroke-width:3}
svg.focus .edges path{opacity:.08}
svg.focus .edges path.on{opacity:1;stroke-width:2.6}
svg.search .node{opacity:.25}
svg.search .node.hit{opacity:1}
svg.search .node.hit rect{stroke:#D97706;stroke-width:3}
svg.search .edges path{opacity:.12}
aside{position:sticky;top:78px;max-height:calc(100vh - 98px);overflow:auto;background:#fff;border-radius:14px;padding:20px 22px;box-shadow:0 8px 24px -18px rgba(19,35,58,.6)}
aside h2{margin:0 0 2px;font-size:19px;font-weight:600;word-break:break-word}
aside h3{margin:20px 0 8px;font-size:13px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--muted)}
.badge{display:inline-block;margin:4px 0 2px;padding:1px 8px;border-radius:5px;font-size:13px;font-weight:600}
.b-table,.b-view{color:var(--blue);background:#E6EDFC}.b-source{color:#46566B;background:#E7ECF1}.b-shared{color:var(--teal);background:#DFF2EF}.b-external{color:#46566B;background:#fff;border:1px dashed #8794A6}
.muted{color:var(--muted)}
code,.mono{font-family:MONO;font-size:12.5px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{border:1px solid var(--line);background:#F6F8FA;border-radius:999px;padding:3px 10px;font-size:13px;cursor:pointer;color:var(--ink)}
.chip:hover{border-color:var(--blue)}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-weight:600;color:var(--muted);border-bottom:1px solid var(--line);padding:4px 6px}
td{border-bottom:1px solid #E6EBF0;padding:5px 6px;vertical-align:top;word-break:break-word}
pre{margin:4px 0 0;padding:8px 10px;background:var(--soft);border-radius:6px;white-space:pre-wrap;word-break:break-word;font-family:MONO;font-size:12px;line-height:1.45}
.warn{margin:0;padding-left:18px}.warn li{margin:2px 0}
.colrow{padding:8px 0;border-bottom:1px solid #E6EBF0}
.colrow .where{font-size:12px;color:var(--muted)}
.hint{font-size:13px;color:var(--muted)}
.where,.mono{word-break:break-all}
.scope{margin:12px 0 2px;font-size:13px;font-weight:600}
.srow{padding:6px 0;border-bottom:1px solid #E6EBF0;font-size:13px}
.jt{font-size:11.5px;font-weight:600;letter-spacing:.3px;color:var(--blue)}
.mapwrap{padding:12px}
"""

MAP_HTML_JS = r"""
const DATA = JSON.parse(document.getElementById('map-data').textContent);
const svg = document.querySelector('svg.map');
const panel = document.getElementById('panel');
const byId = Object.fromEntries(DATA.nodes.map(n => [n.id, n]));
const nodeEls = Object.fromEntries([...svg.querySelectorAll('.node')].map(g => [g.dataset.id, g]));
const edgeEls = [...svg.querySelectorAll('.edges path')];
let selected = null;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const chip = (id, label) => byId[id] ? h('button', { class: 'chip', type: 'button', onclick: () => select(id) }, label) : h('span', { class: 'chip' }, label);
const sid = full => 's:' + full.toLowerCase();
const table = (heads, rows) => h('table', {}, h('thead', {}, h('tr', {}, heads.map(x => h('th', {}, x)))),
  h('tbody', {}, rows.map(r => h('tr', {}, r.map((c, i) => h('td', {}, i === r.length - 1 && /=|ON |USING /.test(c) ? h('code', {}, c) : c))))));

function overview() {
  const mids = DATA.nodes.filter(n => n.col === 1);
  const shared = DATA.nodes.filter(n => n.shared);
  return [h('h2', {}, DATA.schema), h('div', { class: 'muted' }, DATA.summary),
    h('p', { class: 'hint' }, 'Click any box, or search above, to see what it reads, what reads it and how it joins. Press Esc to clear.'),
    h('h3', {}, DATA.middle), h('div', { class: 'chips' }, mids.map(n => chip(n.id, n.label))),
    shared.length ? [h('h3', {}, 'Read by more than one'), h('div', { class: 'chips' }, shared.map(n => chip(n.id, n.label)))] : null];
}

function details(n) {
  const d = n.details, out = [h('h2', {}, n.label)];
  const badge = { table: ['b-table', 'Incorta table'], view: ['b-view', 'Business view'], external: ['b-external', 'Table in another schema'],
    source: n.shared ? ['b-shared', 'Databricks table, read by more than one'] : ['b-source', 'Databricks table'] }[d.type];
  out.push(h('span', { class: 'badge ' + badge[0] }, badge[1]));
  if (d.file) out.push(h('div', { class: 'muted' }, 'SQL file: ', h('code', {}, d.file)));
  if (d.full) out.push(h('div', { class: 'mono muted' }, d.full));
  if (d.type === 'table') {
    out.push(h('h3', {}, 'Reads from'), d.reads.length ? h('div', { class: 'chips' }, d.reads.map(r => chip(sid(r), r.split('.').pop()))) : h('div', { class: 'muted' }, 'Nothing: no query in the export.'));
    if (d.unions > 1) out.push(h('div', { class: 'hint' }, `UNION ALL of ${d.unions} queries.`));
    if (d.joins && d.joins.length) out.push(h('h3', {}, 'Joins with other tables'), table(['Child', 'Parent', 'Type', 'Condition'], d.joins.map(j => [j[0], j[1], j[3], j[2]])));
    out.push(h('h3', {}, 'Steps in its query'));
    if (!d.steps.length) out.push(h('div', { class: 'muted' }, 'No joins.'));
    const steps = {};
    d.steps.forEach(s => (steps[s[0]] = steps[s[0]] || []).push(s));
    const shortName = t => t.replace(/[\w$]+\.[\w$]+\.([\w$]+)/g, '$1');
    for (const [scope, rows] of Object.entries(steps)) {
      out.push(h('div', { class: 'scope' }, scope === 'final select' ? 'Final SELECT' : 'CTE ' + scope));
      rows.forEach(s => out.push(h('div', { class: 'srow' }, h('span', { class: 'jt' }, s[1]), ' ',
        h('code', { title: s[2] }, shortName(s[2])), s[3] ? h('span', { class: 'muted' }, ' AS ' + s[3]) : null,
        s[4] ? h('pre', {}, s[4]) : null)));
    }
    out.push(h('h3', {}, `Columns (${d.columns.length})`), table(['Column', 'Type', 'Role'], d.columns));
    if (d.warnings.length) out.push(h('h3', {}, 'Worth checking'), h('ul', { class: 'warn' }, d.warnings.map(w => h('li', {}, w))));
  } else if (d.type === 'view') {
    out.push(h('h3', {}, 'Reads from'), h('div', { class: 'chips' }, d.reads.map(r => chip(sid(r), r.split('.').pop()))));
    if (d.variables.length) out.push(h('h3', {}, 'Incorta variables used'), h('div', { class: 'chips' }, d.variables.map(v => h('span', { class: 'chip mono' }, '$' + v))));
    const groups = {};
    d.columns.forEach(c => (groups[c[1]] = groups[c[1]] || []).push(c));
    for (const [where, cols] of Object.entries(groups)) {
      out.push(h('h3', {}, `${where[0].toUpperCase() + where.slice(1)} (${cols.length})`));
      cols.forEach(c => out.push(h('div', { class: 'colrow' }, h('code', {}, c[0]), c[3] ? h('span', { class: 'muted' }, '  ' + c[3]) : null,
        c[1] === 'from a table' ? h('div', { class: 'where mono' }, c[2]) : h('pre', {}, c[2]))));
    }
  } else if (d.type === 'source') {
    out.push(h('h3', {}, DATA.kind === 'business' ? 'Read by these views' : 'Read by these Incorta tables'),
      h('div', { class: 'chips' }, d.usedBy.map(t => chip((DATA.kind === 'business' ? 'v:' : 't:') + t, t))));
    if (DATA.kind === 'business') out.push(h('h3', {}, 'In this project'), h('div', { class: d.extracted ? '' : 'muted' },
      d.extracted ? ['Extracted at ', h('code', {}, d.extracted + '/')] : 'Its schema is not extracted here yet. Run /incorta-schema-extract on its export.'));
  } else if (d.type === 'external') {
    out.push(h('h3', {}, 'Joins'), table(['Child', 'Parent', 'Type', 'Condition'], (d.joins || []).map(j => [j[0], j[1], j[3], j[2]])),
      h('p', { class: 'hint' }, 'This table is in another schema, so none of these SQL files create it.'));
  }
  return out;
}

function show(kids) { panel.replaceChildren(...kids.flat().filter(Boolean)); panel.scrollTop = 0; }

function select(id) {
  selected = id;
  svg.classList.remove('search'); document.getElementById('q').value = '';
  Object.values(nodeEls).forEach(g => g.classList.remove('on', 'sel', 'hit'));
  edgeEls.forEach(p => p.classList.remove('on'));
  if (!id) { svg.classList.remove('focus'); show(overview()); return; }
  svg.classList.add('focus');
  nodeEls[id]?.classList.add('sel');
  edgeEls.forEach(p => {
    if (p.dataset.from === id || p.dataset.to === id) {
      p.classList.add('on');
      nodeEls[p.dataset.from]?.classList.add('on'); nodeEls[p.dataset.to]?.classList.add('on');
    }
  });
  show(details(byId[id]));
  nodeEls[id]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
}

function search(q) {
  q = q.trim().toLowerCase();
  svg.classList.remove('focus'); Object.values(nodeEls).forEach(g => g.classList.remove('on', 'sel', 'hit')); edgeEls.forEach(p => p.classList.remove('on'));
  if (!q) { svg.classList.remove('search'); show(overview()); return []; }
  const hits = DATA.nodes.filter(n => [n.label, n.title, ...((n.details.columns || []).map(c => c[0]))].some(s => String(s).toLowerCase().includes(q)));
  svg.classList.add('search');
  hits.forEach(n => nodeEls[n.id]?.classList.add('hit'));
  show([h('h2', {}, `${hits.length} match${hits.length === 1 ? '' : 'es'}`), h('p', { class: 'hint' }, 'Matches table names and column names. Press Enter to open the first one.'),
    h('div', { class: 'chips' }, hits.map(n => chip(n.id, n.label)))]);
  return hits;
}

Object.entries(nodeEls).forEach(([id, g]) => {
  g.addEventListener('click', ev => { ev.stopPropagation(); select(selected === id ? null : id); });
  g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(id); } });
});
svg.addEventListener('click', () => select(null));
const q = document.getElementById('q');
q.addEventListener('input', () => search(q.value));
q.addEventListener('keydown', ev => { if (ev.key === 'Enter') { const hits = search(q.value); if (hits[0]) select(hits[0].id); } });
document.getElementById('clear').addEventListener('click', () => select(null));
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') select(null); });
select(null);
"""


def map_html(g: dict) -> str:
    svg = map_svg(g, interactive=True)
    payload = {k: g[k] for k in ("schema", "kind", "stype", "summary", "middle")}
    payload["nodes"] = [{k: n.get(k) for k in ("id", "col", "kind", "label", "sub", "title", "shared", "details")} for n in g["nodes"]]
    data = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    css = MAP_HTML_CSS.replace("FONT", MAP_FONT).replace("MONO", MAP_MONO)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_xml(g["schema"])}: schema map</title>
<style>{css}</style>
</head>
<body>
<header>
<h1>{_xml(g["schema"])}</h1><span class="sum">{_xml(g["summary"])}</span><span class="grow"></span>
<label for="q" class="sum">Search</label><input id="q" type="search" placeholder="Table or column name" autocomplete="off">
<button id="clear" type="button">Show all</button>
</header>
<main>
<div class="mapwrap">
{svg}</div>
<aside id="panel" aria-live="polite"></aside>
</main>
<script type="application/json" id="map-data">{data}</script>
<script>{MAP_HTML_JS}</script>
</body>
</html>
"""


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
            g = business_map(s, args.root)
            (d / "schema-map.svg").write_text(map_svg(g), encoding="utf-8")
            (d / "schema-map.html").write_text(map_html(g), encoding="utf-8")
            out.append(business_summary_md(s, plan, target, args.root))
            continue
        for tname, info in s["tables"].items():
            (d / f"{tname}.sql").write_text(table_sql(s, tname, info, target, args.type), encoding="utf-8")
        (d / "schema-joins.md").write_text(schema_joins_md(s, args.type), encoding="utf-8")
        g = physical_map(s, args.type)
        (d / "schema-map.svg").write_text(map_svg(g), encoding="utf-8")
        (d / "schema-map.html").write_text(map_html(g), encoding="utf-8")
        out.append(summary_md(s, plan, args.type, target))
    print("\n".join(out))


if __name__ == "__main__":
    main()
