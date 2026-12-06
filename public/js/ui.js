// Korisnički interfejs: gornja traka, alati, plutajuća traka za izabrani element, dijalozi, lista elemenata, prijava.

import { SYMBOLS, SYMBOL_ORDER, TFS, INTRADAY, clearPriceCache } from './data.js';
import { LINE_TYPES, ARROWS, normalizeDrawing, displayText } from './drawings.js';
import { PRESETS } from './store.js';
import { NAME_RE } from './api.js';
import { TF_LABEL } from './chart.js';
import { t, setLang } from './i18n.js';
import { el, clone, clamp, rgba, luminance, downloadFile, dateParts, pad2 } from './util.js';

// ---------- Ikonice (SVG, 28×28) ----------
const ICONS = {
  cursor: '<path d="M14 4v20M4 14h20"/>',
  trend: '<path d="M8.6 19.4L19.4 8.6"/><circle cx="7" cy="21" r="2.2"/><circle cx="21" cy="7" r="2.2"/>',
  hline: '<path d="M3 14h8.8M16.2 14H25"/><circle cx="14" cy="14" r="2.2"/>',
  hray: '<path d="M9.2 14H25"/><circle cx="7" cy="14" r="2.2"/>',
  vline: '<path d="M14 3v8.8M14 16.2V25"/><circle cx="14" cy="14" r="2.2"/>',
  rect: '<rect x="6" y="8" width="16" height="12" rx="0.5"/>',
  arrowUp: '<path d="M14 5l7 8.5h-4.3V23h-5.4v-9.5H7z" fill="currentColor" stroke="none"/>',
  arrowDown: '<path d="M14 23l7-8.5h-4.3V5h-5.4v9.5H7z" fill="currentColor" stroke="none"/>',
  text: '<path d="M8 8.5V6.5h12v2M14 6.5V22M11 22h6"/>',
  measure: '<rect x="5" y="5" width="18" height="18" rx="1" stroke-dasharray="2 2.2"/><path d="M14 8.5v11M11.5 11l2.5-2.5 2.5 2.5M11.5 17l2.5 2.5 2.5-2.5"/>',
  magnet: '<path d="M8 5h4v9a2 2 0 004 0V5h4v9a6 6 0 01-12 0z"/><path d="M8 9h4M16 9h4"/>',
  eye: '<path d="M3 14s4-7 11-7 11 7 11 7-4 7-11 7S3 14 3 14z"/><circle cx="14" cy="14" r="3"/>',
  eyeOff: '<path d="M3 14s4-7 11-7 11 7 11 7-4 7-11 7S3 14 3 14z"/><circle cx="14" cy="14" r="3"/><path d="M5 23L23 5"/>',
  list: '<path d="M10 8h13M10 14h13M10 20h13"/><circle cx="6" cy="8" r="1"/><circle cx="6" cy="14" r="1"/><circle cx="6" cy="20" r="1"/>',
  trash: '<path d="M7 9h14M11 9V6.5h6V9M8.5 9l1 14h9l1-14M12.5 12.5v7M15.5 12.5v7"/>',
  undo: '<path d="M10 11h8a5 5 0 010 10h-4"/><path d="M13 7l-4 4 4 4"/>',
  redo: '<path d="M18 11h-8a5 5 0 000 10h4"/><path d="M15 7l4 4-4 4"/>',
  gear: '<circle cx="14" cy="14" r="3.5"/><path d="M14 3.5v3M14 21.5v3M3.5 14h3M21.5 14h3M6.6 6.6l2.1 2.1M19.3 19.3l2.1 2.1M6.6 21.4l2.1-2.1M19.3 8.7l2.1-2.1"/>',
  lock: '<rect x="8" y="13" width="12" height="9" rx="1.5"/><path d="M10.5 13v-3a3.5 3.5 0 017 0v3"/>',
  unlock: '<rect x="8" y="13" width="12" height="9" rx="1.5"/><path d="M10.5 13v-3a3.5 3.5 0 016.9-.8"/>',
  clone: '<rect x="10" y="10" width="12" height="12" rx="1.5"/><path d="M6 18V7a1 1 0 011-1h11"/>',
  close: '<path d="M8 8l12 12M20 8L8 20"/>',
  chevron: '<path d="M9 12l5 5 5-5"/>',
  layers: '<path d="M14 5l9 5-9 5-9-5z"/><path d="M5 14.5l9 5 9-5"/>',
};

const icon = (name, size = 28) =>
  `<svg viewBox="0 0 28 28" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

function iconBtn(name, title, onclick, cls = '') {
  return el('button', { class: 'icon-btn ' + cls, type: 'button', title, 'aria-label': title, onclick, html: icon(name) });
}

const TOOLS = ['cursor', 'trend', 'hline', 'hray', 'vline', 'rect', 'arrowUp', 'arrowDown', 'text', 'measure'];

// ---------- Prečice (kao na TradingView-u; na Mac-u ⌘ umesto Ctrl i ⌥ umesto Alt) ----------
const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || /Mac OS X/.test(navigator.userAgent || '');
const KEY_LABEL = IS_MAC ? { mod: '⌘', alt: '⌥', shift: '⇧' } : { mod: 'Ctrl', alt: 'Alt', shift: 'Shift' };
const TOOL_KEYS = { trend: ['alt', 'T'], hline: ['alt', 'H'], hray: ['alt', 'J'], vline: ['alt', 'V'], rect: ['alt', 'shift', 'R'], measure: ['shift', 'k_click'] };

// Tekst prečice za opis dugmeta, npr. "⌥T" ili "Alt+T"
function keysText(keys) {
  const parts = keys.map((k) => (k === 'slash' ? '/' : KEY_LABEL[k] || (k.startsWith('k_') ? t(k) : k)));
  if (!IS_MAC) return parts.join('+');
  return keys.some((k) => k.startsWith('k_')) ? parts.join(' ') : parts.join('');
}

// Prečica kao niz <kbd> elemenata; reči (klik, prevlačenje...) ostaju običan tekst, '/' znači "ili"
function keysEl(keys) {
  const out = [];
  keys.forEach((k, i) => {
    const prev = keys[i - 1];
    if (i > 0 && !IS_MAC && k !== '/' && prev !== '/') out.push(el('span', { class: 'sc-plus' }, '+'));
    if (k === '/') out.push(el('span', { class: 'sc-or' }, '/'));
    else if (k.startsWith('k_')) out.push(el('span', { class: 'sc-word' }, t(k)));
    else out.push(el('kbd', {}, k === 'slash' ? '/' : KEY_LABEL[k] || k));
  });
  return el('span', { class: 'sc-keys' }, out);
}

// Lista prečica u podešavanjima: [grupa, [[tasteri, opis], ...]]
const SHORTCUTS = [
  [
    'sc_groupTools',
    [
      [TOOL_KEYS.trend, 'tool_trend'],
      [TOOL_KEYS.hline, 'tool_hline'],
      [TOOL_KEYS.hray, 'tool_hray'],
      [TOOL_KEYS.vline, 'tool_vline'],
      [TOOL_KEYS.rect, 'tool_rect'],
      [TOOL_KEYS.measure, 'sc_measure'],
      [['Esc'], 'sc_cancel'],
    ],
  ],
  [
    'sc_groupDrawing',
    [
      [['mod', 'k_hold'], 'sc_snap'],
      [['shift', 'k_hold'], 'sc_shiftDraw'],
    ],
  ],
  [
    'sc_groupEdit',
    [
      [['shift', 'k_drag'], 'sc_shiftMove'],
      [['mod', 'k_drag'], 'sc_cloneDrag'],
      [['←', '→', '↑', '↓'], 'sc_nudge'],
      [['mod', 'C', '/', 'mod', 'V'], 'sc_copyPaste'],
      [['Del'], 'sc_delete'],
      [['k_middle'], 'sc_middle'],
      [['k_dblclick'], 'sc_dbl'],
      [['mod', 'Z'], 'undo'],
      [['mod', 'shift', 'Z'], 'redo'],
      [['mod', 'alt', 'H'], 'hideDrawings'],
    ],
  ],
  [
    'sc_groupChart',
    [
      [['k_drag'], 'sc_pan'],
      [['k_wheel'], 'sc_wheel'],
      [['shift', 'k_wheel'], 'sc_shiftWheel'],
      [['←', '/', '→'], 'sc_arrows'],
      [['mod', '←', '/', 'mod', '→'], 'sc_arrowsFar'],
      [['mod', '↑', '/', 'mod', '↓'], 'sc_zoomKeys'],
      [['k_axisDrag'], 'sc_axisDrag'],
      [['k_axisDbl'], 'autoScale'],
      [['alt', 'R'], 'sc_reset'],
      [['alt', 'L'], 'logScale'],
      [['alt', 'I'], 'sc_invert'],
      [['alt', 'G'], 'goToDate'],
      [['mod', 'slash'], 'sc_list'],
    ],
  ],
];

const PALETTE = [
  ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'],
  ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'],
  ['#fccbcd', '#ffe0b2', '#fff9c4', '#c8e6c9', '#ace5dc', '#b2ebf2', '#bbd9fb', '#d1c4e9', '#e1bee7', '#f8bbd0'],
  ['#faa1a4', '#ffcc80', '#fff59d', '#a5d6a7', '#70ccbd', '#80deea', '#90bff9', '#b39ddb', '#ce93d8', '#f48fb1'],
  ['#f77c80', '#ffb74d', '#fff176', '#81c784', '#42bda8', '#4dd0e1', '#5b9cf6', '#9575cd', '#ba68c8', '#f06292'],
  ['#f7525f', '#ffa726', '#ffee58', '#66bb6a', '#22ab94', '#26c6da', '#3179f5', '#7e57c2', '#ab47bc', '#ec407a'],
  ['#b22833', '#f57c00', '#fbc02d', '#388e3c', '#056656', '#0097a7', '#1848cc', '#512da8', '#7b1fa2', '#c2185b'],
  ['#801922', '#e65100', '#f57f17', '#1b5e20', '#00332a', '#006064', '#0c3299', '#311b92', '#4a148c', '#880e4f'],
];

const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40];

// ---------- Mali gradivni elementi formi ----------
// Znakovi servisa za prijavu
const EXTERNAL = {
  google:
    '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  github:
    '<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>',
};

// Polje za lozinku sa dugmetom (oko) koje prikazuje ili sakriva ono što je upisano
function withReveal(input) {
  const btn = el('button', { type: 'button', class: 'reveal-btn' });
  const show = (on) => {
    input.type = on ? 'text' : 'password';
    btn.innerHTML = icon(on ? 'eyeOff' : 'eye', 20);
    btn.title = t(on ? 'hidePassword' : 'showPassword');
    btn.setAttribute('aria-label', btn.title);
  };
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // kursor ostaje u polju
  btn.addEventListener('click', () => show(input.type === 'password'));
  for (const [k, v] of [['autocapitalize', 'none'], ['autocorrect', 'off'], ['spellcheck', 'false']]) input.setAttribute(k, v);
  show(false);
  return el('div', { class: 'pass-wrap' }, input, btn);
}

function row(label, ...controls) {
  return el('div', { class: 'row' }, el('div', { class: 'row-label' }, label), el('div', { class: 'row-ctl' }, controls));
}

function seg(options, value, onChange) {
  const btns = options.map(([v, label]) => el('button', { type: 'button', class: 'seg-btn' + (String(v) === String(value) ? ' on' : '') }, label));
  btns.forEach((b, i) => {
    b.onclick = () => {
      btns.forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onChange(options[i][0]);
    };
  });
  return el('div', { class: 'seg' }, btns);
}

function select(options, value, onChange) {
  const s = el(
    'select',
    { class: 'input', onchange: () => onChange(s.value) },
    options.map(([v, label]) => el('option', { value: String(v) }, label))
  );
  s.value = String(value);
  return s;
}

function check(label, checked, onChange) {
  const cb = el('input', { type: 'checkbox', checked: !!checked, onchange: () => onChange(cb.checked) });
  return el('label', { class: 'chk' }, cb, el('span', {}, label));
}

function chip(label, on, onChange) {
  const b = el('button', { type: 'button', class: 'chip' + (on ? ' on' : '') }, label);
  b.onclick = () => {
    on = !on;
    b.classList.toggle('on', on);
    onChange(on);
  };
  return b;
}

function sameColor(a, b) {
  return String(a || '').toLowerCase().slice(0, 7) === String(b || '').toLowerCase().slice(0, 7);
}

function linePreview(width, style) {
  const dash = style === 'dashed' ? `stroke-dasharray="${width * 4} ${width * 3}"` : style === 'dotted' ? `stroke-dasharray="${width} ${width * 2}"` : '';
  return `<svg viewBox="0 0 40 12" width="40" height="12"><path d="M2 6h36" stroke="currentColor" stroke-width="${width}" ${dash}/></svg>`;
}

function candlesPreview(p) {
  const c = p.candles;
  const bar = (x, o, cl, h, l, up) =>
    `<path d="M${x + 4} ${h}V${l}" stroke="${up ? c.wickUp : c.wickDown}"/><rect x="${x}" y="${Math.min(o, cl)}" width="8" height="${Math.abs(cl - o)}" fill="${up ? c.up : c.down}" stroke="${up ? c.borderUp : c.borderDown}"/>`;
  return el('span', {
    class: 'preset-prev',
    html: `<svg viewBox="0 0 48 30" width="48" height="30"><rect width="48" height="30" fill="${p.theme.bg}"/>${bar(6, 20, 10, 6, 24, true)}${bar(20, 12, 22, 8, 26, false)}${bar(34, 18, 7, 4, 21, true)}</svg>`,
  });
}

export class UI {
  constructor(app) {
    this.app = app;
    this.tool = 'cursor';
    this.popoverEl = null;
    this.popoverAnchor = null;
    this.dialog = null;
    this.objList = null;
    this.loginOpen = false;
    this.settingsTab = 'appearance';
    this.lang = app.store.settings.lang;
    this.toastsEl = el('div', { class: 'toasts' });
    document.body.append(this.toastsEl);
    this.onDocDown = (e) => {
      if (!this.popoverEl) return;
      if (this.popoverEl.contains(e.target)) return;
      if (this.popoverAnchor && this.popoverAnchor.contains(e.target)) return;
      this.closePopover();
    };
    document.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('resize', () => this.closePopover());
    app.store.on((type, data) => this.onStore(type, data));
    this.applyUiTheme();
  }

  get chart() {
    return this.app.chart;
  }

  // ---------- Osnovni raspored ----------
  build() {
    const root = document.getElementById('app');
    this.topbar = el('header', { class: 'topbar' });
    this.toolbar = el('nav', { class: 'toolbar' });
    this.floatBar = el('div', { class: 'float-bar hidden' });
    this.chartHost = el('div', { class: 'chart-host' }, this.floatBar);
    root.replaceChildren(this.topbar, el('div', { class: 'main' }, this.toolbar, this.chartHost));
    this.renderChrome();
  }

  renderChrome() {
    document.title = t('appName');
    this.renderTopbar();
    this.renderToolbar();
    this.refreshSelection();
    this.renderObjectList();
    this.setStatus(this.app.store.status);
  }

  applyUiTheme() {
    const th = this.app.store.settings.theme;
    const bg = th.bg;
    const dark = luminance(bg) < 0.5;
    document.body.classList.toggle('dark', dark);
    document.body.style.setProperty('--chart-bg', bg);
    document.body.style.setProperty('--chart-text', th.text);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#131722' : '#ffffff');
  }

  renderTopbar() {
    if (!this.topbar) return;
    this.symName = el('span', { class: 'sym-name' });
    this.symBtn = el('button', { class: 'sym-btn', type: 'button', title: t('chooseSymbol') }, this.symName, el('span', { class: 'chev', html: icon('chevron', 18) }));
    this.symBtn.onclick = () => this.toggleSymbolMenu();
    this.tfBtns = {};
    const tfGroup = el(
      'div',
      { class: 'tf-group' },
      TFS.map((tf) => (this.tfBtns[tf] = el('button', { class: 'tf-btn', type: 'button', onclick: () => this.chart && this.chart.load(this.chart.symbol, tf) }, TF_LABEL[tf])))
    );
    this.statusEl = el('span', { class: 'save-status' });
    this.undoBtn = iconBtn('undo', t('undo'), () => this.undo(), 'top-undo');
    this.redoBtn = iconBtn('redo', t('redo'), () => this.redo(), 'top-undo');
    const gear = iconBtn('gear', t('settings'), () => this.openSettings());
    this.topbar.replaceChildren(this.symBtn, el('div', { class: 'vsep' }), tfGroup, el('div', { class: 'spacer' }), this.statusEl, this.undoBtn, this.redoBtn, gear);
    if (this.chart && this.chart.symbol) this.onSymbolTf(this.chart.symbol, this.chart.tf);
    this.setStatus(this.app.store.status);
  }

  renderToolbar() {
    if (!this.toolbar) return;
    this.toolBtns = {};
    const tools = TOOLS.map(
      (tool) =>
        (this.toolBtns[tool] = iconBtn(tool, t('tool_' + tool) + (TOOL_KEYS[tool] ? ` (${keysText(TOOL_KEYS[tool])})` : ''), () => {
          this.setTool(this.tool === tool && tool !== 'cursor' ? 'cursor' : tool);
        }))
    );
    const s = () => this.app.store.settings;
    this.magnetBtn = iconBtn('magnet', t('magnet'), () => this.app.store.setSettings({ magnet: !s().magnet }));
    this.hideBtn = iconBtn('eye', `${t('hideDrawings')} (${keysText(['mod', 'alt', 'H'])})`, () => this.toggleHideDrawings());
    this.listBtn = iconBtn('list', t('objectList'), () => this.toggleObjectList());
    const delAll = iconBtn('trash', t('deleteAll'), () => this.deleteAll());
    this.tbUndo = iconBtn('undo', t('undo'), () => this.undo(), 'tb-undo');
    this.tbRedo = iconBtn('redo', t('redo'), () => this.redo(), 'tb-undo');
    this.toolbar.replaceChildren(...tools, el('div', { class: 'tb-sep' }), this.magnetBtn, this.hideBtn, this.listBtn, delAll, this.tbUndo, this.tbRedo);
    this.syncToolbar();
    this.syncUndo();
  }

  syncToolbar() {
    if (!this.toolBtns) return;
    for (const [k, b] of Object.entries(this.toolBtns)) b.classList.toggle('active', k === this.tool);
    const s = this.app.store.settings;
    this.magnetBtn.classList.toggle('on', !!s.magnet);
    this.hideBtn.classList.toggle('on', !!s.hideDrawings);
    this.hideBtn.innerHTML = icon(s.hideDrawings ? 'eyeOff' : 'eye');
    if (this.listBtn) this.listBtn.classList.toggle('on', !!this.objList);
  }

  syncUndo() {
    const c = this.chart;
    const sym = c && c.symbol;
    const st = this.app.store;
    const u = !!sym && st.canUndo(sym);
    const r = !!sym && st.canRedo(sym);
    for (const b of [this.undoBtn, this.tbUndo]) if (b) b.disabled = !u;
    for (const b of [this.redoBtn, this.tbRedo]) if (b) b.disabled = !r;
  }

  setStatus(status) {
    if (!this.statusEl) return;
    const map = { saved: ['ok', 'saved'], pending: ['pending', 'saving'], saving: ['pending', 'saving'], error: ['err', 'saveError'], offline: ['off', 'offline'] };
    const [cls, key] = map[status] || map.saved;
    this.statusEl.className = 'save-status ' + cls;
    this.statusEl.title = t(key);
    this.statusEl.replaceChildren(el('span', { class: 'dot' }), el('span', { class: 'st-text' }, t(key)));
  }

  // Poziva chart pri promeni simbola / timeframe-a
  onSymbolTf(sym, tf) {
    if (this.symName) this.symName.textContent = t('sym_' + sym);
    if (this.tfBtns) {
      const daily = !(SYMBOLS[sym] || {}).intraday && sym in SYMBOLS;
      for (const [k, b] of Object.entries(this.tfBtns)) {
        b.classList.toggle('on', k === tf);
        const off = daily && INTRADAY.has(k);
        b.disabled = off;
        b.title = off ? t('noIntraday') : '';
      }
    }
    this.closePopover();
    this.renderObjectList();
    this.syncUndo();
  }

  // ---------- Alati ----------
  setTool(tool) {
    this.tool = tool;
    const c = this.chart;
    if (c) {
      if (c.interaction && c.interaction.creating) c.interaction.cancelCreating();
      if (c.interaction) c.interaction.clearTemp();
      if (tool !== 'cursor') c.setSelected(null);
      c.redraw();
    }
    this.syncToolbar();
  }

  toggleHideDrawings() {
    const store = this.app.store;
    store.setSettings({ hideDrawings: !store.settings.hideDrawings });
    if (store.settings.hideDrawings) this.toast(t('hiddenDrawings'));
  }

  undo() {
    const c = this.chart;
    if (!c || !c.symbol) return;
    c.cancelInteraction();
    this.app.store.undo(c.symbol);
    this.syncUndo();
  }

  redo() {
    const c = this.chart;
    if (!c || !c.symbol) return;
    c.cancelInteraction();
    this.app.store.redo(c.symbol);
    this.syncUndo();
  }

  deleteAll() {
    const c = this.chart;
    if (!c || !c.symbol || !c.list().length) return;
    if (!confirm(t('confirmDeleteAll', { sym: t('sym_' + c.symbol) }))) return;
    c.setSelected(null);
    this.app.store.replaceAll(c.symbol, []);
  }

  // ---------- Događaji iz store-a ----------
  onStore(type, data) {
    if (type === 'settings') {
      const s = this.app.store.settings;
      if (s.lang !== this.lang) {
        this.lang = s.lang;
        setLang(s.lang);
        this.renderChrome();
        if (this.dialog && this.dialog.kind === 'settings') this.openSettings(this.settingsTab);
      }
      this.applyUiTheme();
      this.syncToolbar();
    } else if (type === 'drawings') {
      if (this.chart && data === this.chart.symbol) {
        this.refreshSelection();
        this.renderObjectList();
        this.syncUndo();
      }
    } else if (type === 'status') {
      this.setStatus(data);
    } else if (type === 'unauthorized') {
      this.handleUnauthorized();
    }
  }

  handleUnauthorized() {
    if (this.loginOpen) return;
    const { api, store } = this.app;
    const before = api.username;
    api.forget();
    // Isti korisnik nastavlja gde je stao; drugi nalog kreće od čistog učitavanja, da se crteži ne pomešaju
    this.showLogin(() => {
      if (api.username === before) {
        store.flush();
        return;
      }
      store.close(false);
      location.reload();
    });
  }

  // ---------- Tastatura ----------
  onKey(e) {
    const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);
    const c = this.chart;
    if (e.key === 'Escape') {
      if (this.popoverEl) this.closePopover();
      else if (this.dialog) this.dialog.cancel();
      else if (c && c.interaction && c.interaction.creating) c.interaction.cancelCreating();
      else if (c && c.interaction && c.interaction.temp) c.interaction.clearTemp();
      else if (this.tool !== 'cursor') this.setTool('cursor');
      else if (c && c.selectedId) c.setSelected(null);
      return;
    }
    if (typing || this.loginOpen) return;
    const mod = e.metaKey || e.ctrlKey;
    // Cmd/Ctrl + /: lista prečica (isti taster je i zatvara)
    if (mod && !e.altKey && (e.code === 'Slash' || e.key === '/')) {
      e.preventDefault();
      if (this.dialog && this.dialog.kind === 'settings' && this.settingsTab === 'shortcuts') this.closeDialog();
      else this.openSettings('shortcuts');
      return;
    }
    if (this.dialog || !c || !c.ready) return;
    if (mod && e.code === 'KeyZ') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && e.code === 'KeyY') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && e.code === 'KeyC') {
      const d = c.selectedDrawing();
      if (d && !String(window.getSelection && window.getSelection())) {
        this.app.clipboard = clone(d);
        this.toast(t('copied'));
        e.preventDefault();
      }
      return;
    }
    if (mod && e.code === 'KeyV') {
      if (this.app.clipboard) {
        e.preventDefault();
        if (c.insertCopy(this.app.clipboard)) this.toast(t('pasted'));
      }
      return;
    }
    // Cmd/Ctrl + Alt + H: sakrij / prikaži sve crteže
    if (mod && e.altKey && e.code === 'KeyH') {
      e.preventDefault();
      this.toggleHideDrawings();
      return;
    }
    // Alt (⌥ na Mac-u) + slovo: alati i prikaz, kao na TradingView-u
    if (e.altKey && !mod) {
      const tools = { KeyH: 'hline', KeyV: 'vline', KeyT: 'trend', KeyJ: 'hray' };
      const store = this.app.store;
      let done = true;
      if (e.shiftKey) {
        if (e.code === 'KeyR') this.setTool('rect');
        else done = false;
      } else if (tools[e.code]) this.setTool(tools[e.code]);
      else if (e.code === 'KeyR') c.resetView();
      else if (e.code === 'KeyL') {
        store.setSettings({ logScale: !store.settings.logScale });
        this.toast(t(store.settings.logScale ? 'logOn' : 'logOff'));
      } else if (e.code === 'KeyI') this.toast(t(c.toggleInvert() ? 'invertOn' : 'invertOff'));
      else if (e.code === 'KeyG') this.openGoTo();
      else done = false;
      if (done) e.preventDefault();
      return;
    }
    // Strelice: izabrani element se pomera; bez izbora se pomera chart (Cmd/Ctrl: više sveća, a ↑/↓ zum)
    if (e.key && e.key.startsWith('Arrow')) {
      const dir = e.key.slice(5);
      const sel = c.selectedDrawing();
      if (sel && !mod) {
        e.preventDefault();
        if (dir === 'Left' || dir === 'Right') c.nudgeSelected(dir === 'Left' ? -1 : 1, 0);
        else c.nudgeSelected(0, dir === 'Up' ? -1 : 1);
        return;
      }
      if (dir === 'Left' || dir === 'Right') {
        e.preventDefault();
        const step = mod ? Math.max(5, Math.round(c.visibleSpan() / 5)) : 1;
        c.scrollBars(dir === 'Left' ? -step : step);
      } else if (mod) {
        e.preventDefault();
        c.zoomBy(dir === 'Up' ? 1 : -1);
      }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && c.selectedId) {
      const d = c.selectedDrawing();
      if (d && !d.locked) {
        e.preventDefault();
        c.deleteDrawing(d.id);
      }
    }
  }

  // ---------- Popover (meni, boje, debljina) ----------
  popover(anchor, content, cls = '') {
    this.closePopover();
    const pop = el('div', { class: 'popover ' + cls }, content);
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const left = clamp(r.left, 8, Math.max(8, window.innerWidth - pw - 8));
    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    this.popoverEl = pop;
    this.popoverAnchor = anchor;
    document.addEventListener('pointerdown', this.onDocDown, true);
    return pop;
  }

  closePopover() {
    if (!this.popoverEl) return;
    this.popoverEl.remove();
    this.popoverEl = null;
    this.popoverAnchor = null;
    document.removeEventListener('pointerdown', this.onDocDown, true);
  }

  togglePopover(anchor, build, cls) {
    if (this.popoverAnchor === anchor) {
      this.closePopover();
      return;
    }
    this.popover(anchor, build(), cls);
  }

  toggleSymbolMenu() {
    const c = this.chart;
    this.togglePopover(
      this.symBtn,
      () =>
        el(
          'div',
          { class: 'menu' },
          SYMBOL_ORDER.map((id) =>
            el(
              'button',
              {
                type: 'button',
                class: 'menu-item' + (c && id === c.symbol ? ' on' : ''),
                onclick: () => {
                  this.closePopover();
                  if (c) c.load(id, c.tf);
                },
              },
              el('div', { class: 'mi-title' }, t('sym_' + id)),
              el('div', { class: 'mi-sub' }, t('src_' + id))
            )
          )
        ),
      'menu-pop'
    );
  }

  // Izbor boje: paleta + druga boja + (opciono) neprozirnost
  colorPopover(anchor, color, opacity, onPick) {
    const cells = [];
    const mark = () => cells.forEach((b) => b.classList.toggle('on', sameColor(b.dataset.c, color)));
    const grid = el(
      'div',
      { class: 'palette' },
      PALETTE.flat().map((col) => {
        const b = el('button', { type: 'button', class: 'pal', 'data-c': col, title: col, style: { background: col } });
        b.onclick = () => {
          color = col;
          mark();
          custom.value = col;
          onPick(color, opacity);
        };
        cells.push(b);
        return b;
      })
    );
    const custom = el('input', { type: 'color', class: 'pal-custom' });
    custom.value = /^#[0-9a-f]{6}$/i.test(String(color).slice(0, 7)) ? String(color).slice(0, 7) : '#000000';
    custom.oninput = () => {
      color = custom.value;
      mark();
      onPick(color, opacity);
    };
    let opWrap = null;
    if (opacity != null) {
      const lbl = el('span', { class: 'op-val' }, Math.round(opacity * 100) + '%');
      const op = el('input', { type: 'range', min: '0', max: '100', step: '1', class: 'range' });
      op.value = String(Math.round(opacity * 100));
      op.oninput = () => {
        opacity = +op.value / 100;
        lbl.textContent = op.value + '%';
        onPick(color, opacity);
      };
      opWrap = el('div', { class: 'op-wrap' }, el('span', {}, t('opacity')), op, lbl);
    }
    mark();
    this.popover(anchor, el('div', { class: 'color-pop' }, grid, el('label', { class: 'pal-custom-wrap' }, custom, el('span', {}, t('custom'))), opWrap), 'color-popover');
  }

  colorCtl(color, opacity, onChange) {
    const inner = el('span', { class: 'sw-inner' });
    const paint = () => {
      inner.style.background = opacity == null ? color : rgba(color, opacity);
    };
    paint();
    const b = el('button', { type: 'button', class: 'swatch' }, inner);
    b.onclick = () => {
      if (this.popoverAnchor === b) return this.closePopover();
      this.colorPopover(b, color, opacity, (c, a) => {
        color = c;
        opacity = a;
        paint();
        onChange(c, a);
      });
    };
    return b;
  }

  // ---------- Plutajuća traka za izabrani element ----------
  onSelect(d) {
    this.closePopover();
    this.refreshSelection(d);
    this.renderObjectList();
  }

  refreshSelection(dArg) {
    if (!this.floatBar) return;
    const c = this.chart;
    const d = dArg !== undefined ? dArg : c && c.selectedDrawing();
    if (!d) {
      this.floatBar.classList.add('hidden');
      this.floatBar.replaceChildren();
      return;
    }
    this.floatBar.classList.remove('hidden');
    this.floatBar.replaceChildren(...this.floatItems(d));
  }

  floatItems(d) {
    const c = this.chart;
    const items = [];
    const id = d.id;
    const mut = (fn) => c.mutate(id, fn);
    if (d.type !== 'measure') {
      if (d.type === 'text') {
        items.push(this.fbSwatch(d.text.color || d.style.color, null, t('textColor'), (col) => mut((x) => (x.text.color = col))));
      } else {
        items.push(this.fbSwatch(d.style.color, null, d.type === 'rect' ? t('borderColor') : t('color'), (col) => mut((x) => (x.style.color = col))));
      }
      if (d.type === 'rect') {
        items.push(this.fbSwatch(d.style.fillColor || d.style.color, d.style.fillOpacity, t('fillColor'), (col, a) => mut((x) => Object.assign(x.style, { fillColor: col, fillOpacity: a, fill: true }))));
      }
      if (LINE_TYPES.has(d.type) || d.type === 'rect') {
        const wBtn = el('button', { type: 'button', class: 'fb-btn', title: t('width'), html: linePreview(d.style.width || 1, 'solid').replace('width="40"', 'width="24"') });
        wBtn.onclick = () =>
          this.togglePopover(wBtn, () =>
            el(
              'div',
              { class: 'menu' },
              [1, 2, 3, 4].map((w) =>
                el('button', {
                  type: 'button',
                  class: 'menu-item line-opt' + (w === d.style.width ? ' on' : ''),
                  html: linePreview(w, 'solid') + `<span>${w}px</span>`,
                  onclick: () => {
                    this.closePopover();
                    mut((x) => (x.style.width = w));
                  },
                })
              )
            )
          );
        const sBtn = el('button', { type: 'button', class: 'fb-btn', title: t('lineStyle'), html: linePreview(2, d.style.lineStyle).replace('width="40"', 'width="24"') });
        sBtn.onclick = () =>
          this.togglePopover(sBtn, () =>
            el(
              'div',
              { class: 'menu' },
              ['solid', 'dashed', 'dotted'].map((ls) =>
                el('button', {
                  type: 'button',
                  class: 'menu-item line-opt' + (ls === d.style.lineStyle ? ' on' : ''),
                  html: linePreview(2, ls) + `<span>${t(ls)}</span>`,
                  onclick: () => {
                    this.closePopover();
                    mut((x) => (x.style.lineStyle = ls));
                  },
                })
              )
            )
          );
        items.push(wBtn, sBtn);
      }
      items.push(iconBtn('text', t('text'), () => this.openDrawingDialog(d, 'text'), 'fb-btn'));
    }
    const vis = d.visibility.length === TFS.length ? t('allTf') : d.visibility.map((x) => TF_LABEL[x]).join(' ') || '—';
    items.push(el('button', { type: 'button', class: 'fb-btn fb-vis', title: t('visibility'), onclick: () => this.openDrawingDialog(d, 'visibility') }, el('span', { html: icon('layers', 20) }), el('span', {}, vis)));
    items.push(iconBtn('gear', t('settings'), () => this.openDrawingDialog(d), 'fb-btn'));
    items.push(el('div', { class: 'fb-sep' }));
    items.push(iconBtn(d.locked ? 'lock' : 'unlock', d.locked ? t('unlock') : t('lock'), () => c.mutate(id, (x) => (x.locked = !x.locked), false), 'fb-btn' + (d.locked ? ' on' : '')));
    items.push(
      iconBtn('clone', t('clone'), () => {
        const copy = c.insertCopy(d);
        if (copy) this.toast(t('clone'));
      }, 'fb-btn')
    );
    items.push(iconBtn('trash', t('delete'), () => c.deleteDrawing(id), 'fb-btn danger'));
    return items;
  }

  fbSwatch(color, opacity, title, onPick) {
    const inner = el('span', { class: 'sw-inner', style: { background: opacity == null ? color : rgba(color, opacity) } });
    const b = el('button', { type: 'button', class: 'fb-btn fb-swatch', title }, inner);
    b.onclick = () => {
      if (this.popoverAnchor === b) return this.closePopover();
      this.colorPopover(b, color, opacity, (c, a) => {
        color = c;
        opacity = a;
        inner.style.background = a == null ? c : rgba(c, a);
        onPick(c, a);
      });
    };
    return b;
  }

  // ---------- Dijalozi ----------
  openModal({ title, content, footer, onCancel, kind, clear }) {
    this.closeDialog();
    const head = el('div', { class: 'dlg-head' }, el('div', { class: 'dlg-title' }, title), iconBtn('close', t('close'), () => onCancel(), 'dlg-x'));
    const box = el('div', { class: 'dialog dlg-' + kind }, head, content, footer);
    const back = el('div', { class: 'modal-back' + (clear ? ' clear' : '') }, box);
    document.body.append(back);
    this.dialog = { el: back, cancel: onCancel, kind };
    this.makeDraggable(box, head);
    return box;
  }

  closeDialog() {
    this.closePopover();
    if (this.dialog) {
      this.dialog.el.remove();
      this.dialog = null;
    }
  }

  // Dijalog se može pomeriti (da se vidi element na chartu dok se podešava)
  makeDraggable(box, handle) {
    let sx = 0;
    let sy = 0;
    let ox = 0;
    let oy = 0;
    let drag = false;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || window.innerWidth <= 700) return;
      drag = true;
      sx = e.clientX;
      sy = e.clientY;
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(box.style.transform || '');
      ox = m ? +m[1] : 0;
      oy = m ? +m[2] : 0;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag) return;
      box.style.transform = `translate(${ox + e.clientX - sx}px, ${oy + e.clientY - sy}px)`;
    });
    const end = () => (drag = false);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  dialogTabs(d) {
    if (d.type === 'measure') return ['visibility'];
    if (d.type === 'text') return ['text', 'visibility'];
    return ['style', 'text', 'visibility'];
  }

  // Podešavanja jednog elementa: Stil / Tekst / Vidljivost. Promene se odmah vide; Otkaži ih vraća.
  openDrawingDialog(d, tab, isNew = false) {
    const c = this.chart;
    if (!c || !d || !c.findDrawing(d.id)) return;
    const store = this.app.store;
    const sym = c.symbol;
    const orig = clone(d);
    store.snapshot(sym);
    const tabs = this.dialogTabs(d);
    if (!tabs.includes(tab)) tab = tabs[0];
    const body = el('div', { class: 'dlg-body' });
    const tabBar = el('div', { class: 'dlg-tabs' });
    const live = () => {
      c.recount(false);
      c.redraw();
    };
    const show = (k) => {
      tab = k;
      tabBar.replaceChildren(...tabs.map((key) => el('button', { type: 'button', class: 'dlg-tab' + (key === k ? ' on' : ''), onclick: () => show(key) }, t('tab' + key[0].toUpperCase() + key.slice(1)))));
      this.closePopover();
      body.replaceChildren(k === 'style' ? this.styleTab(d, live) : k === 'text' ? this.textTab(d, live, ok) : this.visibilityTab(d, live));
      const ta = body.querySelector('textarea');
      if (ta && k === 'text' && window.innerWidth > 700) setTimeout(() => ta.focus(), 30);
    };
    const restore = () => {
      for (const k of Object.keys(d)) delete d[k];
      Object.assign(d, clone(orig));
    };
    const cancel = () => {
      this.closeDialog();
      restore();
      store.dropSnapshot(sym);
      if (isNew && d.type === 'text' && !d.text.value) store.revertLast(sym);
      else {
        c.recount(false);
        c.redraw();
      }
      this.syncUndo();
    };
    const ok = () => {
      this.closeDialog();
      if (isNew && d.type === 'text' && !d.text.value) {
        restore();
        store.dropSnapshot(sym);
        store.revertLast(sym);
        this.syncUndo();
        return;
      }
      if (JSON.stringify(d) === JSON.stringify(orig)) {
        store.dropSnapshot(sym);
        this.syncUndo();
        return;
      }
      store.rememberTool(d);
      c.recount(false);
      store.changed(sym);
      if (!d.visibility.includes(c.tf)) {
        c.setSelected(null);
        this.toast(t('notVisibleHere', { tf: c.tf }));
      }
    };
    const footer = el(
      'div',
      { class: 'dlg-foot' },
      el('button', { type: 'button', class: 'btn', onclick: cancel }, t('cancel')),
      el('button', { type: 'button', class: 'btn primary', onclick: ok }, t('ok'))
    );
    this.openModal({ title: t('tool_' + d.type), content: el('div', { class: 'dlg-content' }, tabBar, body), footer, onCancel: cancel, kind: 'drawing', clear: true });
    show(tab);
  }

  styleTab(d, live) {
    const st = d.style;
    const set = (fn) => {
      fn();
      live();
    };
    const rows = [];
    const widthSeg = () => seg([[1, '1'], [2, '2'], [3, '3'], [4, '4']], st.width || 1, (v) => set(() => (st.width = +v)));
    const styleSeg = () => seg([['solid', t('solid')], ['dashed', t('dashed')], ['dotted', t('dotted')]], st.lineStyle || 'solid', (v) => set(() => (st.lineStyle = v)));
    if (LINE_TYPES.has(d.type)) {
      rows.push(row(t('lineColor'), this.colorCtl(st.color, null, (col) => set(() => (st.color = col)))));
      rows.push(row(t('width'), widthSeg()));
      rows.push(row(t('lineStyle'), styleSeg()));
      if (d.type === 'trend') {
        rows.push(row('', check(t('extendLeft'), st.extendLeft, (v) => set(() => (st.extendLeft = v)))));
        rows.push(row('', check(t('extendRight'), st.extendRight, (v) => set(() => (st.extendRight = v)))));
      } else {
        rows.push(row('', check(t('axisLabel'), st.axisLabel !== false, (v) => set(() => (st.axisLabel = v)))));
      }
      if (d.type === 'hline' || d.type === 'hray') {
        const dec = (SYMBOLS[this.chart.symbol] || {}).decimals ?? 2;
        const inp = el('input', { type: 'number', class: 'input', step: 'any', inputmode: 'decimal' });
        inp.value = String(+d.points[0].p.toFixed(dec));
        inp.oninput = () => {
          const v = parseFloat(inp.value);
          if (v > 0) set(() => (d.points[0].p = v));
        };
        rows.push(row(t('price'), inp));
      }
    } else if (d.type === 'rect') {
      rows.push(row(t('border'), check('', st.border !== false, (v) => set(() => (st.border = v))), this.colorCtl(st.color, null, (col) => set(() => (st.color = col)))));
      rows.push(row(t('width'), widthSeg()));
      rows.push(row(t('lineStyle'), styleSeg()));
      rows.push(
        row(
          t('fill'),
          check('', !!st.fill, (v) => set(() => (st.fill = v))),
          this.colorCtl(st.fillColor || st.color, st.fillOpacity ?? 0.2, (col, a) => set(() => Object.assign(st, { fillColor: col, fillOpacity: a })))
        )
      );
    } else if (ARROWS.has(d.type)) {
      rows.push(row(t('color'), this.colorCtl(st.color, null, (col) => set(() => (st.color = col)))));
      rows.push(row(t('arrowSize'), seg([[12, t('small')], [16, t('medium')], [22, t('large')]], st.size || 16, (v) => set(() => (st.size = +v)))));
    }
    return el('div', { class: 'form' }, rows);
  }

  positionOptions(type) {
    const H = [['left', t('left')], ['center', t('center')], ['right', t('right')]];
    switch (type) {
      case 'vline':
        return { v: [['top', t('top')], ['middle', t('middle')], ['bottom', t('bottom')]], h: [['left', t('left')], ['center', t('onLine')], ['right', t('right')]] };
      case 'rect':
        return { v: [['above', t('above')], ['top', t('insideTop')], ['middle', t('middle')], ['bottom', t('insideBottom')], ['below', t('below')]], h: H };
      case 'hline':
      case 'hray':
      case 'trend':
        return { v: [['above', t('above')], ['middle', t('onLine')], ['below', t('below')]], h: H };
      default:
        return { v: [['above', t('above')], ['middle', t('middle')], ['below', t('below')]], h: H };
    }
  }

  textTab(d, live, ok) {
    const tx = d.text;
    const set = (fn) => {
      fn();
      live();
    };
    const rows = [];
    const ta = el('textarea', { class: 'input ta', rows: '3', placeholder: t('typeText') });
    ta.value = tx.value || '';
    ta.oninput = () => set(() => (tx.value = ta.value));
    ta.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        ok();
      }
    };
    const taRow = el('div', { class: 'row row-full' }, ta);
    if (ARROWS.has(d.type)) {
      const info = el('div', { class: 'hint' });
      const upd = () => {
        const auto = d.count.mode && d.count.mode !== 'off';
        taRow.classList.toggle('hidden', auto);
        suffixRow.classList.toggle('hidden', !auto);
        info.textContent = auto ? (d.count.value == null ? t('countNoPrev') : t('countNow', { v: d.count.value })) + ' ' + t('countHelp', { tf: d.tf }) : '';
      };
      const suffix = el('input', { type: 'text', class: 'input', maxlength: '12' });
      suffix.value = d.count.suffix || '';
      suffix.oninput = () => set(() => (d.count.suffix = suffix.value));
      const suffixRow = row(t('countSuffix'), suffix);
      rows.push(
        row(
          t('autoCount'),
          select([['off', t('countOff')], ['fromUp', t('countFromUp')], ['fromDown', t('countFromDown')]], d.count.mode || 'off', (v) => {
            set(() => (d.count.mode = v));
            upd();
          })
        )
      );
      rows.push(suffixRow, info);
      upd();
    }
    if (d.type !== 'measure') rows.push(taRow);
    rows.push(row(t('textColor'), this.colorCtl(tx.color || d.style.color, null, (col) => set(() => (tx.color = col)))));
    rows.push(
      row(
        t('fontSize'),
        select(FONT_SIZES.map((n) => [n, n + 'px']), tx.size || 13, (v) => set(() => (tx.size = +v))),
        chip('B', tx.bold, (v) => set(() => (tx.bold = v))),
        chip('I', tx.italic, (v) => set(() => (tx.italic = v)))
      )
    );
    rows.push(row(t('background'), check('', !!tx.bg, (v) => set(() => (tx.bg = v))), this.colorCtl(tx.bgColor || '#e0e3eb', tx.bgOpacity ?? 0.9, (col, a) => set(() => Object.assign(tx, { bgColor: col, bgOpacity: a, bg: true })))));
    const P = this.positionOptions(d.type);
    rows.push(el('div', { class: 'section-title' }, t('position')));
    rows.push(row(t('posVertical'), seg(P.v, tx.posV, (v) => set(() => (tx.posV = v)))));
    rows.push(row(t('posHorizontal'), seg(P.h, tx.posH, (v) => set(() => (tx.posH = v)))));
    if (d.type === 'vline') rows.push(row(t('orientation'), seg([['vertical', t('vertical')], ['horizontal', t('horizontal')]], tx.orientation || 'vertical', (v) => set(() => (tx.orientation = v)))));
    return el('div', { class: 'form' }, rows);
  }

  visibilityTab(d, live) {
    const boxes = TFS.map((tf) => {
      const cb = el('input', { type: 'checkbox', checked: d.visibility.includes(tf) });
      cb.onchange = apply;
      return { tf, cb, label: el('label', { class: 'chk tf-chk' }, cb, el('span', {}, tf)) };
    });
    function apply() {
      d.visibility = boxes.filter((b) => b.cb.checked).map((b) => b.tf);
      live();
    }
    const all = (on) => {
      boxes.forEach((b) => (b.cb.checked = on));
      apply();
    };
    return el(
      'div',
      { class: 'form' },
      el('div', { class: 'hint' }, t('visibilityHelp')),
      el('div', { class: 'tf-grid' }, boxes.map((b) => b.label)),
      el('div', { class: 'inline' }, el('button', { type: 'button', class: 'btn small', onclick: () => all(true) }, t('all')), el('button', { type: 'button', class: 'btn small', onclick: () => all(false) }, t('none'))),
      el('div', { class: 'hint' }, t('drawnOn', { tf: d.tf }))
    );
  }

  // ---------- Podešavanja aplikacije ----------
  openSettings(tab = this.settingsTab || 'appearance') {
    const body = el('div', { class: 'dlg-body' });
    const tabBar = el('div', { class: 'dlg-tabs' });
    const tabs = [
      ['appearance', t('appearance')],
      ['general', t('general')],
      ['data', t('data')],
      ['shortcuts', t('sc_tab')],
      ['account', t('account')],
    ];
    const show = (k) => {
      this.settingsTab = k;
      this.closePopover();
      tabBar.replaceChildren(...tabs.map(([key, label]) => el('button', { type: 'button', class: 'dlg-tab' + (key === k ? ' on' : ''), onclick: () => show(key) }, label)));
      const views = { appearance: () => this.settingsAppearance(show), general: () => this.settingsGeneral(), data: () => this.settingsData(), shortcuts: () => this.settingsShortcuts(), account: () => this.settingsAccount() };
      body.replaceChildren((views[k] || views.appearance)());
    };
    const close = () => this.closeDialog();
    const footer = el('div', { class: 'dlg-foot' }, el('button', { type: 'button', class: 'btn primary', onclick: close }, t('close')));
    this.openModal({ title: t('chartSettings'), content: el('div', { class: 'dlg-content' }, tabBar, body), footer, onCancel: close, kind: 'settings' });
    show(tab);
  }

  settingsAppearance(show) {
    const store = this.app.store;
    const s = store.settings;
    const set = (patch) => store.setSettings(patch);
    const presets = el(
      'div',
      { class: 'presets' },
      [
        ['bw', t('presetBW')],
        ['tv', t('presetTV')],
        ['dark', t('presetDark')],
      ].map(([k, label]) =>
        el(
          'button',
          {
            type: 'button',
            class: 'preset',
            onclick: () => {
              set(clone(PRESETS[k]));
              show('appearance');
            },
          },
          candlesPreview(PRESETS[k]),
          el('span', {}, label)
        )
      )
    );
    const c = s.candles;
    const cc = (key, label) => el('div', { class: 'cgrid-item' }, this.colorCtl(c[key], null, (col) => set({ candles: { [key]: col } })), el('span', {}, label));
    const rows = [
      row(t('presets'), presets),
      row(t('bgColor'), this.colorCtl(s.theme.bg, null, (col) => set({ theme: { bg: col } }))),
      row(t('grid'), check('', !!s.theme.grid, (v) => set({ theme: { grid: v } })), this.colorCtl(s.theme.gridColor, null, (col) => set({ theme: { gridColor: col } }))),
      row(t('scaleText'), this.colorCtl(s.theme.text, null, (col) => set({ theme: { text: col } }))),
      el('div', { class: 'section-title' }, t('candles')),
      el('div', { class: 'cgrid' }, cc('up', t('upBody')), cc('down', t('downBody')), cc('borderUp', t('upBorder')), cc('borderDown', t('downBorder')), cc('wickUp', t('upWick')), cc('wickDown', t('downWick'))),
      row(
        t('chartType'),
        seg(
          [
            ['candles', t('typeCandles')],
            ['bars', t('typeBars')],
            ['line', t('typeLine')],
          ],
          s.chartType || 'candles',
          (v) => {
            set({ chartType: v });
            show('appearance');
          }
        )
      ),
    ];
    if (s.chartType === 'line') rows.push(row(t('lineColor'), this.colorCtl(s.lineColor || '#2962ff', null, (col) => set({ lineColor: col }))));
    rows.push(row('', check(t('showVolume'), !!s.volume, (v) => set({ volume: v }))));
    return el('div', { class: 'form' }, rows);
  }

  settingsGeneral() {
    const store = this.app.store;
    const s = store.settings;
    const set = (patch) => store.setSettings(patch);
    return el(
      'div',
      { class: 'form' },
      row(
        t('language'),
        seg(
          [
            ['sr', 'Srpski'],
            ['en', 'English'],
          ],
          s.lang,
          (v) => set({ lang: v })
        )
      ),
      row(
        t('timezone'),
        select(
          [
            ['UTC', t('tzUTC')],
            ['Europe/Belgrade', t('tzBelgrade')],
            ['local', t('tzLocal')],
          ],
          s.tz,
          (v) => set({ tz: v })
        )
      ),
      row(
        t('newDrawings'),
        select(
          [
            ['current', t('newCurrent')],
            ['all', t('newAll')],
          ],
          s.newVisibility,
          (v) => set({ newVisibility: v })
        )
      ),
      row('', check(t('magnetSetting'), !!s.magnet, (v) => set({ magnet: v }))),
      row('', check(t('keepTool'), !!s.keepTool, (v) => set({ keepTool: v }))),
      el('div', { class: 'hint' }, t('shortcuts'))
    );
  }

  // Sve prečice na jednom mestu (Cmd/Ctrl + /)
  settingsShortcuts() {
    const groups = SHORTCUTS.map(([title, items]) =>
      el(
        'div',
        { class: 'sc-group' },
        el('div', { class: 'sc-group-title' }, t(title)),
        // „Poništi (Cmd/Ctrl+Z)“ → „Poništi“: tasteri su već prikazani desno
        items.map(([keys, label]) => el('div', { class: 'sc-row' }, el('span', { class: 'sc-label' }, t(label).replace(/\s*\(Cmd\/Ctrl[^)]*\)$/, '')), keysEl(keys)))
      )
    );
    return el('div', { class: 'sc-list' }, groups, el('div', { class: 'hint' }, t(IS_MAC ? 'sc_noteMac' : 'sc_note')));
  }

  // Alt+G: idi na datum. Vreme se upisuje samo na 1h/4h, u vremenskoj zoni charta.
  openGoTo() {
    const c = this.chart;
    if (!c || !c.ready || !c.bars.length) return;
    const intraday = INTRADAY.has(c.tf);
    const hover = c.hoverIdx != null ? c.bars[c.hoverIdx] : null;
    const p = dateParts((hover || c.bars[c.bars.length - 1]).time, c.tz());
    const dateIn = el('input', { type: 'date', class: 'input', value: `${p.y}-${pad2(p.m + 1)}-${pad2(p.d)}` });
    const timeIn = intraday ? el('input', { type: 'time', class: 'input', value: `${pad2(p.hh)}:${pad2(p.mi)}` }) : null;
    const close = () => this.closeDialog();
    const go = () => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIn.value || '');
      if (!m) {
        dateIn.focus();
        return;
      }
      const hm = timeIn ? /^(\d{2}):(\d{2})/.exec(timeIn.value || '') : null;
      const sec = c.zonedToUnix(+m[1], +m[2] - 1, +m[3], hm ? +hm[1] : 0, hm ? +hm[2] : 0);
      close();
      c.goToTime(sec);
    };
    for (const inp of [dateIn, timeIn]) {
      if (!inp) continue;
      inp.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        go();
      });
    }
    const form = el('div', { class: 'form' }, row(t('date'), dateIn), timeIn ? row(t('time'), timeIn) : null);
    const footer = el(
      'div',
      { class: 'dlg-foot' },
      el('button', { type: 'button', class: 'btn', onclick: close }, t('cancel')),
      el('button', { type: 'button', class: 'btn primary', onclick: go }, t('goTo'))
    );
    this.openModal({ title: t('goToDate'), content: el('div', { class: 'dlg-body' }, form), footer, onCancel: close, kind: 'goto' });
    setTimeout(() => dateIn.focus(), 0);
  }

  settingsData() {
    const store = this.app.store;
    const file = el('input', { type: 'file', accept: 'application/json,.json', class: 'hidden' });
    file.onchange = async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (f) this.importDrawings(await f.text());
    };
    const exportAll = () => {
      const data = { app: 'ciklus-chart', version: 1, exportedAt: new Date().toISOString(), drawings: store.drawings };
      downloadFile(`ciklus-chart-crtezi-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1));
    };
    const clearCache = async () => {
      await clearPriceCache();
      this.toast(t('cacheCleared'));
      if (this.chart) this.chart.load(this.chart.symbol, this.chart.tf);
    };
    const fredIn = el('input', { class: 'input', type: 'text', value: store.settings.fredKey || '', placeholder: t('fredKey'), autocomplete: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': t('fredKey') });
    const saveFred = async () => {
      const v = fredIn.value.trim().toLowerCase();
      if (v && !/^[0-9a-z]{32}$/.test(v)) {
        this.toast(t('fredKeyFormat'));
        fredIn.focus();
        return;
      }
      store.setSettings({ fredKey: v });
      await store.flush(); // server čita ključ iz naloga, pa mora prvo da stigne tamo
      this.toast(t(v ? 'fredKeySaved' : 'fredKeyRemoved'));
      if (this.chart && this.chart.symbol === 'SPX') this.chart.load('SPX', this.chart.tf);
    };
    return el(
      'div',
      { class: 'form' },
      el('div', { class: 'btn-col' }, el('button', { type: 'button', class: 'btn', onclick: exportAll }, t('exportDrawings')), el('button', { type: 'button', class: 'btn', onclick: () => file.click() }, t('importDrawings')), file, el('button', { type: 'button', class: 'btn', onclick: clearCache }, t('clearCache'))),
      el('div', { class: 'section-title' }, t('fredTitle')),
      el('div', { class: 'hint' }, t('fredHelp'), ' ', el('a', { href: 'https://fredaccount.stlouisfed.org/apikeys', target: '_blank', rel: 'noopener noreferrer' }, 'fredaccount.stlouisfed.org')),
      el('div', { class: 'input-row' }, fredIn, el('button', { type: 'button', class: 'btn', onclick: saveFred }, t('save'))),
      el('div', { class: 'section-title' }, t('sources')),
      el(
        'div',
        { class: 'hint' },
        SYMBOL_ORDER.map((id) => el('div', { class: 'src-row' }, el('b', {}, t('sym_' + id) + ': '), t('srcInfo_' + id)))
      )
    );
  }

  settingsAccount() {
    const { api, store } = this.app;
    const pass = (name, label, autocomplete) => el('input', { type: 'password', class: 'input', name, placeholder: label, 'aria-label': label, autocomplete, required: true, minlength: autocomplete === 'new-password' ? '8' : null });
    // Forma sa lozinkom: zaključava dugme dok traje i prikazuje grešku ispod
    const passForm = (fields, btnCls, btnText, action) => {
      const err = el('div', { class: 'login-err' });
      const btn = el('button', { type: 'submit', class: 'btn ' + btnCls }, btnText);
      const form = el(
        'form',
        {
          class: 'btn-col',
          onsubmit: async (e) => {
            e.preventDefault();
            btn.disabled = true;
            err.textContent = '';
            try {
              await action();
              form.reset();
            } catch (x) {
              if (x.status === 401) this.handleUnauthorized();
              err.textContent = this.authError(x);
            }
            btn.disabled = false;
          },
        },
        el('input', { type: 'text', name: 'username', autocomplete: 'username', value: api.username, class: 'hidden', tabindex: '-1', 'aria-hidden': 'true' }),
        fields,
        btn,
        err
      );
      return form;
    };
    const logout = async () => {
      await store.flush();
      if (store.dirty.size && !confirm(t('logoutUnsaved'))) return;
      await api.logout();
      store.close(true);
      location.reload();
    };
    const oldP = pass('current', t('currentPassword'), 'current-password');
    const newP = pass('new', t('newPassword'), 'new-password');
    const delP = pass('confirm', t('currentPassword'), 'current-password');
    return el(
      'div',
      { class: 'form' },
      el('div', {}, t('signedInAs') + ' ', el('b', {}, api.username)),
      el('div', { class: 'btn-col' }, el('button', { type: 'button', class: 'btn', onclick: logout }, t('logout'))),
      api.hasPassword && [
        el('div', { class: 'section-title' }, t('changePassword')),
        passForm([withReveal(oldP), withReveal(newP)], '', t('changePassword'), async () => {
          await api.changePassword(oldP.value, newP.value);
          this.toast(t('passwordChanged'));
        }),
      ],
      el('div', { class: 'section-title' }, t('deleteAccount')),
      el('div', { class: 'hint' }, t('deleteAccountHint')),
      passForm(api.hasPassword ? [withReveal(delP)] : [], 'danger', t('deleteAccount'), async () => {
        if (!confirm(t('deleteAccountConfirm', { name: api.username }))) return;
        await api.deleteAccount(delP.value);
        store.close(true);
        location.reload();
      })
    );
  }

  importDrawings(text) {
    const store = this.app.store;
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      this.toast(t('importFail'));
      return;
    }
    let map = null;
    if (Array.isArray(j)) map = { [this.chart.symbol]: j };
    else if (j && j.drawings && typeof j.drawings === 'object') map = j.drawings;
    else if (j && typeof j === 'object') map = j;
    let n = 0;
    let valid = 0;
    for (const [sym, list] of Object.entries(map || {})) {
      if (!SYMBOLS[sym] || !Array.isArray(list)) continue;
      const have = new Set(store.list(sym).map((d) => d.id));
      const ok = list.map((x) => (x && typeof x === 'object' ? normalizeDrawing(clone(x)) : null)).filter((d) => d && Array.isArray(d.points) && d.points.length);
      valid += ok.length;
      const add = ok.filter((d) => !have.has(d.id));
      if (!add.length) continue;
      store.replaceAll(sym, store.list(sym).concat(add));
      n += add.length;
    }
    this.toast(n ? t('importDone', { n }) : valid ? t('importNoNew') : t('importFail'));
  }

  // ---------- Lista elemenata ----------
  toggleObjectList() {
    if (this.objList) {
      this.objList.remove();
      this.objList = null;
    } else {
      this.objList = el('div', { class: 'obj-panel' });
      this.chartHost.append(this.objList);
      this.renderObjectList();
    }
    this.syncToolbar();
  }

  renderObjectList() {
    if (!this.objList) return;
    const c = this.chart;
    const list = c ? c.list().slice().reverse() : [];
    const head = el('div', { class: 'obj-head' }, el('span', {}, t('objectsTitle') + (c ? ' · ' + t('sym_' + c.symbol) : '')), iconBtn('close', t('close'), () => this.toggleObjectList(), 'small'));
    const rows = list.map((d) => {
      const here = d.visibility.includes(c.tf);
      const label = (displayText(d) || '').split('\n')[0].slice(0, 40) || t('tool_' + d.type);
      const vis = d.visibility.length === TFS.length ? t('allTf') : d.visibility.map((x) => TF_LABEL[x]).join(' ') || '—';
      const rowEl = el(
        'div',
        { class: 'obj-row' + (d.id === c.selectedId ? ' on' : '') + (here && !d.hidden ? '' : ' dim') },
        el('span', { class: 'obj-ico', html: icon(d.type, 20), style: { color: d.type === 'text' ? d.text.color || d.style.color : d.style.color } }),
        el('span', { class: 'obj-name' }, label),
        el('span', { class: 'obj-tf' }, vis),
        iconBtn(d.hidden ? 'eyeOff' : 'eye', d.hidden ? t('show') : t('hide'), (e) => {
          e.stopPropagation();
          c.mutate(d.id, (x) => (x.hidden = !x.hidden), false);
        }, 'small'),
        iconBtn(d.locked ? 'lock' : 'unlock', d.locked ? t('unlock') : t('lock'), (e) => {
          e.stopPropagation();
          c.mutate(d.id, (x) => (x.locked = !x.locked), false);
        }, 'small'),
        iconBtn('trash', t('delete'), (e) => {
          e.stopPropagation();
          c.deleteDrawing(d.id);
        }, 'small danger')
      );
      rowEl.onclick = () => {
        if (!here) {
          this.toast(t('notVisibleHere', { tf: c.tf }));
          return;
        }
        if (d.hidden) c.mutate(d.id, (x) => (x.hidden = false), false);
        c.setSelected(d.id);
        c.scrollToTime(d.points[0].t);
      };
      return rowEl;
    });
    this.objList.replaceChildren(head, el('div', { class: 'obj-rows' }, rows.length ? rows : el('div', { class: 'hint pad' }, t('noObjects'))));
  }

  // ---------- Obaveštenja ----------
  toast(msg, ms = 2600) {
    const n = el('div', { class: 'toast' }, msg);
    this.toastsEl.append(n);
    requestAnimationFrame(() => n.classList.add('show'));
    setTimeout(() => {
      n.classList.remove('show');
      setTimeout(() => n.remove(), 300);
    }, ms);
  }

  // ---------- Prijava i registracija ----------
  authError(err) {
    const known = { bad_login: 'badLogin', wrong_password: 'wrongPassword', username_taken: 'usernameTaken', bad_username: 'badUsername', too_many: 'tooMany', signups_closed: 'signupsClosed', auth_failed: 'authFailed' };
    return t(known[err.code] || 'serverDown');
  }

  showLogin(onSuccess, errorCode = '') {
    this.loginOpen = true;
    let mode = 'login';
    const name = el('input', { type: 'text', class: 'input', name: 'username', placeholder: t('username'), 'aria-label': t('username'), autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', minlength: '3', maxlength: '100', required: true, value: this.app.api.hasPassword ? this.app.api.username : '' });
    const pass = el('input', { type: 'password', class: 'input', name: 'password', placeholder: t('password'), 'aria-label': t('password'), required: true });
    const sub = el('p', {});
    const err = el('div', { class: 'login-err', role: 'alert' });
    const btn = el('button', { class: 'btn primary', type: 'submit' });
    const note = el('div', { class: 'hint' }, t('registerNote'));
    const swap = el('button', { class: 'link-btn', type: 'button', onclick: () => setMode(mode === 'login' ? 'register' : 'login') });
    const wrap = el('div', { class: 'login-screen' });
    // Dugmad „Nastavi sa Google-om / GitHub-om“: prikazuju se samo servisi koji su podešeni na serveru
    const ext = el('div', { class: 'ext-login hidden' }, el('div', { class: 'or-line' }, t('or')));
    const addProviders = (ids) => {
      const btns = ids.filter((id) => EXTERNAL[id]).map((id) =>
        el('button', { class: 'ext-btn', type: 'button', onclick: async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          err.textContent = '';
          try {
            await this.app.api.startExternal(id);
          } catch (x) {
            err.textContent = this.authError(x);
          }
          b.disabled = false;
        } }, el('span', { class: 'ext-icon', html: EXTERNAL[id] }), t('continue_' + id))
      );
      ext.append(...btns);
      ext.classList.toggle('hidden', !btns.length);
    };
    this.app.api.externalProviders().then(addProviders, () => {});
    const setMode = (m) => {
      mode = m;
      const reg = m === 'register';
      sub.textContent = t(reg ? 'registerSub' : 'loginSub');
      btn.textContent = t(reg ? 'registerBtn' : 'loginBtn');
      swap.textContent = t(reg ? 'toLogin' : 'toRegister');
      note.classList.toggle('hidden', !reg);
      pass.autocomplete = reg ? 'new-password' : 'current-password';
      pass.minLength = reg ? 8 : 0;
      pass.placeholder = t(reg ? 'passwordNew' : 'password');
      err.textContent = '';
    };
    const form = el(
      'form',
      {
        class: 'login-card',
        onsubmit: async (e) => {
          e.preventDefault();
          const username = name.value.trim();
          if (!NAME_RE.test(username.normalize('NFC'))) {
            err.textContent = t('badUsername');
            name.focus();
            return;
          }
          btn.disabled = swap.disabled = true;
          err.textContent = '';
          try {
            await this.app.api.signIn(mode, username, pass.value);
            wrap.remove();
            this.loginOpen = false;
            onSuccess();
            return;
          } catch (x) {
            err.textContent = this.authError(x);
          }
          btn.disabled = swap.disabled = false;
          pass.select();
        },
      },
      el('div', { class: 'login-logo', html: '<svg viewBox="0 0 28 28" width="40" height="40"><path d="M4 20l6-7 5 4 9-11" fill="none" stroke="#2962ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' }),
      el('h1', {}, t('loginTitle')),
      sub,
      name,
      withReveal(pass),
      btn,
      err,
      swap,
      ext,
      note,
      el('a', { class: 'privacy-link', href: '/privatnost', target: '_blank', rel: 'noopener' }, t('privacy'))
    );
    setMode('login');
    if (errorCode) err.textContent = this.authError({ code: errorCode });
    wrap.append(form);
    document.body.append(wrap);
    setTimeout(() => (name.value ? pass : name).focus(), 50);
  }
}
