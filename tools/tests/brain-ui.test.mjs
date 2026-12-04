// #brain-browse's page builder (pack/second-brain/global/scripts/brain-ui.py): finds every brain, flags what
// needs attention, escapes brain text, changes nothing, and is installed by both installers and by Update.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync, mkdirSync } from 'node:fs';
import { entries } from './commands-matrix.mjs';
import { buildUpdateCommand } from '../../app/src/commands.js';
import { sandbox, read, write, existsSync, path, ROOT, has } from './helpers.mjs';

const SCRIPT = path.join(ROOT, 'pack/second-brain/global/scripts/brain-ui.py');
const PACK = path.join(ROOT, 'pack');
const py = ['python3', 'python'].find(c => has(c)) || 'python3';
const kit = entries.find(e => e.id === 'second-brain-kit');
const template = name => kit.files.find(f => f.path.endsWith('/' + name)).content;
const fill = text => text.replace(/<[a-z][^<>\n]*>/g, 'filled in');

function tree(dir) {
  const out = {};
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) Object.assign(out, tree(p));
    else out[p] = read(p);
  }
  return out;
}

function run(sb, args = [], cwd = sb.repo) {
  const page = path.join(sb.dir, 'page', 'index.html');
  const r = sb.run(py, [SCRIPT, '--no-open', '--out', page, ...args], { cwd });
  return { ...r, page, html: existsSync(page) ? read(page) : '' };
}

/* A filled-in global brain with two topic files, three active projects and an archived one. */
function brains(sb) {
  const steer = path.join(sb.home, '.kiro/steering');
  const index = fill(template('brain-index.md'))
    .replace(/## Active projects[\s\S]*?\n\n/, '## Active projects\n| Project | Repo / folder | Status |\n|---|---|---|\n| Forecast | ~/code/forecast | active |\n| Ops | ~/code/ops | active |\n| Gone | ~/code/gone | active |\n\n')
    .replace(/## Topic files[\s\S]*?\n\n/, '## Topic files (load with #name)\n| When working on… | Load |\n|---|---|\n| SQL | #sql-conventions |\n\n') + '\n## Archived\n- Old site — `~/code/old-site`\n';
  write(path.join(steer, 'brain-index.md'), index);
  write(path.join(steer, 'sql-conventions.md'), '---\ninclusion: manual\n---\n\n# SQL\n- When joining facts, use `dim_date` (because fiscal weeks).\n');
  write(path.join(steer, 'brain-review.md'), template('brain-review.md'));
  const fc = path.join(sb.home, 'code/forecast/.kiro/steering');
  write(path.join(fc, 'project-brain.md'), fill(template('project-brain.md')).replace('# Project brain: filled in', '# Project brain: DC Forecast')
    .replace('## Rules', '## Rules\n- Never use <script>alert(1)</script> in titles & such.'));
  write(path.join(fc, 'decisions-log.md'), template('decisions-log.md') + `- ${new Date().toISOString().slice(0, 10)} | decision | keep weekly buckets | chat\n`);
  const ops = path.join(sb.home, 'code/ops/.kiro/steering');
  write(path.join(ops, 'project-brain.md'), template('project-brain.md').replace('| <area> | #<topic-file> |', '| rosters | #roster-rules |') + '- When X, do Y (because Z).\n'.repeat(80));
  write(path.join(ops, 'decisions-log.md'), template('decisions-log.md') + '- 2020-01-06 | gotcha | refresh fails on empty DCs | chat\n');
  write(path.join(sb.home, 'code/forecast/meeting-notes/original-meeting-notes/2026-01-01.md'), 'ORIGINAL-NOTES-MARKER\n');
}

test('finds the global brain, each project in the index, the open workspace and the archive, and flags what needs attention', () => {
  const sb = sandbox();
  try {
    brains(sb);
    write(path.join(sb.repo, '.kiro/steering/project-brain.md'), fill(template('project-brain.md')));
    const r = run(sb, ['--json']);
    assert.equal(r.code, 0, r.out);
    const { brains: found } = JSON.parse(r.out);
    const by = Object.fromEntries(found.map(b => [b.name, b]));
    assert.deepEqual(found.map(b => b.name).slice(0, 1), ['Global brain']);
    for (const n of ['DC Forecast', 'Gone', 'Old site']) assert.ok(by[n], `${n} not found`);
    assert.ok(found.some(b => b.where === '~/code/ops'), 'ops not found');
    const warns = b => b.problems.filter(p => p.level === 'warn').map(p => p.text).join('\n');
    const ops = found.find(b => b.where === '~/code/ops');
    assert.match(warns(ops), /placeholder.*#brain-setup/);
    assert.match(warns(ops), /project-brain\.md is \d\.\d KB.*#brain-prune/);
    assert.match(warns(ops), /lists #roster-rules, but roster-rules\.md doesn't exist/);
    assert.match(warns(ops), /2020-01-06: run #brain-review/);
    assert.equal(warns(by['DC Forecast']).includes('inbox'), false, 'a fresh inbox entry is not stale');
    assert.equal(by['DC Forecast'].inbox, 1);
    assert.equal(by.Gone.status, 'not found');
    assert.equal(by['Old site'].status, 'archived');
    assert.equal(warns(by['Old site']), '', 'a missing archived folder is not a warning');
    const ws = found.find(b => b.workspace);
    assert.equal(ws.status, 'not in your index');
    assert.deepEqual(by['Global brain'].files.map(f => path.basename(f.path)), ['brain-index.md', 'sql-conventions.md']);
  } finally { sb.cleanup(); }
});

test('the page escapes brain text, loads nothing from the network and never shows original meeting notes', () => {
  const sb = sandbox();
  try {
    brains(sb);
    const r = run(sb);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Needs attention \(\d+\):/);
    assert.ok(r.html.includes('&lt;script&gt;alert(1)&lt;/script&gt; in titles &amp; such'));
    assert.equal(r.html.match(/<script\b/g).length, 1, 'brain text must not add a <script> tag');
    assert.doesNotMatch(r.html, /\b(src|href)="https?:/, 'no network requests');
    assert.match(r.html, /Content-Security-Policy" content="default-src 'none'/);
    assert.equal(r.html.includes('ORIGINAL-NOTES-MARKER'), false);
    assert.ok(r.html.includes(`data-ref="${path.join(sb.home, 'code/forecast/.kiro/steering/project-brain.md')}:`), 'lines carry their file:line');
  } finally { sb.cleanup(); }
});

test('changes nothing: the page is the only file it writes', () => {
  const sb = sandbox();
  try {
    brains(sb);
    const before = tree(sb.dir);
    const r = run(sb);
    assert.equal(r.code, 0, r.out);
    const after = tree(sb.dir);
    assert.deepEqual(Object.keys(after).filter(p => !(p in before)), [r.page]);
    for (const [p, text] of Object.entries(before)) assert.equal(after[p], text, `${p} changed`);
  } finally { sb.cleanup(); }
});

test('Overdrive’s own files never show as brain files, so only my own extra notes are "not in the index"', () => {
  const sb = sandbox();
  try {
    brains(sb);
    // every steering file and skill in the pack, installed in both places
    const packMd = [path.join(PACK, 'steering'), path.join(PACK, 'skills'), path.join(PACK, 'second-brain/global/steering'), path.join(PACK, 'second-brain/project/steering')]
      .flatMap(d => readdirSync(d).filter(f => f.endsWith('.md')).map(f => path.join(d, f)));
    for (const f of packMd) {
      for (const dir of [path.join(sb.home, '.kiro/steering'), path.join(sb.repo, '.kiro/steering')]) {
        const t = path.join(dir, path.basename(f));
        if (!existsSync(t)) write(t, read(f));
      }
    }
    write(path.join(sb.home, '.kiro/steering/my-notes.md'), '---\ninclusion: manual\n---\n# Mine\n');
    const r = run(sb, ['--json']);
    assert.equal(r.code, 0, r.out);
    const unlisted = JSON.parse(r.out).brains.flatMap(b => b.files).filter(f => f.role === 'unlisted').map(f => path.basename(f.path));
    assert.deepEqual(unlisted, ['my-notes.md'], 'add new pack files to OVERDRIVE_FILES in brain-ui.py');
  } finally { sb.cleanup(); }
});

test('with no global brain or projects it still writes a page that says what to install', () => {
  const sb = sandbox();
  try {
    mkdirSync(path.join(sb.home, '.kiro'), { recursive: true });
    const r = run(sb);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /no global brain at ~\/\.kiro\/steering\/brain-index\.md/);
    assert.ok(r.html.includes('Your brains'));
  } finally { sb.cleanup(); }
});

test('both installers put brain-ui.py in ~/.kiro/scripts and #brain-browse in the global brain', () => {
  const sh = read(path.join(PACK, 'install/install.sh'));
  const ps = read(path.join(PACK, 'install/install.ps1'));
  assert.match(sh, /copy_pack "\$GLOBAL_KIRO\/scripts" \$\(files_in second-brain\/global\/scripts '\*\.py'\)/);
  assert.ok(ps.includes("Get-Files 'second-brain\\global\\scripts' '*.py') -Dest (Join-Path $GlobalKiro 'scripts')"));
  const sb = sandbox();
  try {
    const r = sb.run('bash', [path.join(PACK, 'install/install.sh'), '--repo', sb.repo, '--package', 'starter', '--no-check']);
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(path.join(sb.home, '.kiro/scripts/brain-ui.py')));
    assert.ok(existsSync(path.join(sb.home, '.kiro/steering/brain-browse.md')));
    const run2 = sb.run(py, [path.join(sb.home, '.kiro/scripts/brain-ui.py'), '--no-open']);
    assert.equal(run2.code, 0, run2.out);
    assert.ok(existsSync(path.join(sb.home, '.kiro/brain-ui/index.html')));
  } finally { sb.cleanup(); }
});

test('Second Brain Update adds #brain-browse, its script and its edit rule to an existing brain, once', () => {
  const sb = sandbox();
  try {
    const t = template('brain-index.md');
    const browse = t.match(/^- `#brain-browse`.*\n/m)[0], except = t.match(/^- Except: .*\n/m)[0];
    const old = t.replace(browse, '').replace(except, '').replace('<your role, e.g. BI / data consultant>', 'Analyst');
    const target = path.join(sb.home, '.kiro/steering/brain-index.md');
    write(target, old);
    const cmd = buildUpdateCommand(kit, { os: 'mac', scope: 'project' }, entries);
    sb.paste('bash', cmd);
    sb.paste('bash', cmd);
    const now = read(target);
    assert.equal(now.split(browse).length - 1, 1);
    assert.equal(now.split(except).length - 1, 1);
    assert.ok(now.indexOf('#brain-share`:') < now.indexOf('#brain-browse`:'));
    assert.ok(now.indexOf('outside `#brain-review` or `#brain-prune`.') < now.indexOf('- Except:'));
    assert.match(now, /Role: Analyst/);
    assert.ok(existsSync(path.join(sb.home, '.kiro/scripts/brain-ui.py')));
    assert.equal(read(path.join(sb.home, '.kiro/scripts/brain-ui.py')), read(SCRIPT));
  } finally { sb.cleanup(); }
});
