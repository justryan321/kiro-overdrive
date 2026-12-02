/* Shared helpers: DOM building, icons, copy and toast, saved preferences, and the catalog's labels. */

export const $ = id => document.getElementById(id);

export function el(tag, props = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'attrs') { for (const [a, b] of Object.entries(v)) if (b != null && b !== false) n.setAttribute(a, b === true ? '' : String(b)); }
    else if (k === 'style') n.style.cssText = v;
    else if (/^on[A-Z]/.test(k) && typeof v === 'function') n.addEventListener(k.slice(2).toLowerCase(), v);
    else n[k] = v;
  }
  for (const k of [kids].flat(Infinity)) if (k != null && k !== false) n.append(k);
  return n;
}

/* ---------- icons (24px stroke icons) ---------- */
const PATHS = {
  check: 'M5 12l5 5 9-10',
  close: 'M6 6l12 12M18 6 6 18',
  copy: 'M9 9h11v11H9zM5 15V5a2 2 0 0 1 2-2h10',
  play: 'M7 4l13 8-13 8z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  back: 'M19 12H5M11 6l-6 6 6 6',
  chevron: 'M6 9l6 6 6-6',
  box: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10',
  safety: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  style: 'M4 6h16M4 12h10M4 18h7',
  plan: 'M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h4',
  quality: 'M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  comms: 'M4 5h16v11H8l-4 4z',
  onboard: 'M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.5 2.5M16.5 16.5L19 19M5 19l2.5-2.5M16.5 7.5L19 5',
  other: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'
};
export function icon(name, size = 20, opts = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('width', String(size)); s.setAttribute('height', String(size)); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', opts.fill ? 'currentColor' : 'none'); s.setAttribute('stroke', opts.fill ? 'none' : 'currentColor');
  s.setAttribute('stroke-width', String(opts.stroke || 2)); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  if (opts.className) s.setAttribute('class', opts.className);
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', PATHS[name] || PATHS.other); s.append(p);
  return s;
}

/* ---------- catalog labels ---------- */
export const CATEGORIES = [
  { id: 'steering', label: 'Steering' },
  { id: 'skill', label: 'Skill' },
  { id: 'hook', label: 'Hook' },
  { id: 'memory', label: 'Kit' },
  { id: 'mcp', label: 'MCP Server' },
  { id: 'spec', label: 'Spec Template' },
  { id: 'agent', label: 'Custom Agent' },
];
export const catOf = id => CATEGORIES.find(c => c.id === id) || { id: 'other', label: 'Other' };
export const PURPOSES = [
  { id: 'safety', label: 'Safety', desc: 'Guardrails that stop destructive or risky actions before they happen.' },
  { id: 'style', label: 'Agent style', desc: 'How the agent works and talks, such as teaching mode.' },
  { id: 'plan', label: 'Plan & build', desc: 'Turn tickets into specs and keep new code consistent from the first line.' },
  { id: 'quality', label: 'Quality & review', desc: 'Catch wrong numbers, stale docs and broken setup before they cause trouble.' },
  { id: 'comms', label: 'Status updates', desc: 'Standups, handoffs and changelogs, ready to paste into Jira, Teams and Confluence.' },
  { id: 'onboard', label: 'Setup & memory', desc: 'Connect your tools, get productive in a new repo fast, and keep what you learn.' },
];
export const OTHER_PURPOSE = { id: 'other', label: 'Other', desc: 'Entries that don’t have a purpose yet.' };
export const purposeOf = e => PURPOSES.find(p => p.id === e.purpose) || OTHER_PURPOSE;
/* Background tints (text on them stays ink, so contrast holds). */
export const TINT = { safety: '#EDE9FE', style: '#FCE7F3', plan: '#E0F2FE', quality: '#D1FAE5', comms: '#FFEDD5', onboard: '#FEF9C3', other: '#F4F4F5' };
export const PKG_TINT = { starter: '#D1FAE5', intermediate: '#E0F2FE', advanced: '#FFEDD5' };
export const isHashName = t => /^#/.test((t || '').trim());
/* The command people type for an entry, e.g. "#standup" or "/atlassian-setup". */
export function commandOf(e) {
  const m = (e.inclusion || '').match(/(?:^|[\s(`])([#/][a-z][\w-]*)/i);
  return m ? m[1] : 'Automatic';
}

/* ---------- saved preferences ---------- */
export const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
  getJSON(k, d) { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } },
  setJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
};

/* ---------- copy and toast ---------- */
export function toast(text) {
  const t = $('toast'); if (!t) return;
  t.textContent = text; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 1900);
}
// Fallback for iframes and browsers where navigator.clipboard is blocked.
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(ta); ta.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { ta.remove(); }
}
export async function copyText(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); return true; } catch { /* try the fallback */ }
  const done = legacyCopy(text);
  toast(done ? ok : 'Copy was blocked. Select the text and copy it.');
  return done;
}

/* ---------- small building blocks ---------- */
export function inlineMd(text) {
  const out = [];
  String(text || '').split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach(s => {
    if (/^`.+`$/.test(s)) out.push(el('code', { textContent: s.slice(1, -1) }));
    else if (/^\*\*.+\*\*$/.test(s)) out.push(el('b', { textContent: s.slice(2, -2) }));
    else if (s) out.push(s);
  });
  return out;
}
export function seg(options, value, onPick, label, cls = '') {
  const s = el('div', { className: 'seg ' + cls, attrs: { role: 'group', 'aria-label': label } });
  options.forEach(([v, text]) => s.append(el('button', { type: 'button', textContent: text, attrs: { 'aria-pressed': String(v === value) }, onClick: () => onPick(v) })));
  return s;
}
export function codeBlock(label, text, copyLabel = 'Copy', opts = {}) {
  const copy = el('button', { type: 'button', className: 'code-copy' }, [icon('copy', 14), copyLabel]);
  copy.addEventListener('click', async () => {
    if (await copyText(text, opts.toast || 'Copied')) { copy.classList.add('done'); copy.replaceChildren(icon('check', 14, { stroke: 3 }), 'Copied'); setTimeout(() => { copy.classList.remove('done'); copy.replaceChildren(icon('copy', 14), copyLabel); }, 1800); }
    if (opts.onCopy) opts.onCopy();
  });
  return el('div', { className: 'code' + (opts.tall ? ' tall' : '') }, [el('div', { className: 'code-head' }, [el('span', { textContent: label }), copy]), el('pre', { textContent: text })]);
}
export const kbd = t => el('kbd', { textContent: t });
export const termKeys = () => [kbd('Ctrl'), ' + ', kbd('`')];
export const fmtDate = ms => ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
