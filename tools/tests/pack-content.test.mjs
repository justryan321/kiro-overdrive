// The pack's own files: every skill is installed by both installers and listed in the app, the always-on
// brain stays small, the rules that keep raw meeting notes private are still there, and an Update brings
// new brain routines into an existing brain-index.md without touching anything else in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { entries, packages, pkgEntries } from './commands-matrix.mjs';
import { buildUpdateCommand } from '../../app/src/commands.js';
import { sandbox, read, write, existsSync, path, ROOT } from './helpers.mjs';

const pack = (...p) => path.join(ROOT, 'pack', ...p);
const sh = read(pack('install', 'install.sh'));
const ps = read(pack('install', 'install.ps1'));
const entryPaths = entries.flatMap(e => e.files ? e.files.map(f => f.path) : [e.path]);

test('every skill is listed in the app, and every skill a package includes is in both installers', () => {
  const skills = readdirSync(pack('skills'));
  for (const f of skills) assert.ok(entryPaths.some(p => p.endsWith('/' + f)), `no entry in entries.json installs ${f}`);
  // a skill in no package would be installed from Explore only, so the installers may skip it
  const inPackages = new Set(packages.flatMap(p => pkgEntries(p)).flatMap(e => e.files ? e.files.map(f => f.path) : [e.path]).map(p => p.split('/').pop()));
  for (const f of skills.filter(f => inPackages.has(f))) {
    assert.ok(sh.includes(`skills/${f}`), `install.sh doesn't install skills/${f}`);
    assert.ok(ps.includes(`skills\\${f}`), `install.ps1 doesn't install skills\\${f}`);
  }
});

test('Starter has the getting-started tools, Standup, Meeting Notes and Atlassian Setup are Explore-only, and Second Brain ships recall and share', () => {
  const starter = pkgEntries(packages.find(p => p.id === 'starter')).map(e => e.id);
  for (const id of ['overdrive-help', 'onboard', 'second-brain-kit']) assert.ok(starter.includes(id), id);
  const inAny = new Set(packages.flatMap(p => pkgEntries(p)).map(e => e.id));
  for (const id of ['standup', 'meeting-notes', 'atlassian-setup']) {
    assert.ok(entries.some(e => e.id === id), `${id} is no longer in Explore`);
    assert.ok(!inAny.has(id), `${id} is in a package`);
  }
  const brain = entries.find(e => e.id === 'second-brain-kit').files.map(f => f.path);
  for (const f of ['brain-recall.md', 'brain-share.md']) {
    assert.ok(brain.includes(`~/.kiro/steering/${f}`), f);
    assert.ok(existsSync(pack('second-brain', 'global', 'steering', f)), f);
  }
});

test('always-on brain files stay under 2 KB and keep only the template placeholders', () => {
  for (const f of [pack('second-brain', 'global', 'steering', 'brain-index.md'), pack('second-brain', 'project', 'steering', 'project-brain.md')]) {
    const text = read(f);
    assert.ok(Buffer.byteLength(text) < 2048, `${path.basename(f)} is ${Buffer.byteLength(text)} bytes`);
    // the setup check treats every <word> as a placeholder, so routine lines must not contain any
    const routines = text.split('## Brain routines')[1] || '';
    assert.doesNotMatch(routines, /<[a-z]/, `${path.basename(f)}: a routine line looks like a placeholder`);
  }
});

test('nothing reads original-meeting-notes/ except to say never to', () => {
  const files = [pack('skills', 'onboard.md'), pack('second-brain', 'global', 'steering', 'brain-recall.md'), pack('second-brain', 'global', 'steering', 'brain-share.md')];
  for (const f of files) {
    const lines = read(f).split('\n').filter(l => l.includes('original-meeting-notes'));
    assert.ok(lines.length, `${path.basename(f)} no longer says to skip original-meeting-notes/`);
    for (const l of lines) assert.match(l, /never read/i, `${path.basename(f)}: ${l.trim()}`);
  }
});

test('Second Brain Update adds #brain-recall and #brain-share to an existing brain-index.md, once, in order', () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === 'second-brain-kit');
    const template = e.files.find(f => f.path === '~/.kiro/steering/brain-index.md').content;
    // someone who installed before these routines existed, and has filled in their brain
    const old = template.replace(/- `#brain-recall`.*\n/, '').replace(/- `#brain-share`.*\n/, '').replace('<your role, e.g. BI / data consultant>', 'Analyst');
    const target = path.join(sb.home, '.kiro', 'steering', 'brain-index.md');
    write(target, old);
    const cmd = buildUpdateCommand(e, { os: 'mac', scope: 'project' }, entries);
    sb.paste('bash', cmd);
    sb.paste('bash', cmd);
    const now = read(target);
    assert.equal(now.match(/#brain-recall/g).length, 1);
    assert.equal(now.match(/#brain-share/g).length, 1);
    assert.ok(now.indexOf('#brain-prune') < now.indexOf('#brain-recall') && now.indexOf('#brain-recall') < now.indexOf('#brain-share'));
    assert.match(now, /Role: Analyst/, 'Update changed a line it should have kept');
    assert.ok(existsSync(path.join(sb.home, '.kiro', 'steering', 'brain-recall.md')));
    assert.ok(existsSync(path.join(sb.home, '.kiro', 'steering', 'brain-share.md')));
  } finally { sb.cleanup(); }
});

test('the Starter installer puts the new skills in the repo and the new routines in the global brain', () => {
  const sb = sandbox();
  try {
    const r = sb.run('bash', [pack('install', 'install.sh'), '--repo', sb.repo, '--package', 'starter', '--no-check']);
    assert.equal(r.code, 0, r.out);
    for (const f of ['overdrive-help.md', 'onboard.md']) assert.ok(existsSync(path.join(sb.repo, '.kiro', 'steering', f)), f);
    for (const f of ['brain-recall.md', 'brain-share.md']) assert.ok(existsSync(path.join(sb.home, '.kiro', 'steering', f)), f);
  } finally { sb.cleanup(); }
});
