---
inclusion: manual
---

# /incorta-schema-extract

Turn an Incorta schema export into one SQL file per table plus a `schema-joins.md`, saved in this project under `Incorta/Schema/<staging|fact|business>/<schema name>/`.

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
- Otherwise tell the user what you found: the schema name, the number of tables and their names, and how many joins are defined between tables.

## 3. Ask the schema type

Ask: "Is `<schema name>` a staging, fact or business schema?" You can say which one the name suggests, but wait for the answer. If the extract holds several schemas, ask once for all of them, or once per schema if the user wants them in different folders.

## 4. Check for files that would be overwritten

Run `SCRIPT plan "<path>" --type <type>`. The result lists `folder`, `will_create`, `will_overwrite` and `left_untouched`.

- `will_overwrite` is empty: go straight to step 5, and say the folder is new (or that only new files are added).
- `will_overwrite` has files: list them, say they will be replaced, and ask the user to confirm. Stop if they say no.
- `left_untouched` has files: mention them. They stay as they are.

## 5. Write the files

Run `SCRIPT write "<path>" --type <type>`. Add `--target <catalog.schema>` only if the user asked for the tables to be created somewhere other than the Incorta schema name.

## 6. Summarize

Show the summary the write step printed: the folder, the files created and overwritten, the table list (columns, source tables, joins in each query), the joins between tables, any tables from other schemas, and the "Worth checking" notes. Then add one line pointing to `schema-joins.md`. Don't run any SQL in Databricks unless the user asks.

## If something is missing

- **Script missing:** say `/incorta-schema-extract` needs its script, and that installing Incorta Schema Extract again from Kiro Overdrive adds it. Then stop.
- **Python missing:** say it needs Python 3.8 or later (python.org/downloads). Offer to do the steps by hand instead, reading the XML directly and producing the same files:
  - **Tables:** in `*_schema.xml`, each `<table>` and its `<column name type function>`, in file order. Skip columns marked `<reserved>true</reserved>`. Ignore the `merge_*` attributes, which are Incorta's guesses and are sometimes wrong.
  - **SQL:** in `*_loader.xml`, `<dataset table="<schema>.<table>">` → `<property name="query">`. Unescape `&lt;` `&gt;` `&amp;`.
  - **`<table>.sql`:** a comment header (source connection, tables read, number of joins, columns), then `CREATE OR REPLACE TABLE <schema>.<table> AS SELECT CAST(src.col AS <type>) AS col, ... FROM ( <query> ) AS src;`. Use the cast wrapper only when the query returns every Incorta column; otherwise use the query as is. A table with no query gets `CREATE TABLE IF NOT EXISTS` with its columns.
  - **Types:** string/text→STRING, date→DATE, timestamp→TIMESTAMP, double→DOUBLE, long→BIGINT, integer→INT, decimal→DECIMAL(p,s), boolean→BOOLEAN.
  - **`schema-joins.md`:** (1) joins between tables: elements in `*_schema.xml` whose tag contains "join" (not the `<joins>` wrapper), with child table, parent table, condition columns, type and filter; (2) tables from other schemas in those joins; (3) every FROM and JOIN in each table's query, grouped by CTE, with alias and ON condition; (4) Databricks tables used by more than one Incorta table.
  - Check the target folder and warn about overwrites as in step 4 before writing.
