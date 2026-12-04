---
inclusion: manual
name: explain-this
description: "#explain-this [simple] [file]: explains the selected code, a file or a pasted snippet in plain language: what it does, step by step, and what its output means. Never edits."
---

# #explain-this

Run this when I type `#explain-this`. Explain, don't change: never edit, run or rewrite anything in this routine.

## 1. What to explain
In this order: a file or `#File` I named after the command → code I pasted after it → the code I have selected → the file open in the editor. If none of these is clear, ask which in one line.

- `#explain-this simple`: no jargon at all. Explain every technical word in passing, as if to someone who has never written SQL or Python.
- Long input (over about 300 lines): give the overview from step 2 first, then ask which part to go through in detail.

## 2. Start with the big picture
Two or three lines: what it's for, what goes in, what comes out, and where it's used if you can see that (who calls the function, which job runs the file, which dashboard reads the table).

## 3. Walk through it
**SQL**
- **Grain:** what one output row is ("one row per store per week"). State it for the final result and for each CTE or subquery.
- **Steps:** each CTE or block in order, one or two plain sentences each, with the line range (`lines 12–30`).
- **Joins:** what each join adds, and whether it could duplicate rows (one-to-many) or drop rows (inner join to a table that may be missing matches).
- **Filters and dates:** which rows are kept, the date range, and whether the end date is included.
- **Numbers:** what each measure means in business terms, and its unit.

**Python, PySpark and notebooks**
- **Inputs → steps → outputs**, in order, with line numbers.
- **Side effects:** anything that writes, overwrites or deletes data or files, calls a network service, or reads secrets or environment variables. Say these clearly, even when they look harmless.
- For notebooks, go cell by cell, and note cells that depend on one that ran earlier.

**Config, YAML, JSON and anything else**
What it controls, the settings that matter, and what changes if you change them.

## 4. Point out, don't fix
- If you notice something that might be wrong (a fan-out join, a NULL that drops rows, a date bound off by one), mention it in one line under **Worth checking**, and point to `#sql-review` for SQL. Don't rewrite it.
- Use this repo's own terms: if the project brain or `meeting-notes/knowledge.md` defines a metric or table name used here, use that definition and say where it came from.

## 5. Finish
- A **Glossary** of up to five terms from the explanation that I might look up (for example "anti-join", "window function", "broadcast join"), one line each.
- Offer one next step, and do it only if I say yes: walk through one example row end to end; explain a specific part in more detail; or, if the Databricks MCP server is connected and this is a SELECT, run it with `LIMIT 5` (shown first) so I can see real rows. Never run anything that writes.
