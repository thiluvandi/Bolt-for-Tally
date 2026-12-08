// The data screens. Each one reads its filters from the URL, renders, and
// writes filter changes back to the URL (ui.setParams), so nothing resets.

import { h, money, drcr, date, hashFor, setParams, bindParams, dateRangeHTML, range, periodChips, bindChips, downloadCSV } from './ui.js';
import { ledgerTotals, ledgersUnder, groupPath, particulars, monthsOf } from './model.js';
import { keyOf } from './tally.js';

const r2 = n => Math.round(n * 100) / 100 + 0;
// CSV balances follow the accounting convention: Credit positive, Debit negative.
// (Inside the app Debit is positive, so balances are flipped on export.)
const crPlus = n => r2(-n);
const BAL = ' (Cr +, Dr −)';
const lc = s => String(s || '').toLowerCase();
const fyLabel = m => `FY ${m.ds.fy}-${String((m.ds.fy + 1) % 100).padStart(2, '0')}`;
const base = p => ({ c: p.c, fy: p.fy });
const ledgerHref = (p, name, extra = {}) => hashFor('ledger', { ...base(p), l: name, ...extra });

function head(model, title, sub, actions = '') {
  return `<div class="pagehead"><div><h1>${title}</h1><div class="muted">${sub}</div></div><div class="actions">${actions}</div></div>`;
}
function mismatchNote(model) {
  if (!model.mismatches.length) return '';
  const list = model.mismatches.slice(0, 8).map(x => `${h(x.ledger)}: here ${drcr(x.ours) || '0'}, Tally ${drcr(x.tally) || '0'}`).join('<br>');
  return `<details class="note warn"><summary>${model.mismatches.length} ledger closing balance${model.mismatches.length > 1 ? 's differ' : ' differs'} from Tally's. Read the year again; if it stays, tell us.</summary><p class="small">${list}</p></details>`;
}
function onRows(main, sel, fn) {
  main.querySelectorAll(sel).forEach(el => el.addEventListener('click', e => { if (e.target.closest('a,button,input,select')) return; fn(el, e); }));
}

// ══ Ledgers: Tally's group tree with balances ═════════════════════════════
export function ledgersView(main, model, p) {
  const { from, to } = range(p, model);
  const q = lc(p.q);
  const showZero = p.zero === '1';
  const open = new Set((p.open || '').split('|').filter(Boolean));
  const all = p.open === '*';

  const totals = new Map();
  for (const l of model.ledgers.values()) totals.set(l, ledgerTotals(l, from, to));
  const visible = l => {
    const t = totals.get(l);
    if (!showZero && !t.opening && !t.dr && !t.cr) return false;
    return !q || lc(l.name).includes(q) || lc(l.gstin).includes(q);
  };
  const sumOf = g => {
    const s = { opening: 0, dr: 0, cr: 0, closing: 0, n: 0 };
    for (const l of ledgersUnder(g)) if (visible(l)) { const t = totals.get(l); s.opening += t.opening; s.dr += t.dr; s.cr += t.cr; s.closing += t.closing; s.n++; }
    return s;
  };

  const rows = [], csv = [['Group', 'Ledger', 'GSTIN', 'Opening' + BAL, 'Debit', 'Credit', 'Closing' + BAL]];
  const grand = { opening: 0, dr: 0, cr: 0, closing: 0 };
  const walk = (g, depth, path) => {
    const s = sumOf(g);
    if (!s.n) return;
    const isOpen = all || !!q || open.has(g.key);
    rows.push(`<tr class="grp d${Math.min(depth, 5)}" data-g="${h(g.key)}">
      <td><button class="tog" aria-expanded="${isOpen}">${isOpen ? '▾' : '▸'}</button>${h(g.name)} <span class="muted small">${s.n}</span></td>
      <td class="num">${drcr(s.opening)}</td><td class="num">${money(s.dr)}</td><td class="num">${money(s.cr)}</td><td class="num">${drcr(s.closing)}</td></tr>`);
    if (depth === 0) { grand.opening += s.opening; grand.dr += s.dr; grand.cr += s.cr; grand.closing += s.closing; }
    const here = [...path, g.name];
    if (isOpen) {
      for (const c of g.children) walk(c, depth + 1, here);
      for (const l of g.ledgers) {
        if (!visible(l)) continue;
        const t = totals.get(l);
        rows.push(`<tr class="led d${Math.min(depth + 1, 5)}" data-l="${h(l.name)}">
          <td><a href="${ledgerHref(p, l.name, { from: p.from, to: p.to })}">${h(l.name)}</a>${l.gstin ? ` <span class="tag">${h(l.gstin)}</span>` : ''}</td>
          <td class="num">${drcr(t.opening)}</td><td class="num">${money(t.dr)}</td><td class="num">${money(t.cr)}</td><td class="num">${drcr(t.closing)}</td></tr>`);
      }
    }
    // CSV gets every visible ledger, open or not
    for (const l of g.ledgers) if (visible(l)) { const t = totals.get(l); csv.push([here.join(' > '), l.name, l.gstin || '', crPlus(t.opening), t.dr, t.cr, crPlus(t.closing)]); }
    if (!isOpen) for (const c of g.children) csvOnly(c, here);
  };
  const csvOnly = (g, path) => {
    const here = [...path, g.name];
    for (const l of g.ledgers) if (visible(l)) { const t = totals.get(l); csv.push([here.join(' > '), l.name, l.gstin || '', crPlus(t.opening), t.dr, t.cr, crPlus(t.closing)]); }
    g.children.forEach(c => csvOnly(c, here));
  };
  model.primaries.forEach(g => walk(g, 0, []));

  main.innerHTML = head(model, 'Ledgers', `${h(model.ds.company)} · ${fyLabel(model)} · ${date(from)} to ${date(to)}`,
    `<button class="btn ghost" id="expand">Expand all</button><button class="btn ghost" id="collapse">Collapse all</button>`) +
    mismatchNote(model) +
    `<div class="toolbar">${periodChips(p, model)}${dateRangeHTML(p, model)}
      <label class="fld grow"><span>Search ledger or GSTIN</span><input type="search" data-p="q" value="${h(p.q || '')}" placeholder="e.g. input, tds, 29AAB…"></label>
      <label class="chk"><input type="checkbox" data-p="zero" ${showZero ? 'checked' : ''}> Show nil ledgers</label></div>
    <div class="rail"><button class="btn" id="csv">Export CSV</button></div><div class="tblwrap"><table class="tbl tree"><thead><tr><th>Particulars</th><th class="num">Opening</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Closing</th></tr></thead>
    <tbody>${rows.join('') || '<tr><td colspan="5" class="empty">No ledger matches.</td></tr>'}</tbody>
    <tfoot><tr><td>Total</td><td class="num">${drcr(r2(grand.opening))}</td><td class="num">${money(grand.dr)}</td><td class="num">${money(grand.cr)}</td><td class="num">${drcr(r2(grand.closing))}</td></tr></tfoot></table></div>`;

  bindParams(main); bindChips(main);
  onRows(main, 'tr.grp', tr => {
    const k = tr.dataset.g;
    const set = all ? new Set([...model.groups.keys()]) : new Set(open);
    if (set.has(k) || (q && !all)) set.delete(k); else set.add(k);
    setParams({ open: [...set].join('|') });
  });
  onRows(main, 'tr.led', tr => { location.hash = ledgerHref(p, tr.dataset.l, { from: p.from, to: p.to }); });
  main.querySelector('#expand').onclick = () => setParams({ open: '*' });
  main.querySelector('#collapse').onclick = () => setParams({ open: '' });
  main.querySelector('#csv').onclick = () => downloadCSV(`${model.ds.company} ledgers ${from} to ${to}.csv`, csv);
}

// ══ One ledger: every entry, filters, month-wise ══════════════════════════
export function ledgerView(main, model, p) {
  const l = model.ledgers.get(keyOf(p.l));
  if (!l) { main.innerHTML = head(model, 'Ledger not found', h(p.l)) + `<p><a href="${hashFor('ledgers', base(p))}">Back to ledgers</a></p>`; return; }
  const { from, to } = range(p, model);
  const t = ledgerTotals(l, from, to);
  const q = lc(p.q);
  const min = p.min ? +p.min : null, max = p.max ? +p.max : null;

  // running balance over every entry, in date order
  let bal = l.opening;
  const all = l.postings.map(x => { bal = r2(bal + x.amt); return { ...x, bal, part: particulars(x.v, l.key, x.amt) }; });
  const inRange = all.filter(x => x.v.date >= from && x.v.date <= to);
  const types = [...new Set([...inRange.map(x => x.v.type), ...(p.vt ? [p.vt] : [])])].sort();
  const others = [...new Set(inRange.map(x => x.part.name))].sort();
  const shown = inRange.filter(x => {
    if (p.vt && x.v.type !== p.vt) return false;
    if (p.side === 'dr' && x.amt <= 0) return false;
    if (p.side === 'cr' && x.amt >= 0) return false;
    if (p.other && x.part.name !== p.other) return false;
    const a = Math.abs(x.amt);
    if (min != null && a < min) return false;
    if (max != null && a > max) return false;
    if (q && ![x.part.name, x.v.no, x.v.ref, x.v.narr, x.v.party, ...x.v.lines.map(y => y[0])].some(s => lc(s).includes(q))) return false;
    return true;
  });
  const filtered = shown.length !== inRange.length;
  const sdr = r2(shown.reduce((a, x) => a + (x.amt > 0 ? x.amt : 0), 0));
  const scr = r2(shown.reduce((a, x) => a + (x.amt < 0 ? -x.amt : 0), 0));
  const path = groupPath(model, l);
  const monthly = p.by === 'month';

  // GST on the bills this ledger is charged in (sales/income or purchase/expense
  // ledgers). A bill's GST is shared across its lines on this ledger in
  // proportion to their amounts (some companies split one invoice over several fee lines).
  const gstBills = new Map();
  if (l.taxType !== 'GST') {
    for (const side of ['sales', 'purchases']) for (const r of gstInvoices(model, side, from, to))
      if (r.taxKeys.has(l.key) && Math.abs(r.taxable) > 0.005 && (r.tax || r.cess)) gstBills.set(r.v.i, r);
  }
  const hasGst = gstBills.size > 0;
  const withGst = hasGst && p.gst !== '0';
  const gstOf = x => {
    const r = gstBills.get(x.v.i);
    if (!r) return null;
    const taxable = r.s * x.amt, share = taxable / r.taxable;
    const g = { taxable, igst: r.igst * share, cgst: r.cgst * share, sgst: r.sgst * share, cess: r.cess * share, rate: rateLabel(r.rate) };
    g.tax = g.igst + g.cgst + g.sgst + g.cess;
    g.total = taxable + g.tax;
    return g;
  };
  const gsum = list => list.reduce((a, x) => { const g = gstOf(x); if (g) for (const k of ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'total']) a[k] += g[k]; return a; },
    { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, total: 0 });
  const gAll = withGst ? gsum(shown) : null;
  const showCess = withGst && Math.abs(gAll.cess) > 0.005;
  const gHeads = withGst ? ['IGST', 'CGST', 'SGST/UTGST', ...(showCess ? ['Cess'] : [])] : [];
  const gKeys = ['igst', 'cgst', 'sgst', ...(showCess ? ['cess'] : [])];
  const gm = n => (Math.abs(n) < 0.005 ? '' : money(r2(n)));

  const info = [
    `<span class="crumbs">${path.map(g => `<a href="${hashFor('ledgers', { ...base(p), open: path.map(keyOf).join('|') })}">${h(g)}</a>`).join(' › ')}</span>`,
    l.gstin && `GSTIN <b>${h(l.gstin)}</b>`, l.state && h(l.state),
    l.taxType && l.taxType !== 'Others' && `${h(l.taxType)}${l.dutyHead ? ' · ' + h(l.dutyHead) : ''}${l.rate ? ' · ' + l.rate + '%' : ''}`,
  ].filter(Boolean).join(' <span class="sep">·</span> ');

  let body;
  if (monthly) {
    const ms = monthsOf(model).filter(m => m.to >= from && m.from <= to);
    const rows = ms.map(m => {
      const f = m.from < from ? from : m.from, tt = m.to > to ? to : m.to;
      const mt = ledgerTotals(l, f, tt);
      const n = shown.filter(x => x.v.date >= f && x.v.date <= tt);
      const mdr = r2(n.reduce((a, x) => a + (x.amt > 0 ? x.amt : 0), 0)), mcr = r2(n.reduce((a, x) => a + (x.amt < 0 ? -x.amt : 0), 0));
      return { m, f, tt, mt, n: n.length, mdr, mcr, g: withGst ? gsum(n) : null };
    });
    const gth = withGst ? gHeads.map(x => `<th class="num gst">${x}</th>`).join('') + '<th class="num gst">Total GST</th>' : '';
    const gtd = g => (withGst ? gKeys.map(k => `<td class="num gst">${gm(g[k])}</td>`).join('') + `<td class="num gst b">${gm(g.tax)}</td>` : '');
    body = `<table class="tbl click"><thead><tr><th>Month</th><th class="num">Entries</th><th class="num">Opening</th><th class="num">Debit</th><th class="num">Credit</th>${gth}<th class="num">Closing</th></tr></thead><tbody>
      ${rows.map(r => `<tr data-mf="${r.f}" data-mt="${r.tt}"><td>${r.m.label}</td><td class="num">${r.n || ''}</td><td class="num">${drcr(r.mt.opening)}</td><td class="num">${money(filtered ? r.mdr : r.mt.dr)}</td><td class="num">${money(filtered ? r.mcr : r.mt.cr)}</td>${gtd(r.g)}<td class="num">${drcr(r.mt.closing)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="num">${shown.length}</td><td class="num">${drcr(t.opening)}</td><td class="num">${money(sdr)}</td><td class="num">${money(scr)}</td>${gtd(gAll || {})}<td class="num">${drcr(t.closing)}</td></tr></tfoot></table>`;
    var csv = [['Month', 'Entries', 'Opening' + BAL, 'Debit', 'Credit', ...(withGst ? [...gHeads, 'Total GST'] : []), 'Closing' + BAL],
      ...rows.map(r => [r.m.label, r.n, crPlus(r.mt.opening), filtered ? r.mdr : r.mt.dr, filtered ? r.mcr : r.mt.cr, ...(withGst ? [...gKeys.map(k => r2(r.g[k])), r2(r.g.tax)] : []), crPlus(r.mt.closing)])];
  } else {
    const LIMIT = +(p.n || 1000);
    const gcols = withGst ? gHeads.length + 3 : 0;
    const gth = withGst ? gHeads.map(x => `<th class="num gst">${x}</th>`).join('') + '<th class="num gst">GST %</th><th class="num gst">Total GST</th><th class="num gst">Value with GST</th>' : '';
    const gtd = x => {
      if (!withGst) return '';
      const g = gstOf(x);
      if (!g) return `<td class="gst" colspan="${gcols}"></td>`;
      return gKeys.map(k => `<td class="num gst">${gm(g[k])}</td>`).join('') + `<td class="num gst">${h(g.rate)}</td><td class="num gst b">${gm(g.tax)}</td><td class="num gst">${gm(g.total)}</td>`;
    };
    const ncol = 7 + gcols;
    body = `<table class="tbl click entries"><thead><tr><th>Date</th><th>Particulars</th><th>Type</th><th>Vch no.</th><th class="num">Debit</th><th class="num">Credit</th>${gth}<th class="num">Balance</th></tr></thead><tbody>
      <tr class="openrow"><td>${date(from)}</td><td colspan="${5 + gcols}"><i>Opening balance</i></td><td class="num">${drcr(t.opening)}</td></tr>
      ${shown.slice(0, LIMIT).map(x => `<tr data-v="${x.v.i}">
        <td class="nowrap">${date(x.v.date)}</td>
        <td><span class="part">${h(x.part.name)}${x.part.more ? ` <span class="muted small">+${x.part.more}</span>` : ''}</span>${x.v.narr ? `<div class="narr">${h(x.v.narr)}</div>` : ''}</td>
        <td class="nowrap">${h(x.v.type)}</td><td class="nowrap">${h(x.v.no)}${x.v.ref && x.v.ref !== x.v.no ? `<div class="muted small">${h(x.v.ref)}</div>` : ''}</td>
        <td class="num">${x.amt > 0 ? money(x.amt) : ''}</td><td class="num">${x.amt < 0 ? money(-x.amt) : ''}</td>${gtd(x)}<td class="num">${drcr(x.bal)}</td></tr>`).join('')}
      ${shown.length > LIMIT ? `<tr><td colspan="${ncol}" class="empty"><button class="btn ghost" id="more">Show all ${shown.length} entries</button></td></tr>` : ''}
      ${!shown.length ? `<tr><td colspan="${ncol}" class="empty">No entry matches these filters.</td></tr>` : ''}
      </tbody><tfoot><tr><td></td><td>${filtered ? `Total of ${shown.length} shown (of ${inRange.length})` : `Total · ${shown.length} entries`}</td><td></td><td></td><td class="num">${money(sdr, true)}</td><td class="num">${money(scr, true)}</td>${withGst ? gKeys.map(k => `<td class="num gst">${gm(gAll[k])}</td>`).join('') + `<td class="gst"></td><td class="num gst">${gm(gAll.tax)}</td><td class="num gst">${gm(gAll.total)}</td>` : ''}<td class="num">${filtered ? '' : drcr(t.closing)}</td></tr></tfoot></table>`;
    var csv = [['Date', 'Particulars', 'Voucher type', 'Voucher no.', 'Reference', 'Debit', 'Credit', ...(withGst ? [...gHeads, 'GST %', 'Total GST', 'Value with GST'] : []), 'Balance' + BAL, 'Narration'],
      [from, 'Opening balance', '', '', '', '', '', ...(withGst ? [...gKeys.map(() => ''), '', '', ''] : []), crPlus(t.opening), ''],
      ...shown.map(x => { const g = withGst && gstOf(x); return [x.v.date, x.part.name + (x.part.more ? ` (+${x.part.more})` : ''), x.v.type, x.v.no, x.v.ref, x.amt > 0 ? x.amt : '', x.amt < 0 ? -x.amt : '',
        ...(withGst ? (g ? [...gKeys.map(k => r2(g[k])), g.rate, r2(g.tax), r2(g.total)] : gKeys.map(() => '').concat(['', '', ''])) : []), crPlus(x.bal), x.v.narr]; })];
  }

  main.innerHTML = head(model, h(l.name), info,
    `<div class="seg"><a class="${monthly ? '' : 'on'}" href="${hashFor('ledger', { ...p, by: '' })}">Entries</a><a class="${monthly ? 'on' : ''}" href="${hashFor('ledger', { ...p, by: 'month' })}">Month-wise</a></div>`) +
    `<div class="tiles"><div><span>Opening</span><b>${drcr(t.opening) || '0.00'}</b></div><div><span>Debit</span><b>${money(t.dr, true)}</b></div><div><span>Credit</span><b>${money(t.cr, true)}</b></div><div><span>Closing</span><b>${drcr(t.closing) || '0.00'}</b></div>${withGst ? `<div class="gsttile"><span>GST on these ${gstBills.size && [...gstBills.values()][0].side === 'sales' ? 'sales' : 'bills'}${filtered ? ' (shown)' : ''}</span><b>${money(r2(gAll.tax), true)}</b></div>` : ''}</div>
    <div class="toolbar">${periodChips(p, model)}${dateRangeHTML(p, model)}
      <label class="fld"><span>Voucher type</span><select data-p="vt"><option value="">All</option>${types.map(x => `<option ${x === p.vt ? 'selected' : ''}>${h(x)}</option>`).join('')}</select></label>
      <label class="fld"><span>Side</span><select data-p="side"><option value="">Dr and Cr</option><option value="dr" ${p.side === 'dr' ? 'selected' : ''}>Debit only</option><option value="cr" ${p.side === 'cr' ? 'selected' : ''}>Credit only</option></select></label>
      <label class="fld"><span>Particulars</span><select data-p="other"><option value="">All</option>${others.map(x => `<option ${x === p.other ? 'selected' : ''}>${h(x)}</option>`).join('')}</select></label>
      <label class="fld grow"><span>Search</span><input type="search" data-p="q" value="${h(p.q || '')}" placeholder="voucher no., narration, ledger…"></label>
      <label class="fld"><span>Amount from</span><input type="number" data-p="min" value="${h(p.min || '')}" step="any" class="w8"></label>
      <label class="fld"><span>to</span><input type="number" data-p="max" value="${h(p.max || '')}" step="any" class="w8"></label>
      ${hasGst ? `<label class="chk"><input type="checkbox" id="gsttog" ${withGst ? 'checked' : ''}> Show GST</label>` : ''}
      ${filtered ? `<button class="btn ghost small" id="clear">Clear filters</button>` : ''}
      <label class="fld grow"><span>Go to ledger</span><input list="ledlist" id="goto" placeholder="type a ledger name"></label>
      <datalist id="ledlist">${[...model.ledgers.values()].map(x => `<option value="${h(x.name)}">`).join('')}</datalist></div>
    <div class="rail"><button class="btn" id="csv">Export CSV</button></div><div class="tblwrap">${body}</div>`;

  bindParams(main); bindChips(main);
  onRows(main, 'tr[data-v]', tr => setParams({ vch: tr.dataset.v }));
  onRows(main, 'tr[data-mf]', tr => setParams({ from: tr.dataset.mf, to: tr.dataset.mt, by: '' }));
  const more = main.querySelector('#more'); if (more) more.onclick = () => setParams({ n: 1e9 });
  const clear = main.querySelector('#clear'); if (clear) clear.onclick = () => setParams({ vt: '', side: '', other: '', q: '', min: '', max: '' });
  const gt = main.querySelector('#gsttog'); if (gt) gt.onchange = () => setParams({ gst: gt.checked ? '' : '0' });
  const g = main.querySelector('#goto');
  g.addEventListener('change', () => { if (model.ledgers.has(keyOf(g.value))) location.hash = ledgerHref(p, model.ledgers.get(keyOf(g.value)).name, { from: p.from, to: p.to }); });
  main.querySelector('#csv').onclick = () => downloadCSV(`${l.name} ${from} to ${to}.csv`, csv);
}

// ══ GST and TDS ═══════════════════════════════════════════════════════════
const HEADS = ['IGST', 'CGST', 'SGST/UTGST', 'Cess'];
function headFromName(n) {
  n = lc(n);
  if (/utgst|sgst/.test(n)) return 'SGST/UTGST';
  if (/cgst/.test(n)) return 'CGST';
  if (/igst/.test(n)) return 'IGST';
  if (/cess/.test(n)) return 'Cess';
  return '';
}
function underGroup(model, l, re) { return groupPath(model, l).some(g => re.test(g)); }

/** Where a GST posting belongs: output tax, input tax, or paid / set off. */
function gstSide(model, v, amt) {
  if (v.base === 'Sales' || v.base === 'Credit Note') return 'out';
  if (v.base === 'Purchase' || v.base === 'Debit Note') return 'in';
  const others = v.lines.map(([n]) => model.ledgers.get(keyOf(n))).filter(Boolean);
  const isTax = l => underGroup(model, l, /^duties & taxes$/i) || l.taxType === 'GST';
  const isMoney = l => underGroup(model, l, /^(bank accounts|cash-in-hand|bank od a\/c)$/i);
  if (others.every(l => isTax(l) || isMoney(l))) return 'paid';
  return amt > 0 ? 'in' : 'out';
}

// ── Sales and purchases by GST rate ───────────────────────────────────────
// Plain accounting vouchers carry no rate (Tally's rate fields are 0 on plain
// accounting invoices), so each bill's rate is its GST ÷ taxable value,
// snapped to the nearest slab. Anything off-slab keeps its own row.
const SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const SIDES = {
  sales: {
    title: 'Sales', who: 'Customer', ret: 'CN', rateP: 'rate', custP: 'cust',
    kinds: [['B2B', 'B2B (customer has GSTIN)'], ['B2C', 'B2C (no GSTIN)']],
    empty: 'No sales or credit notes in this period.',
    note: 'Rate = the invoice\'s GST ÷ its taxable value (sales and income ledgers on the voucher), matched to the nearest GST slab. Credit notes are subtracted.',
  },
  purchases: {
    title: 'Purchases', who: 'Supplier', ret: 'DN', rateP: 'prate', custP: 'pcust',
    kinds: [['REG', 'Registered suppliers (GSTIN)'], ['URD', 'Unregistered suppliers']],
    empty: 'No purchase bills with input GST in this period.',
    note: 'Purchase and debit-note vouchers, plus journal and payment vouchers that carry input GST. Rate = the bill\'s GST ÷ its taxable value (the expense, purchase or asset ledgers it is charged to), matched to the nearest GST slab. Debit notes are subtracted. Tax journals and payments to the government are left out.',
  },
};
const RET_BASE = { sales: 'Credit Note', purchases: 'Debit Note' };

function gstHeadKey(l, n) {
  const hd = l.dutyHead || headFromName(n);
  return hd === 'IGST' ? 'igst' : hd === 'CGST' ? 'cgst' : hd === 'SGST/UTGST' ? 'sgst' : 'cess';
}

/** One row per sales invoice or purchase bill, with its taxable value, tax by head and rate. */
export function gstInvoices(model, side, from, to) {
  const out = [];
  const isMoney = l => underGroup(model, l, /^(bank accounts|cash-in-hand|bank od a\/c)$/i);
  const isParty = l => underGroup(model, l, side === 'sales' ? /^sundry debtors$/i : /^sundry creditors$/i);
  for (const v of model.vouchers) {
    if (v.date < from || v.date > to) continue;
    const lines = v.lines.map(([n, amt]) => ({ n, amt, l: model.ledgers.get(keyOf(n)) })).filter(x => x.l);
    const gstNet = lines.filter(x => x.l.taxType === 'GST').reduce((a, x) => a + x.amt, 0);
    let s;                                          // +1 when the bill's own direction gives positive values
    if (side === 'sales') {
      if (v.base !== 'Sales' && v.base !== 'Credit Note') continue;
      s = -1;                                       // sales: tax and income are credits
    } else {
      if (v.base === 'Sales' || v.base === 'Credit Note') continue;
      if (v.base === 'Purchase' || v.base === 'Debit Note') s = 1;
      else {
        // Journal / Payment: only when it carries input GST and isn't a tax payment or set-off
        if (Math.abs(gstNet) < 0.005 || gstSide(model, v, gstNet) !== 'in') continue;
        s = 1;
      }
    }
    const r = { v, side, s, taxable: 0, other: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, party: '', gstin: '', taxKeys: new Set() };
    for (const { n, amt, l } of lines) {
      const x = s * amt;
      if (l.taxType === 'GST') r[gstHeadKey(l, n)] += x;
      else if ((v.party && keyOf(n) === keyOf(v.party)) || isParty(l)) { if (!r.party) r.party = l.name; r.gstin = r.gstin || l.gstin || ''; }
      else if (/round/i.test(n)) r.other += x;
      else if (side === 'sales') { if (l.group.revenue) { r.taxable += x; r.taxKeys.add(l.key); } else r.other += x; }
      else if (isMoney(l) || underGroup(model, l, /^duties & taxes$/i)) { /* paid from bank/cash, or TDS deducted: not part of the bill's value */ }
      else { r.taxable += x; r.taxKeys.add(l.key); }   // expense, purchase or asset ledger
    }
    if (!r.party && side === 'purchases') { const m = lines.find(x => isMoney(x.l)); r.party = v.party || (m ? m.l.name : ''); }
    if (!r.party) r.party = v.party || '';
    if (!r.gstin && r.party) r.gstin = (model.ledgers.get(keyOf(r.party)) || {}).gstin || '';
    for (const k of ['taxable', 'other', 'igst', 'cgst', 'sgst', 'cess']) r[k] = r2(r[k]);
    r.tax = r2(r.igst + r.cgst + r.sgst);
    r.ret = v.base === RET_BASE[side] || r.taxable + r.tax < 0;
    if (Math.abs(r.taxable) < 0.005) r.rate = r.tax ? 'no-taxable' : 'none';
    else {
      const eff = (r.tax / r.taxable) * 100;
      const slab = SLABS.reduce((a, b) => (Math.abs(b - eff) < Math.abs(a - eff) ? b : a));
      r.rate = Math.abs(slab - eff) <= 0.1 ? String(slab) : 'x' + eff.toFixed(2);
    }
    r.kind = r.gstin ? SIDES[side].kinds[0][0] : SIDES[side].kinds[1][0];
    out.push(r);
  }
  return out;
}
const rateLabel = k => (k === 'none' ? 'No GST, no taxable value' : k === 'no-taxable' ? 'GST without taxable value' : k[0] === 'x' ? `${k.slice(1)}% (not a GST slab)` : `${k}%`);
const rateOrder = k => (k === 'none' ? 1e4 : k === 'no-taxable' ? 1e4 + 1 : k[0] === 'x' ? 1e3 + parseFloat(k.slice(1)) : parseFloat(k));

function rateSection(model, p, from, to, side) {
  const S = SIDES[side];
  const selRate = p[S.rateP], selKind = p[S.custP];
  const inv = gstInvoices(model, side, from, to).filter(r => !selKind || r.kind === selKind);
  const keys = [...new Set(inv.map(r => r.rate))].sort((a, b) => rateOrder(a) - rateOrder(b));
  const sum = rows => rows.reduce((a, r) => { for (const k of ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'other']) a[k] += r[k]; a.n++; a.ret += r.ret ? 1 : 0; return a; },
    { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, other: 0, n: 0, ret: 0 });
  const cell = n => `<td class="num">${money(r2(n))}</td>`;
  const count = s => `${s.n - s.ret}${s.ret ? ` <span class="muted small">+${s.ret} ${S.ret}</span>` : ''}`;
  const tot = sum(inv);
  const rateRows = keys.map(k => {
    const s = sum(inv.filter(r => r.rate === k));
    return `<tr class="${selRate === k ? 'sel' : ''}" data-rate="${h(k)}" data-side="${side}"><td><b>${h(rateLabel(k))}</b></td><td class="num">${count(s)}</td>${cell(s.taxable)}${cell(s.igst)}${cell(s.cgst)}${cell(s.sgst)}${cell(s.cess)}<td class="num b">${money(r2(s.tax))}</td>${cell(s.taxable + s.tax + s.cess)}</tr>`;
  }).join('');

  const ms = monthsOf(model).filter(m => m.to >= from && m.from <= to);
  const mrows = ms.map(m => {
    const rows = inv.filter(r => r.v.date >= m.from && r.v.date <= m.to);
    return `<tr><td class="sticky">${m.label}</td>${keys.map(k => { const s = sum(rows.filter(r => r.rate === k)); return `<td class="num">${money(r2(s.taxable))}</td><td class="num muted">${money(r2(s.tax))}</td>`; }).join('')}<td class="num b">${money(r2(sum(rows).taxable))}</td><td class="num b">${money(r2(sum(rows).tax))}</td></tr>`;
  }).join('');

  const list = selRate ? inv.filter(r => r.rate === selRate) : [];
  const noun = side === 'sales' ? 'invoice' : 'bill';
  return {
    inv,
    html: `<h2 class="sec" id="sec-${side}">${S.title} by GST rate
      <select data-p="${S.custP}" class="inline"><option value="">All ${S.who.toLowerCase()}s</option>${S.kinds.map(([k, l]) => `<option value="${k}" ${selKind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></h2>
    <div class="tblwrap"><table class="tbl click"><thead><tr><th>GST rate</th><th class="num">${S.title === 'Sales' ? 'Invoices' : 'Bills'}</th><th class="num">Taxable value</th><th class="num">IGST</th><th class="num">CGST</th><th class="num">SGST/UTGST</th><th class="num">Cess</th><th class="num">Total GST</th><th class="num">${S.title === 'Sales' ? 'Invoice' : 'Bill'} value</th></tr></thead>
    <tbody>${rateRows || `<tr><td colspan="9" class="empty">${S.empty}</td></tr>`}</tbody>
    ${inv.length ? `<tfoot><tr><td>Total</td><td class="num">${count(tot)}</td>${cell(tot.taxable)}${cell(tot.igst)}${cell(tot.cgst)}${cell(tot.sgst)}${cell(tot.cess)}<td class="num">${money(r2(tot.tax))}</td>${cell(tot.taxable + tot.tax + tot.cess)}</tr></tfoot>` : ''}</table></div>
    <p class="muted small">${S.note} Click a rate to list its ${noun}s.${tot.other ? ` Amounts on the ${noun}s outside taxable value and GST (round-off${side === 'sales' ? ', reimbursements' : ''}): ${money(r2(tot.other))}.` : ''}</p>
    ${list.length ? `<h2 class="sec">${S.title} at ${h(rateLabel(selRate))} · ${list.length} ${noun}${list.length > 1 ? 's' : ''} <button class="btn ghost small" data-rateclose="${S.rateP}" style="margin-left:10px">Close list</button></h2>
    <div class="tblwrap"><table class="tbl click"><thead><tr><th>Date</th><th>Type</th><th>Vch no.</th>${side === 'purchases' ? '<th>Supplier inv.</th>' : ''}<th>${S.who}</th><th>GSTIN</th><th class="num">Taxable</th><th class="num">IGST</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">Rate</th></tr></thead><tbody>
    ${list.map(r => `<tr data-v="${r.v.i}"><td class="nowrap">${date(r.v.date)}</td><td>${h(r.v.type)}</td><td class="nowrap">${h(r.v.no)}</td>${side === 'purchases' ? `<td class="nowrap">${h(r.v.ref)}</td>` : ''}<td>${h(r.party)}</td><td class="nowrap">${h(r.gstin)}</td>${cell(r.taxable)}${cell(r.igst)}${cell(r.cgst)}${cell(r.sgst)}<td class="num">${r.taxable ? ((r.tax / r.taxable) * 100).toFixed(2) + '%' : ''}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    ${inv.length ? `<h2 class="sec">${S.title} by rate and month <span class="muted small" style="margin-left:10px;font-weight:400">taxable value, then GST</span></h2>
    <div class="tblwrap"><table class="tbl grid"><thead><tr><th class="sticky">Month</th>${keys.map(k => `<th class="num" colspan="2">${h(rateLabel(k))}</th>`).join('')}<th class="num" colspan="2">Total</th></tr></thead><tbody>${mrows}</tbody></table></div>` : ''}`,
  };
}

export function taxView(main, model, p) {
  const tab = p.tab === 'tds' ? 'tds' : 'gst';
  const tabs = `<div class="seg"><a class="${tab === 'gst' ? 'on' : ''}" href="${hashFor('tax', { ...p, tab: '' })}">GST</a><a class="${tab === 'tds' ? 'on' : ''}" href="${hashFor('tax', { ...p, tab: 'tds' })}">TDS / TCS</a></div>`;
  if (tab === 'tds') return tdsView(main, model, p, tabs);
  const { from, to } = range(p, model);
  const ms = monthsOf(model).filter(m => m.to >= from && m.from <= to);
  const gst = [...model.ledgers.values()].filter(l => l.taxType === 'GST');
  const suspects = [...model.ledgers.values()].filter(l => l.taxType !== 'GST' && /\bgst\b|cgst|sgst|igst|utgst/i.test(l.name) && l.postings.length && underGroup(model, l, /duties & taxes/i));
  const measure = p.m || 'net';

  const stat = new Map();         // ledger -> { months: [{out,in,paid}], tot }
  for (const l of gst) {
    const per = ms.map(() => ({ out: 0, in: 0, paid: 0 }));
    for (const x of l.postings) {
      const i = ms.findIndex(m => x.v.date >= m.from && x.v.date <= m.to);
      if (i < 0) continue;
      const side = gstSide(model, x.v, x.amt);
      if (side === 'out') per[i].out -= x.amt; else if (side === 'in') per[i].in += x.amt; else per[i].paid += x.amt;
    }
    const tot = per.reduce((a, b) => ({ out: a.out + b.out, in: a.in + b.in, paid: a.paid + b.paid }), { out: 0, in: 0, paid: 0 });
    stat.set(l, { per, tot });
  }
  const pick = o => (measure === 'out' ? o.out : measure === 'in' ? o.in : measure === 'paid' ? o.paid : o.out - o.in);
  const headOf = l => l.dutyHead || headFromName(l.name) || 'Other';
  const heads = [...HEADS, 'Other'].map(hd => ({ hd, leds: gst.filter(l => headOf(l) === hd && (l.postings.length || l.opening)) })).filter(x => x.leds.length);
  const flags = gst.filter(l => { const n = headFromName(l.name); return n && l.dutyHead && n !== l.dutyHead; });
  const sr = rateSection(model, p, from, to, 'sales');
  const pr = rateSection(model, p, from, to, 'purchases');

  const summary = heads.map(({ hd, leds }) => {
    const s = leds.reduce((a, l) => { const t = stat.get(l).tot; return { out: a.out + t.out, in: a.in + t.in, paid: a.paid + t.paid }; }, { out: 0, in: 0, paid: 0 });
    return `<tr><td><b>${h(hd)}</b></td><td class="num">${money(r2(s.out), true)}</td><td class="num">${money(r2(s.in), true)}</td><td class="num b">${money(r2(s.out - s.in), true)}</td><td class="num">${money(r2(s.paid))}</td></tr>`;
  }).join('');
  const mfmt = n => money(r2(n));
  const matrix = heads.map(({ hd, leds }) => {
    const hv = ms.map((m, i) => leds.reduce((a, l) => a + pick(stat.get(l).per[i]), 0));
    return `<tr class="grp"><td class="sticky"><b>${h(hd)}</b></td>${hv.map(v => `<td class="num b">${mfmt(v)}</td>`).join('')}<td class="num b">${mfmt(hv.reduce((a, b) => a + b, 0))}</td></tr>` +
      leds.map(l => {
        const s = stat.get(l), vals = s.per.map(pick), flag = flags.includes(l);
        return `<tr><td class="sticky ind"><a href="${ledgerHref(p, l.name, { from, to })}">${h(l.name)}</a>${flag ? ` <span class="tag warn" title="The name says ${h(headFromName(l.name))}, but Tally has this ledger as ${h(l.dutyHead)}">set up as ${h(l.dutyHead)}</span>` : ''}</td>
          ${vals.map((v, i) => `<td class="num">${v ? `<a class="cell" href="${ledgerHref(p, l.name, { from: ms[i].from, to: ms[i].to })}">${mfmt(v)}</a>` : ''}</td>`).join('')}<td class="num">${mfmt(vals.reduce((a, b) => a + b, 0))}</td></tr>`;
      }).join('');
  }).join('');

  main.innerHTML = head(model, 'GST & TDS', `${h(model.ds.company)} · ${fyLabel(model)} · ${date(from)} to ${date(to)}`, tabs) +
    `<div class="toolbar">${periodChips(p, model)}${dateRangeHTML(p, model)}</div>
    ${flags.length ? `<div class="note warn">${flags.length} GST ledger${flags.length > 1 ? 's are' : ' is'} set up in Tally under a different tax head than ${flags.length > 1 ? 'their names say' : 'its name says'}: ${flags.map(l => `<b>${h(l.name)}</b> (${h(l.dutyHead)})`).join(', ')}. Amounts below follow Tally's setting.</div>` : ''}
    ${suspects.length ? `<div class="note">Not set up as GST ledgers in Tally, so not counted here: ${suspects.map(l => `<a href="${ledgerHref(p, l.name, { from, to })}">${h(l.name)}</a>`).join(', ')}.</div>` : ''}
    <h2 class="sec">Summary</h2>
    <div class="rail"><button class="btn" id="csv">Export CSV</button></div><div class="tblwrap"><table class="tbl"><thead><tr><th>Tax head</th><th class="num">Output tax<br><span class="muted small">sales − credit notes</span></th><th class="num">Input tax<br><span class="muted small">purchases &amp; expenses</span></th><th class="num">Net (output − input)</th><th class="num">Paid / set off<br><span class="muted small">payments &amp; tax journals</span></th></tr></thead><tbody>${summary || '<tr><td colspan="5" class="empty">No GST ledgers with entries.</td></tr>'}</tbody></table></div>
    ${sr.html}
    ${pr.html}
    <h2 class="sec">GST ledgers by month
      <select data-p="m" class="inline"><option value="net">Net (output − input)</option><option value="out" ${measure === 'out' ? 'selected' : ''}>Output tax</option><option value="in" ${measure === 'in' ? 'selected' : ''}>Input tax</option><option value="paid" ${measure === 'paid' ? 'selected' : ''}>Paid / set off</option></select></h2>
    <div class="tblwrap"><table class="tbl grid"><thead><tr><th class="sticky">Ledger</th>${ms.map(m => `<th class="num">${m.label}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>${matrix}</tbody></table></div>
    <p class="muted small">Sales and credit-note vouchers count as output tax, purchase and debit-note vouchers as input tax. Payment and journal vouchers that only move tax and bank count as paid / set off; other journals count by side (debit = input).</p>`;

  bindParams(main); bindChips(main);
  onRows(main, 'tr[data-rate]', tr => { const k = SIDES[tr.dataset.side].rateP; setParams({ [k]: p[k] === tr.dataset.rate ? '' : tr.dataset.rate }); });
  onRows(main, 'tr[data-v]', tr => setParams({ vch: tr.dataset.v }));
  main.querySelectorAll('[data-rateclose]').forEach(b => (b.onclick = () => setParams({ [b.dataset.rateclose]: '' })));
  main.querySelector('#csv').onclick = () => {
    const rows = [];
    for (const [title, x] of [['Sales by GST rate: one row per invoice', sr], ['Purchases by GST rate: one row per bill', pr]]) {
      rows.push([title], ['Date', 'Voucher type', 'Voucher no.', 'Reference', 'Party', 'GSTIN', 'Registered', 'GST rate', 'Taxable value', 'IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Total GST', 'Other on bill']);
      for (const r of x.inv) rows.push([r.v.date, r.v.type, r.v.no, r.v.ref, r.party, r.gstin, r.kind, rateLabel(r.rate), r.taxable, r.igst, r.cgst, r.sgst, r.cess, r.tax, r.other]);
      rows.push([]);
    }
    rows.push(['GST ledgers by month'], ['Head', 'Ledger', 'Month', 'Output tax', 'Input tax', 'Net', 'Paid / set off']);
    for (const { hd, leds } of heads) for (const l of leds) stat.get(l).per.forEach((o, i) => { if (o.out || o.in || o.paid) rows.push([hd, l.name, ms[i].label, r2(o.out), r2(o.in), r2(o.out - o.in), r2(o.paid)]); });
    downloadCSV(`${model.ds.company} GST ${from} to ${to}.csv`, rows);
  };
}

function tdsView(main, model, p, tabs) {
  const { from, to } = range(p, model);
  const isTds = l => l.taxType === 'TDS' || l.taxType === 'TCS' || /\bt[dc]s\b/i.test(l.name);
  const leds = [...model.ledgers.values()].filter(l => isTds(l) && (l.postings.length || l.opening));
  const sel = p.l ? leds.filter(l => l.name === p.l) : leds;

  // party behind each TDS entry: the voucher's party, else the largest other non-tax, non-bank line
  const partyOf = (v, l) => {
    if (v.party && keyOf(v.party) !== l.key) return v.party;
    const cand = v.lines.filter(([n]) => {
      const x = model.ledgers.get(keyOf(n));
      return keyOf(n) !== l.key && x && !isTds(x) && !underGroup(model, x, /^(duties & taxes|bank accounts|cash-in-hand)$/i);
    });
    return cand.length ? cand.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a))[0] : '(none)';
  };
  const byParty = new Map();
  for (const l of sel) for (const x of l.postings) {
    if (x.v.date < from || x.v.date > to) continue;
    const party = partyOf(x.v, l);
    const k = party + '\u0000' + l.name;
    const r = byParty.get(k) || byParty.set(k, { party, ledger: l.name, n: 0, dr: 0, cr: 0, gross: 0 }).get(k);
    r.n++; if (x.amt > 0) r.dr += x.amt; else r.cr -= x.amt;
    const pl = x.v.lines.find(([n]) => n === party);
    r.gross += pl ? Math.abs(pl[1]) : 0;
  }
  const prow = [...byParty.values()].sort((a, b) => a.party.localeCompare(b.party));
  const q = lc(p.q);
  const shownP = prow.filter(r => !q || lc(r.party).includes(q) || lc(r.ledger).includes(q));

  main.innerHTML = head(model, 'GST & TDS', `${h(model.ds.company)} · ${fyLabel(model)} · ${date(from)} to ${date(to)}`, tabs) +
    `<div class="toolbar">${periodChips(p, model)}${dateRangeHTML(p, model)}
      <label class="fld"><span>TDS ledger</span><select data-p="l"><option value="">All (${leds.length})</option>${leds.map(l => `<option ${l.name === p.l ? 'selected' : ''}>${h(l.name)}</option>`).join('')}</select></label>
      <label class="fld grow"><span>Search party</span><input type="search" data-p="q" value="${h(p.q || '')}"></label></div>
    <h2 class="sec">TDS / TCS ledgers</h2>
    <div class="rail"><button class="btn" id="csv">Export CSV</button></div><div class="tblwrap"><table class="tbl"><thead><tr><th>Ledger</th><th>Group</th><th class="num">Opening</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Closing</th></tr></thead><tbody>
    ${sel.map(l => { const t = ledgerTotals(l, from, to); return `<tr><td><a href="${ledgerHref(p, l.name, { from, to })}">${h(l.name)}</a></td><td class="muted">${h(l.group.name)}</td><td class="num">${drcr(t.opening)}</td><td class="num">${money(t.dr)}</td><td class="num">${money(t.cr)}</td><td class="num">${drcr(t.closing)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">No ledger named TDS/TCS or set up as TDS in Tally.</td></tr>'}
    </tbody></table></div>
    <h2 class="sec">By party</h2>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>Party</th><th>TDS ledger</th><th class="num">Entries</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Party amount on those vouchers</th></tr></thead><tbody>
    ${shownP.map(r => `<tr><td>${r.party === '(none)' ? '<span class="muted">(no party on voucher)</span>' : `<a href="${ledgerHref(p, r.party, { from, to })}">${h(r.party)}</a>`}</td><td><a href="${ledgerHref(p, r.ledger, { from, to, other: r.party === '(none)' ? '' : r.party })}">${h(r.ledger)}</a></td><td class="num">${r.n}</td><td class="num">${money(r2(r.dr))}</td><td class="num">${money(r2(r.cr))}</td><td class="num">${money(r2(r.gross))}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No TDS entries in this period.</td></tr>'}
    </tbody></table></div>
    <p class="muted small">TDS ledgers are those Tally marks as TDS/TCS, or whose name contains "TDS" or "TCS".</p>`;

  bindParams(main); bindChips(main);
  main.querySelector('#csv').onclick = () => downloadCSV(`${model.ds.company} TDS by party ${from} to ${to}.csv`,
    [['Party', 'TDS ledger', 'Entries', 'Debit', 'Credit', 'Party amount'], ...shownP.map(r => [r.party, r.ledger, r.n, r2(r.dr), r2(r.cr), r2(r.gross)])]);
}

// ══ Voucher panel (opened from any list; ?vch= in the URL) ═══════════════
export function syncDrawer(model, p) {
  const d = document.getElementById('drawer');
  const v = p.vch != null && p.vch !== '' ? model.vouchers[+p.vch] : null;
  if (!v) { d.hidden = true; d.innerHTML = ''; return; }
  const dr = r2(v.lines.reduce((a, [, x]) => a + (x > 0 ? x : 0), 0)), cr = r2(v.lines.reduce((a, [, x]) => a + (x < 0 ? -x : 0), 0));
  d.innerHTML = `<div class="scrim" data-close></div><aside class="panel" role="dialog" aria-label="Voucher">
    <div class="panel-head"><div><div class="muted small">${h(v.type)}${v.base !== v.type ? ` (${h(v.base)})` : ''}</div><h2>${h(v.no || '(no number)')}</h2></div><button class="btn ghost" data-close aria-label="Close">✕</button></div>
    <dl class="kv"><dt>Date</dt><dd>${date(v.date)}</dd>
      ${v.ref ? `<dt>Reference</dt><dd>${h(v.ref)}${v.refDate ? ' · ' + date(v.refDate) : ''}</dd>` : ''}
      ${v.party ? `<dt>Party</dt><dd><a href="${ledgerHref(p, v.party)}">${h(v.party)}</a></dd>` : ''}</dl>
    <table class="tbl"><thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
    ${v.lines.map(([n, a]) => { const l = model.ledgers.get(keyOf(n)); return `<tr><td><a href="${ledgerHref(p, n)}">${h(n)}</a>${l ? `<div class="muted small">${h(l.group.name)}</div>` : ''}</td><td class="num">${a > 0 ? money(a) : ''}</td><td class="num">${a < 0 ? money(-a) : ''}</td></tr>`; }).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="num">${money(dr, true)}</td><td class="num">${money(cr, true)}</td></tr></tfoot></table>
    ${v.narr ? `<p class="narr-full">${h(v.narr)}</p>` : ''}</aside>`;
  d.hidden = false;
  d.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', () => setParams({ vch: '' })));
  d.querySelectorAll('a').forEach(a => a.addEventListener('click', () => { /* hash navigation closes it (no vch in new URL) */ }));
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !document.getElementById('drawer').hidden) setParams({ vch: '' });
});
