// Builds app/public/incorta/run-clone.html: one page that runs an Incorta app's source in the browser.
// See README.md. Needs `npm install` in this folder first.
import { Scanner } from '@tailwindcss/oxide';
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { compile } from 'tailwindcss';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', '..', 'app', 'public', 'incorta');
const NM = path.join(HERE, 'node_modules');
const src = f => path.join(HERE, 'src', f);
const used = new Set(['@fontsource/roboto', 'tailwindcss', 'tw-animate-css', '@electric-sql/pglite']);
const note = meta => { for (const f of Object.keys(meta.inputs)) { const m = f.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/); if (m) used.add(m[1]); } };

// ---------- the packages an Incorta app may import, plus the stand-ins for Incorta's platform ----------
const ui = d => fs.readdirSync(`${NM}/@incorta/ui/dist/${d}`).filter(f => f.endsWith('.js')).sort().map(f => `@incorta/ui/${d}/${f.slice(0, -3)}`);
const names = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', '@tanstack/react-query',
  '@incorta/auth/react', '@incorta/ui', ...ui('components'), ...ui('hooks'), ...ui('lib'), 'lucide-react', 'recharts',
  'react-hook-form', '@hookform/resolvers', '@hookform/resolvers/zod', 'zod', 'date-fns', 'date-fns/locale', 'class-variance-authority'];
const entry = `${names.map((n, i) => `import * as m${i} from ${JSON.stringify(n)};`).join('\n')}
const asModule = m => {
  const o = Object.create(null);
  for (const k of Object.keys(m)) Object.defineProperty(o, k, { get: () => m[k], enumerable: true });
  if (!('default' in o) && m.default !== undefined) o.default = m.default;
  return Object.defineProperty(o, '__esModule', { value: true });
};
window.__vendor = { ${names.map((n, i) => `${JSON.stringify(n)}: asModule(m${i})`).join(', ')} };`;
const shared = { bundle: true, minify: true, platform: 'browser', write: false, legalComments: 'none', metafile: true, logLevel: 'warning', absWorkingDir: HERE };
const frame = await esbuild.build({
  ...shared, format: 'iife', keepNames: true,
  stdin: { contents: 'import "packages";\nimport "./src/frame.js";', resolveDir: HERE },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
  plugins: [{ name: 'packages', setup(b) {
    b.onResolve({ filter: /^packages$/ }, () => ({ path: 'packages', namespace: 'gen' }));
    b.onLoad({ filter: /.*/, namespace: 'gen' }, () => ({ contents: entry, resolveDir: HERE }));
  } }],
});
note(frame.metafile);

// ---------- every stylesheet the app's styles.css pulls in, so Tailwind can run in the browser ----------
const CSS = { tailwindcss: 'tailwindcss/index.css', '@incorta/ui/globals.css': '@incorta/ui/dist/styles/globals.css',
  '@incorta/ui/tokens.css': '@incorta/ui/dist/styles/tokens.css', 'tw-animate-css': 'tw-animate-css/dist/tw-animate.css' };
const sheets = {};
await compile(fs.readFileSync(src('template-styles.css'), 'utf8'), { base: 'src', loadStylesheet: async (id, base) => {
  const file = id.startsWith('.') ? path.join(NM, base, id) : path.join(NM, CSS[id] ?? id);
  let content = fs.readFileSync(file, 'utf8');
  if (id.includes('@fontsource')) // keep the Latin letters and embed them
    content = (content.match(/@font-face\s*{[^}]*}/g) ?? []).filter(b => /-latin-\d/.test(b)).map(b => b.replace(/src:[^;]*;/, () => {
      const woff = b.match(/url\(([^)]+woff2)\)/)[1];
      return `src: url(data:font/woff2;base64,${fs.readFileSync(path.join(path.dirname(file), woff)).toString('base64')}) format('woff2');`;
    })).join('\n');
  const rel = path.relative(NM, file).split(path.sep).join('/');
  return (sheets[`${base}|${id}`] = { path: rel, base: path.posix.dirname(rel), content });
} });
const candidates = new Scanner({ sources: [{ base: `${NM}/@incorta/ui/dist`, pattern: '**/*.js', negated: false }] }).scan();

// ---------- the page around the app ----------
const page = await esbuild.build({
  ...shared, format: 'esm', entryPoints: [src('page.js')], define: { 'import.meta.url': '"https://local.invalid/"' },
  plugins: [{ name: 'no-node', setup(b) {
    b.onResolve({ filter: /^(node:.*|fs|fs\/promises|path|url|module|crypto|util|child_process|worker_threads|os)$/ }, a => ({ path: a.path, namespace: 'nil' }));
    b.onLoad({ filter: /.*/, namespace: 'nil' }, () => ({ contents: 'module.exports={}' }));
  } }],
});
note(page.metafile);

const gz = b => gzipSync(b, { level: 9 }).toString('base64');
const pglite = f => fs.readFileSync(path.join(NM, '@electric-sql/pglite/dist', f));
const data = { names: gz(JSON.stringify(names)), css: gz(JSON.stringify({ sheets, candidates })),
  'pg-wasm': gz(pglite('pglite.wasm')), 'pg-initdb': gz(pglite('initdb.wasm')), 'pg-data': gz(pglite('pglite.data')) };
const safe = s => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const html = fs.readFileSync(src('page.html'), 'utf8')
  .replace('<!--DATA-->', () => [...Object.entries(data).map(([k, v]) => `<script type="text/plain" id="${k}">${v}</script>`),
    `<script type="text/plain" id="frame-code">${safe(frame.outputFiles[0].text)}</script>`].join('\n'))
  .replace('/*PAGE*/', () => safe(page.outputFiles[0].text));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'run-clone.html'), html);

// ---------- licenses of everything that ended up in the page ----------
const missing = [];
const notices = [...used].sort().map(n => {
  const dir = path.join(NM, n), p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)/i.test(f));
  if (!file) missing.push(n);
  const license = typeof p.license === 'string' ? p.license : p.license?.type ?? 'see package';
  return `${n} ${p.version} (${license})\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : `License: ${license}. ${p.homepage ?? ''}`}`;
});
fs.writeFileSync(path.join(OUT, 'THIRD-PARTY-NOTICES.txt'), `run-clone.html contains these packages.\n\n${notices.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`);
console.log(`run-clone.html ${(html.length / 1e6).toFixed(1)} MB, ${used.size} packages${missing.length ? `; no license file in: ${missing.join(', ')}` : ''}`);
