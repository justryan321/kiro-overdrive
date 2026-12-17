// Copy file contents from pack/ into app/public/data/entries.json.
// The directory app embeds a copy of every steering, skill and hook file in
// entries.json. Edit the files under pack/, then run this script so the app
// shows the same text:
//   npm run sync          (from app/)  update entries.json
//   npm run sync:check    (from app/)  only report what's out of date
// Never changes anything under pack/.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChecks } from './build_checks.mjs';
import { buildIncorta } from './build_incorta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK = path.join(ROOT, 'pack');
const DATA = path.join(ROOT, 'app', 'public', 'data', 'entries.json');

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

// Map each file name to its path under pack/ (installer files and the Incorta template excluded).
function indexPack() {
  const found = new Map();
  for (const p of walk(PACK)) {
    const rel = path.relative(PACK, p).split(path.sep);
    const ext = path.extname(p);
    const base = path.basename(p);
    if (rel.includes('install') || rel[0] === 'incorta' || !['.md', '.json', '.py'].includes(ext) || base === 'README.md') continue;
    if (found.has(base)) console.log(`warning: two files named ${base}: ${found.get(base)} and ${p}`);
    found.set(base, p);
  }
  return found;
}

const checkOnly = process.argv.includes('--check');
const files = indexPack();
const entries = JSON.parse(readFileSync(DATA, 'utf8'));
const changed = [];
const missing = [];

function sync(id, target, current) {
  const name = target.replace(/\\/g, '/').split('/').pop();
  const src = files.get(name);
  if (!src) { missing.push(`${id}: ${target}`); return current; }
  const text = readFileSync(src, 'utf8');
  if (text !== current) changed.push(`${id}: ${path.relative(ROOT, src)}`);
  return text;
}

for (const e of entries) {
  if (Array.isArray(e.files) && e.files.length) {
    for (const f of e.files) f.content = sync(e.id, f.path, f.content ?? '');
  } else if (e.path) {
    e.content = sync(e.id, e.path, e.content ?? '');
  }
}

// Retired files: every entry's "retiredFiles" must match the RETIRED lists in both installers,
// and none may still be shipped from pack/.
const problems = [];
const retired = new Set(entries.flatMap(e => (e.retiredFiles || []).map(r => r.path)));
const lists = {
  'install.sh': [...readFileSync(path.join(PACK, 'install', 'install.sh'), 'utf8').matchAll(/^\s*"((?:~\/|\.kiro\/)[^"|]+)\|/gm)].map(m => m[1]),
  'install.ps1': [...readFileSync(path.join(PACK, 'install', 'install.ps1'), 'utf8').matchAll(/Path = '([^']+)'/g)].map(m => m[1]),
};
for (const [file, list] of Object.entries(lists)) {
  for (const r of retired) if (!list.includes(r)) problems.push(`${r} is retired in entries.json but missing from RETIRED in ${file}`);
  for (const r of list) if (!retired.has(r)) problems.push(`${r} is in RETIRED in ${file} but no entry lists it in retiredFiles`);
}
for (const r of retired) if (files.has(r.split('/').pop())) problems.push(`${r} is retired but pack/ still has a file with that name`);

// Setup checks: validate each entry's "checks" and regenerate pack/scripts/overdrive-check.{sh,ps1}.
// Runs after entries.json is written, so the scripts carry the synced file text (brain placeholders).
function syncChecks() {
  const r = buildChecks({ check: checkOnly, entries });
  r.problems.forEach(p => problems.push('checks: ' + p));
  return r.changed;
}

for (const line of changed) console.log((checkOnly ? 'out of date: ' : 'updated: ') + line);
for (const line of problems) console.log('retired files: ' + line);
for (const line of missing) console.log('no matching file in pack/: ' + line);
if (!changed.length) console.log('entries.json already matches pack/.');
else if (!checkOnly) writeFileSync(DATA, JSON.stringify(entries, null, 2) + '\n', 'utf8');
const scripts = [...syncChecks(), ...buildIncorta({ check: checkOnly })];
for (const line of scripts) console.log((checkOnly ? 'out of date: ' : 'updated: ') + line);
for (const line of problems.filter(p => p.startsWith('checks: '))) console.log(line);
process.exit((checkOnly && (changed.length || scripts.length)) || problems.length ? 1 : 0);
