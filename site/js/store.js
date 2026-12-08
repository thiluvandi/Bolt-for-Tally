// Loaded years are kept in this browser (IndexedDB), so screens and filters
// never wait on Tally. "Refresh from Tally" replaces a year.

const DB = 'tally-explorer', VER = 1, STORE = 'datasets';

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  }));
}

export const saveDataset = ds => tx('readwrite', s => s.put(ds));
export const getDataset = key => tx('readonly', s => s.get(key));
export const deleteDataset = key => tx('readwrite', s => s.delete(key));

/** Summaries of every stored year (without the vouchers). */
export async function listDatasets() {
  const all = (await tx('readonly', s => s.getAll())) || [];
  return all.map(d => ({ key: d.key, company: d.company, fy: d.fy, loadedAt: d.loadedAt, vouchers: d.vouchers.length, ledgers: d.ledgers.length }))
    .sort((a, b) => a.company.localeCompare(b.company) || b.fy - a.fy);
}
