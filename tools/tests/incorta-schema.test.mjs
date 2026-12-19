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
    assert.match(summary, /Created: 5 file/);
    const out = path.join(sb.repo, 'Incorta', 'Schema', 'staging', 'sales_staging');
    assert.deepEqual(readdirSync(out).sort(), ['schema-joins.md', 'schema-map.html', 'schema-map.svg', 'stg_orders.sql', 'stg_regions.sql']);

    // the schema map: a picture in schema-joins.md, and an interactive page
    const svg = read(path.join(out, 'schema-map.svg'));
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+" width="\d+" height="\d+"/);
    assert.equal((svg.match(/<path [^>]*stroke="#AD3F08" stroke-width="2"/g) || []).length, 2, 'one orange line per join between tables');
    assert.match(svg, />Dates<\/text>[\s\S]*?>shared_dims<\/text>/, 'the table in another schema is drawn');
    assert.match(svg, /stroke-dasharray="4 3"/, 'the table in another schema has a dashed border');
    assert.match(svg, />raw\.sales\.customers<\/title>/);
    const html = read(path.join(out, 'schema-map.html'));
    assert.match(html, /<svg [^>]*class="map"/);
    assert.match(html, /data-id="t:stg_orders" tabindex="0" role="button"/);
    assert.match(html, /data-from="s:raw\.sales\.orders" data-to="t:stg_orders" data-kind="reads"/);
    const data = JSON.parse(html.match(/<script type="application\/json" id="map-data">([\s\S]*?)<\/script>/)[1]);
    const ordersNode = data.nodes.find(n => n.id === 't:stg_orders');
    assert.deepEqual(ordersNode.details.reads, ['raw.sales.orders', 'raw.sales.customers']);
    assert.ok(ordersNode.details.steps.some(st => st[1] === 'LEFT JOIN' && /c\.active = 1/.test(st[4])));
    assert.ok(ordersNode.details.joins.some(j => j[1] === 'stg_regions'));
    assert.doesNotMatch(html, /<script src=|<link [^>]*href="http/, 'the page must work offline');

    const orders = read(path.join(out, 'stg_orders.sql'));
    assert.match(orders, /CREATE OR REPLACE TABLE sales_staging\.stg_orders AS/);
    assert.match(orders, /CAST\(src\.`amount` AS DECIMAL\(12,2\)\) AS `amount`/);
    assert.doesNotMatch(orders, /CAST\(src\.`reserved_incorta_extraction_timestamp`/);
    assert.match(orders, /WHERE o\.order_date >= '20250101'/, 'XML escapes were not undone');

    const joins = read(path.join(out, 'schema-joins.md'));
    assert.match(joins, /!\[Schema map\]\(schema-map\.svg\)/);
    assert.doesNotMatch(joins, /mermaid/);
    assert.match(joins, /`stg_orders\.region = stg_regions\.region`/);
    assert.match(joins, /`stg_orders\.order_date = shared_dims\.Dates\.date`/);
    assert.match(joins, /shared_dims\.Dates\.is_workday = true/);
    assert.match(joins, /## Tables from other schemas used in joins[\s\S]*`shared_dims\.Dates`/);
    assert.match(joins, /LEFT JOIN \| `raw\.sales\.customers` \| c \| `ON o\.customer_id = c\.id AND c\.active = 1`/);

    // a second run names every file it would replace and leaves other files alone
    write(path.join(out, 'notes.md'), 'mine\n');
    const again = JSON.parse(run('plan', exp, '--type', 'staging'))[0];
    assert.deepEqual(again.will_overwrite.sort(), ['schema-joins.md', 'schema-map.html', 'schema-map.svg', 'stg_orders.sql', 'stg_regions.sql']);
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

/* A business schema export in Incorta's layout: business views whose columns point at physical tables or are
   formulas, with dashboard variables, an aggregate, a view over two tables and a formula on another view. */
function writeBusinessExport(dir) {
  write(path.join(dir, 'tenant.xml'), `<?xml version="1.0" encoding="UTF-8"?><tenant name="demo_tenant"><data-package><schemas>
<schema-definition id="9" name="sales_business" type="1"><schema-data xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="schemas/9_schema.xml" parse="xml"/></schema-data></schema-definition>
</schemas></data-package></tenant>`);
  const T = 'sales_staging.stg_orders';
  write(path.join(dir, 'schemas', '9_schema.xml'), `<?xml version='1.0' encoding='UTF-8'?><schema name="sales_business"><tables/><businessViews>
<businessView name="Order_Measures" viewOrder="0">
<column name="order_date" label="Order Date" source="${T}.order_date" function="dimension" type="null"/>
<column name="region" label="Region" source="${T}.region" function="dimension" type="null"/>
<column name="amount" label="Amount" source="${T}.amount" function="measure" type="null"/>
<column name="target" label="Target" source="${T}.target" function="measure" type="null"/>
<column name="region_label" label="Region Label" formula="concat(${T}.region, &quot; region&quot;)" function="dimension" type="null"/>
<column name="big_order" label="Big Order" formula="case(&#xa;&#x9;and(${T}.amount &gt; 100, or(${T}.region = 'WEST', ${T}.region = 'EAST')), &#xa;&#x9;'Yes', 'No')" function="dimension" type="null"/>
<column name="shown_amount" label="Shown Amount" formula="case($pv_view = 'target', ${T}.target, ${T}.amount)" function="measure" type="null"/>
<column name="hit_rate" label="Hit Rate" formula="sum(sales_business.Order_Measures.amount) / sum(sales_business.Order_Measures.target)" function="measure" type="null"/>
</businessView>
<businessView name="Orders_With_Managers" viewOrder="1">
<column name="order_date" label="Order Date" source="${T}.order_date" function="dimension" type="null"/>
<column name="manager" label="Manager" source="sales_staging.stg_regions.manager" function="dimension" type="null"/>
<column name="region_label" label="Region Label" formula="sales_business.Order_Measures.region_label" function="dimension" type="null"/>
</businessView>
<businessView name="Region_Totals" viewOrder="2">
<column name="region" label="Region" source="sales_staging.stg_regions.region" function="dimension" type="null"/>
<column name="orders" label="Orders" source="sales_staging.stg_regions.orders" function="measure" type="null"/>
<column name="avg_orders" label="Average Orders" formula="avg(sales_business.Region_Totals.orders)" function="measure" type="null"/>
</businessView>
</businessViews></schema>`);
}

test('a business schema export becomes one view per business view, with formulas it can hold inside it', { skip: !has(py) && 'needs Python 3' }, () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === ID);
    const r = sb.paste('bash', buildCommand(e, {}, { os: 'mac', scope: 'project' }, entries));
    assert.equal(r.code, 0, r.out);
    const script = path.join(sb.home, '.kiro', 'scripts', 'incorta_schema_extract.py');
    const exp = path.join(sb.home, 'Downloads', 'business export');
    writeBusinessExport(exp);
    const run = (...a) => sb.run(py, [script, ...a]);

    const found = JSON.parse(run('inspect', exp).out)[0];
    assert.equal(found.kind, 'business');
    assert.deepEqual(found.views, ['Order_Measures', 'Orders_With_Managers', 'Region_Totals']);
    assert.deepEqual(found.physical_schemas, ['sales_staging']);

    // the type has to match the kind of export
    const wrong = run('plan', exp, '--type', 'staging');
    assert.notEqual(wrong.code, 0);
    assert.match(wrong.out, /business schema/);

    // a physical schema extracted earlier in the same project is linked from schema-joins.md
    writeExport(path.join(sb.home, 'Downloads', 'schema export'));
    assert.equal(run('write', path.join(sb.home, 'Downloads', 'schema export'), '--type', 'staging').code, 0);

    const w = run('write', exp, '--type', 'business');
    assert.equal(w.code, 0, w.out);
    assert.match(w.out, /Order_Measures\.sql/);
    const out = path.join(sb.repo, 'Incorta', 'Schema', 'business', 'sales_business');
    assert.deepEqual(readdirSync(out).sort(), ['Order_Measures.sql', 'Orders_With_Managers.sql', 'Region_Totals.sql', 'schema-joins.md', 'schema-map.html', 'schema-map.svg']);
    const bsvg = read(path.join(out, 'schema-map.svg'));
    assert.match(bsvg, />BUSINESS VIEWS<\/text>/);
    assert.match(bsvg, /stroke-dasharray="5 4"/, 'a formula that uses another view is a dashed line');
    const bdata = JSON.parse(read(path.join(out, 'schema-map.html')).match(/id="map-data">([\s\S]*?)<\/script>/)[1]);
    const omv = bdata.nodes.find(n => n.id === 'v:Order_Measures');
    assert.deepEqual(omv.details.variables, ['pv_view']);
    assert.ok(omv.details.columns.some(c => c[0] === 'hit_rate' && c[1] === 'in _summary'));
    assert.equal(bdata.nodes.find(n => n.id === 's:sales_staging.stg_orders').details.extracted, 'Incorta/Schema/staging/sales_staging');

    const om = read(path.join(out, 'Order_Measures.sql'));
    assert.match(om, /CREATE OR REPLACE VIEW sales_business\.Order_Measures AS/);
    assert.match(om, /t1\.amount AS amount/);
    assert.match(om, /FROM sales_staging\.stg_orders AS t1;/);
    assert.match(om, /CONCAT\(t1\.region, ' region'\) AS region_label/);
    assert.match(om, /WHEN \(t1\.amount > 100 AND \(t1\.region = 'WEST' OR t1\.region = 'EAST'\)\) THEN 'Yes'/);
    // a formula with a dashboard variable goes in the view, referencing the Incorta variable by name
    const view = om.slice(om.indexOf('CREATE OR REPLACE VIEW'), om.indexOf(';', om.indexOf('CREATE OR REPLACE VIEW')));
    assert.match(view, /^ +WHEN \$pv_view = 'target' THEN t1\.target$/m);
    assert.match(view, /END AS shown_amount\nFROM sales_staging\.stg_orders AS t1$/);
    assert.doesNotMatch(view, /hit_rate/);
    assert.doesNotMatch(om, /CREATE OR REPLACE FUNCTION|:pv_view/);
    assert.match(om, /Uses Incorta variables, referenced by name and defined in Incorta: \$pv_view \('target'\)/);
    // an aggregate goes in a _summary view, totalled by the view's dimensions
    assert.match(om, /^CREATE OR REPLACE VIEW sales_business\.Order_Measures_summary AS$/m);
    assert.match(om, /SUM\(amount\) \/ SUM\(target\) AS hit_rate/);
    assert.match(om, /SUM\(shown_amount\) AS shown_amount/);
    assert.match(om, /FROM sales_business\.Order_Measures\nGROUP BY order_date, region, region_label, big_order;/);
    // no dashboard variables: the aggregate is a plain view
    const rt = read(path.join(out, 'Region_Totals.sql'));
    assert.match(rt, /CREATE OR REPLACE VIEW sales_business\.Region_Totals_summary AS\nSELECT\n {2}region,\n {2}SUM\(orders\) AS orders,/);
    assert.match(rt, /AVG\(orders\) AS avg_orders\nFROM sales_business\.Region_Totals\nGROUP BY region;/);
    assert.doesNotMatch(rt, /CREATE OR REPLACE FUNCTION/);

    const two = read(path.join(out, 'Orders_With_Managers.sql'));
    assert.match(two, /LEFT JOIN sales_staging\.stg_regions AS t2\n {2}ON <fill in the join condition from Incorta>/);
    assert.match(two, /region_label: uses Order_Measures/);

    const joins = read(path.join(out, 'schema-joins.md'));
    assert.match(joins, /`Orders_With_Managers` \| `sales_staging\.stg_orders` \+ `sales_staging\.stg_regions`/);
    assert.match(joins, /`sales_staging`: extracted in this project at `Incorta\/Schema\/staging\/sales_staging\/`/);
    assert.match(joins, /`\$pv_view` \| `target`/);
    assert.match(joins, /`hit_rate` \| `_summary`/);
    assert.match(joins, /`shown_amount` \| the view/);
  } finally { sb.cleanup(); }
});
