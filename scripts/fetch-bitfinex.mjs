// Jednokratno preuzimanje BTC/USD istorije sa Bitfinex-a (od 31.3.2013. do početka Binance podataka 17.8.2017.)
// Rezultat: public/data/btc_bfx_1d.json i btc_bfx_4h.json (kolonski format: t,o,h,l,c,v). 1h se ne čuva: aplikacija za 1h koristi poslednje 3 godine sa Binance-a.
import { writeFileSync } from 'node:fs';

const BINANCE_START = Date.UTC(2017, 7, 17); // prvi Binance BTCUSDT dan
const START = Date.UTC(2013, 2, 31);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchAll(tf, stepMs) {
  const out = new Map();
  let from = START;
  while (from < BINANCE_START) {
    const url = `https://api-pub.bitfinex.com/v2/candles/trade:${tf}:tBTCUSD/hist?start=${from}&end=${BINANCE_START - 1}&limit=10000&sort=1`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${tf} HTTP ${res.status}`);
    const rows = await res.json();
    if (!rows.length) break;
    for (const [mts, o, c, h, l, v] of rows) if (mts < BINANCE_START) out.set(mts, [mts, o, h, l, c, v]);
    const last = rows[rows.length - 1][0];
    if (last + stepMs <= from) break;
    from = last + stepMs;
    process.stdout.write(`${tf}: ${out.size} sveća\r`);
    await sleep(2500);
  }
  console.log(`${tf}: ${out.size} sveća`);
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}

function aggregate(rows, bucketMs) {
  const res = [];
  let cur = null;
  for (const [mts, o, h, l, c, v] of rows) {
    const b = Math.floor(mts / bucketMs) * bucketMs;
    if (!cur || cur[0] !== b) {
      if (cur) res.push(cur);
      cur = [b, o, h, l, c, v];
    } else {
      cur[2] = Math.max(cur[2], h);
      cur[3] = Math.min(cur[3], l);
      cur[4] = c;
      cur[5] += v;
    }
  }
  if (cur) res.push(cur);
  return res;
}

// Rani Bitfinex podaci (2013–2014) imaju pogrešne pojedinačne transakcije (npr. low 0,01 USD).
// Fitilj sme biti najviše 30% ispod tela sveće i 50% iznad tela.
export function cleanRows(rows) {
  return rows.map(([mts, o, h, l, c, v]) => {
    const lo = Math.min(o, c);
    const hi = Math.max(o, c);
    return [mts, o, Math.min(h, hi * 1.5), Math.max(l, lo * 0.7), c, v];
  });
}

function columnar(rows) {
  const r = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
  return {
    source: 'Bitfinex tBTCUSD',
    t: rows.map((x) => Math.round(x[0] / 1000)),
    o: rows.map((x) => r(x[1], 2)),
    h: rows.map((x) => r(x[2], 2)),
    l: rows.map((x) => r(x[3], 2)),
    c: rows.map((x) => r(x[4], 2)),
    v: rows.map((x) => r(x[5], 2)),
  };
}

const d1 = cleanRows(await fetchAll('1D', 86400000));
const h1 = cleanRows(await fetchAll('1h', 3600000));
const h4 = aggregate(h1, 4 * 3600000);
writeFileSync(new URL('../public/data/btc_bfx_1d.json', import.meta.url), JSON.stringify(columnar(d1)));
writeFileSync(new URL('../public/data/btc_bfx_4h.json', import.meta.url), JSON.stringify(columnar(h4)));
console.log('1D', d1.length, '4h', h4.length);
