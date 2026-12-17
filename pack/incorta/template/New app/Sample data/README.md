# Sample data

`Run Clone.html` has no connection to Incorta. Each Incorta table the app's SQL reads needs a CSV here.

| File name | Use |
| --- | --- |
| `Schema.Table.csv` | Real rows exported from Incorta. Used whenever it exists. Git ignores it, so it stays on your computer. |
| `Schema.Table.made-up.csv` | Invented rows, used when there is no real export. Shared through Git. |

Spell the schema and table exactly as in the SQL. Write dates as `2026-12-31`.

For made-up files:

- Include every column the SQL uses from that table. Check joins, filters and date logic, so the rows actually match each other.
- About 100 to 400 rows, running up to today, and past today for forecasts. Leave a cell empty for a missing value.
- Invent the values. Never copy real figures, and never draw business conclusions from them.
