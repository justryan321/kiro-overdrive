// The PowerShell side, run with pwsh where it's installed (skipped otherwise). Windows-only paths in the
// install commands can't run on Linux, so repos are installed with the Mac command and checked from PowerShell.
// Every Windows command and install.ps1 are also parsed for syntax errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { entries, packages, pkgEntries, allCommands } from './commands-matrix.mjs';
import { buildPackageCommand, buildCommand, target } from '../../app/src/commands.js';
import { buildCheckBlock } from '../../app/src/checks.js';
import { sandbox, parse, finishKiroSteps, read, write, path, ROOT, has } from './helpers.mjs';

const skip = has('pwsh') ? false : 'pwsh is not installed';
const mac = { os: 'mac', scope: 'project' };
const PS1 = path.join(ROOT, 'pack/scripts/overdrive-check.ps1');
const psCheck = (sb, ...args) => sb.run('pwsh', ['-NoProfile', '-NonInteractive', '-File', PS1, ...args]);
const shCheck = (sb, ...args) => sb.run('bash', [path.join(ROOT, 'pack/scripts/overdrive-check.sh'), ...args]);
const verdicts = out => parse(out).lines.map(l => `${l.status} ${l.title}: ${l.msg}`);

test('every Windows command and install.ps1 parse without errors', { skip }, () => {
  const sb = sandbox();
  try {
    const files = { 'install.ps1': read(path.join(ROOT, 'pack/install/install.ps1')), 'overdrive-check.ps1': read(PS1) };
    for (const [k, cmd] of Object.entries(allCommands())) if (k.endsWith(':win') || k.includes(':win:')) files[k.replace(/:/g, '_') + '.ps1'] = cmd;
    for (const [name, text] of Object.entries(files)) write(path.join(sb.dir, 'ps', name), text);
    const r = sb.run('pwsh', ['-NoProfile', '-NonInteractive', '-Command',
      `$bad = 0; Get-ChildItem '${path.join(sb.dir, 'ps')}' -Filter *.ps1 | ForEach-Object { $e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$null, [ref]$e); if ($e.Count) { $bad++; Write-Host "$($_.Name): $($e[0].Message) (line $($e[0].Extent.StartLineNumber))" } }; Write-Host "parsed, $bad with errors"`]);
    assert.match(r.out, /parsed, 0 with errors/, r.out);
  } finally { sb.cleanup(); }
});

for (const p of packages) {
  test(`${p.name}: PowerShell check gives the same verdicts as bash`, { skip }, () => {
    const sb = sandbox();
    try {
      sb.paste('bash', buildPackageCommand(p, pkgEntries(p), mac, { entries, packages }));
      for (const stage of ['installed', 'finished']) {
        if (stage === 'finished') finishKiroSteps(sb);
        const sh = shCheck(sb, '--package', p.id), ps = psCheck(sb, '-Package', p.id);
        assert.deepEqual(verdicts(ps.out), verdicts(sh.out), `${stage}\n--- pwsh\n${ps.out}\n--- bash\n${sh.out}`);
        assert.equal(ps.code, sh.code);
        assert.equal(parse(ps.out).summary.replace(/ then run: .*/, ''), parse(sh.out).summary.replace(/ then run: .*/, ''));
      }
      assert.match(parse(psCheck(sb).out).summary, /^Setup complete/);
    } finally { sb.cleanup(); }
  });
}

test('PowerShell: broken setups fail, and exit codes match', { skip }, () => {
  const sb = sandbox();
  try {
    const p = packages.find(x => x.id === 'intermediate');
    sb.paste('bash', buildPackageCommand(p, pkgEntries(p), mac, { entries, packages }));
    for (const id of ['standup', 'atlassian-setup']) {  // Explore-only, so their checks run too
      const a = entries.find(x => x.id === id);
      sb.paste('bash', buildCommand(a, target(a, undefined, mac), mac, entries));
    }
    finishKiroSteps(sb);
    const k = rel => path.join(sb.repo, rel);
    unlinkSync(k('.kiro/steering/standup.md'));
    write(k('.kiro/hooks/sql-check-on-save.json'), '{ "version": "v1", "hooks": [ }');
    write(k('.kiro/hooks/docs-reminder-on-stop.json'), read(k('.kiro/hooks/docs-reminder-on-stop.json')).replace('"enabled": true', '"enabled": false'));
    write(path.join(sb.home, '.kiro/settings/mcp.json'), '{"mcpServers":{"atlassian":{"url":"https://mcp.atlassian.com/v1/sse"}}}');
    write(k('.kiro/hooks/databricks-setup-nudge.json'), '{}');
    write(k('.kiro/steering/sql-review.md'), '﻿' + read(k('.kiro/steering/sql-review.md')));
    unlinkSync(k('.git/hooks/pre-commit'));
    const r = psCheck(sb);
    const res = parse(r.out);
    assert.equal(r.code, 1, r.out);
    const expect = [/standup\.md is missing/, /sql-check-on-save\.json isn't valid JSON/, /byte-order mark/, /address that no longer works/, /databricks-setup-nudge\.json is still there/, /pre-commit secret scan not installed/];
    for (const m of expect) assert.ok(res.of('FAIL').some(l => m.test(l.msg)), `${m}\n${r.out}`);
    assert.ok(res.of('PENDING').some(l => /docs-reminder-on-stop\.json turned off/.test(l.msg)), r.out);
    assert.equal(psCheck(sb, '-Package', 'nope').code, 1);
  } finally { sb.cleanup(); }
});

test('PowerShell: a single tool\'s inline check runs and leaves the shell open', { skip }, () => {
  const sb = sandbox();
  try {
    const e = entries.find(x => x.id === 'meeting-notes');
    sb.paste('bash', buildCommand(e, {}, mac, entries));
    write(path.join(sb.dir, 'inline.ps1'), buildCheckBlock([e], { os: 'win', scope: 'project' }, entries) + '\nWrite-Host "still open"\n');
    const r = sb.run('pwsh', ['-NoProfile', '-NonInteractive', '-File', path.join(sb.dir, 'inline.ps1')]);
    assert.match(r.out, /1 tool\(s\)/, r.out);
    assert.ok(parse(r.out).of('FAIL').some(l => /needs Second Brain/.test(l.msg)), r.out);
    assert.match(r.out, /still open/, 'the inline check must not exit the shell it was pasted into');
    const s = entries.find(x => x.id === 'standup');
    sb.paste('bash', buildCommand(s, target(s, undefined, { os: 'mac', scope: 'global' }), { os: 'mac', scope: 'global' }, entries));
    write(path.join(sb.dir, 'inline2.ps1'), buildCheckBlock([s], { os: 'win', scope: 'global' }, entries));
    const r2 = sb.run('pwsh', ['-NoProfile', '-NonInteractive', '-File', path.join(sb.dir, 'inline2.ps1')]);
    assert.ok(parse(r2.out).lines.some(l => l.status === 'PASS' && /~\/\.kiro\/steering\/standup\.md installed/.test(l.msg)), r2.out);
  } finally { sb.cleanup(); }
});
