/* App shell: loads the data, routes between Get started / Explore, and opens the details panel and the welcome card.
   Routes (the URL hash): #start, #explore, #about (the welcome card over the current page), #<entry id>, #pkg-<package id>.
   The welcome card also opens on every visit, unless the link opens a tool or package. */
import { $, store, icon } from './ui.js';
import { pkgItems } from './commands.js';
import { mountStart, updateStart } from './start.js';
import { mountExplore, updateExplore } from './explore.js';
import { openWelcome, closeWelcome, isWelcomeOpen } from './about.js';
import { renderDetail } from './details.js';

const VIEWS = ['start', 'explore'];
const ABOUT = 'about';
const PKG_PREFIX = 'pkg-';
/* Entries that were merged or renamed: old links open the entry that replaced them. */
const MOVED = { 'explain-mode': 'response-style', 'brief-mode': 'response-style', 'steering-doctor': 'repo-hygiene', 'future-purge': 'repo-hygiene', 'databricks-setup-kit': 'databricks-setup' };
const guessOS = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'mac' : 'win';

const state = {
  entries: [], packages: [], loaded: false, failed: false,
  os: store.get('ko-os', guessOS), scope: store.get('ko-scope', 'project'), method: store.get('ko-method', 'terminal'),
  view: null, detail: null, detailTab: 'overview', pkTab: 'items', detailFromApp: false,
  q: '', filter: 'all',
  start: store.getJSON('ko-start', { pkg: 'starter', step: 0, installed: false, done: false }),
};
const mounted = {};

const ctx = {
  state,
  opts: () => ({ os: state.os, scope: state.scope }),
  entry: id => state.entries.find(e => e.id === id),
  pkg: id => state.packages.find(p => p.id === id),
  pkgEntries: p => pkgItems(p, state.packages).map(x => state.entries.find(e => e.id === x.id)).filter(Boolean),
  /* Which package first includes an entry: 'starter', 'intermediate', 'advanced', 'addon' or null. */
  tierOf(id) {
    const pkgs = [...state.packages].sort((a, b) => (a.level || 0) - (b.level || 0));
    for (const p of pkgs) if ((p.items || []).some(x => x.id === id)) return p.id;
    if (pkgs.some(p => (p.addons || []).some(x => x.id === id))) return 'addon';
    return null;
  },
  setPref(key, val) {
    state[key] = val; store.set('ko-' + key, val);
    updateStart(); if (state.detail) renderDetail($('panel'), ctx);
  },
  saveStart() { store.setJSON('ko-start', state.start); },
  closeWelcome() {
    if (location.hash.slice(1) === ABOUT) history.replaceState(null, '', location.pathname + location.search + '#' + (state.view || 'start'));
    closeWelcome();
  },
  navigate(view) { if (location.hash.slice(1) === view) route(); else location.hash = view; },
  openDetail(id, tab) {
    state.detailFromApp = true; state.detailTab = tab || 'overview'; state.pkTab = 'items';
    if (location.hash.slice(1) === id) route(); else location.hash = id;
  },
  closeDetail() {
    if (state.detailFromApp && history.length > 1) { state.detailFromApp = false; history.back(); return; }
    history.replaceState(null, '', location.pathname + location.search + '#' + (state.view || 'explore'));
    route();
  },
  searchFor(text) {
    state.q = text; state.filter = 'all';
    if (state.detail) { state.detailFromApp = false; history.replaceState(null, '', location.pathname + location.search + '#explore'); }
    ctx.navigate('explore'); updateExplore({ syncInput: true });
  },
};

function isDetailId(id) {
  if (!id) return false;
  if (id.startsWith(PKG_PREFIX)) return !!ctx.pkg(id.slice(PKG_PREFIX.length));
  return !!ctx.entry(id);
}

function showView(view) {
  const changed = state.view !== view;
  state.view = view;
  VIEWS.forEach(v => { $('view-' + v).hidden = v !== view; });
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-current', b.dataset.tab === view ? 'page' : 'false'));
  document.querySelectorAll('[data-tab="about"]').forEach(b => b.removeAttribute('aria-current'));
  if (!mounted[view]) {
    mounted[view] = true;
    ({ start: mountStart, explore: mountExplore })[view]($('view-' + view), ctx);
  }
  if (changed) { try { window.scrollTo({ top: 0 }); } catch { /* old browsers */ } }
}

function route() {
  if (!state.loaded) return;
  const h = decodeURIComponent(location.hash.slice(1));
  if (MOVED[h]) { history.replaceState(null, '', location.pathname + location.search + '#' + MOVED[h]); route(); return; }
  let view = state.view;
  let detail = null;
  const about = h === ABOUT;
  if (VIEWS.includes(h)) view = h;
  else if (isDetailId(h)) { detail = h; if (!view) view = 'explore'; }
  if (!view) view = state.start.done ? 'explore' : 'start';
  if (detail !== state.detail) { if (!detail) state.detailFromApp = false; }
  state.detail = detail;
  showView(view);
  renderDetail($('panel'), ctx);
  if (about) openWelcome(ctx);
  else if (isWelcomeOpen()) closeWelcome();
}

async function loadData() {
  try {
    const [entries, packages] = await Promise.all(['data/entries.json', 'data/packages.json'].map(p => fetch(p).then(r => { if (!r.ok) throw new Error(p); return r.json(); })));
    state.entries = (Array.isArray(entries) ? entries : []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    state.packages = (Array.isArray(packages) ? packages : []).sort((a, b) => (a.level || 0) - (b.level || 0));
  } catch {
    state.failed = true;
    const b = $('banner'); b.textContent = 'Couldn’t load the tools. Reload the page to try again.'; b.hidden = false;
  }
  if (!state.packages.some(p => p.id === state.start.pkg)) state.start.pkg = state.packages[0]?.id || 'starter';
  state.loaded = true;
  $('loading').hidden = true;
  route();
  // The welcome card opens on every visit, unless the link is to a tool or package.
  if (!state.failed && !state.detail) openWelcome(ctx);
}

/* ---------- theme: follows the system setting until the visitor picks one with the header button ---------- */
const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const savedTheme = () => { const t = store.get('ko-theme', null); return t === 'light' || t === 'dark' ? t : null; };
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const meta = $('theme-color'); if (meta) meta.setAttribute('content', theme === 'dark' ? '#0A0B1A' : '#FBFAF7');
  const btn = $('theme-btn'); if (!btn) return;
  const next = theme === 'dark' ? 'light' : 'dark';
  btn.setAttribute('aria-label', `Switch to ${next} theme`); btn.title = `Switch to ${next} theme`;
  btn.replaceChildren(icon(next === 'light' ? 'sun' : 'moon', 18));
}
applyTheme(savedTheme() || (darkQuery && darkQuery.matches ? 'dark' : 'light'));
if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', e => { if (!savedTheme()) applyTheme(e.matches ? 'dark' : 'light'); });
$('theme-btn')?.addEventListener('click', () => {
  const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  store.set('ko-theme', theme); applyTheme(theme);
});

document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', ev => { ev.preventDefault(); ctx.navigate(b.dataset.tab); }));
window.addEventListener('hashchange', route);
loadData();
