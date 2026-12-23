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
  assert.deepEqual(e.files.map(f => f.path), ['~/.kiro/steering/incorta-schema-extract.md', '~/.kiro/steering/incorta-schema-package.md', '~/.kiro/scripts/incorta_schema_extract.py']);
  assert.ok(e.checks.some(c => c.type === 'tool' && c.name === 'python'));
  // the command calls the script where the kit installs it
  assert.match(e.files[0].content, /~\/\.kiro\/scripts\/incorta_schema_extract\.py/);
  assert.match(e.files[0].content, /\$HOME\\\.kiro\\scripts\\incorta_schema_extract\.py/);
  // the packager uses the same script, and leaves importing to the user
  assert.match(e.files[1].content, /^# \/incorta-schema-package$/m);
  assert.match(e.files[1].content, /~\/\.kiro\/scripts\/incorta_schema_extract\.py/);
  assert.match(e.files[1].content, /Never import it into Incorta/);
  assert.match(e.inclusion, /\/incorta-schema-package/);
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
    assert.deepEqual(readdirSync(out).sort(), ['.gitignore', 'Order_Measures.sql', 'Orders_With_Managers.sql', 'Region_Totals.sql', 'original', 'package', 'schema-joins.md', 'schema-map.html', 'schema-map.svg']);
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

/* Zip a business export the way Incorta does: one line per file, schemas/... before tenant.xml, no folder. */
function zipLikeIncorta(sb, from, zipPath) {
  const r = sb.run(py, ['-c', `
import sys, zipfile, re, pathlib
src, out = pathlib.Path(sys.argv[1]), sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for rel in ['schemas/9_schema.xml', 'tenant.xml']:
        z.writestr(rel, re.sub(r'>\\s*\\n\\s*<', '><', (src / rel).read_text()))
`, from, zipPath]);
  assert.equal(r.code, 0, r.out);
}
const unzip = (sb, zipPath) => JSON.parse(sb.run(py, ['-c', `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1]); print(json.dumps({n: z.read(n).decode() for n in z.namelist()}))`, zipPath]).out);

test('a business schema round trips: extract to package/, edit, check, and zip for import', { skip: !has(py) && 'needs Python 3' }, () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === ID);
    const r = sb.paste('bash', buildCommand(e, {}, { os: 'mac', scope: 'project' }, entries));
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(path.join(sb.home, '.kiro', 'steering', 'incorta-schema-package.md')));
    const script = path.join(sb.home, '.kiro', 'scripts', 'incorta_schema_extract.py');
    const run = (...a) => sb.run(py, [script, ...a]);
    const ok = (...a) => { const x = run(...a); assert.equal(x.code, 0, x.out); return x.out; };

    writeExport(path.join(sb.home, 'Downloads', 'schema export'));  // the physical schema, for column checks
    ok('write', path.join(sb.home, 'Downloads', 'schema export'), '--type', 'staging');
    writeBusinessExport(path.join(sb.home, 'Downloads', 'business export'));
    const exportZip = path.join(sb.home, 'Downloads', 'business_schema_demo_tenant_sales_business.zip');
    zipLikeIncorta(sb, path.join(sb.home, 'Downloads', 'business export'), exportZip);
    const exported = unzip(sb, exportZip);

    ok('write', exportZip, '--type', 'business');
    const out = path.join(sb.repo, 'Incorta', 'Schema', 'business', 'sales_business');
    // original/ is the export byte for byte; package/ is the same XML one element per line
    assert.equal(read(path.join(out, 'original', 'schemas', '9_schema.xml')), exported['schemas/9_schema.xml']);
    const pkgFile = path.join(out, 'package', 'schemas', '9_schema.xml');
    assert.match(read(pkgFile), /^ {4}<businessView name="Order_Measures" viewOrder="0">$/m);
    assert.match(read(pkgFile), /formula="case\(&#xa;&#x9;and\(/, 'line-break codes in formulas are kept');
    assert.match(read(path.join(out, '.gitignore')), /^dist\/$/m);

    // unedited: no errors, no changes, and the zip holds exactly the exported files in the same order
    const clean = JSON.parse(ok('check', 'sales_business'));
    assert.deepEqual(clean.errors, []);
    assert.deepEqual(clean.changes, []);
    assert.deepEqual(clean.variables, ['pv_view']);
    assert.match(clean.warnings.join('\n'), /Order_Measures\.target: `sales_staging\.stg_orders` has no column `target`/);
    assert.deepEqual(JSON.parse(ok('packages')).map(p => [p.schema, p.changes.length]), [['sales_business', 0]]);
    ok('package', 'sales_business', '--dest', 'downloads');
    const today = new Date();
    const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const first = path.join(sb.home, 'Downloads', `sales_business_${stamp}.zip`);
    assert.deepEqual(unzip(sb, first), exported);
    assert.deepEqual(Object.keys(unzip(sb, first)), ['schemas/9_schema.xml', 'tenant.xml']);

    // a zip with that name is already there: ask, then replace or number
    const taken = run('package', 'sales_business', '--dest', 'downloads');
    assert.equal(taken.code, 3);
    assert.equal(JSON.parse(taken.out).exists, first);
    ok('package', 'sales_business', '--dest', 'downloads', '--if-exists', 'number');
    assert.ok(existsSync(path.join(sb.home, 'Downloads', `sales_business_${stamp} (2).zip`)));
    assert.equal(JSON.parse(ok('places', 'sales_business')).last, 'downloads');

    // edit: a new label, and a formula typed with real line breaks
    let xml = read(pkgFile).replace('label="Region" source', 'label="Sales Region" source')
      .replace('<businessView name="Region_Totals" viewOrder="2">', `<businessView name="Region_Totals" viewOrder="2">
      <column name="orders_x2" label="Orders x2" formula="sum(
	sales_business.Region_Totals.orders
) * 2" function="measure" type="null"/>`);
    write(pkgFile, xml);
    const edited = JSON.parse(ok('check', 'sales_business'));
    assert.deepEqual(edited.errors, []);
    assert.deepEqual(edited.changes, ['Order_Measures: `region` label `Region` → `Sales Region`',
      'Region_Totals: new column `orders_x2`, formula `sum( sales_business.Region_Totals.orders ) * 2`']);
    assert.match(edited.notes.join('\n'), /3 line break\(s\) or tab\(s\) typed inside formulas/);
    const summary = ok('package', 'sales_business', '--dest', 'project');
    assert.match(summary, /Import Business Schema/);
    assert.match(summary, /Sales Region/);
    const inProject = unzip(sb, path.join(out, 'dist', `sales_business_${stamp}.zip`))['schemas/9_schema.xml'];
    assert.match(inProject, /formula="sum\(&#xa;&#x9;sales_business\.Region_Totals\.orders&#xa;\) \* 2"/);
    assert.doesNotMatch(inProject, /\n/);
    assert.match(read(path.join(out, 'Region_Totals.sql')), /orders_x2/, 'the SQL is rebuilt from package/');

    // mistakes are caught and nothing is zipped
    write(pkgFile, xml.replace('label="Orders x2" formula="sum(', 'label="Orders x2" formula="sum((')
      .replace('<column name="manager"', '<column name="order_date" label="Again" source="sales_staging.stg_orders.order_date" function="dimension" type="null"/>\n<column name="manager"'));
    const broken = run('package', 'sales_business', '--dest', 'desktop');
    assert.equal(broken.code, 2);
    const errs = JSON.parse(broken.out).errors.join('\n');
    assert.match(errs, /Region_Totals\.orders_x2: formula has 1 `\(` never closed/);
    assert.match(errs, /Orders_With_Managers: two columns are named `order_date`/);
    assert.ok(!existsSync(path.join(sb.home, 'Desktop')) || readdirSync(path.join(sb.home, 'Desktop')).length === 0);
    write(pkgFile, '<schema><broken></schema>');
    assert.match(JSON.parse(run('check', 'sales_business').out).errors[0], /schemas\/9_schema\.xml line 1, column \d+: not valid XML/);
    write(pkgFile, xml);

    // a new export would wipe edits that were never imported, so it asks first
    const plan = JSON.parse(ok('plan', exportZip, '--type', 'business'))[0];
    assert.equal(plan.unimported_edits.length, 2);
    const blocked = run('write', exportZip, '--type', 'business');
    assert.notEqual(blocked.code, 0);
    assert.match(blocked.out, /edits that aren't in this export, so nothing was written/);
    assert.match(read(pkgFile), /Sales Region/);
    // ...but not once Incorta has them: a re-export of the imported zip (new exportTime) is fine
    const reexport = path.join(sb.home, 'Downloads', 'reexport');
    const files = unzip(sb, path.join(out, 'dist', `sales_business_${stamp}.zip`));
    for (const [rel, text] of Object.entries(files)) write(path.join(reexport, rel), rel === 'tenant.xml' ? text.replace('<tenant ', '<tenant exportTime="later" ') : text);
    assert.deepEqual(JSON.parse(ok('plan', reexport, '--type', 'business'))[0].unimported_edits, []);
    ok('write', exportZip, '--type', 'business', '--replace-edits');
    assert.doesNotMatch(read(pkgFile), /Sales Region/);

    // rolling back: the files exactly as exported
    ok('package', 'sales_business', '--dest', 'project', '--from', 'original');
    assert.deepEqual(unzip(sb, path.join(out, 'dist', 'sales_business_original.zip')), exported);
  } finally { sb.cleanup(); }
});
