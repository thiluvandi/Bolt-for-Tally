// Small shared helpers: formatting, the URL-held screen state, tables, CSV.

export const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1,23,456.00 (blank for zero unless keepZero). */
export const money = (n, keepZero = false) => (!n && !keepZero ? '' : nf.format(n));
/** Signed balance as "1,234.00 Dr" / "1,234.00 Cr". Debit is positive. */
export const drcr = n => (Math.abs(n) < 0.005 ? '' : `${nf.format(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const date = iso => (iso ? `${iso.slice(8, 10)}-${MON[+iso.slice(5, 7) - 1]}-${iso.slice(2, 4)}` : '');

// ── screen state lives in the URL hash, so Back/Forward/reload keep filters ──
export function readHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [view, qs] = raw.split('?');
  return { view: view || '', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export function hashFor(view, params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null && v !== false) p.set(k, v);
  const qs = p.toString();
  return `#/${view}${qs ? '?' + qs : ''}`;
}
/** Change some filters of the current screen. replace=true keeps one history entry while typing. */
export function setParams(changes, replace = false) {
  const { view, params } = readHash();
  const next = hashFor(view, { ...params, ...changes });
  if (replace) history.replaceState(null, '', next); else history.pushState(null, '', next);
  window.dispatchEvent(new Event('statechange'));
}
export function go(view, params) {
  location.hash = hashFor(view, params);
}

/** Debounce for search boxes. */
export function debounce(fn, ms = 250) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ── CSV (opens in Excel with Indian text intact) ─────────────────────────
export function downloadCSV(filename, rows) {
  const cell = v => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = filename.replace(/[\\/:*?"<>|]/g, '_');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Toolbar date range inputs, clamped to the year. */
export function dateRangeHTML(p, model) {
  return `<label class="fld"><span>From</span><input type="date" data-p="from" value="${h(p.from || model.from)}" min="${model.from}" max="${model.to}"></label>
    <label class="fld"><span>To</span><input type="date" data-p="to" value="${h(p.to || model.to)}" min="${model.from}" max="${model.to}"></label>`;
}
export function range(p, model) {
  let from = p.from && p.from >= model.from ? p.from : model.from;
  let to = p.to && p.to <= model.to ? p.to : model.to;
  if (to < from) [from, to] = [to, from];
  return { from, to };
}

/** Wire every [data-p] input/select/checkbox in root to the URL. */
export function bindParams(root) {
  root.querySelectorAll('[data-p]').forEach(el => {
    const name = el.dataset.p;
    if (el.type === 'checkbox') el.addEventListener('change', () => setParams({ [name]: el.checked ? '1' : '' }));
    else if (el.tagName === 'SELECT' || el.type === 'date') el.addEventListener('change', () => setParams({ [name]: el.value }));
    else {
      const push = debounce(() => setParams({ [name]: el.value.trim() }, true), 300);
      el.addEventListener('input', push);
    }
  });
}

/** Quick period buttons: whole year, each quarter. */
export function periodChips(p, model) {
  const y = +model.from.slice(0, 4);
  const q = [
    ['Year', model.from, model.to], ['Q1', `${y}-04-01`, `${y}-06-30`], ['Q2', `${y}-07-01`, `${y}-09-30`],
    ['Q3', `${y}-10-01`, `${y}-12-31`], ['Q4', `${y + 1}-01-01`, `${y + 1}-03-31`],
  ];
  const cur = range(p, model);
  return `<div class="chips">${q.map(([l, f, t]) =>
    `<button class="chip${cur.from === f && cur.to === t ? ' on' : ''}" data-range="${f}|${t}">${l}</button>`).join('')}</div>`;
}
export function bindChips(root) {
  root.querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => {
    const [from, to] = b.dataset.range.split('|');
    setParams({ from, to });
  }));
}
