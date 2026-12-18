/* The details panel: one tool (Overview / Install / Test / File) or one package (What's included / Install all). */
import { $, el, icon, seg, inlineMd, codeBlock, copyText, termKeys, kbd, purposeOf, catOf, TINT, PKG_TINT, isHashName, fmtDate } from './ui.js';
import { isKit, kitFiles, fileName, target, displayDir, buildCommand, buildUpdateCommand, buildPackageCommand, pkgItems, requiredSteps, isHomePath, retiredFiles } from './commands.js';
import { describeChecks, buildCheckBlock } from './checks.js';

const PKG_PREFIX = 'pkg-';
const TIER_LABEL = { starter: 'In Starter', intermediate: 'In Intermediate', addon: 'Optional add-on' };
let ctx, openId = null, returnFocus = null;

function onKey(ev) { if (ev.key === 'Escape' && ctx && ctx.state.detail) { ev.preventDefault(); ctx.closeDetail(); } }

export function renderDetail(root, c) {
  ctx = c;
  const id = ctx.state.detail;
  const views = $('app');
  if (!id) {
    if (openId) {
      root.replaceChildren(); root.hidden = true; openId = null;
      views.inert = false; document.body.classList.remove('locked');
      document.removeEventListener('keydown', onKey);
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
    }
    return;
  }
  const fresh = openId !== id;
  if (!openId) { returnFocus = document.activeElement; document.addEventListener('keydown', onKey); }
  openId = id;
  root.hidden = false; views.inert = true; document.body.classList.add('locked');
  const isPkg = id.startsWith(PKG_PREFIX);
  const sheet = isPkg ? packageSheet(ctx.pkg(id.slice(PKG_PREFIX.length))) : entrySheet(ctx.entry(id));
  if (fresh) sheet.classList.add('sheet-in');
  const backdrop = el('div', { className: 'backdrop' + (fresh && !root.querySelector('.backdrop') ? ' fade' : ''), onClick: () => ctx.closeDetail() });
  const scrollTop = fresh ? 0 : (root.querySelector('.sheet-scroll')?.scrollTop || 0);
  root.replaceChildren(backdrop, sheet);
  const sc = sheet.querySelector('.sheet-scroll'); if (sc) sc.scrollTop = scrollTop;
  if (fresh) sheet.querySelector('.sheet-close')?.focus();
}

function closeBtn(label) {
  return el('button', { type: 'button', className: 'icon-btn sheet-close', attrs: { 'aria-label': label }, onClick: () => ctx.closeDetail() }, [icon('close', 18, { stroke: 2.2 })]);
}
function tabs(list, current, onPick, label) {
  const t = el('div', { className: 'tabs', attrs: { role: 'tablist', 'aria-label': label } });
  list.forEach(([id, text]) => t.append(el('button', { type: 'button', className: 'tab', textContent: text, attrs: { role: 'tab', 'aria-selected': String(current === id) }, onClick: () => onPick(id) })));
  return t;
}
function section(title, kids) { return el('div', { className: 'sec' }, [el('h3', { className: 'sec-title', textContent: title }), kids]); }

/* ================= tool ================= */
function shortInclusion(e) {
  if (isKit(e)) return 'Kit';
  const inc = (e.inclusion || '').toLowerCase();
  if (inc.startsWith('always')) return 'always';
  if (inc.startsWith('manual')) return 'manual';
  if (inc.startsWith('filematch')) return 'fileMatch';
  return (e.inclusion || '').split('·')[0].trim();
}
function scopeLabel(e) {
  if (isKit(e)) {
    const home = kitFiles(e).filter(f => isHomePath(f.path)).length, n = kitFiles(e).length;
    return home === n ? 'Personal (all your projects)' : home ? 'Repo + your global folder' : 'This repo';
  }
  if (isHomePath(e.path) || e.scope === 'global') return 'Personal (all your projects)';
  return 'This repo';
}

function entrySheet(e) {
  if (!e) return el('aside', { className: 'sheet' }, [el('div', { className: 'sheet-scroll' }, [el('p', { textContent: 'That tool isn’t in the directory any more.' })])]);
  const p = purposeOf(e);
  const tier = ctx.tierOf(e.id);
  const inc = shortInclusion(e);
  const head = el('div', { className: 'sheet-head', style: '--h:' + (TINT[p.id] || TINT.other) }, [
    el('div', { className: 'sheet-head-top' }, [el('span', { className: 'sheet-icon' }, [icon(p.id, 26)]), closeBtn('Close details')]),
    el('div', { className: 'eyebrow', textContent: [p.label, catOf(e.category).label, inc && inc !== 'Kit' ? inc : ''].filter(Boolean).join(' · ') }),
    el('h2', { id: 'sheet-title', className: 'sheet-title' + (isHashName(e.title) ? ' mono' : ''), textContent: e.title || 'Untitled' }),
    tier ? el('div', {}, [el('span', { className: 'badge ' + (tier === 'starter' ? 'dark' : 'light'), textContent: TIER_LABEL[tier] })]) : null
  ]);

  const body = el('div', { className: 'sheet-body' });
  if (e.summary) body.append(el('p', { className: 'summary' }, inlineMd(e.summary)));
  if (!isKit(e)) {
    body.append(el('div', { className: 'actions' }, [
      el('button', { type: 'button', className: 'btn dark', onClick: () => copyText(e.content || '', 'File copied') }, [icon('copy', 16), 'Copy file']),
      e.path ? el('button', { type: 'button', className: 'btn ghost', onClick: () => copyText(e.path, 'Path copied') }, ['Copy path']) : null
    ]));
  }
  const facts = el('dl', { className: 'facts' });
  const fact = (k, v, mono) => v && facts.append(el('div', { className: 'fact' }, [el('dt', { textContent: k }), el('dd', { className: mono ? 'mono' : '', textContent: v })]));
  if (isKit(e)) fact('Contents', kitFiles(e).length + ' files'); else fact('Install path', e.path, true);
  if (!isKit(e)) fact(e.category === 'hook' ? 'Trigger' : 'Loads', e.inclusion);
  fact('Scope', scopeLabel(e));
  fact('Updated', fmtDate(e.updatedAt));
  if (facts.childElementCount) body.append(facts);

  const tab = ctx.state.detailTab;
  body.append(tabs([['overview', 'Overview'], ['install', 'Install'], ['test', 'Test'], ['file', 'File']], tab, t => { ctx.state.detailTab = t; renderDetail($('panel'), ctx); }, 'Tool views'));
  const panel = tab === 'file' ? renderFile(e) : tab === 'install' ? renderInstall(e) : tab === 'test' ? renderTest(e) : renderOverview(e);
  panel.setAttribute('role', 'tabpanel');
  body.append(panel);

  if (e.tags && e.tags.length) {
    body.append(el('div', { className: 'tags' }, [el('span', { className: 'tags-label', textContent: 'Tags' }), ...e.tags.map(t => el('button', { type: 'button', className: 'tag', textContent: t, title: 'Show everything tagged ' + t, onClick: () => ctx.searchFor(t) }))]));
  }
  return el('aside', { className: 'sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' } }, [el('div', { className: 'sheet-scroll' }, [head, body])]);
}

/* ---------- overview ---------- */
function loadInfo(e) {
  if (isKit(e)) return ['bundle', inlineMd(e.inclusion || 'Installs several files together.')];
  const inc = (e.inclusion || '').toLowerCase();
  const name = (e.inclusion || '').match(/#[\w-]+/)?.[0] || (e.path ? '#' + e.path.split(/[\\/]/).pop().replace(/\.md$/, '') : '');
  const code = t => el('code', { textContent: t });
  if (e.category === 'hook') return ['trigger', ['Runs by itself when its trigger fires', e.inclusion ? [' (', code(e.inclusion), ')'] : '', '. File hooks fire on the agent’s edits, not on edits you type yourself.'].flat()];
  if (inc.includes('always')) return ['always', ['Loaded into every Kiro chat automatically.']];
  if (inc.includes('manual')) return ['manual', ['Off until you ask for it. Type ', code(name || '#name'), ' in the chat box or pick it from the ', code('/'), ' menu, and it applies to that conversation.']];
  if (inc.includes('filematch')) return ['fileMatch', ['Loads automatically when you work on files matching its ', code('fileMatchPattern'), '.']];
  if (inc.includes('auto')) return ['auto', ['Loads when your request matches the file’s description.']];
  if (e.category === 'steering') return ['always', ['No inclusion set, so Kiro treats it as ', code('always'), '.']];
  return ['', [e.inclusion || 'See the file for how it’s used.']];
}
function treeFor(path) {
  const pre = el('pre', { className: 'tree' });
  const first = (path || '').split(/\s+or\s+|\s{2,}/)[0].trim();
  if (!first) { pre.append(el('span', { className: 'note', textContent: 'No install path given.' })); return pre; }
  const home = isHomePath(first);
  const parts = first.replace(/^~[\\/]?|^%USERPROFILE%[\\/]?/, '').split(/[\\/]/).filter(Boolean);
  pre.append(el('span', { className: 'note', textContent: home ? 'your home folder (~)/\n' : 'your-repo/\n' }));
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    const isFile = last && /\.[a-z0-9]+$/i.test(p);
    pre.append('   '.repeat(i) + '└─ ', el('span', { className: last ? 'hit' : '', textContent: p + (isFile ? '' : '/') }), '\n');
  });
  if (home) pre.append(el('span', { className: 'note', textContent: '\nApplies to every project on this machine.' }));
  return pre;
}
function kitTree(e) {
  const pre = el('pre', { className: 'tree' }); const groups = new Map();
  kitFiles(e).forEach(f => {
    const home = isHomePath(f.path); const p = f.path.replace(/^~[\\/]?|^%USERPROFILE%[\\/]?/, ''); const i = p.lastIndexOf('/');
    const key = (home ? '~/' : 'your-repo/') + p.slice(0, i + 1);
    if (!groups.has(key)) groups.set(key, { home, files: [] }); groups.get(key).files.push(p.slice(i + 1));
  });
  for (const [dir, g] of groups) {
    pre.append(dir, el('span', { className: 'note', textContent: g.home ? '   (every project)\n' : '   (this repo)\n' }));
    g.files.forEach((f, i) => pre.append(i === g.files.length - 1 ? '   └─ ' : '   ├─ ', el('span', { className: 'hit', textContent: f }), '\n'));
  }
  return pre;
}
function renderPrereqs(e) {
  const list = (Array.isArray(e.prereqs) ? e.prereqs : []).filter(p => p && p.name);
  if (!list.length) return null;
  const nReq = list.filter(p => p.need === 'required').length;
  const rows = list.map(p => {
    const req = p.need === 'required';
    const t = p.link && ctx.entry(p.link);
    return el('li', { className: 'prereq' + (req ? ' req' : '') }, [
      el('div', { className: 'prereq-name' }, [el('span', {}, inlineMd(p.name)), el('span', { className: 'pill ' + (req ? 'amber' : 'grey'), textContent: req ? 'Required' : 'Optional' })]),
      p.why ? el('p', { className: 'prereq-why' }, inlineMd(p.why)) : null,
      t ? el('button', { type: 'button', className: 'link-btn sm', onClick: () => ctx.openDetail(t.id) }, ['Set it up with ' + t.title, icon('arrow', 14)]) : null
    ]);
  });
  return el('div', { className: 'sec' }, [
    el('div', { className: 'sec-row' }, [el('h3', { className: 'sec-title', textContent: 'Prerequisites' }), el('span', { className: 'muted sm', textContent: nReq ? `${nReq} required` + (list.length > nReq ? `, ${list.length - nReq} optional` : '') : 'All optional' })]),
    el('ul', { className: 'prereqs' }, rows)
  ]);
}
/* Guides that ship with a tool: picture cards that open a page, and an optional PDF. */
function renderGuides(e) {
  const g = e.guides;
  if (!g || !Array.isArray(g.pages) || !g.pages.length) return null;
  const newTab = { target: '_blank', rel: 'noopener' };
  return el('div', { className: 'sec' }, [
    el('div', { className: 'sec-row' }, [el('h3', { className: 'sec-title', textContent: 'Step-by-step guides' }), g.pdf ? el('a', { className: 'link-btn sm', textContent: 'Download PDF', attrs: { href: g.pdf, download: '' } }) : null]),
    el('ul', { className: 'guides' }, g.pages.map(x => el('li', {}, [el('a', { className: 'guide', attrs: { href: x.href, ...newTab } }, [
      el('img', { attrs: { src: x.image, alt: '', loading: 'lazy', width: 660, height: 500 } }),
      el('span', { className: 'guide-title', textContent: x.title }),
      el('span', { className: 'guide-why', textContent: x.text })
    ])])))
  ]);
}
function renderOverview(e) {
  const box = el('div', { className: 'tab-panel' });
  const guides = renderGuides(e); if (guides) box.append(guides);
  const [badge, words] = loadInfo(e);
  box.append(section('When Kiro uses it', el('div', { className: 'load' }, [badge ? el('span', { className: 'pill violet', textContent: badge }) : null, el('p', {}, words)])));
  const pre = renderPrereqs(e); if (pre) box.append(pre);
  box.append(section('Where it goes', el('div', { className: 'tree-box' }, [isKit(e) ? kitTree(e) : treeFor(e.path)])));
  const prompt = (e.examplePrompt || '').trim();
  if (prompt || e.exampleReply) {
    const tag = (e.inclusion || '').match(/#[\w-]+/)?.[0];
    const userText = [tag, prompt].filter(Boolean).join(' ');
    box.append(section('What it looks like', el('div', { className: 'chat' }, [
      el('div', { className: 'chat-label', textContent: tag ? 'Example in Kiro chat' : 'Example in Kiro chat · illustrative' }),
      userText ? el('div', { className: 'bubble me', textContent: userText }) : null,
      e.exampleReply ? el('div', { className: 'bubble kiro' }, [el('span', { className: 'kiro-tag', textContent: 'Kiro' }), el('pre', { textContent: e.exampleReply })]) : null
    ])));
  } else {
    box.append(el('p', { className: 'muted-box', textContent: 'No example for this tool yet.' }));
  }
  return box;
}

/* ---------- install ---------- */
/* Old files the command retires, listed before anyone runs it. */
function retiredNote(entries, manual) {
  const list = retiredFiles(entries);
  if (!list.length) return null;
  return el('div', { className: 'note amber' }, [
    el('h4', { textContent: manual ? 'Also delete these old files if you have them' : 'This command also removes old files' }),
    el('ul', {}, list.map(r => el('li', {}, [el('code', { textContent: r.path }), ': ', ...inlineMd(r.why)]))),
    manual ? null : el('p', { className: 'muted sm', textContent: 'Only if you have them. Each is renamed to .bak, so Kiro stops loading it and you keep a copy. The terminal shows a Removed: line for each one.' })
  ]);
}
function renderInstall(e) {
  const s = ctx.state, o = ctx.opts();
  const box = el('div', { className: 'tab-panel' });
  const kit = isKit(e);
  const fixedScope = kit || e.scope || isHomePath((e.path || '').trim());
  const t = kit ? {} : target(e, undefined, o);
  const canRun = kit ? true : !!(t && e.content);
  let method = canRun ? s.method : 'manual';
  if (method === 'update' && !kit) method = 'terminal';

  const controls = el('div', { className: 'inst-controls' }, [
    seg([['mac', 'Mac'], ['win', 'Windows']], s.os, v => ctx.setPref('os', v), 'Operating system', 'pill'),
    !fixedScope ? seg([['project', 'This repo'], ['global', 'All my projects']], s.scope, v => ctx.setPref('scope', v), 'Install for', 'pill') : null,
    canRun ? seg(kit ? [['terminal', 'Install'], ['update', 'Update'], ['manual', 'Manual']] : [['terminal', 'Terminal'], ['manual', 'Manual']], method, v => ctx.setPref('method', v), 'Install method', 'pill') : null
  ]);
  box.append(controls);
  const shell = s.os === 'mac' ? 'Terminal (bash / zsh)' : 'PowerShell';
  const steps = items => el('ol', { className: 'num-steps' }, items.map(x => el('li', {}, [el('span', {}, x)])));

  if (method === 'update') {
    box.append(el('h3', { className: 'sec-title', textContent: 'Update an existing install' }));
    box.append(el('p', { className: 'muted', textContent: 'Brings an install up to date: adds missing files and replaces any that changed, keeping your old copy as .bak. Your brain files (brain-index, project-brain, decisions-log) are never replaced, and a hook you turned off stays off.' }));
    box.append(steps([
      ['Open the repo in Kiro, then open a terminal: ', ...termKeys(), '.'],
      ['Paste the command and press ', kbd('Enter'), '.'],
      [el('code', { textContent: 'Added:' }), ' marks new files, ', el('code', { textContent: 'Updated:' }), ' files replaced with the new version (or a brain file that gained a line), ', el('code', { textContent: 'Already up to date:' }), ' files that hadn’t changed, and ', el('code', { textContent: 'Kept:' }), ' your brain files. The setup check runs last.']
    ]));
    box.append(codeBlock(shell, buildUpdateCommand(e, o, s.entries), 'Copy command', { toast: 'Command copied' }));
  } else if (method === 'terminal') {
    const needsRepo = kit ? kitFiles(e).some(f => !isHomePath(f.path)) : !t.global;
    box.append(el('h3', { className: 'sec-title', textContent: 'Run in the Kiro terminal' }));
    box.append(steps([
      [needsRepo ? 'Open your repo in Kiro, then open a terminal: ' : 'Open any project in Kiro, then open a terminal: ', ...termKeys(), '.'],
      ['Paste the command and press ', kbd('Enter'), '.'],
      ['You should see ', el('code', { textContent: 'Installed:' }), ' and the path. A file that was already there is kept as ', el('code', { textContent: '.bak' }), '.'],
      ['The setup check runs last. Every line should say ', el('code', { textContent: 'PASS' }), ', or ', el('code', { textContent: 'PENDING' }), ' for a step to do in Kiro.']
    ]));
    box.append(codeBlock(shell, buildCommand(e, t, o, s.entries), 'Copy command', { toast: 'Command copied' }));
  } else {
    box.append(el('h3', { className: 'sec-title', textContent: 'Do it by hand' }));
    const ol = el('ol', { className: 'num-steps' });
    if (kit) {
      kitFiles(e).forEach(f => {
        const ft = target(e, f.path, o);
        ol.append(el('li', {}, [el('span', { className: 'manual-row' }, ['Save ', el('code', { textContent: ft.file }), ' in ', el('code', { textContent: displayDir(ft, o) }),
          el('button', { type: 'button', className: 'btn ghost sm', textContent: 'Copy', onClick: () => copyText(f.content, 'Copied ' + ft.file) })])]));
      });
    } else if (t) {
      ol.append(
        el('li', {}, [el('span', {}, ['Choose ', el('b', { textContent: 'Copy file' }), ' above.'])]),
        el('li', {}, [el('span', {}, ['Create the folder ', el('code', { textContent: displayDir(t, o) }), t.global ? '' : ' in your repo root', '.'])]),
        el('li', {}, [el('span', {}, ['Save it there as ', el('code', { textContent: t.file }), '.'])]));
    } else {
      ol.append(el('li', {}, [el('span', {}, ['Choose ', el('b', { textContent: 'Copy file' }), ' above and save it where the summary says.'])]));
    }
    box.append(ol);
  }

  box.append(checksNote(e, o, method === 'manual', shell));
  const retired = retiredNote([e], method === 'manual'); if (retired) box.append(retired);
  if (e.installSteps) {
    const lines = e.installSteps.split('\n').map(x => x.trim()).filter(Boolean);
    const req = lines.filter(x => /^required:/i.test(x)).map(x => x.replace(/^required:\s*/i, ''));
    const opt = lines.filter(x => !/^required:/i.test(x));
    if (req.length) box.append(el('div', { className: 'note amber' }, [el('h4', { textContent: 'Required after installing' }), el('ul', {}, req.map(x => el('li', {}, inlineMd(x))))]));
    if (opt.length) box.append(el('div', { className: 'note' }, [el('h4', { textContent: 'Good to know' }), el('ul', {}, opt.map(x => el('li', {}, inlineMd(x))))]));
  }
  return box;
}

/* What the setup check confirms for this tool, and a command that runs only the check. */
function checksNote(e, o, manual, shell) {
  const list = describeChecks(e, ctx.state.entries);
  const tag = k => k === 'pending' ? 'Kiro step' : k === 'info' ? 'Optional' : 'Check';
  const wasOpen = $('panel')?.querySelector('details.check-cmd')?.open;
  return el('div', { className: 'note' }, [
    el('h4', { textContent: 'Checked after installing' }),
    el('ul', { className: 'check-list' }, list.map(c => el('li', { className: 'cv k-' + c.kind }, [el('span', { className: 'cv-tag', textContent: tag(c.kind) }), el('span', {}, inlineMd(c.text))]))),
    el('details', { className: 'check-cmd', open: !!wasOpen }, [
      el('summary', { className: 'link-btn sm', textContent: manual ? 'Check it after saving the files' : 'Run only the check again' }),
      el('p', { className: 'muted sm', textContent: 'From your repo’s root folder. It changes nothing; PENDING lines are steps to do in Kiro.' }),
      codeBlock(shell, buildCheckBlock([e], o, ctx.state.entries), 'Copy check', { toast: 'Check copied' })
    ])
  ]);
}

/* ---------- test ---------- */
function defaultTest(e) {
  const tag = (e.inclusion || '').match(/#[\w-]+/)?.[0];
  switch (e.category) {
    case 'steering': return [
      tag ? `Open a new Kiro chat and type \`${tag}\`. It should show as attached context.` : 'Open a new Kiro chat.',
      'Ask: "Which steering files are you following right now?"',
      'Give it a small real task in your repo and watch how it works.',
      `Pass: the agent names \`${fileName(e).replace(/\.md$/, '')}\` and behaves like the Overview example.`].join('\n');
    case 'hook': return ['Do the thing that triggers the hook (for example, have the agent save a matching file).', 'Watch the Kiro chat or the hook’s run log.', 'Pass: the hook runs once and does what its summary says.'].join('\n');
    default: return ['Open a new Kiro chat and give it a task this tool is meant for.', 'Pass: the result matches the Overview example.'].join('\n');
  }
}
function renderTest(e) {
  const box = el('div', { className: 'tab-panel' });
  const text = e.testSteps || defaultTest(e);
  const ol = el('ol', { className: 'num-steps' }); let pass = null;
  text.split('\n').map(s => s.trim().replace(/^\d+[.)]\s*|^[-*]\s+/, '')).filter(Boolean).forEach(s => {
    if (/^pass:/i.test(s)) pass = el('p', { className: 'pass' }, [icon('check', 18, { stroke: 3 }), el('span', {}, [el('b', { textContent: 'Pass if ' }), ...inlineMd(s.replace(/^pass:\s*/i, ''))])]);
    else ol.append(el('li', {}, [el('span', {}, inlineMd(s))]));
  });
  box.append(el('h3', { className: 'sec-title', textContent: 'Test it in Kiro' }), ol);
  if (pass) box.append(pass);
  if (!e.testSteps) box.append(el('p', { className: 'muted sm', textContent: 'Standard test for this type.' }));
  return box;
}

/* ---------- file ---------- */
function renderFile(e) {
  const box = el('div', { className: 'tab-panel' });
  if (isKit(e)) kitFiles(e).forEach(f => box.append(codeBlock(f.path, f.content, 'Copy')));
  else box.append(codeBlock(fileName(e), e.content || '(no file contents)', 'Copy', { tall: true }));
  return box;
}

/* ================= package ================= */
function pkgRow(x, entry) {
  if (!entry) return el('li', { className: 'inc-row missing' }, [el('span', { className: 'inc-text' }, [el('span', { className: 'inc-title', textContent: x.id }), el('span', { className: 'inc-why', textContent: 'No longer in the directory.' })])]);
  const p = purposeOf(entry);
  return el('li', {}, [el('button', { type: 'button', className: 'inc-row' + (x.own === false ? ' inherited' : ''), onClick: () => ctx.openDetail(entry.id) }, [
    el('span', { className: 'inc-icon', style: '--h:' + (TINT[p.id] || TINT.other) }, [icon(p.id, 18)]),
    el('span', { className: 'inc-text' }, [el('span', { className: 'inc-title' + (isHashName(entry.title) ? ' mono' : ''), textContent: entry.title || 'Untitled' }), x.why ? el('span', { className: 'inc-why', textContent: x.why }) : null]),
    el('span', { className: 'badge light', textContent: catOf(entry.category).label })
  ])]);
}
function packageSheet(p) {
  if (!p) return el('aside', { className: 'sheet' }, [el('div', { className: 'sheet-scroll' }, [el('p', { textContent: 'That package isn’t available any more.' })])]);
  const s = ctx.state, o = ctx.opts();
  const items = pkgItems(p, s.packages);
  const entries = items.map(x => ctx.entry(x.id)).filter(Boolean);
  const parent = p.extends ? ctx.pkg(p.extends) : null;
  const head = el('div', { className: 'sheet-head', style: '--h:' + (PKG_TINT[p.id] || TINT.other) }, [
    el('div', { className: 'sheet-head-top' }, [el('span', { className: 'sheet-icon' }, [icon('box', 26)]), closeBtn('Close package')]),
    el('div', { className: 'eyebrow', textContent: 'Package · Level ' + (p.level || 1) }),
    el('h2', { id: 'sheet-title', className: 'sheet-title', textContent: p.name || 'Package' })
  ]);
  const body = el('div', { className: 'sheet-body' });
  if (p.tagline) body.append(el('p', { className: 'summary', textContent: p.tagline }));
  const facts = el('dl', { className: 'facts' });
  const fact = (k, v) => v && facts.append(el('div', { className: 'fact' }, [el('dt', { textContent: k }), el('dd', { textContent: v })]));
  fact('Tools', String(entries.length));
  fact('Includes', parent ? `Everything in ${parent.name}, plus ${items.filter(x => x.own).length} more` : 'The core set');
  fact('Who it’s for', p.audience || '');
  fact('Install time', 'Up to 10 minutes');
  body.append(facts);
  body.append(tabs([['items', 'What’s included'], ['install', 'Install all']], s.pkTab, t => { s.pkTab = t; renderDetail($('panel'), ctx); }, 'Package views'));

  if (s.pkTab === 'install') {
    const box = el('div', { className: 'tab-panel', attrs: { role: 'tabpanel' } });
    box.append(el('div', { className: 'inst-controls' }, [seg([['mac', 'Mac'], ['win', 'Windows']], s.os, v => ctx.setPref('os', v), 'Operating system', 'pill')]));
    box.append(el('h3', { className: 'sec-title', textContent: `Install the ${p.name} package` }));
    box.append(el('ol', { className: 'num-steps' }, [
      el('li', {}, [el('span', {}, ['Open your repo in Kiro, then open a terminal: ', ...termKeys(), '.'])]),
      el('li', {}, [el('span', {}, ['Paste the command and press ', kbd('Enter'), '. A command this long can take your terminal 5 to 10 minutes to take in, and it may look stuck. Leave it running.'])]),
      el('li', {}, [el('span', {}, [el('code', { textContent: 'Added:' }), ' marks each new file. ', el('code', { textContent: 'Kept:' }), ' marks files you already had, which aren’t touched.'])]),
      el('li', {}, [el('span', {}, ['The setup check runs last: every line should say ', el('code', { textContent: 'PASS' }), '. ', el('code', { textContent: 'PENDING' }), ' lines are the follow-ups below, to do in Kiro.'])]),
    ]));
    box.append(el('p', { className: 'muted sm', textContent: 'Safe to re-run. Moving up a level later? Run the bigger package’s command: it only adds what’s new.' }));
    box.append(codeBlock(s.os === 'mac' ? 'Terminal (bash / zsh)' : 'PowerShell', buildPackageCommand(p, entries, o, { entries: s.entries, packages: s.packages }), 'Copy command', { toast: 'Command copied' }));
    const retired = retiredNote(entries, false); if (retired) box.append(retired);
    const req = requiredSteps(entries);
    if (req.length) box.append(el('div', { className: 'note amber' }, [el('h4', { textContent: 'Required after installing' }), el('ul', {}, req.map(r => el('li', {}, [el('b', { textContent: r.entry.title + ': ' }), ...inlineMd(r.text)])))]));
    body.append(box);
  } else {
    const box = el('div', { className: 'tab-panel', attrs: { role: 'tabpanel' } });
    const own = items.filter(x => x.own), inherited = items.filter(x => !x.own);
    box.append(section(parent ? `New in ${p.name}` : 'Install these', el('ul', { className: 'inc-list' }, own.map(x => pkgRow(x, ctx.entry(x.id))))));
    const groups = [];
    inherited.forEach(x => { let g = groups.find(g => g.from === x.from); if (!g) groups.push(g = { from: x.from, list: [] }); g.list.push(x); });
    groups.forEach(g => box.append(section(`From ${g.from}`, el('ul', { className: 'inc-list' }, g.list.map(x => pkgRow(x, ctx.entry(x.id)))))));
    const addons = (Array.isArray(p.addons) ? p.addons : []).filter(x => x && x.id && !items.some(i => i.id === x.id));
    if (addons.length) box.append(el('div', { className: 'sec' }, [
      el('h3', { className: 'sec-title', textContent: 'Also consider' }),
      el('p', { className: 'muted sm', textContent: 'Optional. Not in the install command: add these one at a time from their own page.' }),
      el('ul', { className: 'inc-list' }, addons.map(x => pkgRow({ ...x, own: true }, ctx.entry(x.id))))
    ]));
    box.append(el('div', { className: 'actions' }, [el('button', { type: 'button', className: 'btn primary lg', onClick: () => { s.pkTab = 'install'; renderDetail($('panel'), ctx); } }, [`Install all ${entries.length}`, icon('arrow', 16)])]));
    body.append(box);
  }
  return el('aside', { className: 'sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' } }, [el('div', { className: 'sheet-scroll' }, [head, body])]);
}
