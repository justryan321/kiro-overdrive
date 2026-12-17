// Local copies of the Incorta tables an app queries, read from "Sample data":
//   Schema.Table.csv           exported from Incorta
//   Schema.Table.made-up.csv   invented rows, used when there is no export
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') field += text[i++];
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const [header, ...body] = rows;
  const names = header.map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  return body
    .filter((r) => r.length > 1 || r[0])
    .map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] ?? "").trim()])));
}

const blank = (v) => (v === "" || v === undefined || /^null$/i.test(v) ? null : v);

const inferType = (values) => {
  const seen = values.filter((v) => v !== null);
  if (seen.length && seen.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))) return "date";
  if (seen.length && seen.every((v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v))) return "timestamp";
  if (seen.length && seen.every((v) => /^-?\d+(\.\d+)?$/.test(v))) return "float8";
  if (seen.length && seen.every((v) => /^(true|false)$/i.test(v))) return "boolean";
  return "text";
};


const NAME = /^(.+?)\.(.+?)(\.made-up)?\.csv$/i;

/** Which file backs each table. A real export wins over a made-up one. */
export function tablesIn(samples) {
  const tables = new Map();
  for (const file of samples.keys()) {
    const m = file.match(NAME);
    if (!m) continue;
    const key = `${m[1]}.${m[2]}`;
    if (tables.has(key) && m[3]) continue;
    tables.set(key, { schema: m[1], table: m[2], file, madeUp: Boolean(m[3]) });
  }
  return tables;
}

const quote = (name) => `"${name.replace(/"/g, '""')}"`;

export async function loadSampleData(db, samples) {
  for (const { schema, table, file } of tablesIn(samples).values()) {
    const rows = parseCsv(samples.get(file));
    if (!rows.length) throw new Error(`Sample data/${file} has no rows.`);
    const names = Object.keys(rows[0]);
    const data = rows.map((r) => Object.fromEntries(names.map((n) => [n, blank(r[n])])));
    const spec = names.map((n) => `${quote(n)} ${inferType(data.map((r) => r[n]))}`).join(", ");
    const target = `${quote(schema)}.${quote(table)}`;
    await db.exec(`CREATE SCHEMA IF NOT EXISTS ${quote(schema)}; CREATE TABLE ${target} (${spec})`);
    await db.query(`INSERT INTO ${target} SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(${spec})`, [JSON.stringify(data)]);
  }
}
