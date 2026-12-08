import { readHash, hashFor, h, date } from './ui.js';
import { getDataset, listDatasets } from './store.js';
import { buildModel } from './model.js';
import { datasetKey } from './tally.js';
import * as views from './views.js';
import { homeView } from './home.js';

const NAV = [
  ['ledgers', 'Ledgers'],
  ['tax', 'GST & TDS'],
];
const VIEWS = { ledgers: views.ledgersView, ledger: views.ledgerView, tax: views.taxView };

let cache = { key: null, model: null };
const main = document.getElementById('main');

async function modelFor(c, fy) {
  const key = datasetKey(c, fy);
  if (cache.key === key) return cache.model;
  const ds = await getDataset(key);
  if (!ds) return null;
  cache = { key, model: buildModel(ds) };
  return cache.model;
}
export function dropCache() { cache = { key: null, model: null }; }

// Each tab remembers its last filters for the open year, so switching tabs
// and coming back shows exactly what was there.
const lastHash = {};
function remember(view, params) {
  try { sessionStorage.setItem('tx_last_' + view, hashFor(view, params)); } catch { lastHash[view] = hashFor(view, params); }
}
function recall(view, c, fy) {
  let hsh = null;
  try { hsh = sessionStorage.getItem('tx_last_' + view); } catch { hsh = lastHash[view]; }
  if (hsh) {
    const p = new URLSearchParams(hsh.split('?')[1] || '');
    if (p.get('c') === c && p.get('fy') === String(fy)) return hsh;
  }
  return hashFor(view, { c, fy });
}

function renderNav(view, params) {
  const nav = document.getElementById('nav');
  const ds = params.c && params.fy;
  const active = view === 'ledger' ? 'ledgers' : view;
  nav.innerHTML = ds ? NAV.map(([v, label]) =>
    `<a href="${recall(v, params.c, params.fy)}" class="${active === v ? 'on' : ''}">${label}</a>`).join('') : '';
}

async function renderDsBar(params) {
  const bar = document.getElementById('dsbar');
  const list = await listDatasets();
  if (!list.length) { bar.innerHTML = ''; return; }
  const cur = params.c && params.fy ? datasetKey(params.c, params.fy) : '';
  const curDs = list.find(d => d.key === cur);
  bar.innerHTML = `<select id="dspick" aria-label="Company and year">
      ${cur ? '' : '<option value="">Choose company / year…</option>'}
      ${list.map(d => `<option value="${h(d.key)}" ${d.key === cur ? 'selected' : ''}>${h(d.company)} · FY ${d.fy}-${String((d.fy + 1) % 100).padStart(2, '0')}</option>`).join('')}
    </select>
    ${curDs ? `<span class="muted small" title="Last read from Tally">${h(date(curDs.loadedAt.slice(0, 10)))} ${curDs.loadedAt.slice(11, 16)}</span>` : ''}
    <a class="btn ghost small" href="#/">Tally &amp; data</a>`;
  bar.querySelector('#dspick').addEventListener('change', e => {
    const d = list.find(x => x.key === e.target.value);
    if (d) location.hash = recall(readHash().view && VIEWS[readHash().view] ? (readHash().view === 'ledger' ? 'ledgers' : readHash().view) : 'ledgers', d.company, d.fy);
  });
}

let rendering = 0;
async function render() {
  const my = ++rendering;
  const { view, params } = readHash();
  renderNav(view, params);
  renderDsBar(params);
  if (!VIEWS[view]) { await homeView(main, params); return; }
  const model = await modelFor(params.c, +params.fy);
  if (my !== rendering) return;
  if (!model) { location.hash = '#/'; return; }
  remember(view === 'ledger' ? 'ledgers' : view, params);
  if (view === 'ledger') remember('ledger', params);

  // keep the cursor in the search box the user is typing in
  const ae = document.activeElement;
  const focusKey = ae && ae.dataset && ae.dataset.p;
  const caret = focusKey && ae.selectionStart;
  const scrollY = window.scrollY;
  VIEWS[view](main, model, params);
  if (focusKey) {
    const el = main.querySelector(`[data-p="${focusKey}"]`);
    if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch { /* date inputs */ } }
  }
  if (view === readHash().view) window.scrollTo(0, scrollY);
  views.syncDrawer(model, params);
}

window.addEventListener('hashchange', render);
window.addEventListener('statechange', render);
window.addEventListener('popstate', render);
window.addEventListener('datasetchange', () => { dropCache(); render(); });
render();
