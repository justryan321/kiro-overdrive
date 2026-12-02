// Generate the setup check scripts from the checks in app/public/data/entries.json:
//   pack/scripts/overdrive-check.sh    (macOS/Linux, bash 3.2+)
//   pack/scripts/overdrive-check.ps1   (Windows PowerShell 5.1+)
// The installers copy these into <repo>/.kiro/scripts/ and run them; the app builds the same code
// into its install commands. Run by npm run sync; npm run sync:check fails if they're out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildShScript, buildPsScript, validateChecks } from '../app/src/checks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));

export function buildChecks({ check = false, entries = read('app/public/data/entries.json'), packages = read('app/public/data/packages.json') } = {}) {
  const problems = entries.flatMap(e => validateChecks(e, entries));
  const outputs = {
    'pack/scripts/overdrive-check.sh': buildShScript(entries, packages),
    'pack/scripts/overdrive-check.ps1': buildPsScript(entries, packages),
  };
  const changed = [];
  for (const [rel, text] of Object.entries(outputs)) {
    const file = path.join(ROOT, rel);
    let old = null; try { old = readFileSync(file, 'utf8'); } catch { /* new file */ }
    if (old === text) continue;
    changed.push(rel);
    if (!check) writeFileSync(file, text, 'utf8');
  }
  return { problems, changed };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const { problems, changed } = buildChecks({ check });
  for (const p of problems) console.log('checks: ' + p);
  for (const c of changed) console.log((check ? 'out of date: ' : 'updated: ') + c);
  if (!changed.length) console.log('Setup check scripts already match entries.json.');
  process.exit(problems.length || (check && changed.length) ? 1 : 0);
}
