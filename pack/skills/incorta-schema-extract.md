---
inclusion: manual
---

# /incorta-schema-extract

Turn an Incorta schema export into SQL files plus a `schema-joins.md` and a schema map, saved in this project under `Incorta/Schema/<staging|fact|business>/<schema name>/`.

Every run also writes `schema-map.svg`, a picture of what each table or view reads and how they join, shown at the top of `schema-joins.md`, and `schema-map.html`, the same map in a browser page: click or search a table to highlight its sources and joins and see its columns, query steps and formulas. Both work offline.

There are two kinds of export, and the script tells them apart:
- **Physical schema** (staging or fact): tables built by SQL. Each table gets a `<table>.sql` with `CREATE OR REPLACE TABLE ... AS` Incorta's query.
- **Business schema**: business views, with no tables or SQL of their own. Each view picks columns from tables in physical schemas and adds Incorta formulas. The folder gets:
  - `package/`: the Incorta package (`tenant.xml` + `schemas/<id>_schema.xml`), laid out one XML element per line so it can be edited. `/incorta-schema-package` zips it back into a package Incorta can import.
  - `original/`: the files exactly as exported. Never edit these. They're the "before" for listing changes, and what a rollback zip is made from.
  - `<view>.sql` for each view, rebuilt from `package/`, with every Incorta formula translated to Spark SQL:
    - `<view>`: a view with the columns from tables and every formula that works row by row. Formulas that use dashboard variables reference them by their Incorta name (`$pv_channel`); the variables are defined in Incorta, so the SQL doesn't create them.
    - `<view>_summary`: a view, only if formulas add up rows (`sum(...)` etc.), totalled at the view's own level of detail.
  - a `.gitignore` that keeps zips in `dist/` out of the repo.

The work is done by `~/.kiro/scripts/incorta_schema_extract.py`, which Kiro Overdrive installs with this command and which uses only the Python standard library. Run it from the project root:

- Mac/Linux: `python3 ~/.kiro/scripts/incorta_schema_extract.py <action> ...`
- Windows: `python "$HOME\.kiro\scripts\incorta_schema_extract.py" <action> ...` (if `python` isn't found, use `py -3` instead)

Always put the extract path in double quotes. Below, `SCRIPT` stands for the right one of these.

Follow these steps in order. Wait for the user's answer wherever a step says to ask. Reading files and running `inspect` and `plan` need no confirmation.

## 1. Ask where the extract is

Ask: "Where is the Incorta extract folder?" It can be a folder or a .zip, with an absolute path or a path relative to this project. An extract holds `tenant.xml` and `schemas/<id>_schema.xml` + `schemas/<id>_loader.xml`.

## 2. Read the extract

Run `SCRIPT inspect "<path>"`.

- If it fails with "Not found" or "No Incorta schema files found", say what was wrong and ask for the path again.
- Otherwise tell the user what you found. The result's `kind` says which export it is:
  - `physical`: the schema name, the number of tables and their names, and how many joins are defined between tables.
  - `business`: the schema name, its views, the physical schemas they read from, and how many formula columns there are.

## 3. Ask the schema type

- `physical`: ask "Is `<schema name>` a staging or fact schema?" You can say which one the name suggests, but wait for the answer.
- `business`: say it's a business schema export, so it goes in `business`, and ask the user to confirm.

If the extract holds several schemas, ask once for all of them, or once per schema if the user wants them in different folders. The script refuses `--type business` for a physical schema and `staging`/`fact` for a business one; if that happens, explain and ask again.

## 4. Check for files that would be overwritten

Run `SCRIPT plan "<path>" --type <type>`. The result lists `folder`, `will_create`, `will_overwrite` and `left_untouched`.

- `will_overwrite` is empty: go straight to step 5, and say the folder is new (or that only new files are added).
- `will_overwrite` has files: list them, say they will be replaced, and ask the user to confirm. Stop if they say no.
- `left_untouched` has files: mention them. They stay as they are.
- Business schemas also have `unimported_edits`. If it's empty, carry on. If it lists changes, `package/` has edits that were never imported into Incorta, and this export would replace them. List the changes and give the choice: **package them first** (stop here and suggest `/incorta-schema-package`), or **discard them** (only then add `--replace-edits` in step 5). Never pick for the user.

## 5. Write the files

Run `SCRIPT write "<path>" --type <type>`. Add `--target <catalog.schema>` only if the user asked for the tables to be created somewhere other than the Incorta schema name.

## 6. Summarize

Show the summary the write step printed: the folder, the files created and overwritten, the table or view list, the joins, and the "Worth checking" notes. For a business schema, also say which views got a `_summary`, which Incorta variables the SQL references, and whether the physical schemas it reads are extracted in this project yet, and that edits go in `package/schemas/<id>_schema.xml` and `/incorta-schema-package` zips them for import. Then add one line pointing to `schema-joins.md`, and one saying `schema-map.html` opens in a browser for the interactive map. Don't run any SQL in Databricks unless the user asks.

## If something is missing

- **Script missing:** say `/incorta-schema-extract` needs its script, and that installing Incorta Schema Extract again from Kiro Overdrive adds it. Then stop.
- **Python missing:** say it needs Python 3.8 or later (python.org/downloads). Offer to do the steps by hand instead, reading the XML directly and producing the same files:
  - **Tables:** in `*_schema.xml`, each `<table>` and its `<column name type function>`, in file order. Skip columns marked `<reserved>true</reserved>`. Ignore the `merge_*` attributes, which are Incorta's guesses and are sometimes wrong.
  - **SQL:** in `*_loader.xml`, `<dataset table="<schema>.<table>">` → `<property name="query">`. Unescape `&lt;` `&gt;` `&amp;`.
  - **`<table>.sql`:** a comment header (source connection, tables read, number of joins, columns), then `CREATE OR REPLACE TABLE <schema>.<table> AS SELECT CAST(src.col AS <type>) AS col, ... FROM ( <query> ) AS src;`. Use the cast wrapper only when the query returns every Incorta column; otherwise use the query as is. A table with no query gets `CREATE TABLE IF NOT EXISTS` with its columns.
  - **Types:** string/text→STRING, date→DATE, timestamp→TIMESTAMP, double→DOUBLE, long→BIGINT, integer→INT, decimal→DECIMAL(p,s), boolean→BOOLEAN.
  - **`schema-joins.md`:** (1) joins between tables: elements in `*_schema.xml` whose tag contains "join" (not the `<joins>` wrapper), with child table, parent table, condition columns, type and filter; (2) tables from other schemas in those joins; (3) every FROM and JOIN in each table's query, grouped by CTE, with alias and ON condition; (4) Databricks tables used by more than one Incorta table.
  - **Business schemas** (`<businessViews>` in the schema file, no loader): copy `tenant.xml` and the schema file into `original/` exactly as they are, and into `package/` with a line break and indent between XML elements (never inside attribute values). Then each `<businessView>` → `<view>.sql`: `CREATE OR REPLACE VIEW <schema>.<view> AS SELECT t1.<col> AS <name>, ... FROM <physical schema>.<table> AS t1`, from each column's `source`. Translate `formula` columns: `case(c1, v1, ..., else)` → `CASE WHEN c1 THEN v1 ... ELSE else END`, `and(...)`/`or(...)` → `AND`/`OR`, `concat` → `CONCAT`, `"text"` → `'text'`. Formulas with `$pv_...` go in the view too, keeping `$pv_...` exactly as written (Incorta defines the variables). Formulas with `sum(...)` and other aggregates go in a `<view>_summary` view: `SELECT <dimensions>, SUM(<measures>), <formula> FROM <schema>.<view> GROUP BY <dimensions>`. `schema-joins.md` lists the tables each view reads, the joins needed when a view reads more than one table, the physical schemas behind it, each formula's kind, and the dashboard variables.
  - Skip `schema-map.svg` and `schema-map.html` when doing it by hand; say the script draws them.
  - Check the target folder and warn about overwrites as in step 4 before writing.
