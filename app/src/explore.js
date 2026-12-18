/* Explore: packages row, search, purpose filters, and tool tiles grouped by purpose. */
import { el, icon, inlineMd, PURPOSES, OTHER_PURPOSE, purposeOf, catOf, TINT, PKG_TINT, isHashName, commandOf, isHidden, SECRET_QUERY } from './ui.js';
import { pkgItems, kitFiles } from './commands.js';

const TIER_LABEL = { starter: 'In Starter', intermediate: 'Intermediate', addon: 'Add-on' };
let ctx, parts = {}, firstPaint = true;

export function mountExplore(root, c) {
  ctx = c; root.replaceChildren();
  const n = ctx.state.entries.filter(e => !isHidden(e)).length;
  const input = el('input', { type: 'search', id: 'search', placeholder: 'Search by name, tag or file', autocomplete: 'off', value: ctx.state.q });
  input.addEventListener('input', () => { ctx.state.q = input.value; updateExplore(); });
  parts.input = input;
  parts.count = el('span', { className: 'ex-count' });
  parts.packages = el('div', { className: 'pk-row' });
  parts.chips = el('div', { className: 'chips', attrs: { role: 'group', 'aria-label': 'Filter by purpose' } });
  parts.results = el('div', { className: 'results', attrs: { 'aria-live': 'polite' } });
  root.append(
    el('header', { className: 'ex-head' }, [
      el('h1', { className: 'ex-title up', textContent: 'All tools' }),
      el('p', { className: 'ex-sub up d1' }, [`${n} tools. Each one installs on its own, or grab a whole package. Tiles marked `, el('span', { className: 'badge dark', textContent: 'In Starter' }), ' come with the Starter package.'])
    ]),
    el('section', { className: 'ex-packages up d2', attrs: { 'aria-labelledby': 'pk-h' } }, [
      el('div', { className: 'sec-head' }, [el('h2', { id: 'pk-h', textContent: 'Packages' }), el('p', { textContent: 'Each level includes the one before it and installs with one command.' })]),
      parts.packages
    ]),
    el('div', { className: 'toolbar up d3' }, [
      el('label', { className: 'search' }, [icon('search', 18), el('span', { className: 'sr-only', textContent: 'Search the tools' }), input, parts.count]),
      parts.chips
    ]),
    parts.results
  );
  renderPackages();
  updateExplore();
  firstPaint = false;
}

export function updateExplore(opts = {}) {
  if (!parts.results) return;
  if (opts.syncInput && parts.input) parts.input.value = ctx.state.q;
  renderChips(); renderResults();
}

function searchText(e) {
  return [purposeOf(e).label, catOf(e.category).label, e.title, e.summary, (e.tags || []).join(' '), e.content, e.path, e.inclusion,
    ...kitFiles(e).map(f => f.path + ' ' + f.content)].join(' ').toLowerCase();
}
function matching() {
  const q = ctx.state.q.trim().toLowerCase();
  if (q === SECRET_QUERY) return ctx.state.entries.filter(isHidden);
  return ctx.state.entries.filter(e => !isHidden(e) && (!q || searchText(e).includes(q)));
}

function renderPackages() {
  const pkgs = ctx.state.packages;
  const top = Math.max(1, ...pkgs.map(p => p.level || 1));
  parts.packages.replaceChildren(...pkgs.map(p => {
    const items = pkgItems(p, pkgs).filter(x => ctx.entry(x.id));
    const parent = p.extends ? ctx.pkg(p.extends) : null;
    const own = items.filter(x => x.own).length;
    return el('button', { type: 'button', className: 'pk-card tile', style: '--h:' + (PKG_TINT[p.id] || TINT.other), onClick: () => ctx.openDetail('pkg-' + p.id, 'items') }, [
      el('span', { className: 'pk-top' }, [
        el('span', { className: 'pk-icon' }, [icon('box', 20)]),
        el('span', { className: 'pk-level', attrs: { 'aria-label': `Level ${p.level || 1} of ${top}` } }, Array.from({ length: top }, (_, k) => k + 1).map(i => el('i', { className: i <= (p.level || 1) ? 'on' : '' })))
      ]),
      el('span', { className: 'pk-name', textContent: p.name }),
      el('span', { className: 'pk-tag', textContent: p.tagline || '' }),
      el('span', { className: 'pk-foot' }, [el('b', { textContent: `${items.length} tools` }), parent ? ` · ${parent.name} + ${own} more` : ''])
    ]);
  }));
}

function renderChips() {
  const base = matching();
  const opts = [{ id: 'all', label: 'Everything', n: base.length }, ...[...PURPOSES, OTHER_PURPOSE].map(p => ({ ...p, n: base.filter(e => purposeOf(e).id === p.id).length })).filter(p => p.n > 0 || ctx.state.filter === p.id)];
  parts.chips.replaceChildren(...opts.map(o => el('button', {
    type: 'button', className: 'chip', style: o.id !== 'all' && ctx.state.filter !== o.id ? '--h:' + (TINT[o.id] || TINT.other) : '',
    attrs: { 'aria-pressed': String(ctx.state.filter === o.id) },
    onClick: () => { ctx.state.filter = o.id; updateExplore(); }
  }, [o.label, el('span', { className: 'chip-n', textContent: String(o.n) })])));
}

function tile(e, i) {
  const p = purposeOf(e);
  const tier = ctx.tierOf(e.id);
  const cmd = commandOf(e);
  return el('button', {
    type: 'button', className: 'tool tile' + (firstPaint ? ' up' : ''), style: `--h:${TINT[p.id] || TINT.other};${firstPaint ? `animation-delay:${Math.min(i, 12) * 40}ms` : ''}`,
    onClick: () => ctx.openDetail(e.id)
  }, [
    el('span', { className: 'tool-top' }, [
      el('span', { className: 'tool-icon' }, [icon(p.id, 20)]),
      el('span', { className: 'tool-badges' }, [
        el('span', { className: 'badge light', textContent: catOf(e.category).label }),
        tier ? el('span', { className: 'badge ' + (tier === 'starter' ? 'dark' : 'light'), textContent: TIER_LABEL[tier] }) : null
      ])
    ]),
    el('span', { className: 'tool-title' + (isHashName(e.title) ? ' mono' : ''), textContent: e.title || 'Untitled' }),
    el('span', { className: 'tool-sum' }, inlineMd(e.summary || '')),
    el('span', { className: 'tool-foot' }, [
      el('span', { className: 'cmd-chip', textContent: cmd }),
      ...(e.tags || []).slice(0, 2).map(t => el('span', { className: 'tool-tag', textContent: t }))
    ])
  ]);
}

function renderResults() {
  const s = ctx.state;
  const box = parts.results;
  const all = matching();
  const items = all.filter(e => s.filter === 'all' || purposeOf(e).id === s.filter);
  parts.count.textContent = s.q.trim() ? `${items.length} found` : '';
  if (!s.entries.length) { box.replaceChildren(el('div', { className: 'empty', textContent: s.failed ? 'The tools couldn’t load. Reload the page to try again.' : 'No tools yet.' })); return; }
  if (!items.length) {
    box.replaceChildren(el('div', { className: 'empty' }, [
      el('p', { textContent: 'Nothing matches that search or filter.' }),
      el('button', { type: 'button', className: 'btn ghost', textContent: 'Clear search and filters', onClick: () => { s.q = ''; s.filter = 'all'; updateExplore({ syncInput: true }); } })
    ]));
    return;
  }
  const order = e => (ctx.tierOf(e.id) === 'starter' ? 0 : 1);
  let i = 0;
  const groups = [...PURPOSES, OTHER_PURPOSE].map(p => ({ p, list: items.filter(e => purposeOf(e).id === p.id).sort((a, b) => order(a) - order(b)) })).filter(g => g.list.length);
  box.replaceChildren(...groups.map(g => el('section', { className: 'group', attrs: { 'aria-label': g.p.label } }, [
    el('div', { className: 'group-head' }, [
      el('span', { className: 'group-dot', style: '--h:' + (TINT[g.p.id] || TINT.other) }, [icon(g.p.id, 16)]),
      el('h2', { textContent: g.p.label }),
      el('span', { className: 'group-n', textContent: String(g.list.length) })
    ]),
    el('p', { className: 'group-desc', textContent: g.p.desc }),
    el('div', { className: 'tool-grid' }, g.list.map(e => tile(e, i++)))
  ])));
}
