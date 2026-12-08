// Turns a stored year into what the screens need: the group tree, each
// ledger's postings, balances for any date range, and Tally-style
// "Particulars" for a posting. Debit is positive, Credit negative.

import { keyOf } from './tally.js';

const r2 = n => Math.round(n * 100) / 100 + 0;

// Order of Tally's primary groups as on its Balance Sheet / P&L.
const PRIMARY_ORDER = ['capital account', 'loans (liability)', 'current liabilities', 'suspense a/c', 'branch / divisions',
  'fixed assets', 'investments', 'current assets', 'misc. expenses (asset)',
  'sales accounts', 'direct incomes', 'indirect incomes', 'purchase accounts', 'direct expenses', 'indirect expenses'];

export function buildModel(ds) {
  const groups = new Map();
  for (const g of ds.groups) groups.set(keyOf(g.name), { ...g, key: keyOf(g.name), children: [], ledgers: [] });
  const UNLISTED = '(Not in ledger list)';
  const ensureGroup = name => {
    const k = keyOf(name);
    if (!groups.has(k)) groups.set(k, { name, parent: '', key: k, isRevenue: false, children: [], ledgers: [], synthetic: true });
    return groups.get(k);
  };
  for (const g of groups.values()) {
    if (g.parent) { const p = groups.get(keyOf(g.parent)); if (p && p !== g) p.children.push(g); else g.parent = ''; }
  }
  // isRevenue is inherited: a sub-group of Indirect Expenses is an expense group.
  const revenueOf = g => { let c = g, n = 0; while (c && n++ < 50) { if (c.isRevenue) return true; c = groups.get(keyOf(c.parent)); } return false; };
  for (const g of groups.values()) g.revenue = revenueOf(g);

  const ledgers = new Map();
  for (const l of ds.ledgers) {
    const k = keyOf(l.name);
    const led = { ...l, key: k, postings: [] };
    ledgers.set(k, led);
    const g = l.parent ? (groups.get(keyOf(l.parent)) || ensureGroup(l.parent)) : ensureGroup('Primary');
    g.ledgers.push(led);
    led.group = g;
  }

  const base = baseTypes(ds.vtypes);
  const vouchers = ds.vouchers.map((v, i) => ({ ...v, i, base: base(v.type) }));
  for (const v of vouchers) {
    for (const [name, amt] of v.lines) {
      let led = ledgers.get(keyOf(name));
      if (!led) {
        const g = ensureGroup(UNLISTED);
        led = { name, key: keyOf(name), parent: UNLISTED, opening: 0, tallyClosing: null, postings: [], group: g };
        ledgers.set(led.key, led); g.ledgers.push(led);
      }
      led.postings.push({ v, amt });
    }
  }

  const primaries = [...groups.values()].filter(g => !g.parent && (g.ledgers.length || g.children.length))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const sortTree = g => { g.children.sort((a, b) => a.name.localeCompare(b.name)); g.ledgers.sort((a, b) => a.name.localeCompare(b.name)); g.children.forEach(sortTree); };
  primaries.forEach(sortTree);

  // Check our balances against Tally's own closing balances.
  const mismatches = [];
  for (const l of ledgers.values()) {
    if (l.tallyClosing == null || /profit & loss/i.test(l.reserved || '')) continue;
    const calc = r2(l.opening + l.postings.reduce((a, p) => a + p.amt, 0));
    if (Math.abs(calc - l.tallyClosing) > 0.01) mismatches.push({ ledger: l.name, ours: calc, tally: l.tallyClosing });
  }

  const voucherTypes = [...new Set(vouchers.map(v => v.type))].sort();
  return { ds, groups, ledgers, vouchers, primaries, mismatches, voucherTypes, from: ds.from, to: ds.to };
}

function rank(g) { const i = PRIMARY_ORDER.indexOf(g.key); return i < 0 ? (g.revenue ? 50 : 20) : i; }

/** Voucher type → its Tally base type (Sales, Purchase, Payment, …). */
function baseTypes(vtypes) {
  const memo = {};
  return name => {
    if (memo[name]) return memo[name];
    let cur = name, n = 0;
    while (vtypes[cur] && vtypes[cur] !== cur && n++ < 20) cur = vtypes[cur];
    return (memo[name] = cur || name);
  };
}

/** Opening / debit / credit / closing of one ledger over [from, to] (ISO, inclusive). */
export function ledgerTotals(l, from, to) {
  let opening = l.opening, dr = 0, cr = 0;
  for (const p of l.postings) {
    const d = p.v.date;
    if (d < from) opening += p.amt;
    else if (d <= to) { if (p.amt > 0) dr += p.amt; else cr -= p.amt; }
  }
  opening = r2(opening);
  return { opening, dr: r2(dr), cr: r2(cr), closing: r2(opening + dr - cr) };
}

/** Same totals for a group: the sum of every ledger under it. */
export function groupTotals(g, from, to, filter = () => true) {
  const t = { opening: 0, dr: 0, cr: 0, closing: 0 };
  const walk = gr => {
    for (const l of gr.ledgers) if (filter(l)) add(t, ledgerTotals(l, from, to));
    gr.children.forEach(walk);
  };
  walk(g);
  for (const k in t) t[k] = r2(t[k]);
  return t;
}
const add = (t, x) => { t.opening += x.opening; t.dr += x.dr; t.cr += x.cr; t.closing += x.closing; };

/** Every ledger under a group, sub-groups included. */
export function ledgersUnder(g) {
  const out = [];
  const walk = gr => { out.push(...gr.ledgers); gr.children.forEach(walk); };
  walk(g);
  return out;
}

/** Group names from the top down to (not including) this ledger. */
export function groupPath(model, l) {
  const path = [];
  let g = l.group, n = 0;
  while (g && n++ < 50) { path.unshift(g.name); g = g.parent ? model.groups.get(keyOf(g.parent)) : null; }
  return path;
}

/**
 * What Tally shows as "Particulars" on a ledger's line: the other ledger, or
 * the main one on the other side when there are several.
 */
export function particulars(v, ledgerKey, amt) {
  const others = v.lines.filter(([n]) => keyOf(n) !== ledgerKey);
  if (!others.length) return { name: '(same ledger)', more: 0 };
  if (others.length === 1) return { name: others[0][0], more: 0 };
  const opposite = others.filter(([, a]) => Math.sign(a) !== Math.sign(amt));
  const pool = opposite.length ? opposite : others;
  if (v.party && keyOf(v.party) !== ledgerKey && pool.some(([n]) => keyOf(n) === keyOf(v.party))) return { name: v.party, more: others.length - 1 };
  const main = pool.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
  return { name: main[0], more: others.length - 1 };
}

/** The months of the year: [{ key: '2025-04', label: 'Apr 25', from, to }]. */
export function monthsOf(model) {
  const out = [];
  let y = +model.from.slice(0, 4), m = +model.from.slice(5, 7);
  const end = model.to.slice(0, 7);
  const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > end) break;
    const last = new Date(y, m, 0).getDate();
    out.push({ key, label: `${NAMES[m - 1]} ${String(y).slice(2)}`, from: `${key}-01`, to: `${key}-${last}` });
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}
