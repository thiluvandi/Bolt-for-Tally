# Bolt for Tally

Read a company's books from TallyPrime once, then browse, filter and export them in the browser. Filters live in the address bar, so Back, Forward and reload keep them. Tally is only read, never written to.

## Run it

1. Open TallyPrime with the company loaded. Under F1 > Settings > Connectivity, set TallyPrime to act as Server and note the port (9000 unless you changed it).
2. Double-click `Start Bolt for Tally.cmd`. It opens http://localhost:8080.
3. Enter the Tally port, click Connect, then **Read FY …** for the year you want.

## Screens

- **Ledgers**: Tally's group tree with opening, debit, credit and closing for any date range. Search by ledger name or GSTIN, and export to CSV.
- **Ledger** (click any ledger): every entry with a running balance. Filters: quarter or dates, voucher type, debit or credit, particulars, text, amount range. Can also show month-wise totals.
- **GST & TDS**:
  - GST output vs input vs paid, by tax head and month. Flags ledgers whose Tally tax head doesn't match their name.
  - TDS/TCS ledgers, with a breakdown by party.
- Click any voucher to see all its lines.

## How it works

- `server.ps1`: a small local server. It serves `site/` and forwards `POST /tally` to Tally at `127.0.0.1:<port>`. Tally doesn't send the CORS headers a browser needs, so a page can't call Tally directly. The server only listens on localhost.
- `site/js/tally.js`: Tally XML requests and parsers, plus the year loader. Reads month by month.
- `site/js/store.js`: keeps each company and year in the browser's IndexedDB.
- `site/js/model.js`: builds the group tree, balances and particulars.
- `site/js/views.js` and `home.js`: the screens.

## Things learnt from real TallyPrime

- **Duplicate entry lists:** when a voucher request also fetches inventory lines, invoice-view vouchers list every ledger line twice, in `LEDGERENTRIES.LIST` and `ALLLEDGERENTRIES.LIST`. Only one list is read.
- **Year-start balances:** a ledger's `ClosingBalance` honours `SVTODATE`, so asking with the day before 1 April gives that year's opening. Income and expense ledgers start each year at nil.
- **Check against Tally:** after every read, each ledger's computed closing is compared with Tally's own, and any difference is shown on the Ledgers screen.
- **Proxy:** a system proxy can swallow calls to Tally on localhost; the server sends them with no proxy.

## Hosted version (Vercel)

Import this repo in Vercel; `vercel.json` serves the `site/` folder as a static site (no build step).

The hosted page reaches Tally through the **GSTR downloader by BoltYards.com** Chrome extension (1.21.0 or later), the same extension the GST Recon site uses. Its `tally-bridge.js` runs on this site and relays requests to Tally on the user's computer; the port is the one set in the extension popup under **Tally connection**. The extension only lets this site *read* from Tally (plain Export requests), and only from these addresses: `https://bolt-for-tally.vercel.app`, `https://tally.boltyards.com` and `http://localhost:8080`. A new address must be added to the extension's `manifest.json` and `BOLT_SITES` in `background.js`.

Without the extension (or with an older one) the home page says so. On `localhost:8080` the site uses the local server instead; setting `localStorage.tx_via = 'ext'` there forces the extension path for testing.
