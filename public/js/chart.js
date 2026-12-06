// Glavni chart: Lightweight Charts, učitavanje cena, timeframe-ovi, uživo osvežavanje, legenda i sloj sa crtežima.

import { SYMBOLS, TFS, INTRADAY, OZ_TO_GRAM, loadBars, futureTimes, periodEnd, binanceStream, binanceInterval, latestGoldUsd, weekKey, monthKey, tradingDayKey, dataNotice } from './data.js';
import { TimeMap } from './timemap.js';
import { DrawingsPrimitive } from './primitive.js';
import { Interaction } from './interaction.js';
import { ARROWS, normalizeDrawing } from './drawings.js';
import { t, getLang } from './i18n.js';
import { el, uid, clone, debounce, fmtNum, fmtPrice, fmtCompact, dateParts, resolveTz, pad2, rgba, colorDistance, luminance, FONT } from './util.js';

const LC = window.LightweightCharts;
const DEFAULT_SPAN = { '1h': 200, '4h': 200, '1D': 250, '1W': 200, '1M': 160 };
const DEFAULT_GAP = { '1h': 12, '4h': 12, '1D': 20, '1W': 30, '1M': 30 };
const VIEWS_KEY = 'cc_views_v1';
const LAST_KEY = 'cc_last_v1';

export const TF_LABEL = { '1h': '1h', '4h': '4h', '1D': 'D', '1W': 'W', '1M': 'M' };

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

// Poslednji izabran simbol i timeframe na ovom uređaju
export function readLast() {
  const j = readJson(LAST_KEY);
  if (j && SYMBOLS[j.sym] && TFS.includes(j.tf)) return j;
  return { sym: 'BTCUSDT', tf: '1W' };
}

export class ChartController {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.symbol = null;
    this.tf = null;
    this.bars = [];
    this.future = [];
    this.timeMap = null;
    this.ready = false;
    this.selectedId = null;
    this.seq = 0;
    this.stream = null;
    this.goldStream = null;
    this.shownNotices = new Set();
    this.timers = [];
    this.goldLive = null;
    this.hoverIdx = null;
    this.views = readJson(VIEWS_KEY) || {};
    this.seriesType = null;
    this.priceLineColor = null;
    this.lastCountdown = null;
    this.volSig = '';

    this.chartEl = el('div', { class: 'lwc' });
    this.legend = el('div', { class: 'legend' });
    this.liveBtn = el('button', { class: 'go-live hidden', onclick: () => this.goLive(), html: '<svg viewBox="0 0 18 18" width="16" height="16"><path d="M4 4l5 5-5 5M9 4l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' });
    this.logBtn = el('button', { class: 'sc-btn', onclick: () => this.app.store.setSettings({ logScale: !this.app.store.settings.logScale }) }, 'log');
    this.autoBtn = el('button', { class: 'sc-btn', onclick: () => this.setAutoScale() }, 'auto');
    this.corner = el('div', { class: 'scale-corner' }, this.logBtn, this.autoBtn);
    this.overlay = el('div', { class: 'chart-overlay hidden' });
    host.append(this.chartEl, this.legend, this.liveBtn, this.corner, this.overlay);

    this.chart = LC.createChart(this.chartEl, this.chartOptions());
    // Nevidljiva serija sa praznim mestima u budućnosti: omogućava crtanje desno od poslednje sveće
    this.futureSeries = this.chart.addSeries(LC.LineSeries, {
      priceScaleId: 'future',
      lineVisible: false,
      pointMarkersVisible: false,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    this.volSeries = this.chart.addSeries(LC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
    this.primitive = new DrawingsPrimitive(this);
    this.createMainSeries();
    this.interaction = new Interaction(this, this.chartEl);

    const ts = this.chart.timeScale();
    ts.subscribeVisibleLogicalRangeChange(() => this.onRange());
    ts.subscribeSizeChange(() => this.layoutCorner());
    this.chart.subscribeCrosshairMove((p) => this.onCrosshair(p));
    const syncSoon = () => setTimeout(() => this.syncScaleBtns(), 60);
    this.chartEl.addEventListener('mouseup', syncSoon);
    this.chartEl.addEventListener('touchend', syncSoon);
    this.chartEl.addEventListener('wheel', syncSoon, { passive: true });
    this.chartEl.addEventListener('dblclick', syncSoon);
    this.chartEl.addEventListener('wheel', (e) => this.onShiftWheel(e), { capture: true, passive: false });

    this.saveViewSoon = debounce(() => this.saveView(true), 700);
    app.store.on((type, data) => {
      if (type === 'drawings' && data === this.symbol) this.onDrawingsChanged();
      else if (type === 'settings') this.applySettings();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.refresh(true);
    });
    window.addEventListener('pagehide', () => this.saveView(true));
    this.updateTitles();
  }

  // ---------- Opcije charta ----------
  themeOptions() {
    const th = this.app.store.settings.theme;
    const dark = luminance(th.bg) < 0.5;
    const border = dark ? '#2a2e39' : '#e0e3eb';
    const labelBg = dark ? '#363a45' : '#131722';
    return {
      layout: { background: { type: LC.ColorType.Solid, color: th.bg }, textColor: th.text, fontFamily: FONT, fontSize: 12, attributionLogo: true },
      grid: { vertLines: { visible: !!th.grid, color: th.gridColor }, horzLines: { visible: !!th.grid, color: th.gridColor } },
      crosshair: { vertLine: { labelBackgroundColor: labelBg }, horzLine: { labelBackgroundColor: labelBg } },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border, tickMarkFormatter: (time, type) => this.tickFmt(time, type) },
      localization: { locale: getLang() === 'sr' ? 'sr-Latn-RS' : 'en-US', timeFormatter: (time) => this.fmtTimeLabel(time) },
    };
  }

  chartOptions() {
    const s = this.app.store.settings;
    const o = this.themeOptions();
    return {
      ...o,
      autoSize: true,
      crosshair: { ...o.crosshair, mode: LC.CrosshairMode.Normal },
      rightPriceScale: { ...o.rightPriceScale, mode: s.logScale ? LC.PriceScaleMode.Logarithmic : LC.PriceScaleMode.Normal, scaleMargins: { top: 0.1, bottom: 0.08 }, minimumWidth: 60 },
      timeScale: {
        ...o.timeScale,
        rightOffset: 12,
        minBarSpacing: 0.1,
        shiftVisibleRangeOnNewBar: true,
        allowShiftVisibleRangeOnWhitespaceReplacement: true,
        timeVisible: false,
        secondsVisible: false,
      },
      kineticScroll: { touch: true, mouse: false },
      // Mišem chart pomera interaction.js, u svim pravcima kao TradingView. Točkić i prst ostaju biblioteci.
      handleScroll: { mouseWheel: true, pressedMouseMove: false, horzTouchDrag: true, vertTouchDrag: true },
    };
  }

  // Boja koja se vidi na pozadini (bela sveća na beloj pozadini → koristi okvir)
  safeColor(main, alt) {
    return colorDistance(main, this.app.store.settings.theme.bg) < 90 ? alt : main;
  }

  seriesStyle(type = this.seriesType) {
    const s = this.app.store.settings;
    const c = s.candles;
    if (type === 'line') return { color: s.lineColor || '#2962ff', lineWidth: 2 };
    if (type === 'bars') return { upColor: this.safeColor(c.up, c.borderUp), downColor: this.safeColor(c.down, c.borderDown), thinBars: false, openVisible: true };
    return { upColor: c.up, downColor: c.down, borderVisible: true, borderUpColor: c.borderUp, borderDownColor: c.borderDown, wickUpColor: c.wickUp, wickDownColor: c.wickDown };
  }

  priceFormat() {
    const dec = (SYMBOLS[this.symbol] || SYMBOLS.BTCUSDT).decimals;
    return { type: 'custom', minMove: 1 / 10 ** dec, formatter: (p) => fmtNum(p, dec) };
  }

  createMainSeries() {
    const type = this.app.store.settings.chartType || 'candles';
    let range = null;
    if (this.series) {
      range = this.chart.timeScale().getVisibleLogicalRange();
      this.series.detachPrimitive(this.primitive);
      this.chart.removeSeries(this.series);
    }
    const def = type === 'line' ? LC.LineSeries : type === 'bars' ? LC.BarSeries : LC.CandlestickSeries;
    this.series = this.chart.addSeries(def, {
      ...this.seriesStyle(type),
      priceFormat: this.priceFormat(),
      lastValueVisible: false,
      priceLineVisible: true,
      priceLineWidth: 1,
      priceLineStyle: LC.LineStyle.Dotted,
    });
    this.seriesType = type;
    this.priceLineColor = null;
    this.series.attachPrimitive(this.primitive);
    if (this.ready) {
      this.series.setData(this.seriesData(this.bars));
      if (range) this.chart.timeScale().setVisibleLogicalRange(range);
      this.updatePriceLine();
    }
  }

  seriesData(bars) {
    return this.seriesType === 'line' ? bars.map((b) => ({ time: b.time, value: b.close })) : bars;
  }

  showVolume() {
    const sym = SYMBOLS[this.symbol];
    return !!(sym && sym.volume && this.app.store.settings.volume);
  }

  volColors() {
    const c = this.app.store.settings.candles;
    const up = this.safeColor(c.up, c.borderUp);
    const down = this.safeColor(c.down, c.borderDown);
    if (colorDistance(up, down) < 60) return [rgba(up, 0.16), rgba(down, 0.36)];
    return [rgba(up, 0.38), rgba(down, 0.38)];
  }

  volumeData() {
    if (!this.showVolume()) return [];
    const [up, down] = this.volColors();
    return this.bars.map((b) => ({ time: b.time, value: b.volume || 0, color: b.close >= b.open ? up : down }));
  }

  applySettings() {
    const s = this.app.store.settings;
    this.chart.applyOptions(this.themeOptions());
    this.chart.priceScale('right').applyOptions({ mode: s.logScale ? LC.PriceScaleMode.Logarithmic : LC.PriceScaleMode.Normal });
    if ((s.chartType || 'candles') !== this.seriesType) this.createMainSeries();
    else this.series.applyOptions(this.seriesStyle());
    const sig = JSON.stringify([this.symbol, this.tf, s.volume, s.candles, s.theme.bg, this.bars.length]);
    if (this.ready && sig !== this.volSig) {
      this.volSig = sig;
      this.volSeries.setData(this.volumeData());
    }
    if (s.hideDrawings && this.selectedId) this.setSelected(null);
    this.priceLineColor = null;
    this.updatePriceLine();
    this.updateTitles();
    this.renderLegend();
    this.syncScaleBtns();
    this.redraw();
  }

  updateTitles() {
    this.liveBtn.title = t('goLive');
    this.logBtn.title = t('logScale');
    this.autoBtn.title = t('autoScale');
  }

  // ---------- Učitavanje ----------
  async load(sym, tf) {
    if (!SYMBOLS[sym]) sym = 'BTCUSDT';
    if (!TFS.includes(tf)) tf = '1D';
    if (INTRADAY.has(tf) && !SYMBOLS[sym].intraday) tf = '1D'; // S&P 500 i DXY imaju samo dnevne podatke
    if (this.ready) this.saveView(true);
    const seq = ++this.seq;
    this.stopLive();
    this.cancelInteraction();
    this.ready = false;
    this.setSelected(null);
    this.symbol = sym;
    this.tf = tf;
    this.hoverIdx = null;
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({ sym, tf }));
    } catch {
      /* ignoriši */
    }
    this.app.ui.onSymbolTf(sym, tf);
    this.renderLegend();
    this.showOverlay('loading', t('loading'));
    this.redraw();
    let bars;
    try {
      bars = await loadBars(sym, tf, (p) => {
        if (seq === this.seq) this.showOverlay('loading', t('loadingPct', { p: Math.round(p * 100) }));
      });
      if (!bars || !bars.length) throw new Error('Nema podataka');
    } catch (err) {
      if (seq !== this.seq) return;
      console.error(err);
      this.showOverlay('error', err && err.i18n ? t(err.i18n) : t('loadError')); // data.js može da pošalje poruku za korisnika (err.i18n)
      return;
    }
    if (seq !== this.seq) return;
    this.setBars(bars.slice());
    this.hideOverlay();
    this.startLive(seq);
    const note = dataNotice(sym);
    if (note && !this.shownNotices.has(note)) {
      this.shownNotices.add(note);
      this.app.ui.toast(t(note), 7000);
    }
  }

  setBars(bars) {
    const sym = SYMBOLS[this.symbol];
    this.bars = bars;
    this.future = futureTimes(bars[bars.length - 1].time, this.tf, sym.allWeek);
    this.timeMap = new TimeMap(this.tf, bars.map((b) => b.time), this.future);
    this.series.applyOptions({ priceFormat: this.priceFormat() });
    this.chart.applyOptions({ timeScale: { timeVisible: INTRADAY.has(this.tf), rightOffset: DEFAULT_GAP[this.tf] } });
    this.series.setData(this.seriesData(bars));
    this.volSig = '';
    this.ready = true;
    const s = this.app.store.settings;
    this.volSig = JSON.stringify([this.symbol, this.tf, s.volume, s.candles, s.theme.bg, this.bars.length]);
    this.volSeries.setData(this.volumeData());
    this.futureSeries.setData(this.future.map((time) => ({ time })));
    this.chart.priceScale('right').applyOptions({ autoScale: true });
    this.restoreView();
    this.recount(true);
    this.priceLineColor = null;
    this.updatePriceLine();
    this.renderLegend();
    this.redraw();
    requestAnimationFrame(() => {
      this.layoutCorner();
      this.syncScaleBtns();
      this.onRange();
    });
  }

  showOverlay(kind, text) {
    this.overlay.className = 'chart-overlay ' + kind;
    const parts = [
      kind === 'loading' ? el('div', { class: 'spinner' }) : null,
      el('div', { class: 'ov-text' }, text),
      kind === 'error' ? el('button', { class: 'btn primary', onclick: () => this.load(this.symbol, this.tf) }, t('retry')) : null,
    ];
    this.overlay.replaceChildren(...parts.filter(Boolean));
  }
  hideOverlay() {
    this.overlay.className = 'chart-overlay hidden';
  }

  // ---------- Prikaz (pozicija i zum) po simbolu i timeframe-u ----------
  restoreView() {
    const ts = this.chart.timeScale();
    const last = this.bars.length - 1;
    const gap = DEFAULT_GAP[this.tf];
    const v = this.views[this.symbol + ':' + this.tf];
    let to;
    let span;
    if (v && v.span > 3) {
      span = v.span;
      if (v.live) to = last + v.gap;
      else {
        const L = this.timeMap.timeToLogical(v.right);
        to = L == null ? last + gap : L + (v.frac || 0);
      }
    } else {
      span = DEFAULT_SPAN[this.tf] + gap;
      to = last + gap;
    }
    ts.setVisibleLogicalRange({ from: to - span, to });
  }

  saveView(persist) {
    if (!this.ready || !this.timeMap) return;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    if (!r) return;
    const last = this.bars.length - 1;
    const span = r.to - r.from;
    const v = r.to >= last ? { span, live: true, gap: r.to - last } : { span, right: this.timeMap.logicalToTime(Math.floor(r.to)), frac: r.to - Math.floor(r.to) };
    this.views[this.symbol + ':' + this.tf] = v;
    if (persist) {
      try {
        localStorage.setItem(VIEWS_KEY, JSON.stringify(this.views));
      } catch {
        /* ignoriši */
      }
    }
  }

  onRange() {
    if (!this.ready) return;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    const last = this.bars.length - 1;
    this.liveBtn.classList.toggle('hidden', !r || (r.to >= last && r.from <= last));
    this.layoutCorner();
    this.saveViewSoon();
  }

  goLive() {
    if (!this.ready) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    const last = this.bars.length - 1;
    const span = r ? Math.min(r.to - r.from, last + 50) : DEFAULT_SPAN[this.tf];
    const to = last + DEFAULT_GAP[this.tf];
    ts.setVisibleLogicalRange({ from: to - span, to });
  }

  // Pomeri prikaz tako da se vidi zadato vreme (npr. klik u listi elemenata)
  scrollToTime(time) {
    if (!this.ready) return;
    const L = this.timeMap.timeToLogical(time);
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (L == null || !r || (L >= r.from + 2 && L <= r.to - 2)) return;
    const span = r.to - r.from;
    ts.setVisibleLogicalRange({ from: L - span / 2, to: L + span / 2 });
  }

  setAutoScale() {
    this.chart.priceScale('right').applyOptions({ autoScale: true });
    this.syncScaleBtns();
  }

  isAutoScale() {
    try {
      return !!this.chart.priceScale('right').options().autoScale;
    } catch {
      return true;
    }
  }

  // ---------- Kretanje po chartu (miš i tastatura, kao TradingView) ----------
  barSpacing() {
    const r = this.chart.timeScale().getVisibleLogicalRange();
    const w = this.paneSize().width;
    return r && r.to > r.from && w > 0 ? w / (r.to - r.from) : 6;
  }

  visibleSpan() {
    const r = this.chart.timeScale().getVisibleLogicalRange();
    return r ? r.to - r.from : DEFAULT_SPAN[this.tf] || 200;
  }

  // Početak pomeranja gore-dole: isključuje auto skalu i pamti opseg cene (radi i na log skali).
  // Opseg se pamti u jedinicama koje setVisibleRange prima, pa je pomeranje samo sabiranje.
  beginPricePan() {
    const ps = this.chart.priceScale('right');
    const h = this.paneSize().height;
    const range = ps.getVisibleRange();
    const top = this.series.coordinateToPrice(0);
    const bottom = this.series.coordinateToPrice(h);
    if (!range || top == null || bottom == null || !(h > 0)) return null;
    let u = (v) => v;
    if (ps.options().mode === LC.PriceScaleMode.Logarithmic) {
      if (!(range.from > 0 && range.to > 0 && top > 0 && bottom > 0)) return null;
      u = this.lcLogUnits(range, top);
      if (!u) {
        this.setAutoScale();
        return null;
      }
    } else if (ps.options().autoScale) ps.applyOptions({ autoScale: false });
    this.syncScaleBtns();
    return { from: u(range.from), to: u(range.to), perPx: (u(top) - u(bottom)) / h };
  }

  pricePanTo(st, dy) {
    const s = dy * st.perPx;
    this.chart.priceScale('right').setVisibleRange({ from: st.from + s, to: st.to + s });
  }

  // Lightweight Charts 5.3: getVisibleRange vraća cene, a setVisibleRange na log skali prima unutrašnje
  // vrednosti log10(cena + 10^-k) + k. k je 4, a za raspon cene manji od 1 veći (isto pravilo kao u biblioteci).
  // Formula se proverava: isti opseg ne sme da pomeri vrh prikaza. Isključuje auto skalu.
  lcLogUnits(range, top) {
    const ps = this.chart.priceScale('right');
    const diff = Math.abs(range.to - range.from);
    const d0 = diff >= 1 || diff < 1e-15 ? 0 : Math.ceil(Math.abs(Math.log10(diff)));
    for (const digits of new Set([d0, d0 + 1, Math.max(0, d0 - 1), 0])) {
      const k = 4 + digits;
      const off = Math.pow(10, -k);
      const u = (v) => Math.log10(v + off) + k;
      ps.setVisibleRange({ from: u(range.from), to: u(range.to) });
      const t = this.series.coordinateToPrice(0);
      if (t != null && Math.abs(t / top - 1) < 1e-3) return u;
    }
    return null;
  }

  // Shift + točkić: levo-desno (Mac to već pretvara u vodoravni točkić, ostali sistemi ne moraju)
  onShiftWheel(e) {
    if (!e.shiftKey || !this.ready || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    e.stopPropagation();
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * this.paneSize().width : e.deltaY;
    this.scrollBars(px / this.barSpacing());
  }

  scrollBars(n) {
    if (!this.ready || !n) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (r) ts.setVisibleLogicalRange({ from: r.from + n, to: r.to + n });
  }

  // Cmd/Ctrl + ↑/↓: zum, desna ivica ostaje na mestu
  zoomBy(dir) {
    if (!this.ready) return;
    const ts = this.chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const span = Math.max(6, (r.to - r.from) * (dir > 0 ? 0.8 : 1.25));
    ts.setVisibleLogicalRange({ from: r.to - span, to: r.to });
  }

  // Alt+R: auto skala i podrazumevan prikaz poslednjih sveća
  resetView() {
    if (!this.ready) return;
    this.chart.priceScale('right').applyOptions({ autoScale: true });
    const gap = DEFAULT_GAP[this.tf];
    const to = this.bars.length - 1 + gap;
    this.chart.timeScale().setVisibleLogicalRange({ from: to - DEFAULT_SPAN[this.tf] - gap, to });
    this.syncScaleBtns();
  }

  // Alt+I: obrnuta skala cene (važi do ponovnog pritiska ili osvežavanja stranice)
  toggleInvert() {
    const ps = this.chart.priceScale('right');
    const on = !ps.options().invertScale;
    ps.applyOptions({ invertScale: on });
    this.redraw();
    return on;
  }

  // Alt+G: sveća koja sadrži zadato vreme dolazi na sredinu prikaza
  goToTime(sec) {
    if (!this.ready || !this.bars.length) return;
    const bars = this.bars;
    let idx = 0;
    if (sec >= bars[bars.length - 1].time) idx = bars.length - 1;
    else if (sec > bars[0].time) {
      let lo = 0;
      let hi = bars.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].time <= sec) {
          idx = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
    }
    const span = this.visibleSpan();
    this.chart.timeScale().setVisibleLogicalRange({ from: idx - span / 2, to: idx + span / 2 });
    const b = bars[idx];
    try {
      this.chart.setCrosshairPosition(b.close, b.time, this.series);
    } catch {
      /* ignoriši */
    }
  }

  // Datum i vreme u vremenskoj zoni charta → Unix sekunde
  zonedToUnix(y, mo, d, hh = 0, mi = 0) {
    const want = Date.UTC(y, mo, d, hh, mi) / 1000;
    const tz = this.tz();
    if (tz === 'UTC') return want;
    let guess = want;
    for (let i = 0; i < 2; i++) {
      const p = dateParts(guess, tz);
      guess += want - Date.UTC(p.y, p.m, p.d, p.hh, p.mi) / 1000;
    }
    return guess;
  }

  layoutCorner() {
    try {
      const w = this.chart.priceScale('right').width();
      const h = this.chart.timeScale().height();
      this.corner.style.width = w + 'px';
      this.corner.style.height = h + 'px';
      this.liveBtn.style.right = w + 8 + 'px';
      this.liveBtn.style.bottom = h + 8 + 'px';
    } catch {
      /* chart još nije spreman */
    }
  }

  syncScaleBtns() {
    this.logBtn.classList.toggle('on', !!this.app.store.settings.logScale);
    let auto = true;
    try {
      auto = this.chart.priceScale('right').options().autoScale;
    } catch {
      /* ignoriši */
    }
    this.autoBtn.classList.toggle('on', !!auto);
  }

  // ---------- Uživo ----------
  // BTC: Binance spot WebSocket. Zlato/srebro: Binance Futures (24/7). BTC/zlato: BTC spot + XAUUSDT futures.
  // S&P 500 i DXY nemaju uživo cenu: osvežavaju se povremeno (novi podaci stižu jednom dnevno).
  startLive(seq) {
    this.stopLive();
    const sym = SYMBOLS[this.symbol];
    const intraday = INTRADAY.has(this.tf);
    const guard = (fn) => (s, k) => {
      if (seq === this.seq) fn(s, k);
    };
    if (sym.kind === 'btc' || sym.kind === 'btcgold') {
      this.stream = binanceStream(['btcusdt@kline_' + binanceInterval(this.tf)], guard((s, k) => this.onKline(s, k)));
    }
    if (sym.kind === 'btcgold') {
      this.goldStream = binanceStream(['xauusdt@kline_1m'], guard((s, k) => (this.goldLive = +k.c)), 'futures');
    }
    if (sym.kind === 'metal') {
      // D/W/M se grade iz dnevnih sveća (vikend se pripaja petku), pa se prati dnevna sveća
      const iv = intraday ? binanceInterval(this.tf) : '1d';
      this.stream = binanceStream([sym.fut.toLowerCase() + '@kline_' + iv], guard((s, k) => this.onKline(s, k)), 'futures');
    }
    this.timers.push(setInterval(() => this.refresh(false), sym.live ? 120000 : 15 * 60000));
    this.timers.push(setInterval(() => this.tickClock(), 1000));
  }

  stopLive() {
    for (const st of [this.stream, this.goldStream]) if (st) st.close();
    this.stream = null;
    this.goldStream = null;
    for (const id of this.timers) clearInterval(id);
    this.timers = [];
    this.goldLive = null;
  }

  onKline(s, k) {
    if (!this.ready) return;
    const sym = SYMBOLS[this.symbol];
    const bar = { time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
    if (sym.kind === 'btc') {
      this.applyLiveBar(bar);
      return;
    }
    if (sym.kind === 'metal') {
      if (INTRADAY.has(this.tf)) {
        this.applyLiveBar({ ...bar, volume: 0 });
        return;
      }
      const day = tradingDayKey(bar.time);
      this.foldLiveBar(this.tf === '1D' ? day : this.tf === '1W' ? weekKey(day) : monthKey(day), bar);
      return;
    }
    // BTC/zlato: BTC sveća podeljena cenom grama zlata
    const goldUsd = this.goldLive || latestGoldUsd();
    if (!goldUsd) return;
    const gram = goldUsd / OZ_TO_GRAM;
    const last = this.bars[this.bars.length - 1];
    const c = bar.close / gram;
    if (last && last.time === bar.time) {
      this.applyLiveBar({ ...last, close: c, high: Math.max(last.high, c), low: Math.min(last.low, c) });
    } else if (!last || bar.time > last.time) {
      const o = bar.open / gram;
      this.applyLiveBar({ time: bar.time, open: o, high: Math.max(o, c, bar.high / gram), low: Math.min(o, c, bar.low / gram), close: c, volume: 0 });
    }
  }

  // Dnevna sveća uživo upisana u sveću prikazanog perioda (dan / nedelja / mesec)
  foldLiveBar(key, k) {
    const last = this.bars[this.bars.length - 1];
    if (!last || key < last.time) return;
    if (key === last.time) this.applyLiveBar({ ...last, high: Math.max(last.high, k.high), low: Math.min(last.low, k.low), close: k.close });
    else this.applyLiveBar({ time: key, open: k.open, high: k.high, low: k.low, close: k.close, volume: 0 });
  }

  applyLiveBar(bar) {
    const n = this.bars.length;
    if (!this.ready || !n) return;
    const last = this.bars[n - 1];
    if (bar.time < last.time) return;
    const isNew = bar.time > last.time;
    if (isNew) this.bars.push(bar);
    else this.bars[n - 1] = bar;
    this.series.update(this.seriesType === 'line' ? { time: bar.time, value: bar.close } : bar);
    if (this.showVolume()) {
      const [up, down] = this.volColors();
      this.volSeries.update({ time: bar.time, value: bar.volume || 0, color: bar.close >= bar.open ? up : down });
    }
    if (isNew) this.onNewBar(bar.time);
    if (this.hoverIdx == null) this.renderLegend();
    this.updatePriceLine();
    this.primitive.requestUpdate();
  }

  onNewBar(time) {
    const sym = SYMBOLS[this.symbol];
    if (this.future.length && this.future[0] === time) {
      this.future = this.future.slice(1);
    } else {
      this.future = futureTimes(time, this.tf, sym.allWeek);
      this.futureSeries.setData(this.future.map((x) => ({ time: x })));
    }
    this.timeMap = new TimeMap(this.tf, this.bars.map((b) => b.time), this.future);
    this.recount(true);
  }

  async refresh(force) {
    if (!this.ready || (document.hidden && !force)) return;
    const seq = this.seq;
    try {
      const fresh = await loadBars(this.symbol, this.tf, null, force ? 5000 : 30000);
      if (seq !== this.seq || !this.ready || !fresh || !fresh.length) return;
      const streaming = this.stream && this.stream.open;
      const lastTime = this.bars[this.bars.length - 1].time;
      let i = fresh.length;
      while (i > 0 && fresh[i - 1].time >= lastTime) i--;
      for (; i < fresh.length; i++) {
        if (streaming && fresh[i].time === lastTime) continue;
        this.applyLiveBar(fresh[i]);
      }
    } catch (err) {
      console.warn('Osvežavanje nije uspelo', err);
    }
  }

  tickClock() {
    if (!this.ready) return;
    const txt = this.countdownText();
    if (txt !== this.lastCountdown) {
      this.lastCountdown = txt;
      this.primitive.requestUpdate();
    }
  }

  countdownText() {
    const sym = SYMBOLS[this.symbol];
    if (!sym || !sym.live || !this.bars.length) return null;
    const last = this.bars[this.bars.length - 1];
    let sec = Math.floor(periodEnd(last.time, this.tf) - Date.now() / 1000);
    if (sec < 0) return null;
    const d = Math.floor(sec / 86400);
    sec -= d * 86400;
    const h = Math.floor(sec / 3600);
    sec -= h * 3600;
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    if (d > 0) return `${d}${t('daysShort')} ${h}${t('hoursShort')}`;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  }

  barColor(b) {
    const s = this.app.store.settings;
    if (this.seriesType === 'line') return s.lineColor || '#2962ff';
    const c = s.candles;
    return b.close >= b.open ? this.safeColor(c.up, c.borderUp) : this.safeColor(c.down, c.borderDown);
  }

  lastPriceInfo() {
    if (!this.ready || !this.bars.length) return null;
    const b = this.bars[this.bars.length - 1];
    const y = this.series.priceToCoordinate(b.close);
    if (y == null) return null;
    return { y, text: this.fmtPrice(b.close), color: this.barColor(b), countdown: this.countdownText() };
  }

  updatePriceLine() {
    if (!this.ready || !this.bars.length) return;
    const color = this.barColor(this.bars[this.bars.length - 1]);
    if (color !== this.priceLineColor) {
      this.priceLineColor = color;
      this.series.applyOptions({ priceLineColor: color });
    }
  }

  // ---------- Legenda (OHLC) ----------
  onCrosshair(p) {
    if (!this.ready) return;
    let idx = null;
    if (p && p.point && p.logical != null) {
      const i = Math.round(p.logical);
      if (i >= 0 && i < this.bars.length) idx = i;
    }
    if (idx !== this.hoverIdx) {
      this.hoverIdx = idx;
      this.renderLegend();
    }
  }

  renderLegend() {
    if (!this.symbol) return;
    const title = el('span', { class: 'lg-title' }, `${t('sym_' + this.symbol)} · ${this.tf}`);
    if (!this.ready || !this.bars.length) {
      this.legend.replaceChildren(el('div', { class: 'lg-row' }, title));
      return;
    }
    const i = this.hoverIdx != null ? this.hoverIdx : this.bars.length - 1;
    const b = this.bars[i];
    const prev = i > 0 ? this.bars[i - 1] : null;
    const color = this.barColor(b);
    const v = (label, val) => el('span', { class: 'lg-item' }, label, el('b', { style: { color } }, this.fmtPrice(val)));
    const items = [title, v('O', b.open), v('H', b.high), v('L', b.low), v('C', b.close)];
    if (prev && prev.close) {
      const ch = b.close - prev.close;
      const pct = (ch / prev.close) * 100;
      const sign = ch >= 0 ? '+' : '−';
      items.push(el('b', { class: 'lg-item', style: { color } }, `${sign}${this.fmtPrice(Math.abs(ch))} (${sign}${Math.abs(pct).toFixed(2)}%)`));
    }
    const rows = [el('div', { class: 'lg-row' }, items)];
    if (this.showVolume()) rows.push(el('div', { class: 'lg-row' }, el('span', { class: 'lg-item' }, 'Vol ', el('b', { style: { color } }, fmtCompact(b.volume)))));
    this.legend.replaceChildren(...rows);
  }

  // ---------- Formatiranje ----------
  fmtPrice(p) {
    return fmtPrice(p, (SYMBOLS[this.symbol] || SYMBOLS.BTCUSDT).decimals);
  }

  tz() {
    return INTRADAY.has(this.tf) ? resolveTz(this.app.store.settings.tz) : 'UTC';
  }

  fmtTimeLabel(time) {
    if (typeof time !== 'number') return '';
    const p = dateParts(time, this.tz());
    const months = t('months');
    if (this.tf === '1M') return `${months[p.m]} ${p.y}`;
    const base = `${t('days')[p.wd]} ${pad2(p.d)} ${months[p.m]} '${String(p.y).slice(2)}`;
    return INTRADAY.has(this.tf) ? `${base} ${pad2(p.hh)}:${pad2(p.mi)}` : base;
  }

  tickFmt(time, type) {
    if (typeof time !== 'number') return null;
    const p = dateParts(time, this.tz());
    switch (type) {
      case 0:
        return String(p.y);
      case 1:
        return t('months')[p.m];
      case 2:
        return String(p.d);
      default:
        return `${pad2(p.hh)}:${pad2(p.mi)}`;
    }
  }

  // ---------- Za sloj sa crtežima (primitive.js) i interakciju ----------
  paneSize() {
    try {
      const s = this.chart.paneSize(0);
      if (s && s.width) return s;
    } catch {
      /* ignoriši */
    }
    return { width: this.chart.timeScale().width(), height: Math.max(0, this.chartEl.clientHeight - this.chart.timeScale().height()) };
  }

  geometry(size) {
    const ts = this.chart.timeScale();
    const tm = this.timeMap;
    return {
      w: size.width,
      h: size.height,
      x: (time) => {
        const L = tm.timeToLogical(time);
        return L == null ? null : ts.logicalToCoordinate(L);
      },
      y: (p) => this.series.priceToCoordinate(p),
      timeMap: tm,
      fmt: (p) => this.fmtPrice(p),
      tf: this.tf,
    };
  }

  xOf(time) {
    if (!this.timeMap) return null;
    const L = this.timeMap.timeToLogical(time);
    return L == null ? null : this.chart.timeScale().logicalToCoordinate(L);
  }
  yOf(p) {
    return this.series.priceToCoordinate(p);
  }

  barAt(idx) {
    if (idx == null) return null;
    const i = Math.round(idx);
    return i >= 0 && i < this.bars.length ? this.bars[i] : null;
  }

  redraw() {
    this.primitive.requestUpdate();
  }

  // ---------- Crteži ----------
  list() {
    return this.symbol ? this.app.store.list(this.symbol) : [];
  }

  findDrawing(id) {
    if (!id) return null;
    const cr = this.interaction && this.interaction.creating;
    if (cr && cr.d.id === id) return cr.d;
    return this.symbol ? this.app.store.find(this.symbol, id) : null;
  }

  visibleDrawings() {
    const out = [];
    if (!this.app.store.settings.hideDrawings) {
      for (const d of this.list()) if (!d.hidden && d.visibility.includes(this.tf)) out.push(d);
    }
    const cr = this.interaction && this.interaction.creating;
    if (cr) out.push(cr.d);
    const tmp = this.interaction && this.interaction.temp;
    if (tmp) out.push(tmp);
    return out;
  }

  selectedDrawing() {
    return this.selectedId && this.symbol ? this.app.store.find(this.symbol, this.selectedId) : null;
  }

  setSelected(id) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.redraw();
    this.app.ui.onSelect(this.selectedDrawing());
  }

  cancelInteraction() {
    if (!this.interaction) return;
    if (this.interaction.creating) this.interaction.cancelCreating();
    this.interaction.dragging = null;
    this.interaction.pending = null;
    this.interaction.temp = null;
    this.interaction.endPan();
  }

  addDrawing(d) {
    this.app.store.add(this.symbol, d);
    this.setSelected(d.id);
  }

  // Posle prevlačenja: snimak za Poništi je već napravljen na početku
  commitDrawing() {
    this.recount(false);
    this.app.store.changed(this.symbol);
  }

  // Izmena jednog crteža sa mogućnošću poništavanja
  mutate(id, fn, remember = true) {
    const d = this.app.store.find(this.symbol, id);
    if (!d) return;
    this.app.store.snapshot(this.symbol);
    fn(d);
    if (remember) this.app.store.rememberTool(d);
    this.recount(false);
    this.app.store.changed(this.symbol);
  }

  // Cmd/Ctrl + prevlačenje: kopija na istom mestu, koja se zatim pomera
  cloneDrawing(src) {
    const d = normalizeDrawing(clone(src));
    if (!d) return null;
    d.id = uid();
    d.createdAt = Date.now();
    d.locked = false;
    d.hidden = false;
    this.addDrawing(d);
    return d;
  }

  // Strelice na tastaturi: izabrani element za jednu sveću levo/desno ili piksel gore/dole
  nudgeSelected(dBars, dPx) {
    const d = this.selectedDrawing();
    if (!d || d.locked || !this.timeMap) return false;
    const tm = this.timeMap;
    const magnet = this.app.store.settings.magnet;
    this.mutate(
      d.id,
      (x) => {
        x.points = x.points.map((pt) => {
          let time = pt.t;
          let price = pt.p;
          if (dBars && x.type !== 'hline') {
            const L = tm.timeToLogical(time);
            const nt = L == null ? null : tm.logicalToTime(L + dBars);
            if (nt != null) time = nt;
          }
          if (dPx && x.type !== 'vline') {
            const y = this.series.priceToCoordinate(price);
            const np = y == null ? null : this.series.coordinateToPrice(y + dPx);
            if (np != null) price = np;
          }
          return { t: time, p: price };
        });
        if (ARROWS.has(x.type) && magnet && dBars && !dPx) {
          const bar = this.barAt(tm.timeToLogical(x.points[0].t));
          if (bar) x.points[0].p = x.type === 'arrowUp' ? bar.low : bar.high;
        }
      },
      false
    );
    return true;
  }

  deleteDrawing(id) {
    if (!id) return;
    if (this.selectedId === id) this.setSelected(null);
    this.app.store.remove(this.symbol, id);
  }

  // Kopija na isti simbol ili na drugi (posle Cmd/Ctrl+C)
  insertCopy(src) {
    if (!src || !this.ready) return null;
    const d = normalizeDrawing(clone(src));
    if (!d) return null;
    d.id = uid();
    d.createdAt = Date.now();
    d.locked = false;
    d.hidden = false;
    if (!d.visibility.includes(this.tf)) d.visibility = this.app.store.settings.newVisibility === 'all' ? [...TFS] : [this.tf];
    d.tf = this.tf;
    this.addDrawing(d);
    return d;
  }

  onDrawingsChanged() {
    if (this.selectedId && !this.app.store.find(this.symbol, this.selectedId)) this.setSelected(null);
    this.recount(true);
    this.redraw();
  }

  // Auto-brojanje: broj sveća od prethodne strelice (gore ili dole) nacrtane na istom timeframe-u
  recount(commit) {
    if (!this.ready || !this.timeMap) return false;
    const arrows = this.list().filter((d) => ARROWS.has(d.type) && d.tf === this.tf);
    const cr = this.interaction && this.interaction.creating;
    if (cr && ARROWS.has(cr.d.type)) arrows.push(cr.d);
    if (!arrows.length) return false;
    const items = arrows
      .map((d) => ({ d, L: this.timeMap.timeToLogical(d.points[0].t) }))
      .filter((x) => x.L != null)
      .sort((a, b) => a.L - b.L || (a.d.createdAt || 0) - (b.d.createdAt || 0));
    let changed = false;
    for (const it of items) {
      const c = it.d.count;
      if (!c || !c.mode || c.mode === 'off') continue;
      const want = c.mode === 'fromDown' ? 'arrowDown' : 'arrowUp';
      let prev = null;
      for (const o of items) {
        if (o.L >= it.L) break;
        if (o.d.type === want) prev = o;
      }
      const v = prev ? it.L - prev.L : null;
      if (c.value !== v) {
        c.value = v;
        if (it.d !== (cr && cr.d)) changed = true;
      }
    }
    if (changed && commit) this.app.store.changedQuiet(this.symbol);
    return changed;
  }
}
