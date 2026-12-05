/* Get started: hero, package choice, and the three-step wizard (Install, Check setup, Try it). */
import { el, icon, seg, inlineMd, copyText, termKeys, purposeOf, codeBlock, TINT, PKG_TINT } from './ui.js';
import { buildPackageCommand, pkgItems, requiredSteps } from './commands.js';
import { describeChecks, rerunCommand } from './checks.js';

const SETUP_GUIDE = 'https://github.com/justryan321/kiro-overdrive/blob/main/docs/SETUP.md';
const CHOICE = {
  starter: { title: 'I’m just getting started', body: 'The essentials for every project. You can add more any time.' },
  intermediate: { title: 'I write SQL or post daily standups', body: 'Starter plus Standup, file headers, SQL Review and Databricks setup.' },
};
const STEPS = ['Install', 'Check setup', 'Try it'];

let ctx, root, parts = {}, lastStep = null, showFull = false, openDetails = new Set(), copyTimer = null;

export function mountStart(node, c) {
  ctx = c; root = node; root.replaceChildren();
  const hero = el('section', { className: 'hero' }, [
    el('h1', { className: 'hero-title up' }, [
      'Make your Kiro project',
      el('span', { className: 'cycle-wrap' }, [el('span', { className: 'cycle' }, [
        el('span', { className: 'w1', textContent: 'safer.' }), el('span', { className: 'w2', textContent: 'organised.' }),
        el('span', { className: 'w3', textContent: 'faster.' }), el('span', { className: 'w1', textContent: 'safer.', attrs: { 'aria-hidden': 'true' } })
      ])])
    ]),
    el('p', { className: 'hero-sub up d1', textContent: 'One terminal command adds safety checks, project memory and a set of chat commands to your repo. Allow up to 10 minutes, and it never overwrites your files.' }),
    el('div', { className: 'prereq-row up d2' }, [
      el('span', { textContent: 'You’ll need' }),
      el('span', { className: 'chip-soft violet', textContent: 'Kiro' }),
      el('span', { className: 'chip-soft peach', textContent: 'git' }),
      el('span', { className: 'chip-soft mint', textContent: 'Python 3.8+', title: 'Guardian’s secret scanner and commit check run on Python.' }),
      el('span', { className: 'dot-sep', textContent: '·', attrs: { 'aria-hidden': 'true' } }),
      el('button', { type: 'button', className: 'link-btn', textContent: 'What is this?', onClick: () => ctx.navigate('about') })
    ])
  ]);
  parts.picks = el('section', { className: 'picks up d3', attrs: { 'aria-label': 'Choose a package' } });
  parts.contents = el('div', { className: 'contents up d3' });
  parts.wizard = el('section', { className: 'wizard up d4', attrs: { 'aria-label': 'Setup steps' } });
  root.append(hero, parts.picks, parts.contents, parts.wizard);
  updateStart();
}

export function updateStart() {
  if (!root) return;
  renderPicks(); renderContents(); renderWizard();
}

/* ---------- data helpers ---------- */
function choices() {
  const s = ctx.state;
  const ids = ['starter', 'intermediate'].filter(id => ctx.pkg(id));
  return ids.length ? ids.map(ctx.pkg) : s.packages.slice(0, 2);
}
function currentPkg() { return ctx.pkg(ctx.state.start.pkg) || choices()[0]; }
function setupItems(p) {
  const chain = []; let x = p, depth = 0;
  while (x && depth++ < 6) { chain.unshift(x); x = x.extends ? ctx.pkg(x.extends) : null; }
  const items = chain.flatMap(q => Array.isArray(q.setup) ? q.setup : []);
  const entries = ctx.pkgEntries(p);
  const ids = new Set(entries.map(e => e.id));
  const steps = requiredSteps(entries);
  const out = items.map(it => ({ ...it, details: steps.filter(r => (it.entries || []).includes(r.entry.id)) }))
    .filter(it => !(it.entries || []).length || (it.entries || []).some(id => ids.has(id)));
  // Any required step no setup item covers still gets its own item, so nothing is lost.
  const covered = new Set(items.flatMap(it => it.entries || []));
  steps.filter(r => !covered.has(r.entry.id)).forEach(r => out.push({ id: 'req-' + r.entry.id, title: 'Finish setting up ' + r.entry.title, body: r.text, entries: [r.entry.id], details: [] }));
  return out;
}

/* ---------- package choice ---------- */
function renderPicks() {
  const s = ctx.state.start;
  parts.picks.replaceChildren(...choices().map(p => {
    const on = s.pkg === p.id;
    const n = pkgItems(p, ctx.state.packages).length;
    const copy = CHOICE[p.id] || { title: p.name, body: p.tagline || '' };
    return el('button', {
      type: 'button', className: 'pick' + (on ? ' on' : ''), style: '--h:' + (PKG_TINT[p.id] || TINT.other),
      attrs: { 'aria-pressed': String(on) },
      onClick: () => { if (s.pkg === p.id) return; Object.assign(s, { pkg: p.id, step: 0, installed: false, done: false }); ctx.saveStart(); updateStart(); }
    }, [
      el('span', { className: 'pick-top' }, [
        el('span', { className: 'pick-eyebrow', textContent: `${p.name} · ${n} tools` }),
        on ? el('span', { className: 'pick-check bounce' }, [icon('check', 15, { stroke: 3.5 })]) : null
      ]),
      el('span', { className: 'pick-title', textContent: copy.title }),
      el('span', { className: 'pick-body', textContent: copy.body })
    ]);
  }));
}

/* ---------- what's included ---------- */
function itemRow(entry, why, own) {
  const p = purposeOf(entry);
  return el('li', {}, [el('button', { type: 'button', className: 'inc-row' + (own === false ? ' inherited' : ''), onClick: () => ctx.openDetail(entry.id) }, [
    el('span', { className: 'inc-icon', style: '--h:' + (TINT[p.id] || TINT.other) }, [icon(p.id, 18)]),
    el('span', { className: 'inc-text' }, [el('span', { className: 'inc-title', textContent: entry.title }), why ? el('span', { className: 'inc-why', textContent: why }) : null]),
    icon('arrow', 16, { className: 'inc-go' })
  ])]);
}
function renderContents() {
  const p = currentPkg(); if (!p) { parts.contents.replaceChildren(); return; }
  const items = pkgItems(p, ctx.state.packages);
  const own = items.filter(x => x.own), inherited = items.filter(x => !x.own);
  const find = id => ctx.entry(id);
  const wasOpen = parts.contents.querySelector('details')?.open;
  const body = el('div', { className: 'inc-body' });
  if (inherited.length) {
    const parent = ctx.pkg(p.extends);
    body.append(el('div', { className: 'inc-head', textContent: `New in ${p.name}` }));
    body.append(el('ul', { className: 'inc-list' }, own.map(x => find(x.id) && itemRow(find(x.id), x.why, true))));
    body.append(el('div', { className: 'inc-head', textContent: `Everything in ${parent ? parent.name : 'the level below'}` }));
    body.append(el('ul', { className: 'inc-list' }, inherited.map(x => find(x.id) && itemRow(find(x.id), x.why, false))));
  } else {
    body.append(el('ul', { className: 'inc-list' }, own.map(x => find(x.id) && itemRow(find(x.id), x.why, true))));
  }
  const addons = (p.addons || []).filter(x => x && x.id && find(x.id) && !items.some(i => i.id === x.id));
  if (addons.length) {
    body.append(el('div', { className: 'inc-head', textContent: 'Also consider' }), el('p', { className: 'inc-note', textContent: 'Optional, and not in the command. Add these one at a time from their own page.' }));
    body.append(el('ul', { className: 'inc-list' }, addons.map(x => itemRow(find(x.id), x.why, true))));
  }
  const det = el('details', { className: 'inc', open: !!wasOpen }, [
    el('summary', {}, [el('span', { textContent: `What’s in ${p.name}?` }), el('span', { className: 'inc-count', textContent: `${items.length} tools` }), icon('chevron', 18, { className: 'inc-chev' })]),
    body
  ]);
  parts.contents.replaceChildren(det);
}

/* ---------- wizard ---------- */
function renderWizard() {
  const s = ctx.state.start;
  const p = currentPkg();
  const card = parts.wizard;
  card.replaceChildren();
  if (!p) { card.append(el('p', { className: 'muted', textContent: ctx.state.failed ? 'The setup steps couldn’t load.' : 'No packages yet.' })); return; }
  const setup = setupItems(p);
  const doneArr = [s.installed, s.step > 1, s.done];

  const ol = el('ol', { className: 'stepper' });
  STEPS.forEach((label, i) => {
    const cur = s.step === i, done = doneArr[i] || s.step > i || s.done;
    ol.append(el('li', {}, [
      el('button', { type: 'button', className: 'stepper-btn' + (cur ? ' cur' : '') + (done ? ' done' : ''), attrs: { 'aria-current': cur ? 'step' : 'false' }, onClick: () => goStep(i) }, [
        el('span', { className: 'stepper-badge' }, done && !cur ? [icon('check', 16, { stroke: 3.5 })] : [String(i + 1)]),
        el('span', { className: 'stepper-label', textContent: label })
      ]),
      i < STEPS.length - 1 ? el('span', { className: 'stepper-bar', attrs: { 'aria-hidden': 'true' } }, [el('span', { style: 'width:' + (s.step > i || s.done ? '100%' : '0%') })]) : null
    ]));
  });
  if (s.step < 3) card.append(ol);

  const animate = lastStep !== null && lastStep !== s.step;
  lastStep = s.step;
  const body = el('div', { className: 'step-body' + (animate ? ' step-in' : '') });
  if (s.step === 0) body.append(...stepInstall(p));
  else if (s.step === 1) body.append(...stepCheck(p, setup));
  else if (s.step === 2) body.append(...stepTry());
  else body.append(...stepDone(p));
  card.append(body);

  if (s.step < 3) {
    const nextLabel = ['Next: check setup', 'Next: try it', 'It worked · Finish'][s.step];
    card.append(el('div', { className: 'wizard-nav' }, [
      el('button', { type: 'button', className: 'btn ghost', disabled: s.step === 0, onClick: () => goStep(s.step - 1) }, [icon('back', 16), 'Back']),
      el('button', { type: 'button', className: 'btn primary lg', onClick: () => { if (s.step === 2) { s.done = true; } goStep(s.step + 1); } }, [nextLabel, s.step < 2 ? icon('arrow', 16) : null])
    ]));
  }
}
function goStep(i) {
  const s = ctx.state.start;
  s.step = Math.max(0, Math.min(3, i)); ctx.saveStart(); renderWizard();
  const top = parts.wizard.getBoundingClientRect().top;
  if (top < 0) parts.wizard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function stepInstall(p) {
  const s = ctx.state.start;
  const cmd = buildPackageCommand(p, ctx.pkgEntries(p), ctx.opts(), { entries: ctx.state.entries, packages: ctx.state.packages });
  const lines = cmd.split('\n');
  const mac = ctx.state.os === 'mac';
  const preview = showFull ? cmd : lines.slice(0, 7).join('\n') + (lines.length > 7 ? '\n…' : '');
  const copyBtn = el('button', { type: 'button', className: 'btn dark xl' + (s.installed ? ' was-copied' : '') }, [icon('copy', 18), s.installed ? `Copy the ${p.name} command again` : `Copy the ${p.name} command`]);
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(cmd, 'Command copied. Paste it in the Kiro terminal.');
    if (!ok) return;
    s.installed = true; ctx.saveStart();
    copyBtn.classList.add('flash'); copyBtn.replaceChildren(icon('check', 18, { stroke: 3 }), 'Copied! Now paste it');
    clearTimeout(copyTimer); copyTimer = setTimeout(() => renderWizard(), 2000);
  });
  return [
    el('h2', { className: 'step-title', textContent: 'Paste one command' }),
    el('p', { className: 'step-lead' }, ['Open your repo in Kiro, then open a terminal with ', ...termKeys(), '. Paste the command and press ', el('kbd', { textContent: 'Enter' }), '. Run it from your repo’s root folder.']),
    el('div', { className: 'cmd-box' }, [
      el('div', { className: 'cmd-head' }, [
        seg([['mac', 'Mac'], ['win', 'Windows']], ctx.state.os, v => ctx.setPref('os', v), 'Operating system', 'pill'),
        el('span', { className: 'cmd-shell', textContent: mac ? 'Terminal · bash / zsh' : 'PowerShell' })
      ]),
      el('pre', { className: 'cmd-pre' + (showFull ? ' full' : ''), textContent: preview, attrs: { tabindex: '0', 'aria-label': 'Install command' } }),
      el('button', { type: 'button', className: 'link-btn sm', textContent: showFull ? 'Hide the full command' : `Show the full command (${lines.length} lines)`, onClick: () => { showFull = !showFull; renderWizard(); } })
    ]),
    el('div', { className: 'step-actions' }, [copyBtn]),
    el('ul', { className: 'step-notes' }, [
      el('li', {}, [el('b', { textContent: 'Give it up to 10 minutes. ' }), `The command is ${lines.length.toLocaleString('en-US')} lines, so the terminal can take 5 to 10 minutes to take it in, and it may look stuck while it does${mac ? ' (zsh shows ' : '.'}`, mac ? el('code', { textContent: '>....' }) : null, mac ? ').' : null, ' Leave it running. It’s done when you see ', el('code', { textContent: 'Install verified' }), ' or ', el('code', { textContent: 'Setup complete' }), '.']),
      mac ? el('li', {}, ['Faster on Mac: copy the command, then run ', el('code', { textContent: 'pbpaste > /tmp/kiro-install.sh && bash /tmp/kiro-install.sh' }), ' from your repo’s root folder instead of pasting it. It finishes in a few seconds.']) : null,
      el('li', {}, ['You’ll see ', el('code', { textContent: 'Added:' }), ' for each new file and ', el('code', { textContent: 'Kept:' }), ' for files you already had. Nothing of yours is overwritten.']),
      el('li', {}, ['It ends with a setup check: one ', el('code', { textContent: 'PASS' }), ' line for each thing that’s confirmed working. More on that in the next step.']),
      el('li', { textContent: 'Safe to re-run. Moving up a package later? Run the bigger package’s command: it only adds what’s new.' }),
      el('li', {}, ['Prefer the installer script? ', el('a', { href: SETUP_GUIDE, target: '_blank', rel: 'noopener', textContent: 'Follow the setup guide' }), '.'])
    ])
  ];
}

const VERDICTS = [
  ['PASS', 'ok', 'Confirmed working. Nothing to do.'],
  ['PENDING', 'wait', 'A step only you can do in Kiro. It’s listed below and turns to PASS once done.'],
  ['FAIL', 'bad', 'Something’s missing or broken. The line ends with the fix after ->.'],
];
function stepCheck(p, setup) {
  const o = ctx.opts();
  const mac = ctx.state.os === 'mac';
  const entries = ctx.pkgEntries(p);
  const groups = entries.map(e => ({ e, list: describeChecks(e, ctx.state.entries) }));
  const total = groups.reduce((n, g) => n + g.list.filter(c => c.kind !== 'info').length, 0);
  const todo = el('ol', { className: 'todo' }, setup.map(it => {
    const open = openDetails.has(it.id);
    return el('li', { className: 'todo-item' }, [
      el('span', { className: 'todo-title' }, [...inlineMd(it.title), it.optional ? el('span', { className: 'tag-opt', textContent: 'Optional' }) : null]),
      el('span', { className: 'todo-body' }, inlineMd(it.body)),
      it.details && it.details.length ? el('button', { type: 'button', className: 'link-btn sm', attrs: { 'aria-expanded': String(open) }, textContent: open ? 'Hide details' : 'Show details', onClick: () => { open ? openDetails.delete(it.id) : openDetails.add(it.id); renderWizard(); } }) : null,
      open ? el('ul', { className: 'check-details fade' }, it.details.map(r => el('li', {}, [el('b', { textContent: r.entry.title + ': ' }), ...inlineMd(r.text)]))) : null
    ]);
  }));
  const wasOpen = parts.wizard.querySelector('details.covers')?.open;
  const covers = el('details', { className: 'covers', open: !!wasOpen }, [
    el('summary', {}, [el('span', { textContent: `Everything the check covers (${total} checks)` }), icon('chevron', 18, { className: 'inc-chev' })]),
    el('div', { className: 'covers-body' }, groups.map(g => el('div', { className: 'covers-group' }, [
      el('h4', { textContent: g.e.title }),
      el('ul', {}, g.list.map(c => el('li', { className: 'cv k-' + c.kind }, [
        el('span', { className: 'cv-tag', textContent: c.kind === 'pending' ? 'Kiro step' : c.kind === 'info' ? 'Optional' : 'Check' }),
        el('span', {}, inlineMd(c.text))
      ])))
    ])))
  ]);
  return [
    el('h2', { className: 'step-title', textContent: 'Check your setup' }),
    el('p', { className: 'step-lead', textContent: 'The install command ended with a setup check that confirms each tool works: files in place, hooks valid and switched on, Guardian’s scanner blocking a test secret. No need to check anything by hand.' }),
    el('ul', { className: 'verdicts' }, VERDICTS.map(([word, cls, text]) => el('li', {}, [el('code', { className: 'verdict ' + cls, textContent: word }), el('span', { textContent: text })]))),
    el('h3', { className: 'sec-title sub', textContent: 'Steps to do in Kiro' }),
    el('p', { className: 'step-lead sm', textContent: 'These show as PENDING until you’ve done them. The check notices on its own; just run it again.' }),
    todo,
    el('h3', { className: 'sec-title sub', textContent: 'Run the check again' }),
    el('p', { className: 'step-lead sm' }, ['From your repo’s root folder, in the Kiro terminal (', ...termKeys(), '). Setup is complete when it says ', el('code', { textContent: 'Setup complete: all checks passed' }), '.']),
    el('div', { className: 'cmd-head' }, [seg([['mac', 'Mac'], ['win', 'Windows']], ctx.state.os, v => ctx.setPref('os', v), 'Operating system', 'pill')]),
    codeBlock(mac ? 'Terminal · bash / zsh' : 'PowerShell', rerunCommand(p, o), 'Copy', { toast: 'Command copied. Paste it in the Kiro terminal.' }),
    covers
  ];
}

function stepTry() {
  const e = ctx.entry('overdrive-help');
  const tag = (e && (e.inclusion || '').match(/#[\w-]+/)?.[0]) || '#overdrive-help';
  const prompt = [tag, (e && e.examplePrompt || '').trim()].filter(Boolean).join(' ');
  return [
    el('h2', { className: 'step-title', textContent: 'Try your first command' }),
    el('p', { className: 'step-lead' }, ['In a Kiro chat, type ', el('code', { className: 'code-violet', textContent: tag }), '. It lists every command, rule and hook you just installed, with one line on each, something like this:']),
    el('div', { className: 'chat' }, [
      el('div', { className: 'bubble me', textContent: prompt }),
      el('div', { className: 'bubble typing', attrs: { 'aria-hidden': 'true' } }, [el('span', { className: 'tdot' }), el('span', { className: 'tdot' }), el('span', { className: 'tdot' })]),
      el('div', { className: 'bubble kiro reply' }, [el('span', { className: 'kiro-tag', textContent: 'Kiro' }), el('pre', { textContent: (e && e.exampleReply) || 'Every command, rule and hook in this repo, one line each.' })])
    ]),
    el('p', { className: 'step-foot' }, ['More to try: ', el('code', { textContent: '#changelog' }), ' drafts release notes after a merge, ', el('code', { textContent: '#onboard' }), ' tours the repo, business context first, and ', el('code', { textContent: '#brain-recall' }), ' finds what Kiro already knows, with sources.'])
  ];
}

function stepDone(p) {
  const s = ctx.state.start;
  const n = pkgItems(p, ctx.state.packages).length;
  const more = Math.max(0, ctx.state.entries.length - n);
  const burst = ['#A78BFA', '#FDBA74', '#6EE7B7', '#7DD3FC', '#F9A8D4', '#FDE68A'].map((c, i) => {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    return el('span', { className: 'burst', style: `background:${c};--x:${Math.round(Math.cos(a) * 74)}px;--y:${Math.round(Math.sin(a) * 60)}px;animation-delay:${i * 30}ms` });
  });
  return [
    el('div', { className: 'done' }, [
      el('div', { className: 'done-mark' }, [...burst, el('span', { className: 'done-check bounce' }, [icon('check', 44, { stroke: 3 })])]),
      el('h2', { className: 'done-title', textContent: 'Your project is ready.' }),
      el('p', { className: 'done-sub', textContent: `${n} tools installed. ${more} more in Explore when you want them.` }),
      el('div', { className: 'done-actions' }, [
        el('button', { type: 'button', className: 'btn primary lg', onClick: () => ctx.navigate('explore') }, ['Explore more tools', icon('arrow', 16)]),
        el('button', { type: 'button', className: 'link-btn', textContent: 'Set up another project', onClick: () => { Object.assign(s, { step: 0, installed: false, done: false }); ctx.saveStart(); renderWizard(); } })
      ])
    ])
  ];
}
