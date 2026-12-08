// Home: connect to Tally, pick a company and year to read, and manage the
// years already kept in this browser.

import { h, date, hashFor } from './ui.js';
import { getPort, setPort, listCompanies, financialYears, loadYear, datasetKey, connection, usesExtension, MIN_EXT } from './tally.js';
import { listDatasets, saveDataset, deleteDataset, getDataset } from './store.js';

let companies = null, connError = '', busy = null;

export async function homeView(main, params) {
  const conn = await connection();
  const viaExt = conn.mode !== 'server';
  const stored = await listDatasets();
  const storedKeys = new Set(stored.map(d => d.key));
  main.innerHTML = `
  <section class="hero">
    <h1>Your Tally books, one click away</h1>
    <p class="muted">Read a company's ledgers and vouchers from TallyPrime once, then browse, filter and export them here.
      Filters stay put when you go back. Tally is only read, never changed.</p>
  </section>

  <section class="card">
    <div class="card-head"><h2>1. Connect to Tally</h2>
      <span class="pill ${companies ? 'ok' : connError ? 'bad' : ''}">${companies ? 'Connected' : connError ? 'Not connected' : 'Not checked'}</span></div>
    <div class="row">
      ${viaExt ? `<div class="via">${conn.mode === 'extension'
        ? `Through the <b>GSTR downloader by BoltYards.com</b> extension (v${h(conn.version)}). Tally's port is set in the extension popup › <b>Tally connection</b>.`
        : conn.mode === 'old'
          ? `Your <b>GSTR downloader by BoltYards.com</b> extension is v${h(conn.version)}. Update it to ${MIN_EXT} or later, then reload this page.`
          : `This site reads Tally through the <b>GSTR downloader by BoltYards.com</b> Chrome extension (${MIN_EXT} or later). Install or turn it on, then reload this page.`}</div>`
      : `<label class="fld"><span>Tally port</span><input id="port" inputmode="numeric" value="${h(getPort())}" size="6"></label>`}
      <button class="btn" id="connect" ${viaExt && conn.mode !== 'extension' ? 'disabled' : ''}>${companies ? 'Check again' : 'Connect'}</button>
    </div>
    ${connError ? `<p class="err">${h(connError)}</p>
      <details class="help"><summary>How to let Tally answer</summary>
      <ol><li>Open TallyPrime and load the company.</li>
      <li>Press <b>F1</b> (Help) › <b>Settings</b> › <b>Connectivity</b> › <b>Client/Server configuration</b>.</li>
      <li>Set <b>TallyPrime acts as</b> to <b>Server</b> (or Both), note the <b>Port</b>, save, and enter that port ${viaExt ? 'in the extension popup › <b>Tally connection</b>' : 'above'}.</li></ol></details>` : ''}
  </section>

  <section class="card">
    <div class="card-head"><h2>2. Read a year from Tally</h2></div>
    ${!companies ? '<p class="muted">Connect first. Every company open in Tally is listed here.</p>'
      : !companies.length ? '<p class="muted">Tally answered, but no company is open. Open one in Tally and check again.</p>'
      : companies.map(c => `
        <div class="cmp">
          <div><b>${h(c.name)}</b><div class="muted small">Books from ${h(date(c.booksFrom))}</div></div>
          <div class="fys">${financialYears(c.booksFrom).map(y => {
            const k = datasetKey(c.name, y.fy);
            return `<button class="btn ${storedKeys.has(k) ? 'ghost' : ''}" data-load="${h(c.name)}" data-fy="${y.fy}">
              ${storedKeys.has(k) ? 'Refresh' : 'Read'} FY ${y.label}</button>`;
          }).join('')}</div>
        </div>`).join('')}
    <div id="progress" class="progress" ${busy ? '' : 'hidden'}><div class="bar"><i style="width:${busy ? Math.round(busy.f * 100) : 0}%"></i></div><span>${busy ? h(busy.text) : ''}</span></div>
  </section>

  <section class="card">
    <div class="card-head"><h2>3. Open</h2></div>
    ${!stored.length ? '<p class="muted">Nothing read yet.</p>' : `
    <table class="tbl"><thead><tr><th>Company</th><th>Year</th><th class="num">Ledgers</th><th class="num">Vouchers</th><th>Read from Tally</th><th></th></tr></thead><tbody>
    ${stored.map(d => `<tr>
      <td><a href="${hashFor('ledgers', { c: d.company, fy: d.fy })}"><b>${h(d.company)}</b></a></td>
      <td>FY ${d.fy}-${String((d.fy + 1) % 100).padStart(2, '0')}</td>
      <td class="num">${d.ledgers}</td><td class="num">${d.vouchers}</td>
      <td>${h(date(d.loadedAt.slice(0, 10)))} ${d.loadedAt.slice(11, 16)}</td>
      <td class="actions"><a class="btn small" href="${hashFor('ledgers', { c: d.company, fy: d.fy })}">Open</a>
        <button class="btn ghost small" data-refresh="${h(d.key)}">Refresh</button>
        <button class="btn ghost small danger" data-del="${h(d.key)}" title="Removes it from this browser only. Tally is not touched.">Remove</button></td>
    </tr>`).join('')}</tbody></table>`}
  </section>`;

  main.querySelector('#connect').addEventListener('click', () => connect(main, params));
  const portBox = main.querySelector('#port');
  if (portBox) portBox.addEventListener('keydown', e => { if (e.key === 'Enter') connect(main, params); });
  main.querySelectorAll('[data-load]').forEach(b => b.addEventListener('click', () => {
    const c = companies.find(x => x.name === b.dataset.load);
    read(main, params, c, +b.dataset.fy);
  }));
  main.querySelectorAll('[data-refresh]').forEach(b => b.addEventListener('click', async () => {
    const ds = await getDataset(b.dataset.refresh);
    if (!companies) await connect(main, params, true);
    const c = (companies || []).find(x => x.name === ds.company);
    if (!c) { toast(`"${ds.company}" is not open in Tally. Open it there and try again.`); return; }
    read(main, params, c, ds.fy);
  }));
  main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Remove this year from this browser? You can read it from Tally again any time.')) return;
    await deleteDataset(b.dataset.del);
    window.dispatchEvent(new Event('datasetchange'));
  }));

  if (!companies && !connError && !busy && (!viaExt || conn.mode === 'extension')) connect(main, params, true);
}

async function connect(main, params, quiet) {
  const port = (main.querySelector('#port') || {}).value || getPort();
  if (!usesExtension) {
    if (!/^\d{4,5}$/.test(port.trim())) { connError = 'Enter the port number Tally uses (often 9000).'; return homeView(main, params); }
    setPort(port.trim());
  }
  try { companies = await listCompanies(port.trim()); connError = ''; }
  catch (e) { companies = null; connError = e.message; }
  if (!quiet || companies || connError) return homeView(main, params);
}

async function read(main, params, company, fy) {
  if (busy) return;
  busy = { text: 'Starting…', f: 0 };
  main.querySelectorAll('button').forEach(b => (b.disabled = true));
  const prog = main.querySelector('#progress');
  prog.hidden = false;
  const t0 = performance.now();
  try {
    const ds = await loadYear(company, fy, (text, f) => {
      busy = { text, f };
      prog.querySelector('i').style.width = Math.round(f * 100) + '%';
      prog.querySelector('span').textContent = text;
    });
    await saveDataset(ds);
    busy = null;
    toast(`Read ${ds.vouchers.length} vouchers and ${ds.ledgers.length} ledgers in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    window.dispatchEvent(new Event('datasetchange'));
    location.hash = hashFor('ledgers', { c: company.name, fy });
  } catch (e) {
    busy = null;
    connError = e.message;
    homeView(main, params);
  }
}

export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._t); t._t = setTimeout(() => (t.hidden = true), 4500);
}
