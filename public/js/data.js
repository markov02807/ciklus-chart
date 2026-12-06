// Izvori cena, keš (IndexedDB), agregacija u 1W/1M i BTC/zlato odnos.
// Svi izvori su javni i besplatni. Samo S&P 500 traži besplatan FRED ključ (svaka instalacija svoj):
//   BTC      – Binance (uživo) + Bitfinex istorija pre 17.08.2017.
//   Zlato    – Binance Futures XAUUSDT (uživo, od 11.12.2025.) + NBP dnevno od 2013. + Svetska banka mesečno od 1960.
//   Srebro   – Binance Futures XAGUSDT (uživo, od 7.1.2026.) + Bitfinex od 26.10.2020.
//   S&P 500  – FRED dnevno, poslednjih 10 godina (preko našeg servera, FRED ključem korisnika) + Shiller mesečno od 1871.
//   DXY      – izračunat ICE formulom iz ECB kurseva (Frankfurter) od 1999.
// Statične istorije prave skripte scripts/fetch-bitfinex.mjs i scripts/fetch-markets.mjs (public/data).

export const TFS = ['1h', '4h', '1D', '1W', '1M'];
export const TF_SEC = { '1h': 3600, '4h': 14400, '1D': 86400, '1W': 604800, '1M': 2592000 };
export const INTRADAY = new Set(['1h', '4h']);
export const OZ_TO_GRAM = 31.1034768;

// allWeek: sveće i vikendom · live: uživo cena (WebSocket) · intraday: postoje 1h/4h
export const SYMBOLS = {
  BTCUSDT: { id: 'BTCUSDT', decimals: 1, volume: true, kind: 'btc', allWeek: true, live: true, intraday: true },
  BTCGOLD: { id: 'BTCGOLD', decimals: 2, volume: false, kind: 'btcgold', allWeek: true, live: true, intraday: true },
  SPX: { id: 'SPX', decimals: 2, volume: false, kind: 'spx', allWeek: false, live: false, intraday: false },
  SILVER: { id: 'SILVER', decimals: 3, volume: false, kind: 'metal', fut: 'XAGUSDT', futStart: Date.UTC(2026, 0, 7), hist: 'silver_bfx_1d', allWeek: false, live: true, intraday: true },
  GOLD: { id: 'GOLD', decimals: 2, volume: false, kind: 'metal', fut: 'XAUUSDT', futStart: Date.UTC(2025, 11, 11), hist: 'gold_nbp_1d', monthly: 'gold_wb_1m', allWeek: false, live: true, intraday: true },
  DXY: { id: 'DXY', decimals: 3, volume: false, kind: 'dxy', allWeek: false, live: false, intraday: false },
};
export const SYMBOL_ORDER = ['BTCUSDT', 'BTCGOLD', 'SPX', 'SILVER', 'GOLD', 'DXY'];

const BINANCE_START_MS = Date.UTC(2017, 7, 17);
const BIN_IV = { '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w', '1M': '1M' };
const IV_MS = { '1h': 3600e3, '4h': 14400e3, '1D': 86400e3 };
const BINANCE = {
  spot: { hosts: ['https://api.binance.com', 'https://data-api.binance.vision'], path: '/api/v3/klines', limit: 1000 },
  futures: { hosts: ['https://fapi.binance.com'], path: '/fapi/v1/klines', limit: 1500 },
};
const FRANKFURTER = 'https://api.frankfurter.dev/v1/';

// Server (Worker) za izvore koji ne dozvoljavaju pozive iz browsera (FRED)
let dataApi = null;
export function setDataApi(api) {
  dataApi = api;
}

// ---------- Keš u memoriji i u IndexedDB ----------
const mem = new Map(); // key -> { bars, fetchedAt }
const CACHE_VER = 'v3:'; // promena verzije poništava stari keš na uređajima
const DB_NAME = 'ciklus-chart-cache';
const STORE = 'bars';
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function idbGet(key) {
  key = CACHE_VER + key;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key, value) {
  key = CACHE_VER + key;
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key);
  } catch {
    /* pun disk ili privatni režim – radimo bez keša */
  }
}

async function pruneOldCache() {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      for (const k of req.result || []) if (typeof k !== 'string' || !k.startsWith(CACHE_VER)) store.delete(k);
    };
  } catch {
    /* ignoriši */
  }
}
setTimeout(pruneOldCache, 8000);

export async function clearPriceCache() {
  mem.clear();
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    } catch {
      resolve();
    }
  });
}

function pack(bars) {
  const n = bars.length;
  const p = { t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n), v: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    p.t[i] = b.time;
    p.o[i] = b.open;
    p.h[i] = b.high;
    p.l[i] = b.low;
    p.c[i] = b.close;
    p.v[i] = b.volume || 0;
  }
  return p;
}

function unpack(p) {
  const n = p && p.t ? p.t.length : 0;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = { time: p.t[i], open: p.o[i], high: p.h[i], low: p.l[i], close: p.c[i], volume: p.v[i] };
  return out;
}

// Spaja stare i nove sveće: nove zamenjuju sve od svog prvog vremena nadalje
export function mergeBars(old, fresh) {
  if (!fresh || !fresh.length) return old || [];
  if (!old || !old.length) return dedupe(fresh);
  const first = fresh[0].time;
  let i = old.length;
  while (i > 0 && old[i - 1].time >= first) i--;
  return dedupe(old.slice(0, i).concat(fresh));
}

function dedupe(bars) {
  bars.sort((a, b) => a.time - b.time);
  const out = [];
  for (const b of bars) {
    if (out.length && out[out.length - 1].time === b.time) out[out.length - 1] = b;
    else out.push(b);
  }
  return out;
}

async function loadCached(key, fullFetch, incFetch, maxAgeMs) {
  const m = mem.get(key);
  if (m && Date.now() - m.fetchedAt < maxAgeMs) return m.bars;
  let bars = m ? m.bars : null;
  if (!bars) {
    const cached = await idbGet(key);
    if (cached) bars = unpack(cached);
  }
  if (bars && bars.length) {
    try {
      const fresh = await incFetch(bars[bars.length - 1].time);
      bars = mergeBars(bars, fresh);
    } catch (err) {
      console.warn('Osvežavanje nije uspelo, koristim keš', key, err);
      if (m) {
        m.fetchedAt = Date.now() - maxAgeMs + 15000;
        return m.bars;
      }
    }
  } else {
    bars = await fullFetch();
  }
  mem.set(key, { bars, fetchedAt: Date.now() });
  idbPut(key, pack(bars));
  return bars;
}

// ---------- Binance (spot i futures) ----------
async function binanceJson(market, query) {
  const m = BINANCE[market];
  let lastErr = null;
  for (const host of m.hosts) {
    try {
      const res = await fetch(host + m.path + query);
      if (res.ok) return await res.json();
      lastErr = new Error('Binance HTTP ' + res.status);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Binance nije dostupan');
}

async function binanceRange(symbol, tf, startMs, endMs, onProgress, market = 'spot') {
  const m = BINANCE[market];
  const step = IV_MS[tf] * m.limit;
  const windows = [];
  for (let s = startMs; s <= endMs; s += step) windows.push([s, Math.min(s + step - 1, endMs)]);
  const results = new Array(windows.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < windows.length) {
      const i = next++;
      const [a, b] = windows[i];
      results[i] = await binanceJson(market, `?symbol=${symbol}&interval=${BIN_IV[tf]}&startTime=${a}&endTime=${b}&limit=${m.limit}`);
      done++;
      if (onProgress) onProgress(done / windows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, windows.length) }, worker));
  const bars = [];
  for (const rows of results) {
    for (const k of rows || []) bars.push({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
  }
  return dedupe(bars);
}

// Statični fajlovi (public/data): kolone t,o,h,l,c,v ili samo t,c (izvori koji daju samo zatvaranje)
const staticMemo = new Map();
function loadStatic(name) {
  if (!staticMemo.has(name)) {
    const p = fetch(`data/${name}.json`).then(async (res) => {
      if (!res.ok) throw new Error('Nedostaje fajl ' + name);
      const j = await res.json();
      return j.t.map((t, i) => {
        const c = j.c[i];
        if (!j.o) return { time: t, open: c, high: c, low: c, close: c, volume: 0 };
        return { time: t, open: j.o[i], high: j.h[i], low: j.l[i], close: c, volume: j.v ? j.v[i] : 0 };
      });
    });
    p.catch(() => staticMemo.delete(name));
    staticMemo.set(name, p);
  }
  return staticMemo.get(name);
}

// Serije sa samo zatvaranjem: open = prethodno zatvaranje, high/low = veće/manje od ta dva
function synth(bars) {
  const out = new Array(bars.length);
  let prev = null;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].close;
    const o = prev == null ? c : prev;
    out[i] = { time: bars[i].time, open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, volume: 0 };
    prev = c;
  }
  return out;
}

const isoDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const dayToSec = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000;
const closeBar = (time, c) => ({ time, open: c, high: c, low: c, close: c, volume: 0 });

// ---------- BTC ----------
// 1h: poslednje 3 godine (dovoljno za rad, a ne opterećuje telefon); 4h i 1D: cela istorija od 2013.
const HOURLY_DEPTH_MS = 3 * 365 * 86400e3;

function btcBase(tf, onProgress, maxAgeMs) {
  return loadCached(
    'BTCUSDT:' + tf,
    async () => {
      if (tf === '1h') return binanceRange('BTCUSDT', tf, Date.now() - HOURLY_DEPTH_MS, Date.now(), onProgress);
      const [hist, live] = await Promise.all([
        loadStatic('btc_bfx_' + tf.toLowerCase()),
        binanceRange('BTCUSDT', tf, BINANCE_START_MS, Date.now(), onProgress),
      ]);
      return mergeBars(hist, live);
    },
    (lastTime) => binanceRange('BTCUSDT', tf, lastTime * 1000, Date.now()),
    maxAgeMs
  );
}

// ---------- Zlato i srebro ----------
// Dnevno: istorija (NBP / Bitfinex) + Binance Futures od početka trgovanja; vikend sveće ostaju (spajaju se pri prikazu)
function metalDailyRaw(s, maxAgeMs, onProgress) {
  return loadCached(
    'FUT:' + s.fut + ':1D',
    async () => {
      const [hist, fut] = await Promise.all([
        loadStatic(s.hist).then((b) => (s.id === 'GOLD' ? synth(b) : b)),
        binanceRange(s.fut, '1D', s.futStart, Date.now(), onProgress, 'futures'),
      ]);
      return mergeBars(hist, fut);
    },
    (lastTime) => binanceRange(s.fut, '1D', lastTime * 1000, Date.now(), null, 'futures'),
    maxAgeMs
  );
}

function metalIntraday(s, tf, maxAgeMs, onProgress) {
  return loadCached(
    'FUT:' + s.fut + ':' + tf,
    () => binanceRange(s.fut, tf, s.futStart, Date.now(), onProgress, 'futures'),
    (lastTime) => binanceRange(s.fut, tf, lastTime * 1000, Date.now(), null, 'futures'),
    maxAgeMs
  );
}

// ---------- S&P 500 (FRED preko servera) ----------
// Podaci S&P 500 su zaštićeni (S&P Dow Jones Indices), pa nisu u repozitorijumu: svaki korisnik ih uzima sa FRED-a
// svojim besplatnim ključem (Podešavanja → Podaci), za lični prikaz. FRED čuva poslednjih 10 godina dnevnih zatvaranja,
// a keš na uređaju zadržava i starije dane koje je jednom učitao. Novi dan stiže jednom dnevno, pa se pita najviše na sat.
// Napomene za korisnika po simbolu (npr. S&P 500 se ne osvežava jer nema FRED ključa)
const notices = new Map();
export const dataNotice = (symId) => notices.get(symId) || null;

async function fredSince(id, fromSec) {
  if (!dataApi) throw new Error('Server nije dostupan');
  const from = fromSec == null ? '' : '&from=' + isoDay(fromSec); // bez `from`: cela istorija
  let j;
  try {
    j = await dataApi.request('GET', `/api/market/fred?id=${id}${from}`);
  } catch (err) {
    if (err.status === 503) {
      const bad = err.code === 'bad_fred_key';
      notices.set('SPX', bad ? 'spxBadKey' : 'spxNoKey');
      err.i18n = bad ? 'spxBadKey' : 'spxNoKeyChart'; // poruka na chartu kad nema ničeg za prikaz
    }
    throw err;
  }
  notices.delete('SPX');
  return (j.t || []).map((t, i) => closeBar(t, j.c[i]));
}

function spxDaily(maxAgeMs) {
  return loadCached(
    'SPX:1D',
    () => fredSince('SP500', null),
    (lastTime) => fredSince('SP500', lastTime - 14 * 86400),
    Math.max(maxAgeMs || 0, 3600e3)
  );
}

// Dnevno sa FRED-a; mesečno pre toga (a bez FRED ključa i ceo mesečni grafikon) proseci Roberta Shillera od 1871.
async function spxBars(tf, maxAgeMs) {
  let daily = null;
  try {
    daily = synth(await spxDaily(maxAgeMs));
  } catch (err) {
    if (tf !== '1M') throw err; // D i W nemaju zamenu: chart prikazuje poruku (err.i18n)
    console.warn('S&P 500 dnevni podaci nisu dostupni, prikazujem mesečne (Shiller)', err);
  }
  if (tf === '1D') return daily;
  if (tf === '1W') return aggregate(daily, weekKey);
  const shiller = synth(await loadStatic('spx_shiller_1m'));
  if (!daily || !daily.length) return shiller;
  // Prvi mesec sa FRED-a je obično nepotpun (10 godina unazad od danas), pa i on ide iz Shillerovih podataka
  const cut = periodStartAfter(monthKey(daily[0].time), '1M');
  return mergeBars(
    shiller.filter((b) => b.time < cut),
    aggregate(daily.filter((b) => b.time >= cut), monthKey)
  );
}

// ---------- DXY iz ECB kurseva ----------
// ICE formula; sa base=USD kurs EUR je 1/EURUSD (i GBP 1/GBPUSD), pa su svi eksponenti pozitivni
const DXY_WEIGHTS = { EUR: 0.576, JPY: 0.136, GBP: 0.119, CAD: 0.091, SEK: 0.042, CHF: 0.036 };
export function dxyFromRates(r) {
  let v = 50.14348112;
  for (const [k, w] of Object.entries(DXY_WEIGHTS)) {
    if (!(r && r[k] > 0)) return NaN;
    v *= r[k] ** w;
  }
  return v;
}

async function frankfurterDxy(fromSec) {
  const url = `${FRANKFURTER}${isoDay(fromSec)}..${isoDay(Date.now() / 1000)}?base=USD&symbols=${Object.keys(DXY_WEIGHTS).join(',')}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Frankfurter HTTP ' + res.status);
  const j = await res.json();
  const out = [];
  for (const d of Object.keys(j.rates || {}).sort()) {
    const v = dxyFromRates(j.rates[d]);
    if (v > 0) out.push(closeBar(dayToSec(d), Math.round(v * 1000) / 1000));
  }
  return out;
}

function dxyDaily(maxAgeMs) {
  return loadCached(
    'DXY:1D',
    async () => {
      const hist = await loadStatic('dxy_ecb_1d');
      try {
        return mergeBars(hist, await frankfurterDxy(hist[hist.length - 1].time - 14 * 86400));
      } catch (err) {
        console.warn('ECB kursevi trenutno nisu dostupni, prikazujem sačuvanu istoriju', err);
        return hist;
      }
    },
    (lastTime) => frankfurterDxy(lastTime - 14 * 86400),
    maxAgeMs
  );
}

// ---------- Agregacija ----------
export const weekKey = (t) => {
  const day = Math.floor(t / 86400);
  return (day - ((day + 3) % 7)) * 86400; // ponedeljak 00:00 UTC
};
export const monthKey = (t) => {
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
};
// Zlato i srebro: subota i nedelja (Binance/Bitfinex trguju 24/7) pripajaju se petku,
// pa nedelja ima 5 dnevnih sveća kao na TradingView-u, a poslednja sveća nikad nije u budućnosti.
export const tradingDayKey = (t) => {
  const day = Math.floor(t / 86400);
  const wd = (day + 4) % 7; // 0 = nedelja, 6 = subota
  return (day - (wd === 6 ? 1 : wd === 0 ? 2 : 0)) * 86400;
};

export function aggregate(bars, keyFn) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const k = keyFn(b.time);
    if (cur && cur.time === k) {
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close;
      cur.volume += b.volume || 0;
    } else {
      if (cur) out.push(cur);
      cur = { time: k, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 };
    }
  }
  if (cur) out.push(cur);
  return out;
}

// BTC ÷ (cena zlata po gramu). Vikendom se koristi poslednja poznata cena zlata.
export function ratioBars(btc, gold) {
  const out = [];
  let j = -1;
  for (const b of btc) {
    while (j + 1 < gold.length && gold[j + 1].time <= b.time) j++;
    if (j < 0) continue;
    const g = gold[j];
    const gOpen = (g.time === b.time ? g.open : g.close) / OZ_TO_GRAM;
    const gClose = g.close / OZ_TO_GRAM;
    const o = b.open / gOpen;
    const c = b.close / gClose;
    out.push({ time: b.time, open: o, high: Math.max(o, c, b.high / gClose), low: Math.min(o, c, b.low / gClose), close: c, volume: 0 });
  }
  return out;
}

// ---------- Glavni ulaz: sveće za simbol i timeframe ----------
const periodKey = (tf) => (tf === '1W' ? weekKey : monthKey);

export async function loadBars(symId, tf, onProgress, maxAgeMs = 60000) {
  const s = SYMBOLS[symId];
  if (!s) throw new Error('Nepoznat simbol ' + symId);
  if (INTRADAY.has(tf) && !s.intraday) throw new Error('Nema 1h/4h podataka za ' + symId);

  if (s.kind === 'btc') {
    if (tf === '1h' || tf === '4h' || tf === '1D') return btcBase(tf, onProgress, maxAgeMs);
    return aggregate(await btcBase('1D', onProgress, maxAgeMs), periodKey(tf));
  }

  if (s.kind === 'btcgold') {
    const gold = SYMBOLS.GOLD;
    if (INTRADAY.has(tf)) {
      const [b, g] = await Promise.all([btcBase(tf, onProgress, maxAgeMs), metalIntraday(gold, tf, maxAgeMs)]);
      return ratioBars(b, g);
    }
    const [b, g] = await Promise.all([btcBase('1D', onProgress, maxAgeMs), metalDailyRaw(gold, maxAgeMs)]);
    const r = ratioBars(b, g);
    return tf === '1D' ? r : aggregate(r, periodKey(tf));
  }

  if (s.kind === 'metal') {
    if (INTRADAY.has(tf)) return metalIntraday(s, tf, maxAgeMs, onProgress);
    const d = aggregate(await metalDailyRaw(s, maxAgeMs, onProgress), tradingDayKey);
    if (tf === '1D') return d;
    const p = aggregate(d, periodKey(tf));
    return tf === '1M' && s.monthly ? mergeBars(synth(await loadStatic(s.monthly)), p) : p;
  }

  if (s.kind === 'spx') return spxBars(tf, maxAgeMs);

  // DXY: samo dnevna zatvaranja
  const d = synth(await dxyDaily(maxAgeMs));
  if (tf === '1D') return d;
  return aggregate(d, periodKey(tf));
}

// Poslednja poznata cena zlata (USD po unci) za BTC/zlato uživo: najsvežije učitana XAUUSDT serija
export function latestGoldUsd() {
  let best = null;
  for (const tf of ['1h', '4h', '1D']) {
    const m = mem.get('FUT:XAUUSDT:' + tf);
    if (m && m.bars.length && (!best || m.fetchedAt > best.fetchedAt)) best = m;
  }
  return best ? best.bars[best.bars.length - 1].close : null;
}

// ---------- Budućnost: prazna mesta na vremenskoj osi (za crtanje u budućnost) ----------
export function periodStartAfter(t, tf, k = 1) {
  if (tf === '1M') {
    const d = new Date(t * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1) / 1000;
  }
  return t + k * TF_SEC[tf];
}

export function futureTimes(lastTime, tf, allWeek) {
  const counts = { '1h': 24 * 400, '4h': 6 * 800, '1D': 3700, '1W': 52 * 12, '1M': 12 * 15 };
  const n = counts[tf];
  const out = [];
  if (tf === '1D' && !allWeek) {
    let t = lastTime;
    while (out.length < Math.round(n * 0.72)) {
      t += 86400;
      const wd = (Math.floor(t / 86400) + 4) % 7; // 0 = nedelja
      if (wd !== 0 && wd !== 6) out.push(t);
    }
    return out;
  }
  for (let k = 1; k <= n; k++) out.push(periodStartAfter(lastTime, tf, k));
  return out;
}

// Kraj tekuće sveće (za odbrojavanje)
export function periodEnd(t, tf) {
  return periodStartAfter(t, tf, 1);
}

// ---------- Uživo: Binance WebSocket ----------
// Futures tržišni podaci od 2026. idu preko /market putanje (stara /stream adresa više ne šalje sveće)
const WS_HOSTS = {
  spot: ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'],
  futures: ['wss://fstream.binance.com/market'],
};

export function binanceStream(streams, onKline, market = 'spot') {
  const hosts = WS_HOSTS[market];
  let ws = null;
  let closed = false;
  let attempt = 0;
  let timer = null;
  const connect = () => {
    if (closed) return;
    const host = hosts[Math.floor(attempt / 2) % hosts.length];
    try {
      ws = new WebSocket(`${host}/stream?streams=${streams.join('/')}`);
    } catch {
      schedule();
      return;
    }
    ws.onopen = () => {
      attempt = 0;
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const k = msg && msg.data && msg.data.k;
        if (k) onKline(msg.data.s, k);
      } catch {
        /* ignoriši */
      }
    };
    ws.onclose = () => schedule();
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignoriši */
      }
    };
  };
  const schedule = () => {
    if (closed) return;
    attempt++;
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(15000, 800 * attempt));
  };
  connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      try {
        if (ws) ws.close();
      } catch {
        /* ignoriši */
      }
    },
    get open() {
      return ws && ws.readyState === 1;
    },
  };
}

export const binanceInterval = (tf) => BIN_IV[tf];
