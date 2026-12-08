// Reads a company's books out of TallyPrime (read only) over Tally's XML
// interface, through the local server's /tally route.
//
// Findings on real TallyPrime (Dec 2026) built in here:
//  - Many vouchers carry every ledger line twice: once in LEDGERENTRIES.LIST
//    and again in ALLLEDGERENTRIES.LIST. Only one list is read per voucher
//    (ALLLEDGERENTRIES when present), or balances come out doubled.
//  - The Voucher collection honours SVFROMDATE but not always SVTODATE, so
//    each month's reply is cut to that month's dates.
//  - A ledger's ClosingBalance honours SVTODATE; with SVTODATE = the day
//    before a year starts it gives the opening balance for that year.
//  - Zero balances come back as an empty tag; the top of the group tree is
//    "&#4; Primary".
//  - Amounts: negative = Debit. This module flips them so Debit is positive.

const LS_PORT = 'tx_tally_port';

export function getPort() {
  try { return localStorage.getItem(LS_PORT) || '9000'; } catch { return '9000'; }
}
export function setPort(p) {
  try { localStorage.setItem(LS_PORT, String(p)); } catch { /* private mode */ }
}

// ── XML helpers ───────────────────────────────────────────────────────────
function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (m, n) => { const c = +n; return c < 32 ? '' : String.fromCodePoint(c); })
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => { const c = parseInt(n, 16); return c < 32 ? '' : String.fromCodePoint(c); })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

// First <NAME ...>value</NAME> in a block, ignoring nested *.LIST blocks.
function stripLists(block) {
  let prev;
  do { prev = block; block = block.replace(/<([A-Z0-9.]+\.LIST)\b[^>]*>(?:(?!<\1\b)[\s\S])*?<\/\1>/g, ''); } while (block !== prev);
  return block;
}
function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([^<]*)</' + name + '>'));
  return m ? decode(m[1]).trim() : '';
}
const num = s => { const n = parseFloat(String(s).replace(/,/g, '')); return isNaN(n) ? 0 : n; };
const r2 = n => Math.round(n * 100) / 100 + 0;
const iso = d => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '');
const ymd = isoDate => isoDate.replace(/-/g, '');
export const keyOf = name => String(name || '').trim().toLowerCase();

function envelope(id, collection, vars = {}) {
  const sv = Object.entries(vars).filter(([, v]) => v).map(([k, v]) =>
    k === 'SVCURRENTCOMPANY' ? `<SVCURRENTCOMPANY>${esc(v)}</SVCURRENTCOMPANY>` : `<${k} TYPE="Date">${v}</${k}>`).join('');
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>` +
    `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${sv}</STATICVARIABLES>` +
    `<TDL><TDLMESSAGE>${collection}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
const coll = (id, type, fetch) => `<COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION>`;

// ── transport ─────────────────────────────────────────────────────────────
// Two ways to reach Tally:
//  - 'server': the local server.ps1 forwards POST /tally (http://localhost:8080).
//  - 'extension': the GSTR downloader by BoltYards.com extension (1.21.0+)
//    relays read-only requests (its tally-bridge.js runs on this site). An
//    https page can't call Tally on http://localhost itself, so the hosted
//    site always goes this way. The Tally port is the one set in the
//    extension popup's "Tally connection".
// On localhost, setting localStorage tx_via = 'ext' forces the extension (for testing).
export const isHosted = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const MIN_EXT = '1.21.1';
const EXT_NAME = 'GSTR downloader by BoltYards.com';
const forceExt = (() => { try { return localStorage.getItem('tx_via') === 'ext'; } catch { return false; } })();
export const usesExtension = isHosted || forceExt;

const verNum = v => String(v || '0').split('.').map(Number).reduce((a, n) => a * 1000 + (n || 0), 0);
let extVersion = null, pinging = null;

/** Ask the extension's bridge whether it is on this page. Resolves to its version or null. */
export function pingExtension(timeout = 1500) {
  if (extVersion) return Promise.resolve(extVersion);
  if (pinging) return pinging;
  pinging = new Promise(resolve => {
    const done = v => { window.removeEventListener('message', on); clearTimeout(t); pinging = null; if (v) extVersion = v; resolve(v || null); };
    const on = e => { if (e.source === window && e.data && e.data.type === 'GSTR_EXT_PONG' && e.data.tally === 'read') done(e.data.version); };
    window.addEventListener('message', on);
    const t = setTimeout(() => done(null), timeout);
    window.postMessage({ type: 'GSTR_EXT_PING' }, location.origin);
  });
  return pinging;
}

let reqId = 0;
function viaExtension(xml) {
  const id = `bt${Date.now()}_${++reqId}`;
  return new Promise((resolve, reject) => {
    const on = e => {
      if (e.source !== window || !e.data || e.data.type !== 'GSTR_TALLY_RESPONSE' || e.data.id !== id) return;
      window.removeEventListener('message', on); clearTimeout(t);
      if (e.data.ok && e.data.data && typeof e.data.data.xml === 'string') resolve(e.data.data.xml);
      else reject(new Error(e.data.error || 'The extension could not reach Tally.'));
    };
    window.addEventListener('message', on);
    const t = setTimeout(() => { window.removeEventListener('message', on); reject(new Error('Tally took too long to answer.')); }, 10 * 60 * 1000);
    window.postMessage({ type: 'GSTR_TALLY_REQUEST', id, op: 'export', payload: { xml } }, location.origin);
  });
}

/** How this page reaches Tally: { mode: 'server' | 'extension' | 'missing' | 'old', version }. */
export async function connection() {
  if (!usesExtension) return { mode: 'server' };
  const v = await pingExtension();
  if (!v) return { mode: 'missing' };
  if (verNum(v) < verNum(MIN_EXT)) return { mode: 'old', version: v };
  return { mode: 'extension', version: v };
}
const missingMsg = () => `Install or turn on the "${EXT_NAME}" Chrome extension (${MIN_EXT} or later), then reload this page. It connects this site to Tally on your computer.`;

export async function post(xml, port = getPort()) {
  if (usesExtension) {
    const c = await connection();
    if (c.mode === 'missing') throw new Error(missingMsg());
    if (c.mode === 'old') throw new Error(`Your "${EXT_NAME}" extension is version ${c.version}. Update it to ${MIN_EXT} or later, then reload this page.`);
    let text;
    try { text = await viaExtension(xml); }
    catch (e) {
      if (/not allowed/i.test(e.message)) throw new Error(`The extension doesn't allow this site yet. Update "${EXT_NAME}" to ${MIN_EXT} or later.`);
      throw e;
    }
    const le = text.match(/<LINEERROR>([^<]*)/);
    if (le) throw new Error('Tally: ' + decode(le[1]));
    return text;
  }
  let r;
  try {
    r = await fetch('/tally', { method: 'POST', headers: { 'Content-Type': 'text/xml', 'X-Tally-Port': String(port) }, body: xml });
  } catch {
    throw new Error('The Bolt for Tally server is not running. Start it with "Start Bolt for Tally.cmd".');
  }
  const text = await r.text();
  if (!r.ok) throw new Error(text || `Tally replied HTTP ${r.status}`);
  const le = text.match(/<LINEERROR>([^<]*)/);
  if (le) throw new Error('Tally: ' + decode(le[1]));
  return text;
}

// ── companies ─────────────────────────────────────────────────────────────
/** Companies open in Tally: [{ name, booksFrom, startingFrom }] (ISO dates). */
export async function listCompanies(port) {
  const xml = await post(envelope('TXCmp', coll('TXCmp', 'Company', 'Name, BooksFrom, StartingFrom')), port);
  const out = [];
  const re = /<COMPANY\s+NAME="([^"]*)"[^>]*>([\s\S]*?)<\/COMPANY>/g;
  let m;
  while ((m = re.exec(xml))) {
    out.push({ name: decode(m[1]).trim(), booksFrom: iso(tag(m[2], 'BOOKSFROM')), startingFrom: iso(tag(m[2], 'STARTINGFROM')) });
  }
  return out;
}

// ── masters ───────────────────────────────────────────────────────────────
function parseGroups(xml) {
  const out = [];
  const re = /<GROUP\s+NAME="([^"]*)"([^>]*)>([\s\S]*?)<\/GROUP>/g;
  let m;
  while ((m = re.exec(xml))) {
    const b = stripLists(m[3]);
    const parent = tag(b, 'PARENT');
    out.push({
      name: decode(m[1]).trim(), parent: /^primary$/i.test(parent) ? '' : parent,
      isRevenue: tag(b, 'ISREVENUE') === 'Yes', deemedPositive: tag(b, 'ISDEEMEDPOSITIVE') === 'Yes',
      affectsGP: tag(b, 'AFFECTSGROSSPROFIT') === 'Yes',
    });
  }
  return out;
}

function parseLedgers(xml) {
  const out = [];
  const re = /<LEDGER\s+NAME="([^"]*)"([^>]*)>([\s\S]*?)<\/LEDGER>/g;
  let m;
  while ((m = re.exec(xml))) {
    const b = stripLists(m[3]);
    const reserved = (m[2].match(/RESERVEDNAME="([^"]*)"/) || [])[1] || '';
    const parent = tag(b, 'PARENT');
    out.push({
      name: decode(m[1]).trim(), parent: /^\s*primary$/i.test(parent) ? '' : parent, reserved: decode(reserved),
      gstin: tag(b, 'PARTYGSTIN').toUpperCase(), pan: tag(b, 'INCOMETAXNUMBER').toUpperCase(), state: tag(b, 'LEDSTATENAME'),
      taxType: tag(b, 'TAXTYPE'), dutyHead: tag(b, 'GSTDUTYHEAD'), rate: num(tag(b, 'RATEOFTAXCALCULATION')),
      billwise: tag(b, 'ISBILLWISEON') === 'Yes',
      openingMaster: r2(-num(tag(b, 'OPENINGBALANCE'))),
      closing: r2(-num(tag(b, 'CLOSINGBALANCE'))),
    });
  }
  return out;
}

function parseVoucherTypes(xml) {
  const out = {};
  const re = /<VOUCHERTYPE\s+NAME="([^"]*)"[^>]*>([\s\S]*?)<\/VOUCHERTYPE>/g;
  let m;
  while ((m = re.exec(xml))) out[decode(m[1]).trim()] = tag(stripLists(m[2]), 'PARENT');
  return out;
}

const LEDGER_FETCH = 'Name, Parent, PartyGSTIN, IncomeTaxNumber, LedStateName, OpeningBalance, ClosingBalance, GSTDutyHead, TaxType, IsBillWiseOn, RateOfTaxCalculation';
async function fetchLedgers(company, from, to, port) {
  return parseLedgers(await post(envelope('TXLed', coll('TXLed', 'Ledger', LEDGER_FETCH),
    { SVCURRENTCOMPANY: company, SVFROMDATE: from, SVTODATE: to }), port));
}

// ── vouchers ──────────────────────────────────────────────────────────────
const VCH_FETCH = 'Date, VoucherTypeName, VoucherNumber, Reference, ReferenceDate, PartyLedgerName, Narration, IsCancelled, IsOptional, MasterID, ' +
  'AllLedgerEntries.LedgerName, AllLedgerEntries.Amount, AllLedgerEntries.IsPartyLedger, ' +
  'AllInventoryEntries.AccountingAllocations.LedgerName, AllInventoryEntries.AccountingAllocations.Amount';

function entryLines(v, listName) {
  const out = [];
  const re = new RegExp(`<${listName}\\.LIST>([\\s\\S]*?)</${listName}\\.LIST>`, 'g');
  let m;
  while ((m = re.exec(v))) {
    const b = stripLists(m[1]);
    const name = tag(b, 'LEDGERNAME');
    if (name) out.push({ name, amt: r2(-num(tag(b, 'AMOUNT'))) });
  }
  return out;
}

function parseVouchers(xml, range, stats) {
  const out = [];
  const re = /<VOUCHER\s([^>]*)>([\s\S]*?)<\/VOUCHER>/g;
  let m;
  while ((m = re.exec(xml))) {
    const v = m[2];
    const head = stripLists(v);
    const d = tag(head, 'DATE');
    if (!/^\d{8}$/.test(d) || d < range.from || d > range.to) continue;   // SVTODATE is not always honoured
    if (tag(head, 'ISCANCELLED') === 'Yes') { stats.cancelled++; continue; }
    if (tag(head, 'ISOPTIONAL') === 'Yes') { stats.optional++; continue; }
    // One list only: ALLLEDGERENTRIES repeats LEDGERENTRIES when both are sent.
    let lines = /<ALLLEDGERENTRIES\.LIST>/.test(v) ? entryLines(v, 'ALLLEDGERENTRIES') : entryLines(v, 'LEDGERENTRIES');
    // Item invoices post the sales/purchase ledger inside the inventory lines.
    const alloc = entryLines(v, 'ACCOUNTINGALLOCATIONS');
    const sum = ls => ls.reduce((a, l) => a + l.amt, 0);
    if (alloc.length && Math.abs(sum(lines)) > 0.01 && Math.abs(sum(lines) + sum(alloc)) < Math.abs(sum(lines))) lines = lines.concat(alloc);
    if (!lines.length) { stats.noLines++; continue; }
    if (Math.abs(sum(lines)) > 0.01) stats.unbalanced++;
    const attr = m[1];
    out.push({
      id: tag(head, 'MASTERID') || (attr.match(/REMOTEID="([^"]*)"/) || [])[1] || '',
      date: iso(d),
      type: tag(head, 'VOUCHERTYPENAME') || decode((attr.match(/VCHTYPE="([^"]*)"/) || [])[1] || ''),
      no: tag(head, 'VOUCHERNUMBER'),
      ref: tag(head, 'REFERENCE'),
      refDate: iso(tag(head, 'REFERENCEDATE')),
      party: tag(head, 'PARTYLEDGERNAME'),
      narr: tag(head, 'NARRATION'),
      lines: lines.map(l => [l.name, l.amt]),
    });
    stats.vouchers++;
  }
  return out;
}

function months(fromIso, toIso) {
  const out = [];
  let y = +fromIso.slice(0, 4), mo = +fromIso.slice(5, 7);
  const ey = +toIso.slice(0, 4), em = +toIso.slice(5, 7);
  while (y < ey || (y === ey && mo <= em)) {
    const last = new Date(y, mo, 0).getDate();
    const mm = String(mo).padStart(2, '0');
    out.push({ from: `${y}${mm}01`, to: `${y}${mm}${last}` });
    if (++mo > 12) { mo = 1; y++; }
  }
  return out;
}
function dayBefore(isoDate) {
  const d = new Date(isoDate + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Financial years (April–March) a company's books cover, newest first: [{ fy: 2025, label: '2025-26', from, to }]. */
export function financialYears(booksFrom, today = new Date()) {
  const start = booksFrom ? +booksFrom.slice(0, 4) - (+booksFrom.slice(5, 7) < 4 ? 1 : 0) : today.getFullYear() - 1;
  const nowFy = today.getFullYear() - (today.getMonth() < 3 ? 1 : 0);
  const out = [];
  for (let y = nowFy; y >= start; y--) out.push({ fy: y, label: `${y}-${String((y + 1) % 100).padStart(2, '0')}`, from: `${y}-04-01`, to: `${y + 1}-03-31` });
  return out;
}

/**
 * Load one financial year of a company: masters, opening balances and every
 * voucher. onProgress(text, fraction). Returns the dataset stored by store.js.
 */
export async function loadYear(company, fy, onProgress = () => {}, port = getPort()) {
  const cmp = company.name;
  const from = `${fy}-04-01`, to = `${fy + 1}-03-31`;
  const vars = { SVCURRENTCOMPANY: cmp };
  onProgress('Reading groups and voucher types…', 0.02);
  const groups = parseGroups(await post(envelope('TXGrp', coll('TXGrp', 'Group', 'Name, Parent, IsRevenue, IsDeemedPositive, AffectsGrossProfit'), vars), port));
  const vtypes = parseVoucherTypes(await post(envelope('TXVt', coll('TXVt', 'VoucherType', 'Name, Parent'), vars), port));

  onProgress('Reading ledgers and balances…', 0.06);
  const atEnd = await fetchLedgers(cmp, ymd(from), ymd(to), port);
  const startsAtBooks = !company.booksFrom || company.booksFrom >= from;
  let openingMap = null;
  if (!startsAtBooks) {
    const before = await fetchLedgers(cmp, ymd(company.booksFrom), ymd(dayBefore(from)), port);
    openingMap = new Map(before.map(l => [keyOf(l.name), l.closing]));
  }
  const revenue = revenueGroups(groups);
  const ledgers = atEnd.map(l => {
    let opening;
    if (startsAtBooks) opening = l.openingMaster;
    else if (revenue.has(keyOf(l.parent))) opening = 0;              // income/expense start each year at nil
    else opening = openingMap.get(keyOf(l.name)) ?? l.openingMaster;
    const { openingMaster, closing, ...rest } = l;
    return { ...rest, opening: r2(opening), tallyClosing: closing };
  });

  const stats = { vouchers: 0, cancelled: 0, optional: 0, noLines: 0, unbalanced: 0 };
  const vouchers = [];
  const ms = months(from, to);
  for (let i = 0; i < ms.length; i++) {
    const r = ms[i];
    onProgress(`Reading vouchers: ${monthLabel(r.from)}…`, 0.1 + 0.85 * (i / ms.length));
    const xml = await post(envelope('TXVch', coll('TXVch', 'Voucher', VCH_FETCH), { ...vars, SVFROMDATE: r.from, SVTODATE: r.to }), port);
    vouchers.push(...parseVouchers(xml, r, stats));
  }
  vouchers.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  onProgress('Saving…', 0.98);
  return {
    key: datasetKey(cmp, fy), company: cmp, fy, from, to, booksFrom: company.booksFrom,
    loadedAt: new Date().toISOString(), groups, vtypes, ledgers, vouchers, stats,
  };
}

export const datasetKey = (company, fy) => `${company}|${fy}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthLabel(yyyymmdd) { return `${MONTHS[+yyyymmdd.slice(4, 6) - 1]} ${yyyymmdd.slice(0, 4)}`; }

/** Lower-cased names of every group that is (under) an income/expense group. */
export function revenueGroups(groups) {
  const by = new Map(groups.map(g => [keyOf(g.name), g]));
  const out = new Set();
  for (const g of groups) {
    let cur = g, guard = 0, rev = false;
    while (cur && guard++ < 50) { if (cur.isRevenue) { rev = true; break; } cur = by.get(keyOf(cur.parent)); }
    if (rev) out.add(keyOf(g.name));
  }
  return out;
}
