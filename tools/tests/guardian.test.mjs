// Guardian's selftest and SessionStart marker (used by the setup check), and that its existing jobs still work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sandbox, read, write, existsSync, path, ROOT, has } from './helpers.mjs';

const G = path.join(ROOT, 'pack/scripts/guardian.py');
const py = ['python3', 'python'].find(c => has(c)) || 'python3';

test('selftest passes', () => {
  const sb = sandbox();
  try {
    const r = sb.run(py, [G, 'selftest']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Guardian selftest: passed\./);
  } finally { sb.cleanup(); }
});

test('session writes its marker inside .git (never committed), from any subfolder', () => {
  const sb = sandbox();
  try {
    write(path.join(sb.repo, 'sub/x.txt'), 'x');
    const r = sb.run(py, [G, 'session'], { cwd: path.join(sb.repo, 'sub') });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(path.join(sb.repo, '.git/kiro-overdrive-session')));
    assert.equal(sb.run('git', ['status', '--porcelain']).out.includes('kiro-overdrive-session'), false);
  } finally { sb.cleanup(); }
});

test('session outside a git repo is silent and writes nothing', () => {
  const sb = sandbox({ git: false });
  try {
    const r = sb.run(py, [G, 'session']);
    assert.equal(r.code, 0);
    assert.equal(r.out.trim(), '');
  } finally { sb.cleanup(); }
});

test('pre still blocks, and the commit hook still stops a staged secret', () => {
  const sb = sandbox();
  try {
    assert.equal(sb.run(py, [G, 'pre'], { input: '{"command":"rm -rf /"}' }).code, 2);
    assert.equal(sb.run(py, [G, 'pre'], { input: '{"command":"git status"}' }).code, 0);
    write(path.join(sb.repo, '.kiro/scripts/guardian.py'), read(G));
    assert.match(sb.run(py, ['.kiro/scripts/guardian.py', 'install-git-hook']).out, /pre-commit hook installed/);
    write(path.join(sb.repo, 'config.py'), 'api = "' + 'sk-' + 'Qx7v'.repeat(10) + '"\n');
    sb.run('git', ['add', 'config.py']);
    const c = sb.run('git', ['commit', '-qm', 'test']);
    assert.notEqual(c.code, 0, c.out);
    assert.match(c.out, /Guardian blocked this commit/);
  } finally { sb.cleanup(); }
});
