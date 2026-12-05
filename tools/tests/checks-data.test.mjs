// The checks data is valid, and the generated scripts and app commands agree with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entries, packages, pkgEntries, allCommands } from './commands-matrix.mjs';
import { validateChecks, entryChecks, describeChecks, buildShScript, buildPsScript, packageIds } from '../../app/src/checks.js';
import { buildChecks } from '../build_checks.mjs';
import { ROOT, read, path } from './helpers.mjs';

test('every entry has a valid checks list', () => {
  for (const e of entries) {
    assert.ok(Array.isArray(e.checks), `${e.id} has no checks array`);
    assert.deepEqual(validateChecks(e, entries), [], e.id);
  }
});

test('every installed file and retired file is checked', () => {
  for (const e of entries) {
    const checks = entryChecks(e);
    const files = e.files ? e.files.map(f => f.path) : [e.path];
    for (const f of files) assert.ok(checks.some(c => c.type === 'file' && f.endsWith(c.path.replace(/^~\//, ''))), `${e.id}: ${f}`);
    for (const r of e.retiredFiles || []) assert.ok(checks.some(c => c.type === 'retired' && c.path === r.path), `${e.id}: retired ${r.path}`);
    assert.equal(describeChecks(e, entries).length, checks.length);
  }
});

test('generated scripts in pack/scripts are up to date', () => {
  assert.deepEqual(buildChecks({ check: true }), { problems: [], changed: [] });
});

test('packages map to the same entries as the app', () => {
  const ids = packageIds(packages);
  for (const p of packages) assert.deepEqual(ids[p.id], pkgEntries(p).map(e => e.id));
  const top = [...packages].sort((a, b) => (b.level || 0) - (a.level || 0))[0];
  assert.deepEqual(ids.all, ids[top.id]);
});

test('every app command ends with a setup check, and package commands carry the full script', () => {
  const sh = read(path.join(ROOT, 'pack/scripts/overdrive-check.sh'));
  const ps = read(path.join(ROOT, 'pack/scripts/overdrive-check.ps1'));
  assert.equal(sh, buildShScript(entries, packages));
  assert.equal(ps, buildPsScript(entries, packages));
  for (const [k, cmd] of Object.entries(allCommands())) {
    assert.match(cmd, /\n(: '|# )Setup check/, k);
    if (k.startsWith('package:') && k.endsWith(':mac')) assert.ok(cmd.includes('\n' + sh), k);
    if (k.startsWith('package:') && k.endsWith(':win')) assert.ok(cmd.includes('\n' + ps.replace(/^'@/gm, " '@")), k);
  }
});
