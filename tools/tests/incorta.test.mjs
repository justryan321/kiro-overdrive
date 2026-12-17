// Incorta App Mirror: what /setup-incorta-app-clone downloads exists on the site, unpacks to the template in pack/,
// and follows the steps the skill gives to end up with two matching copies of a package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { entries, packages, pkgEntries } from './commands-matrix.mjs';
import { buildIncorta } from '../build_incorta.mjs';
import { buildCommand, target } from '../../app/src/commands.js';
import { TRIGGERS } from '../../app/src/checks.js';
import { sandbox, parse, read, write, existsSync, has, path, ROOT } from './helpers.mjs';

const SITE = 'https://justryan321.github.io/kiro-overdrive/';
const skill = read(path.join(ROOT, 'pack', 'skills', 'setup-incorta-app-clone.md'));
const pub = (...p) => path.join(ROOT, 'app', 'public', ...p);
const template = path.join(ROOT, 'pack', 'incorta', 'template');
const walk = (d, pre = '') => readdirSync(d).flatMap(n => statSync(path.join(d, n)).isDirectory() ? walk(path.join(d, n), `${pre}${n}/`) : [pre + n]).sort();

test('template.zip is up to date with pack/incorta/template', () => {
  assert.deepEqual(buildIncorta({ check: true }), [], 'run npm run sync');
});

test('every file the skill downloads is published with the site', () => {
  const urls = [...skill.matchAll(/https:\/\/justryan321\.github\.io\/[^\s`)]+/g)].map(m => m[0]);
  assert.ok(urls.length >= 2);
  for (const u of urls) {
    assert.ok(u.startsWith(SITE), u);
    assert.ok(existsSync(pub(...u.slice(SITE.length).split('/'))), `${u} has no file in app/public`);
  }
  assert.ok(existsSync(pub('incorta', 'THIRD-PARTY-NOTICES.txt')));
});

test('the template hooks use triggers Kiro knows', () => {
  for (const f of readdirSync(path.join(template, '.kiro', 'hooks'))) {
    for (const h of JSON.parse(read(path.join(template, '.kiro', 'hooks', f))).hooks) assert.ok(TRIGGERS.includes(h.trigger), `${f}: ${h.trigger}`);
  }
});

test('Incorta App Mirror is in no package, and installs on its own for one repo or every project', () => {
  for (const p of packages) assert.ok(!pkgEntries(p).some(e => e.id === 'setup-incorta-app-clone'), p.id);
  const e = entries.find(x => x.id === 'setup-incorta-app-clone');
  for (const scope of ['project', 'global']) {
    const sb = sandbox();
    try {
      const o = { os: 'mac', scope };
      const r = sb.paste('bash', buildCommand(e, target(e, undefined, o), o, entries));
      assert.equal(r.code, 0, r.out);
      assert.deepEqual(parse(r.out).of('FAIL'), [], r.out);
      const file = path.join(scope === 'global' ? sb.home : sb.repo, '.kiro', 'steering', 'setup-incorta-app-clone.md');
      assert.equal(read(file), skill);
    } finally { sb.cleanup(); }
  }
});

test('following the skill twice gives two apps that a teammate gets whole from git', { skip: !has('unzip') && 'needs unzip' }, () => {
  const sb = sandbox();
  try {
    // a project whose own ignore rules would drop app files, and that has its own Kiro rules
    const project = path.join(sb.home, 'My Documents', 'incorta apps');
    write(path.join(project, '.gitignore'), 'lib/\ndata/\n*.csv\n*.md\nExports/\n');
    write(path.join(project, '.kiro', 'steering', 'mine.md'), 'mine\n');
    const git = (...a) => { const r = sb.run('git', a, { cwd: project }); assert.equal(r.code, 0, r.out); return r.out.trim(); };
    git('init', '-q'); git('config', 'user.email', 'a@example.com'); git('config', 'user.name', 'A'); git('config', 'core.autocrlf', 'true');
    const add = (app, clone) => {
      const pkg = path.join(sb.home, 'Downloads', `application-${app}`);
      write(path.join(pkg, 'package.json'), '{"dependencies":{"@incorta/ui":"^1.0.0"}}');
      write(path.join(pkg, 'src', 'lib', 'a.ts'), `export const app = '${app}';\r\n`);
      write(path.join(pkg, 'data', 'rows.csv'), 'a,b\n1,2\n');
      write(path.join(pkg, '.env'), 'X=1\n');
      const r = sb.paste('bash', `set -e
mkdir .incorta-mirror && echo '*' > .incorta-mirror/.gitignore
cp "${pub('incorta', 'template.zip')}" .incorta-mirror/
unzip -q ".incorta-mirror/template.zip" -d ".incorta-mirror"
cp -R "${pkg}" ".incorta-mirror/template/New app/Incorta"
rm ".incorta-mirror/template/New app/Incorta/.env"
cp -R ".incorta-mirror/template/New app/Incorta" ".incorta-mirror/template/New app/${clone}"
mv ".incorta-mirror/template/New app/CHANGE-NOTES.md" ".incorta-mirror/template/New app/${clone}"
echo map > ".incorta-mirror/template/New app/APP-MAP.md"
echo x > ".incorta-mirror/template/New app/Sample data/S.T.made-up.csv"
git status --porcelain
mkdir -p "${project}/.kiro/steering" "${project}/.kiro/hooks" "${project}/Incorta-App"
(cd .incorta-mirror/template && find .kiro Incorta-App -type f) | while read -r f; do [ -e "${project}/$f" ] || cp ".incorta-mirror/template/$f" "${project}/$f"; done
[ -e "${project}/Incorta-App/Run Clone.html" ] || cp "${pub('incorta', 'run-clone.html')}" "${project}/Incorta-App/Run Clone.html"
[ ! -e "${project}/Incorta-App/${app}" ]
cp -R ".incorta-mirror/template/New app" "${project}/Incorta-App/${app}"
git diff --no-index --name-status ".incorta-mirror/template/New app" "${project}/Incorta-App/${app}"
rm -rf .incorta-mirror`);
      assert.equal(r.code, 0, r.out);
      assert.equal(r.out.trim(), '', 'the temporary folder shows up in git, or the copy differs');
      const diff = sb.run('git', ['diff', '--no-index', '--name-status', path.join(project, 'Incorta-App', app, 'Incorta'), path.join(project, 'Incorta-App', app, clone)]);
      assert.match(diff.out.trim(), /^A\s+\S.*CHANGE-NOTES\.md$/);
    };
    add('Sales', 'Sales clone');
    const before = walk(path.join(project, 'Incorta-App', 'Sales')).map(f => read(path.join(project, 'Incorta-App', 'Sales', f))).join('\0');
    add('Stock', 'Stock clone');
    assert.equal(walk(path.join(project, 'Incorta-App', 'Sales')).map(f => read(path.join(project, 'Incorta-App', 'Sales', f))).join('\0'), before, 'adding an app changed another');
    assert.equal(read(path.join(project, '.kiro', 'steering', 'mine.md')), 'mine\n');

    // what must stay on one computer
    const priv = ['Sales/Exports/application-2.zip', 'Sales/Sample data/S.T.csv', 'Sales/Backups/Incorta 1/package.json', 'Sales/Sales clone/.env'];
    for (const f of priv) write(path.join(project, 'Incorta-App', f), 'x');
    const ignored = git('-c', 'core.quotepath=off', 'ls-files', '--others', '--ignored', '--exclude-standard', '--', '.kiro', 'Incorta-App').split('\n').map(f => f.replace(/^"|"$/g, '')).sort();
    const own = ['.kiro/hooks', '.kiro/steering'];
    assert.deepEqual(ignored.filter(f => !own.some(o => f.startsWith(o))), priv.map(f => `Incorta-App/${f}`).sort());
    // ignore rules on .kiro are the project's to fix: the status check in the skill shows them
    assert.match(git('status', '--short', '--ignored', '--', '.kiro', 'Incorta-App'), /!! \.kiro\/steering/);
    git('add', '-f', '.kiro'); git('add', 'Incorta-App'); git('commit', '-qm', 'Add apps');

    const mate = path.join(sb.home, 'mate');
    git('clone', '-q', '-c', 'core.autocrlf=true', project, mate);
    const files = walk(path.join(project, 'Incorta-App')).filter(f => !priv.includes(f));
    assert.deepEqual(walk(path.join(mate, 'Incorta-App')), files);
    for (const f of files) assert.ok(read(path.join(mate, 'Incorta-App', f)) === read(path.join(project, 'Incorta-App', f)), `${f} changed on the way through git`);

    // the hook lists each app's waiting packages, from the project folder
    const hook = JSON.parse(read(path.join(mate, '.kiro', 'hooks', 'find-new-exports.json'))).hooks[0].action.command;
    const listed = sb.run('sh', ['-c', hook], { cwd: project });
    assert.equal(listed.code, 0, listed.out);
    assert.deepEqual(listed.out.trim().split('\n').sort(), ['Incorta-App/Sales/Exports/README.md', 'Incorta-App/Sales/Exports/application-2.zip', 'Incorta-App/Stock/Exports/README.md']);
  } finally { sb.cleanup(); }
});

test('the prompt for Incorta asks for edits and a list of changed files, not for commands', async () => {
  const { writeUp } = await import('../incorta-clone/src/handoff.js').catch(() => ({}));
  const src = read(path.join(ROOT, 'tools', 'incorta-clone', 'src', 'handoff.js'));
  for (const c of ['bun run build', 'bun install', 'appdb push']) assert.ok(!src.includes(c), c);
  if (!writeUp) return; // needs the page's own packages
  const files = t => new Map([['src/a.ts', { text: t }]]);
  const doc = writeUp({ incorta: files('export const a = 1;\n'), dev: files('export const a = 2;\n'), app: 'Sales', title: 'T', notes: '', date: '2026-01-01' });
  assert.match(doc, /\*\*Incorta app: Sales\.\*\*/);
  assert.equal(doc.split('## After applying')[1].trim(), 'Reply with the list of files you changed and anything that differs from the edits above.');
});

test('the guides on the Overview tab are all there', () => {
  const e = entries.find(x => x.id === 'setup-incorta-app-clone');
  const page = read(pub('incorta', 'guide', 'index.html'));
  assert.ok(existsSync(pub(e.guides.pdf)));
  for (const g of e.guides.pages) {
    assert.ok(existsSync(pub(g.image)), g.image);
    assert.ok(page.includes(`id="${g.href.split('#')[1]}"`), g.href);
  }
});
