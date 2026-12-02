/* App shell: loads the data, routes between Get started / Explore / About, and opens the details panel.
   Routes (the URL hash): #start, #explore, #about, #<entry id>, #pkg-<package id>. */
import { $, store } from './ui.js';
import { pkgItems } from './commands.js';
import { mountStart, updateStart } from './start.js';
import { mountExplore, updateExplore } from './explore.js';
import { mountAbout } from './about.js';
import { renderDetail } from './details.js';

const VIEWS = ['start', 'explore', 'about'];
const PKG_PREFIX = 'pkg-';
const guessOS = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'mac' : 'win';

const state = {
  entries: [], packages: [], loaded: false, failed: false,
  os: store.get('ko-os', guessOS), scope: store.get('ko-scope', 'project'), method: store.get('ko-method', 'terminal'),
  view: null, detail: null, detailTab: 'overview', pkTab: 'items', detailFromApp: false,
  q: '', filter: 'all',
  start: store.getJSON('ko-start', { pkg: 'starter', step: 0, installed: false, checks: {}, done: false }),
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
  if (!mounted[view]) {
    mounted[view] = true;
    ({ start: mountStart, explore: mountExplore, about: mountAbout })[view]($('view-' + view), ctx);
  }
  if (changed) { try { window.scrollTo({ top: 0 }); } catch { /* old browsers */ } }
}

function route() {
  if (!state.loaded) return;
  const h = decodeURIComponent(location.hash.slice(1));
  let view = state.view;
  let detail = null;
  if (VIEWS.includes(h)) view = h;
  else if (isDetailId(h)) { detail = h; if (!view) view = 'explore'; }
  if (!view) view = state.start.done ? 'explore' : 'start';
  if (detail !== state.detail) { if (!detail) state.detailFromApp = false; }
  state.detail = detail;
  showView(view);
  renderDetail($('panel'), ctx);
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
}

document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', ev => { ev.preventDefault(); ctx.navigate(b.dataset.tab); }));
window.addEventListener('hashchange', route);
loadData();
