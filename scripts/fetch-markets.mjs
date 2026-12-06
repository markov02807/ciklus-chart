// Pravi statične istorijske fajlove za zlato, srebro, S&P 500 (mesečno) i DXY iz javnih besplatnih izvora (bez API ključa).
// Aplikacija posle toga sama dopunjava najnovije podatke (Binance Futures, FRED preko servera, Frankfurter).
//
// Pokretanje:  npm run markets            (sve)
//              node scripts/fetch-markets.mjs gold dxy   (samo izabrano)
//
// Izvori:
//   Zlato  – NBP (Narodowy Bank Polski): cena 1 g zlata u PLN i kurs USD/PLN → USD po unci (2013 → početak Binance XAUUSDT)
//            mesečno 1960–2012: Svetska banka (Pink Sheet) preko github.com/datasets/gold-prices
//   Srebro – Bitfinex tXAGF0:USTF0 (od 26.10.2020. do početka Binance XAGUSDT)
//   S&P500 – samo mesečno: Robert Shiller od 1871. Dnevne podatke aplikacija uzima sa FRED-a preko servera,
//            ključem svake instalacije (zaštićeni su, S&P Dow Jones Indices), pa se ne čuvaju ovde.
//   DXY    – izračunat ICE formulom iz ECB referentnih kurseva (api.frankfurter.dev), od 4.1.1999.
import { writeFileSync } from 'node:fs';

const OZ = 31.1034768;
const DAY = 86400e3;
const HEADERS = { 'user-agent': 'CiklusChart/1.0 (personal charting app)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, s.length >= 10 ? +s.slice(8, 10) : 1);
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

function save(name, obj) {
  writeFileSync(new URL(`../public/data/${name}.json`, import.meta.url), JSON.stringify(obj));
  const n = obj.t.length;
  console.log(`✓ ${name}.json: ${n} sveća, ${iso(obj.t[0] * 1000)} → ${iso(obj.t[n - 1] * 1000)}`);
}

async function request(url, allow404) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.ok) return res;
    if (res.status === 404 && allow404) return null;
    if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status}: ${url}`);
    await sleep(2500 * attempt);
  }
  throw new Error('Previše neuspelih pokušaja: ' + url);
}
const getJson = async (url, allow404 = false) => {
  const res = await request(url, allow404);
  return res ? res.json() : null;
};
const getText = async (url) => (await request(url)).text();

// Samo zatvaranja (izvori bez open/high/low): { t: [sekunde], c: [cena] }
const closesFile = (source, rows, d) => ({ source, t: rows.map((r) => Math.round(r[0] / 1000)), c: rows.map((r) => round(r[1], d)) });

// Prvi dan trgovanja na Binance Futures – istorija se seče dan ranije, dalje aplikacija uzima Binance
async function futuresStart(symbol) {
  const rows = await getJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1d&startTime=0&limit=1`);
  return rows[0][0];
}

// ---------- Zlato ----------
// NBP API dozvoljava najviše 93 dana po upitu
async function nbpSeries(kind, start, end) {
  const rows = [];
  for (let a = start; a <= end; a += 92 * DAY) {
    const b = Math.min(a + 91 * DAY, end);
    const url =
      kind === 'gold'
        ? `https://api.nbp.pl/api/cenyzlota/${iso(a)}/${iso(b)}/?format=json`
        : `https://api.nbp.pl/api/exchangerates/rates/a/usd/${iso(a)}/${iso(b)}/?format=json`;
    const j = await getJson(url, true); // 404 = nema podataka u tom periodu
    if (j && kind === 'gold') for (const r of j) rows.push([utc(r.data), r.cena]);
    if (j && kind === 'usd') for (const r of j.rates) rows.push([utc(r.effectiveDate), r.mid]);
    await sleep(150);
  }
  return rows.sort((x, y) => x[0] - y[0]);
}

// NBP cena za dan D odgovara tržišnoj ceni prethodnog radnog dana (provereno poređenjem sa PAXG:
// najmanje odstupanje je uz kurs USD/PLN prethodnog dana i pomeranje datuma za jedan radni dan unazad).
async function gold() {
  const futStart = await futuresStart('XAUUSDT');
  console.log('Zlato: NBP do', iso(futStart), '…');
  const [pln, usd] = await Promise.all([nbpSeries('gold', Date.UTC(2013, 0, 2), futStart), nbpSeries('usd', Date.UTC(2012, 11, 15), futStart)]);
  const rows = [];
  let j = 0;
  for (let i = 1; i < pln.length; i++) {
    const day = pln[i - 1][0]; // tržišni dan na koji se cena odnosi
    if (day >= futStart) break;
    while (j + 1 < usd.length && usd[j + 1][0] <= day) j++;
    if (!usd.length || usd[j][0] > day || day - usd[j][0] > 7 * DAY) continue;
    rows.push([day, (pln[i][1] / usd[j][1]) * OZ]);
  }
  save('gold_nbp_1d', closesFile('NBP: cena 1 g zlata (PLN) / kurs USD-PLN (tabela A) x 31.1035', rows, 2));

  const csv = await getText('https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv');
  const monthly = [];
  for (const line of csv.trim().split('\n').slice(1)) {
    const [d, p] = line.split(',');
    const t = utc(d.trim());
    if (t >= Date.UTC(1960, 0, 1) && t < Date.UTC(2013, 0, 1) && +p > 0) monthly.push([t, +p]);
  }
  save('gold_wb_1m', closesFile('Svetska banka (Pink Sheet), mesečni prosek – github.com/datasets/gold-prices', monthly, 2));
}

// ---------- Srebro ----------
// Bitfinex perpetual je ponekad slabo likvidan: odsecamo nerealne fitilje i izolovane skokove zatvaranja
function cleanOhlc(rows, maxWick) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    let [t, o, h, l, c, v] = rows[i];
    const prev = out.length ? out[out.length - 1][4] : null;
    const next = i + 1 < rows.length ? rows[i + 1][4] : null; // sledeći close
    // izolovan skok: zatvaranje odstupa >7% i od prethodnog i od sledećeg, a oni se slažu (±4%)
    if (prev && next && Math.abs(c / prev - 1) > 0.07 && Math.abs(c / next - 1) > 0.07 && Math.abs(next / prev - 1) < 0.04) c = prev;
    if (prev && Math.abs(o / prev - 1) > 0.12) o = prev;
    const lo = Math.min(o, c);
    const hi = Math.max(o, c);
    h = Math.max(hi, Math.min(h, hi * (1 + maxWick)));
    l = Math.min(lo, Math.max(l, lo * (1 - maxWick)));
    out.push([t, o, h, l, c, v]);
  }
  return out;
}

async function silver() {
  const end = (await futuresStart('XAGUSDT')) - 1;
  console.log('Srebro: Bitfinex do', iso(end), '…');
  const raw = await getJson(`https://api-pub.bitfinex.com/v2/candles/trade:1D:tXAGF0:USTF0/hist?start=0&end=${end}&limit=10000&sort=1`);
  // Bitfinex: [MTS, OPEN, CLOSE, HIGH, LOW, VOLUME]
  const rows = cleanOhlc(
    raw.map(([t, o, c, h, l, v]) => [t, o, h, l, c, v]),
    0.1
  );
  save('silver_bfx_1d', {
    source: 'Bitfinex tXAGF0:USTF0 (perpetual), ociscen od nerealnih fitilja',
    t: rows.map((r) => Math.round(r[0] / 1000)),
    o: rows.map((r) => round(r[1], 3)),
    h: rows.map((r) => round(r[2], 3)),
    l: rows.map((r) => round(r[3], 3)),
    c: rows.map((r) => round(r[4], 3)),
    v: rows.map(() => 0),
  });
}

// ---------- S&P 500 ----------
// Samo mesečni proseci Roberta Shillera, svi dostupni meseci. FRED čuva samo poslednjih 10 godina dnevnih podataka,
// pa aplikacija koristi Shillerove mesece pre prvog meseca sa FRED-a (a bez FRED ključa za ceo mesečni grafikon).
async function spx() {
  console.log('S&P 500: Shiller mesečno …');
  const csv = await getText('https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv');
  const monthly = [];
  for (const line of csv.trim().split('\n').slice(1)) {
    const [d, p] = line.split(',');
    if (+p > 0) monthly.push([utc(d.trim()), +p]);
  }
  save('spx_shiller_1m', closesFile('Robert Shiller, mesecni prosek – github.com/datasets/s-and-p-500', monthly, 2));
}

// ---------- DXY ----------
// ICE formula: 50.14348112 × EURUSD^-0.576 × USDJPY^0.136 × GBPUSD^-0.119 × USDCAD^0.091 × USDSEK^0.042 × USDCHF^0.036
// Sa base=USD kurs EUR je 1/EURUSD, pa su svi eksponenti pozitivni.
const DXY_WEIGHTS = { EUR: 0.576, JPY: 0.136, GBP: 0.119, CAD: 0.091, SEK: 0.042, CHF: 0.036 };
function dxyFromRates(r) {
  let v = 50.14348112;
  for (const [k, w] of Object.entries(DXY_WEIGHTS)) {
    if (!(r[k] > 0)) return NaN;
    v *= r[k] ** w;
  }
  return v;
}

async function dxy() {
  console.log('DXY: ECB kursevi …');
  const j = await getJson(`https://api.frankfurter.dev/v1/1999-01-04..${iso(Date.now())}?base=USD&symbols=EUR,JPY,GBP,CAD,SEK,CHF`);
  const rows = Object.keys(j.rates)
    .sort()
    .map((d) => [utc(d), dxyFromRates(j.rates[d])])
    .filter((r) => r[1] > 0);
  save('dxy_ecb_1d', closesFile('Izracunato ICE formulom iz ECB referentnih kurseva (api.frankfurter.dev)', rows, 3));
}

const jobs = { gold, silver, spx, dxy };
const wanted = process.argv.slice(2).filter((a) => jobs[a]);
for (const name of wanted.length ? wanted : Object.keys(jobs)) await jobs[name]();
