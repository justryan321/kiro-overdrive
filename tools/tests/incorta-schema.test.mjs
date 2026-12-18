// Incorta Schema Extract: the kit is hidden and in no package, installs its command and script to the home
// folder, and the installed script turns a made-up schema export into one SQL file per table plus
// schema-joins.md, reporting files it would overwrite before it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { entries, packages, pkgEntries } from './commands-matrix.mjs';
import { buildCommand } from '../../app/src/commands.js';
import { sandbox, parse, read, write, existsSync, has, path, ROOT } from './helpers.mjs';

const ID = 'incorta-schema-extract';
const py = has('python3') ? 'python3' : 'python';

/* A small export in Incorta's layout: two tables, one with a join in its query; a join between the
   tables (child/parent attributes) and one to another schema (from/to attributes, with a filter). */
function writeExport(dir) {
  write(path.join(dir, 'tenant.xml'), `<?xml version="1.0" encoding="UTF-8"?><tenant name="demo_tenant"><data-package><schemas>
<schema-definition id="7" name="sales_staging"><schema-data xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="schemas/7_schema.xml" parse="xml"/></schema-data>
<loader-data xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="schemas/7_loader.xml" parse="xml"/></loader-data></schema-definition>
</schemas></data-package></tenant>`);
  write(path.join(dir, 'schemas', '7_schema.xml'), `<?xml version='1.0' encoding='UTF-8'?><schema name="sales_staging"><tables>
<table name="stg_orders"><column name="order_date" type="date" function="dimension" index="1"/><column name="region" type="string" function="dimension" index="2"/><column name="amount" type="decimal" precision="12" scale="2" function="measure" index="3"/>
<column name="reserved_incorta_extraction_timestamp" type="timestamp" function="dimension" index="4"><extraAttributes><reserved>true</reserved></extraAttributes></column></table>
<table name="stg_regions"><column name="region" type="string" function="dimension" index="1"/><column name="manager" type="string" function="dimension" index="2"/></table>
</tables><joins>
<join name="orders_regions"><condition childColumn="sales_staging.stg_orders.region" parentColumn="sales_staging.stg_regions.region"/></join>
<join from="sales_staging.stg_orders.order_date" to="shared_dims.Dates.date" filter="shared_dims.Dates.is_workday = true"/>
</joins></schema>`);
  write(path.join(dir, 'schemas', '7_loader.xml'), `<?xml version='1.0' encoding='UTF-8'?><loader name="sales_staging"><datasets>
<dataset table="sales_staging.stg_orders" source="Warehouse" type="sql" subType="custom"><property name="incremental">false</property><property name="query">WITH o AS (
  SELECT o.order_date, c.region, o.amount
  FROM raw.sales.orders o
  LEFT JOIN raw.sales.customers c ON o.customer_id = c.id AND c.active = 1
  WHERE o.order_date &gt;= '20250101'
)
SELECT order_date, region, SUM(amount) AS amount FROM o GROUP BY 1, 2</property></dataset>
<dataset table="sales_staging.stg_regions" source="Warehouse" type="sql" subType="custom"><property name="incremental">false</property><property name="query">select region, manager from raw.sales.regions -- where active = 1</property></dataset>
</datasets></loader>`);
}

test('Incorta Schema Extract is hidden, in no package, and needs Python', () => {
  const e = entries.find(x => x.id === ID);
  assert.ok(e, 'no entry');
  assert.equal(e.hidden, true);
  for (const p of packages) assert.ok(!pkgEntries(p).some(x => x.id === ID), p.id);
  assert.deepEqual(e.files.map(f => f.path), ['~/.kiro/steering/incorta-schema-extract.md', '~/.kiro/scripts/incorta_schema_extract.py']);
  assert.ok(e.checks.some(c => c.type === 'tool' && c.name === 'python'));
  // the command calls the script where the kit installs it
  assert.match(e.files[0].content, /~\/\.kiro\/scripts\/incorta_schema_extract\.py/);
  assert.match(e.files[0].content, /\$HOME\\\.kiro\\scripts\\incorta_schema_extract\.py/);
});

test('the installed script writes one SQL file per table and schema-joins.md, and reports overwrites', { skip: !has(py) && 'needs Python 3' }, () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === ID);
    const o = { os: 'mac', scope: 'project' };
    const r = sb.paste('bash', buildCommand(e, {}, o, entries));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(parse(r.out).of('FAIL'), [], r.out);
    const script = path.join(sb.home, '.kiro', 'scripts', 'incorta_schema_extract.py');
    assert.equal(read(script), read(path.join(ROOT, 'pack', 'incorta-schema', 'incorta_schema_extract.py')));

    const exp = path.join(sb.home, 'Downloads', 'schema export');
    writeExport(exp);
    const run = (...a) => { const x = sb.run(py, [script, ...a]); assert.equal(x.code, 0, x.out); return x.out; };

    const found = JSON.parse(run('inspect', exp));
    assert.deepEqual(found[0].tables, ['stg_orders', 'stg_regions']);
    assert.equal(found[0].joins_between_tables, 2);

    const first = JSON.parse(run('plan', exp, '--type', 'staging'))[0];
    assert.equal(first.folder, 'Incorta/Schema/staging/sales_staging');
    assert.deepEqual(first.will_overwrite, []);

    const summary = run('write', exp, '--type', 'staging');
    assert.match(summary, /Created: 3 file/);
    const out = path.join(sb.repo, 'Incorta', 'Schema', 'staging', 'sales_staging');
    assert.deepEqual(readdirSync(out).sort(), ['schema-joins.md', 'stg_orders.sql', 'stg_regions.sql']);

    const orders = read(path.join(out, 'stg_orders.sql'));
    assert.match(orders, /CREATE OR REPLACE TABLE sales_staging\.stg_orders AS/);
    assert.match(orders, /CAST\(src\.`amount` AS DECIMAL\(12,2\)\) AS `amount`/);
    assert.doesNotMatch(orders, /CAST\(src\.`reserved_incorta_extraction_timestamp`/);
    assert.match(orders, /WHERE o\.order_date >= '20250101'/, 'XML escapes were not undone');

    const joins = read(path.join(out, 'schema-joins.md'));
    assert.match(joins, /`stg_orders\.region = stg_regions\.region`/);
    assert.match(joins, /`stg_orders\.order_date = shared_dims\.Dates\.date`/);
    assert.match(joins, /shared_dims\.Dates\.is_workday = true/);
    assert.match(joins, /## Tables from other schemas used in joins[\s\S]*`shared_dims\.Dates`/);
    assert.match(joins, /LEFT JOIN \| `raw\.sales\.customers` \| c \| `ON o\.customer_id = c\.id AND c\.active = 1`/);

    // a second run names every file it would replace and leaves other files alone
    write(path.join(out, 'notes.md'), 'mine\n');
    const again = JSON.parse(run('plan', exp, '--type', 'staging'))[0];
    assert.deepEqual(again.will_overwrite.sort(), ['schema-joins.md', 'stg_orders.sql', 'stg_regions.sql']);
    assert.deepEqual(again.left_untouched, ['notes.md']);
    run('write', exp, '--type', 'staging');
    assert.equal(read(path.join(out, 'notes.md')), 'mine\n');

    // a path that isn't an export fails clearly
    const bad = sb.run(py, [script, 'inspect', path.join(sb.home, 'nope')]);
    assert.notEqual(bad.code, 0);
    assert.match(bad.out, /Not found/);
    assert.ok(!existsSync(path.join(sb.repo, 'Incorta', 'Schema', 'fact')));
  } finally { sb.cleanup(); }
});
