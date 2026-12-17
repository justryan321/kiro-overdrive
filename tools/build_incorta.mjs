// Pack pack/incorta/template/ into app/public/incorta/template.zip, which /setup-incorta-app-clone downloads
// from the published site. Run by npm run sync; npm run sync:check fails if the zip is out of date.
// The files are stored uncompressed with a fixed date, so the same input always gives the same bytes.
// run-clone.html next to it is built separately: see tools/incorta-clone/README.md.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = path.join(ROOT, 'pack', 'incorta', 'template');
const OUT = path.join(ROOT, 'app', 'public', 'incorta', 'template.zip');
const TOP = 'template/';
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function* walk(dir, prefix = '') {
  for (const name of readdirSync(dir).sort()) {
    if (name === '.DS_Store') continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p, `${prefix}${name}/`);
    else yield { name: prefix + name, data: Buffer.from(readFileSync(p, 'utf8').replace(/\r\n/g, '\n'), 'utf8') };
  }
}

export function templateZip() {
  const bodies = [], index = [];
  let offset = 0, count = 0;
  for (const f of walk(TEMPLATE)) {
    const name = Buffer.from(TOP + f.name, 'utf8');
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); // version, UTF-8 names; method 0 = stored
    common.writeUInt16LE(DOS_DATE, 8);
    common.writeUInt32LE(crc32(f.data), 10); common.writeUInt32LE(f.data.length, 14); common.writeUInt32LE(f.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    bodies.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, f.data);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, name);
    offset += 30 + name.length + f.data.length; count++;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, dir, end]);
}

/* Returns the paths that were out of date. Writes them unless `check`. */
export function buildIncorta({ check = false } = {}) {
  const zip = templateZip();
  let old = null; try { old = readFileSync(OUT); } catch { /* new file */ }
  if (old && old.equals(zip)) return [];
  if (!check) { mkdirSync(path.dirname(OUT), { recursive: true }); writeFileSync(OUT, zip); }
  return [path.relative(ROOT, OUT)];
}
