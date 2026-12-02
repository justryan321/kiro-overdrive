// Shared helpers for the setup-check tests: throwaway repos with their own HOME, and runners.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const has = cmd => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

/* A fresh git repo and HOME. Returns { dir, repo, home, env, run, cleanup }. */
export function sandbox({ git = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ko-test-'));
  const repo = path.join(dir, 'repo'), home = path.join(dir, 'home');
  mkdirSync(repo); mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1' };
  if (git) {
    spawnSync('git', ['init', '-q'], { cwd: repo, env });
    spawnSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: repo, env });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: repo, env });
  }
  const run = (cmd, args, opts = {}) => {
    const r = spawnSync(cmd, args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  // Run a pasted command: fed on stdin like a terminal paste (long commands exceed the argv size limit).
  const paste = (shell, text) => run(shell, ['-s'], { input: text });
  return { dir, repo, home, env, run, paste, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/* Parse the check output into { lines: [{status, title, msg}], summary }. */
export function parse(out) {
  const lines = out.split('\n').map(l => l.match(/^ {2}(PASS|FAIL|PENDING|INFO) +([^:]+): (.*)$/)).filter(Boolean)
    .map(m => ({ status: m[1], title: m[2], msg: m[3].replace(/ -> .*$/, '') }));
  const summary = (out.match(/^(Setup complete.*|Install verified.*|Setup not complete.*)$/m) || [])[1] || '';
  return { lines, summary, of: st => lines.filter(l => l.status === st) };
}

export const read = p => readFileSync(p, 'utf8');
export const write = (p, text) => { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); };
export { existsSync, path };

/* Do every Kiro-side step the check leaves PENDING, the way Kiro would leave them on disk. */
export function finishKiroSteps(sb) {
  const gitDir = path.join(sb.repo, '.git');
  if (existsSync(gitDir)) writeFileSync(path.join(gitDir, 'kiro-overdrive-session'), 'seen\n');
  for (const f of [path.join(sb.home, '.kiro/steering/brain-index.md'), path.join(sb.repo, '.kiro/steering/project-brain.md')]) {
    if (existsSync(f)) writeFileSync(f, read(f).replace(/<[a-z][^<>\n]*>/g, 'filled in'));
  }
  write(path.join(sb.home, '.kiro/settings/mcp.json'), JSON.stringify({ mcpServers: { atlassian: { url: 'https://mcp.atlassian.com/v2/mcp' } } }, null, 2));
  write(path.join(sb.repo, '.kiro/settings/mcp.json'), JSON.stringify({ mcpServers: { databricks: { command: 'uv' } } }, null, 2));
  write(path.join(sb.home, '.databrickscfg'), '[DEFAULT]\nhost = https://example.invalid\n');
  write(path.join(sb.repo, '.kiro/metric-sources.md'), '# Metric sources\n');
}
