// Every install command the app can build, keyed by a stable name. Used by the snapshot test
// to prove later changes only ever append to these commands.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCommand, buildUpdateCommand, buildPackageCommand, pkgItems, target, isKit } from '../../app/src/commands.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const entries = JSON.parse(readFileSync(path.join(ROOT, 'app/public/data/entries.json'), 'utf8'));
export const packages = JSON.parse(readFileSync(path.join(ROOT, 'app/public/data/packages.json'), 'utf8'));
export const pkgEntries = p => pkgItems(p, packages).map(x => entries.find(e => e.id === x.id)).filter(Boolean);

export function allCommands() {
  const out = {};
  for (const os of ['mac', 'win']) {
    for (const scope of ['project', 'global']) {
      const o = { os, scope };
      for (const e of entries) {
        if (isKit(e)) {
          if (scope === 'global') continue;
          out[`install:${e.id}:${os}`] = buildCommand(e, {}, o, entries);
          out[`update:${e.id}:${os}`] = buildUpdateCommand(e, o, entries);
        } else {
          const t = target(e, undefined, o);
          if (t && e.content) out[`install:${e.id}:${os}:${scope}`] = buildCommand(e, t, o, entries);
        }
      }
    }
    for (const p of packages) out[`package:${p.id}:${os}`] = buildPackageCommand(p, pkgEntries(p), { os, scope: 'project' }, { entries, packages });
  }
  return out;
}
