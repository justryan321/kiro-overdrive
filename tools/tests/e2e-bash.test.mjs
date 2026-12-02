// End to end on macOS/Linux: run the real install commands and installer in throwaway repos,
// then check the setup check's verdicts, including after breaking things on purpose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, unlinkSync, mkdirSync, symlinkSync, readdirSync } from 'node:fs';
import { entries, packages, pkgEntries } from './commands-matrix.mjs';
import { buildCommand, buildPackageCommand, buildUpdateCommand, target, isKit } from '../../app/src/commands.js';
import { sandbox, parse, finishKiroSteps, read, write, existsSync, path, ROOT, has } from './helpers.mjs';

const mac = { os: 'mac', scope: 'project' };
const pkg = id => packages.find(p => p.id === id);
const shells = ['bash', ...(has('zsh') ? ['zsh'] : [])];  // people paste the Mac commands into zsh

function installPackage(sb, id, shell = 'bash') {
  const p = pkg(id);
  return sb.paste(shell, buildPackageCommand(p, pkgEntries(p), mac, { entries, packages }));
}
const check = (sb, ...args) => sb.run('bash', ['.kiro/scripts/overdrive-check.sh', ...args]);
const titleOf = id => entries.find(e => e.id === id).title;

for (const shell of shells) {
  for (const p of packages) {
    test(`${p.name} package command (${shell}): install verified, only Kiro steps pending, then complete`, () => {
      const sb = sandbox();
      try {
        const r = installPackage(sb, p.id, shell);
        const res = parse(r.out);
        assert.equal(r.code, 0, r.out);
        assert.deepEqual(res.of('FAIL'), [], r.out);
        assert.match(res.summary, /^Install verified: \d+ passed, 0 failed, \d+ pending/);
        const pendingTitles = new Set(res.of('PENDING').map(l => l.title));
        const allowed = new Set(['Guardian', 'Second Brain', 'Databricks Setup', 'Atlassian Setup', 'Metric Align', 'Ticket to Spec']);
        for (const t of pendingTitles) assert.ok(allowed.has(t), `unexpected PENDING for ${t}`);
        assert.ok(pendingTitles.has('Second Brain'));
        // every tool in the package was checked
        for (const e of pkgEntries(p)) assert.ok(res.lines.some(l => l.title === e.title), `${e.title} not checked`);
        finishKiroSteps(sb);
        const again = check(sb);
        assert.equal(again.code, 0, again.out);
        assert.match(parse(again.out).summary, /^Setup complete: all \d+ checks passed\.$/, again.out);
      } finally { sb.cleanup(); }
    });
  }
}

test('re-running a package command keeps files and still verifies', () => {
  const sb = sandbox();
  try {
    installPackage(sb, 'starter');
    finishKiroSteps(sb);
    const r = installPackage(sb, 'starter');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Kept \(already there\)/);
    assert.match(parse(r.out).summary, /^Setup complete/);
  } finally { sb.cleanup(); }
});

test('broken setups fail or go pending with the right message', () => {
  const sb = sandbox();
  try {
    installPackage(sb, 'intermediate');
    finishKiroSteps(sb);
    assert.match(parse(check(sb).out).summary, /^Setup complete/);
    const k = rel => path.join(sb.repo, rel);
    const cases = [
      ['missing steering file', () => unlinkSync(k('.kiro/steering/standup.md')), 'FAIL', /standup\.md is missing/],
      ['hook JSON broken', () => write(k('.kiro/hooks/sql-check-on-save.json'), '{ "version": "v1", "hooks": [ }'), 'FAIL', /isn't valid JSON|is not valid JSON/],
      ['unknown trigger', () => write(k('.kiro/hooks/sql-check-on-save.json'), read(k('.kiro/hooks/sql-check-on-save.json')).replace('PostFileSave', 'OnSaveTypo')), 'FAIL', /unexpected trigger: OnSaveTypo/],
      ['hook turned off', () => write(k('.kiro/hooks/docs-reminder-on-stop.json'), read(k('.kiro/hooks/docs-reminder-on-stop.json')).replace('"enabled": true', '"enabled": false')), 'PENDING', /1 hook\(s\) in docs-reminder-on-stop\.json turned off/],
      ['no front matter', () => write(k('.kiro/steering/handoff.md'), 'x'), null, null],
      ['BOM before front matter', () => write(k('.kiro/steering/sql-review.md'), '﻿' + read(k('.kiro/steering/sql-review.md'))), 'FAIL', /byte-order mark/],
      ['git hook removed', () => unlinkSync(k('.git/hooks/pre-commit')), 'FAIL', /git pre-commit secret scan not installed/],
      ['foreign git hook', () => { write(k('.git/hooks/pre-commit'), '#!/bin/sh\nexit 0\n'); chmodSync(k('.git/hooks/pre-commit'), 0o755); }, 'FAIL', /doesn't run Guardian's secret scan/],
      ['Atlassian v1 address', () => write(path.join(sb.home, '.kiro/settings/mcp.json'), '{"mcpServers":{"atlassian":{"url":"https://mcp.atlassian.com/v1/sse"}}}'), 'FAIL', /address that no longer works/],
      ['retired file present', () => write(k('.kiro/hooks/databricks-setup-nudge.json'), '{}'), 'FAIL', /old \.kiro\/hooks\/databricks-setup-nudge\.json is still there/],
      ['placeholders back', () => write(k('.kiro/steering/project-brain.md'), read(k('.kiro/steering/project-brain.md')) + '\n<project name>\n'), 'PENDING', /project-brain\.md still has 1 template placeholder/],
      ['hook python broken', () => write(k('.kiro/hooks/guardian-scan.json'), read(k('.kiro/hooks/guardian-scan.json')).replaceAll('python3 .kiro', 'nopython .kiro')), 'FAIL', /run "nopython", which isn't Python 3\.8\+/],
    ];
    for (const [name, breakIt, status, msg] of cases) {
      if (!status) continue;
      const snapshot = new Map();
      const watch = [k('.kiro/steering/standup.md'), k('.kiro/hooks/sql-check-on-save.json'), k('.kiro/hooks/docs-reminder-on-stop.json'), k('.kiro/steering/sql-review.md'),
        k('.git/hooks/pre-commit'), path.join(sb.home, '.kiro/settings/mcp.json'), k('.kiro/steering/project-brain.md'), k('.kiro/hooks/guardian-scan.json')];
      watch.forEach(f => snapshot.set(f, existsSync(f) ? read(f) : null));
      breakIt();
      const r = check(sb);
      const hit = parse(r.out).lines.find(l => l.status === status && msg.test(l.msg));
      assert.ok(hit, `${name}: expected ${status} ${msg}\n${r.out}`);
      assert.equal(r.code, status === 'FAIL' ? 1 : 0, `${name}: exit code`);
      assert.match(parse(r.out).summary, status === 'FAIL' ? /^Setup not complete/ : /^Install verified/, name);
      // put it back
      snapshot.forEach((text, f) => { if (text === null) { if (existsSync(f)) unlinkSync(f); } else { write(f, text); if (f.endsWith('pre-commit')) chmodSync(f, 0o755); } });
      if (name === 'retired file present') unlinkSync(k('.kiro/hooks/databricks-setup-nudge.json'));
      assert.match(parse(check(sb).out).summary, /^Setup complete/, `${name}: restore`);
    }
    // a steering file with its front matter removed
    write(k('.kiro/steering/handoff.md'), 'no front matter');
    const r = check(sb, '--expect', 'handoff');
    assert.ok(parse(r.out).of('FAIL').some(l => /no front matter with inclusion/.test(l.msg)), r.out);
  } finally { sb.cleanup(); }
});

test('installer: every package verifies, --dry-run writes nothing, --no-check skips', () => {
  for (const id of ['starter', 'intermediate', 'advanced', 'all']) {
    const sb = sandbox();
    try {
      const r = sb.run('bash', [path.join(ROOT, 'pack/install/install.sh'), '--repo', sb.repo, '--package', id]);
      assert.equal(r.code, 0, r.out);
      const res = parse(r.out);
      assert.deepEqual(res.of('FAIL'), [], r.out);
      assert.match(res.summary, /^Install verified/);
      if (id === 'all') assert.ok(res.lines.some(l => l.title === 'Response Style'));
      assert.ok(existsSync(path.join(sb.repo, '.kiro/scripts/overdrive-check.sh')));
      finishKiroSteps(sb);
      assert.match(parse(check(sb, '--package', id).out).summary, /^Setup complete/);
    } finally { sb.cleanup(); }
  }
  const sb = sandbox();
  try {
    const dry = sb.run('bash', [path.join(ROOT, 'pack/install/install.sh'), '--repo', sb.repo, '--package', 'starter', '--dry-run']);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /Setup check: would copy/);
    assert.ok(!existsSync(path.join(sb.repo, '.kiro')), 'dry run wrote files');
    const nc = sb.run('bash', [path.join(ROOT, 'pack/install/install.sh'), '--repo', sb.repo, '--package', 'starter', '--personal', '--no-check']);
    assert.equal(nc.code, 0, nc.out);
    assert.doesNotMatch(nc.out, /Kiro Overdrive setup check/);
    const personal = check(sb, '--package', 'starter', '--expect', 'response-style');
    assert.ok(parse(personal.out).lines.some(l => l.title === 'Response Style'), personal.out);
  } finally { sb.cleanup(); }
});

test('installer: a failing check makes the installer exit 1', () => {
  const sb = sandbox({ git: false });
  try {
    const r = sb.run('bash', [path.join(ROOT, 'pack/install/install.sh'), '--repo', sb.repo, '--package', 'starter']);
    assert.equal(r.code, 1, r.out);
    assert.ok(parse(r.out).of('FAIL').some(l => /isn't a git repo/.test(l.msg)), r.out);
  } finally { sb.cleanup(); }
});

test('each tool\'s own Install and Update commands check only that tool', () => {
  for (const e of entries) {
    for (const scope of isKit(e) ? ['project'] : ['project', 'global']) {
      const sb = sandbox();
      try {
        const o = { os: 'mac', scope };
        const cmd = isKit(e) ? buildCommand(e, {}, o, entries) : buildCommand(e, target(e, undefined, o), o, entries);
        const r = sb.paste('bash', cmd);
        const res = parse(r.out);
        assert.match(r.out, /Kiro Overdrive setup check: 1 tool\(s\)/, `${e.id} ${scope}\n${r.out}`);
        assert.ok(res.lines.every(l => l.title === e.title), `${e.id}: checked another tool\n${r.out}`);
        const fails = res.of('FAIL');
        if (e.id === 'meeting-notes') assert.ok(fails.some(l => /needs Second Brain/.test(l.msg)), r.out);
        else assert.deepEqual(fails, [], `${e.id} ${scope}\n${r.out}`);
        if (isKit(e)) {
          const u = sb.paste('bash', buildUpdateCommand(e, o, entries));
          assert.match(u.out, /Kiro Overdrive setup check: 1 tool\(s\)/, `${e.id} update`);
        }
      } finally { sb.cleanup(); }
    }
  }
});

test('without --expect it checks only what is installed', () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === 'standup');
    sb.paste('bash', buildCommand(e, target(e, undefined, mac), mac, entries));
    write(path.join(sb.repo, '.kiro/scripts/overdrive-check.sh'), read(path.join(ROOT, 'pack/scripts/overdrive-check.sh')));
    const r = check(sb);
    assert.match(r.out, /1 tool\(s\)/, r.out);
    assert.ok(parse(r.out).lines.every(l => l.title === titleOf('standup')));
    const empty = sandbox();
    try {
      write(path.join(empty.repo, 'x.sh'), read(path.join(ROOT, 'pack/scripts/overdrive-check.sh')));
      const n = empty.run('bash', ['x.sh']);
      assert.equal(n.code, 1);
      assert.match(n.out, /No Kiro Overdrive tools found/);
      assert.equal(empty.run('bash', ['x.sh', '--package', 'nope']).code, 2);
      assert.equal(empty.run('bash', ['x.sh', '--expect', 'nope']).code, 2);
    } finally { empty.cleanup(); }
  } finally { sb.cleanup(); }
});

test('without Python: hooks still get a basic check and Guardian says Python is missing', () => {
  const sb = sandbox();
  try {
    installPackage(sb, 'starter');
    // a PATH with the usual tools but no Python
    const bin = path.join(sb.dir, 'bin'); mkdirSync(bin);
    const need = ['bash', 'sh', 'git', 'grep', 'sed', 'awk', 'od', 'head', 'tr', 'basename', 'cat', 'printf', 'dirname', 'env', 'uname'];
    for (const c of need) {
      const dirs = (process.env.PATH || '').split(':');
      const found = dirs.map(d => path.join(d, c)).find(p => existsSync(p));
      if (found) symlinkSync(found, path.join(bin, c));
    }
    assert.ok(!readdirSync(bin).some(f => /^python/.test(f)));
    const r = check(sb, '--package', 'starter', ...[]);
    const out = sb.run(path.join(bin, 'bash'), ['.kiro/scripts/overdrive-check.sh', '--package', 'starter'], { env: { ...sb.env, PATH: bin } });
    const res = parse(out.out);
    assert.equal(r.code, 0);
    assert.equal(out.code, 1, out.out);
    assert.ok(res.of('FAIL').some(l => /Python 3\.8\+ not found/.test(l.msg)), out.out);
    assert.ok(res.lines.some(l => l.status === 'PASS' && /brain-capture\.json hooks are valid and on/.test(l.msg)), out.out);
  } finally { sb.cleanup(); }
});
