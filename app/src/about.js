/* About: the welcome slide-card. It opens on every visit and from the About tab, over whatever page is underneath.
   Five slides (what it is, Security, Memory, Efficiency, Get started); the last one has a 5-second looping animation
   of copying the Intermediate command and installing it in Kiro. The animation is CSS (styles.css, "welcome"), not a video. */
import { $, el, icon } from './ui.js';
import { updateStart } from './start.js';

const SLIDES = [
  { tint: 'brand', icon: 'box', kicker: 'Welcome', title: 'What is Kiro Overdrive?', body: 'A set of steering files, commands and hooks to jump-start your next Kiro project. You install it with one terminal command, and you’re ready to go.', points: ['Added to your repo, never overwrites your files', 'Works on Mac and Windows', 'Pick only the tools you want later in Explore'], visual: introVisual },
  { tint: 'violet', icon: 'safety', kicker: 'Security', title: 'Kiro asks before anything risky', body: 'Kiro checks with you before it deletes, truncates or touches production, and Guardian blocks secrets from reaching files, tickets or commits.', points: ['Asks before destructive or prod commands', 'Guardian scans for keys and tokens', 'Never posts on your behalf without asking'], visual: securityVisual },
  { tint: 'peach', icon: 'memory', kicker: 'Memory', title: 'A new chat doesn’t start from zero', body: 'Your stack, conventions and decisions are kept in the repo, so Kiro picks up where you left off. New files get a header saying what they’re for.', points: ['Project brain and decisions log in .kiro/', 'Meeting decisions saved to one running file', '#brain-recall finds what it knows, with sources'], visual: memoryVisual },
  { tint: 'mint', icon: 'comms', kicker: 'Efficiency', title: 'Status updates in one command', body: 'Type #standup, #meeting-notes or #changelog and get a draft you can paste into Teams or Jira.', points: ['Standups from your commits and Jira', 'Meeting transcripts into to-dos and decisions', 'Changelogs and a Teams post after a merge'], visual: efficiencyVisual },
  { tint: 'sky', icon: 'arrow', kicker: 'Get started', title: 'Install Intermediate in under 10 minutes', body: 'Pick Intermediate, copy the command, and paste it in Kiro’s terminal. The paste can take several minutes to go through. It ends with a setup check, so you know it worked.', visual: installFilm, cta: true },
];

let ctx = null, root = null, track = null, dots = null, nextBtn = null, backBtn = null;
let index = 0, width = 0, returnFocus = null, observers = [];

export const isWelcomeOpen = () => !!(root && !root.hidden);

export function openWelcome(c) {
  ctx = c; root = $('welcome');
  if (!root) return;
  if (isWelcomeOpen()) { go(0, false); return; }
  returnFocus = document.activeElement;
  index = 0;
  root.replaceChildren(el('div', { className: 'wc-backdrop fade', onClick: () => ctx.closeWelcome() }), card());
  root.hidden = false; $('app').inert = true; document.body.classList.add('locked');
  document.addEventListener('keydown', onKey);
  paint();
  root.querySelector('.wc-card').focus();
}

export function closeWelcome() {
  if (!isWelcomeOpen()) return;
  observers.forEach(o => o.disconnect()); observers = [];
  document.removeEventListener('keydown', onKey);
  root.replaceChildren(); root.hidden = true;
  $('app').inert = false; document.body.classList.remove('locked');
  if (returnFocus && document.contains(returnFocus) && returnFocus !== document.body) returnFocus.focus();
}

function onKey(ev) {
  if (ev.key === 'Escape') { ev.preventDefault(); ctx.closeWelcome(); }
  else if (ev.key === 'ArrowRight' && !isField(ev.target)) { ev.preventDefault(); go(index + 1); }
  else if (ev.key === 'ArrowLeft' && !isField(ev.target)) { ev.preventDefault(); go(index - 1); }
}
const isField = t => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);

/* ---------- card and navigation ---------- */
function card() {
  track = el('div', { className: 'wc-track' }, SLIDES.map(slide));
  dots = el('div', { className: 'wc-dots' }, SLIDES.map((s, n) => el('button', { type: 'button', attrs: { 'aria-label': `Go to slide ${n + 1}: ${s.kicker}` }, onClick: () => go(n) })));
  backBtn = el('button', { type: 'button', className: 'wc-back', textContent: 'Back', onClick: () => go(index - 1) });
  nextBtn = el('button', { type: 'button', className: 'btn dark', onClick: () => index === SLIDES.length - 1 ? ctx.closeWelcome() : go(index + 1) });
  const ro = new ResizeObserver(() => { width = track.clientWidth; track.scrollTo({ left: index * width, behavior: 'instant' }); });
  ro.observe(track); observers.push(ro);
  track.addEventListener('scroll', () => {
    if (!width || track.clientWidth !== width) return;
    const n = Math.round(track.scrollLeft / width);
    if (n !== index) { index = n; paint(); }
  }, { passive: true });
  return el('div', { className: 'wc-card', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-roledescription': 'carousel', 'aria-label': 'Welcome to Kiro Overdrive', tabindex: '-1' } }, [
    el('button', { type: 'button', className: 'wc-skip', textContent: 'Skip intro', onClick: () => ctx.closeWelcome() }),
    track,
    el('div', { className: 'wc-foot' }, [backBtn, dots, nextBtn])
  ]);
}

function go(n, smooth = true) {
  index = Math.max(0, Math.min(SLIDES.length - 1, n));
  track.scrollTo({ left: index * track.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
  paint();
}

function paint() {
  [...dots.children].forEach((d, n) => d.setAttribute('aria-current', String(n === index)));
  [...track.children].forEach((s, n) => { s.inert = n !== index; });
  backBtn.disabled = index === 0;
  nextBtn.replaceChildren(...(index === SLIDES.length - 1 ? ['Done'] : ['Next', icon('arrow', 16)]));
}

function slide(s, n) {
  return el('section', { className: 'wc-slide t-' + s.tint, attrs: { 'aria-roledescription': 'slide', 'aria-label': `${n + 1} of ${SLIDES.length}: ${s.kicker}` } }, [
    el('div', { className: 'wc-vis' }, [s.visual()]),
    el('div', { className: 'wc-txt' }, [
      el('span', { className: 'wc-kicker' }, [el('span', { className: 'wc-ic' }, [icon(s.icon, 18)]), s.kicker]),
      el('h2', { className: 'wc-title', textContent: s.title }),
      el('p', { textContent: s.body }),
      s.points && el('ul', { className: 'wc-points' }, s.points.map(p => el('li', {}, [icon('check', 16, { stroke: 3 }), p]))),
      s.cta && el('div', { className: 'wc-ctas' }, [
        el('button', { type: 'button', className: 'btn dark', onClick: installIntermediate }, ['Install Intermediate', icon('arrow', 16)]),
        el('button', { type: 'button', className: 'btn ghost', textContent: 'Explore tools', onClick: () => { ctx.closeWelcome(); ctx.navigate('explore'); } })
      ])
    ])
  ]);
}

function installIntermediate() {
  if (ctx.pkg('intermediate')) {
    ctx.state.start = { pkg: 'intermediate', step: 0, installed: false, done: false };
    ctx.saveStart(); updateStart();
  }
  ctx.closeWelcome(); ctx.navigate('start');
}

/* ---------- slide pictures (sample content) ---------- */
const span = (className, textContent) => el('span', { className, textContent });
const code = t => el('code', { textContent: t });

function introVisual() {
  const row = (tint, ic, title, sub) => el('div', { className: 'wc-row' }, [
    el('span', { className: 'wc-ic t-' + tint }, [icon(ic, 20)]),
    el('div', {}, [el('b', { textContent: title }), el('small', { textContent: sub })])
  ]);
  return el('div', { className: 'wc-stack' }, [
    row('violet', 'plan', 'Steering files', 'How Kiro works in your repo'),
    row('peach', 'comms', 'Commands', '#overdrive-help · #standup · #onboard'),
    row('mint', 'check', 'Hooks', 'Run on save and when a chat starts'),
  ]);
}

function securityVisual() {
  return el('div', { className: 'wc-mini' }, [
    span('wc-who', 'Kiro'),
    el('p', {}, ['This runs ', code('DELETE FROM orders'), ' on ', el('b', { textContent: 'prod' }), '. Go ahead?']),
    el('div', { className: 'wc-q' }, [span('', 'Cancel'), span('go', 'Run it')]),
    el('div', { className: 'wc-block' }, [icon('safety', 18), el('span', {}, ['Guardian blocked an AWS key in ', code('config.py')])])
  ]);
}

function memoryVisual() {
  const line = (k, v) => el('div', {}, [el('b', { textContent: k }), ' ' + v]);
  return el('div', { className: 'wc-mini' }, [
    span('wc-who', 'New chat · loaded from your repo'),
    el('div', {}, [span('wc-chip', 'project-brain.md'), span('wc-chip', 'decisions-log.md')]),
    el('div', { className: 'wc-draft' }, [line('Stack', 'dbt + Databricks'), line('Conventions', 'snake_case, CTEs over subqueries'), line('Decisions', '14 logged, latest 2 Dec')])
  ]);
}

function efficiencyVisual() {
  return el('div', { className: 'wc-mini' }, [
    span('wc-bubble', '#standup'),
    el('div', { className: 'wc-draft' }, [
      el('div', {}, [el('b', { textContent: 'Yesterday' }), ' Fixed the fan-out join in ', code('orders_daily'), ' (DATA-412)']),
      el('div', {}, [el('b', { textContent: 'Today' }), ' Spec for DATA-418 from the Jira ticket']),
      el('div', {}, [el('b', { textContent: 'Blockers' }), ' None'])
    ]),
    el('div', { className: 'wc-q' }, [span('go', 'Copy for Teams')])
  ]);
}

/* The 5-second install loop. Drawn on a fixed 480×300 canvas and scaled to fit; timings live in styles.css. */
function installFilm() {
  const cv = el('div', { className: 'wc-cv', attrs: { 'aria-hidden': 'true' } }, [
    el('div', { className: 'f-s1' }, [
      el('h4', { textContent: 'Pick a package' }),
      el('div', { className: 'f-pk f-pk1' }, [el('b', { textContent: 'Starter' }), span('', 'I’m just getting started. The essentials for every project.')]),
      el('div', { className: 'f-pk f-pk2' }, [el('b', { textContent: 'Intermediate' }), span('', 'I write SQL or work from Jira. Starter + 3 tools.')]),
      el('div', { className: 'f-btn' }, [
        el('span', { className: 'f-l1' }, [icon('copy', 16), 'Copy the Starter command']),
        el('span', { className: 'f-l2' }, [icon('copy', 16), 'Copy the Intermediate command']),
        el('span', { className: 'f-l3' }, [icon('check', 16, { stroke: 3 }), 'Copied! Now paste it'])
      ]),
      el('div', { className: 'f-hint' }, ['Open your repo in Kiro, then a terminal with ', el('kbd', { textContent: 'Ctrl' }), ' + ', el('kbd', { textContent: '`' })])
    ]),
    el('div', { className: 'f-s2' }, [
      el('div', { className: 'f-bar' }, [el('i'), el('i'), el('i'), el('em', { textContent: 'Kiro · my-repo' })]),
      el('div', { className: 'f-ed' }, [
        el('div', { className: 'f-tree' }, [span('', 'my-repo'), span('', '  models/'), span('f-new', '  .kiro/'), span('f-new', '    steering/'), span('f-new', '    hooks/'), span('', '  README.md')]),
        el('div', { className: 'f-code' }, [70, 52, 84, 40, 66].map(w => el('i', { style: `width:${w}%` })))
      ]),
      el('div', { className: 'f-term' }, [
        el('div', { className: 'f-th', textContent: 'TERMINAL · zsh' }),
        ...[
          '$ : \'Kiro Overdrive · Intermediate (9 tools)\' …',
          'Installed: .kiro/steering/no-surprises.md',
          'Installed: .kiro/hooks/sql-check-on-save.json',
          'Installed: .kiro/steering/atlassian-setup.md  +6 more',
          'Checking setup… files ✓ hooks ✓ Guardian ✓',
          'Setup complete: all checks passed'
        ].map((t, n) => el('div', { className: `f-tl f-t${n}${n === 5 ? ' ok' : ''}`, textContent: t }))
      ]),
      el('div', { className: 'f-kbd' }, ['Paste with ', el('kbd', { textContent: '⌘' }), ' ', el('kbd', { textContent: 'V' }), ', then ', el('kbd', { textContent: 'Enter' })]),
      el('div', { className: 'f-badge' }, [icon('check', 14, { stroke: 3 }), 'Installed'])
    ]),
    cursor()
  ]);

  const screen = el('div', { className: 'wc-screen', attrs: { role: 'img', 'aria-label': 'Animation: pick Intermediate, copy its command, paste it in the Kiro terminal, and the setup check passes.' } }, [cv]);
  const ro = new ResizeObserver(() => { cv.style.transform = `scale(${screen.clientWidth / 480})`; });
  ro.observe(screen); observers.push(ro);

  const film = el('div', { className: 'wc-film' });
  const pause = el('button', { type: 'button' });
  const setPaused = p => { film.classList.toggle('paused', p); pause.replaceChildren(icon(p ? 'play' : 'pause', 12, { stroke: 3 }), p ? 'Play' : 'Pause'); };
  pause.addEventListener('click', () => setPaused(!film.classList.contains('paused')));
  const replay = el('button', { type: 'button', textContent: 'Replay', onClick: () => {
    setPaused(false);
    const all = [cv, ...cv.querySelectorAll('*'), film.querySelector('.wc-prog i')];
    all.forEach(x => { x.style.animation = 'none'; });
    void film.offsetWidth;
    all.forEach(x => { x.style.animation = ''; });
  } });
  setPaused(false);
  film.append(screen, el('div', { className: 'wc-prog' }, [el('i')]), el('div', { className: 'wc-fctl' }, [pause, replay, span('', '0:05 · loops')]));
  return film;
}

function cursor() {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('class', 'f-cursor'); s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M4 2l15 9-7 1.5L9 20z'); p.setAttribute('fill', '#fff'); p.setAttribute('stroke', '#18181B'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linejoin', 'round');
  s.append(p);
  return s;
}
