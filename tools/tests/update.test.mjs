// Update: brings an existing install up to date. Missing files are added, changed Overdrive files are replaced
// (old copy kept as .bak), unchanged ones are left, the brain files people fill in are never replaced, and a
// hook that was turned off stays off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './commands-matrix.mjs';
import { buildCommand, buildUpdateCommand, PROTECTED } from '../../app/src/commands.js';
import { sandbox, parse, read, write, existsSync, path } from './helpers.mjs';

const mac = { os: 'mac', scope: 'project' };
const entry = id => entries.find(x => x.id === id);
const fileOf = (e, name) => e.files.find(f => f.path.endsWith('/' + name)).content;

test('Update replaces a changed file, keeps a .bak, and says when nothing changed', () => {
  const sb = sandbox();
  try {
    const e = entry('incorta-schema-extract');
    assert.equal(sb.paste('bash', buildCommand(e, {}, mac, entries)).code, 0);
    const script = path.join(sb.home, '.kiro', 'scripts', 'incorta_schema_extract.py');
    write(script, '# an older version\n');
    sb.run('rm', [path.join(sb.home, '.kiro', 'steering', 'incorta-schema-extract.md')]);  // a file Update should add back

    const r = sb.paste('bash', buildUpdateCommand(e, mac, entries));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Updated: .*incorta_schema_extract\.py \(old copy kept as .*\.bak\)/);
    assert.match(r.out, /Added: .*incorta-schema-extract\.md/);
    assert.equal(read(script), fileOf(e, 'incorta_schema_extract.py'));
    assert.equal(read(script + '.bak'), '# an older version\n');
    assert.ok(!existsSync(script + '.new'), 'left a .new file behind');
    assert.deepEqual(parse(r.out).of('FAIL'), [], r.out);

    const again = sb.paste('bash', buildUpdateCommand(e, mac, entries));
    assert.match(again.out, /Already up to date: .*incorta_schema_extract\.py/);
    assert.match(again.out, /Already up to date: .*incorta-schema-extract\.md/);
    assert.doesNotMatch(again.out, /Updated:/);
  } finally { sb.cleanup(); }
});

test('Update never replaces the brain files, and a hook turned off stays off', () => {
  const sb = sandbox();
  try {
    const e = entry('second-brain-kit');
    assert.equal(sb.paste('bash', buildCommand(e, {}, mac, entries)).code, 0);
    const index = path.join(sb.home, '.kiro', 'steering', 'brain-index.md');
    const project = path.join(sb.repo, '.kiro', 'steering', 'project-brain.md');
    const log = path.join(sb.repo, '.kiro', 'steering', 'decisions-log.md');
    const routine = path.join(sb.home, '.kiro', 'steering', 'brain-recall.md');
    const hook = path.join(sb.repo, '.kiro', 'hooks', 'brain-capture.json');

    write(index, read(index).replace('<your role, e.g. BI / data consultant>', 'Analyst'));
    write(project, read(project) + '\nmy own note\n');
    write(log, read(log) + '- 2026-12-18 | decision | mine | chat\n');
    write(routine, 'an older routine\n');
    // an older hook that the person turned off
    write(hook, read(hook).replace('"enabled": true', '"enabled": false').replace(/"name": "[^"]*"/, '"name": "Old name"'));

    const r = sb.paste('bash', buildUpdateCommand(e, mac, entries));
    assert.equal(r.code, 0, r.out);
    for (const f of [index, project, log]) assert.match(r.out, new RegExp(`Kept \\(already there\\): .*${path.basename(f)}`));
    assert.match(read(index), /Analyst/);
    assert.match(read(project), /my own note/);
    assert.match(read(log), /\| mine \|/);

    assert.equal(read(routine), fileOf(e, 'brain-recall.md'));
    assert.equal(read(routine + '.bak'), 'an older routine\n');

    const now = JSON.parse(read(hook));
    assert.equal(now.hooks[0].enabled, false, 'Update turned a hook back on');
    assert.notEqual(now.hooks[0].name, 'Old name', 'the hook was not updated');
    assert.equal(read(hook), fileOf(e, 'brain-capture.json').replace('"enabled": true', '"enabled": false'));
    assert.ok(existsSync(hook + '.bak'));
  } finally { sb.cleanup(); }
});

test('the protected list matches the installers', () => {
  const sh = read(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'pack', 'install', 'install.sh'));
  const ps = read(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'pack', 'install', 'install.ps1'));
  const p = ps.match(/\$Protected = @\(([^)]+)\)/);
  assert.ok(p, '$Protected not found in install.ps1');
  assert.deepEqual(p[1].split(',').map(x => x.trim().replace(/'/g, '')).sort(), [...PROTECTED].sort());
  const m = sh.match(/is_protected\(\) \{ case "\$1" in ([^)]+)\)/);
  assert.ok(m, 'is_protected not found in install.sh');
  assert.deepEqual(m[1].split('|').sort(), [...PROTECTED].sort());
});
