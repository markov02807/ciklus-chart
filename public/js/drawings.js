// Tipovi crteža: podrazumevane vrednosti, raspored (layout), crtanje na canvas-u i pogađanje mišem/prstom.

import { FONT, rgba, uid, merge, clamp } from './util.js';
import { TFS } from './data.js';
import { t } from './i18n.js';

export const TOOL_TYPES = ['trend', 'hline', 'hray', 'vline', 'rect', 'arrowUp', 'arrowDown', 'text', 'measure'];
export const TWO_POINT = new Set(['trend', 'rect', 'measure']);
export const LINE_TYPES = new Set(['trend', 'hline', 'hray', 'vline']);
export const ARROWS = new Set(['arrowUp', 'arrowDown']);

export const TEXT_BASE = {
  value: '',
  color: null, // null = boja elementa
  size: 13,
  bold: false,
  italic: false,
  bg: false,
  bgColor: '#e0e3eb',
  bgOpacity: 0.9,
  posH: 'center',
  posV: 'above',
  orientation: 'vertical',
};

export const TYPE_DEFAULTS = {
  trend: { style: { color: '#2962ff', width: 2, lineStyle: 'solid', extendLeft: false, extendRight: false }, text: { posH: 'center', posV: 'above' } },
  hline: { style: { color: '#2962ff', width: 1, lineStyle: 'solid', axisLabel: true }, text: { posH: 'right', posV: 'above' } },
  hray: { style: { color: '#e91e63', width: 1, lineStyle: 'solid', axisLabel: true }, text: { posH: 'right', posV: 'above' } },
  vline: { style: { color: '#131722', width: 1, lineStyle: 'dashed', axisLabel: true }, text: { posH: 'center', posV: 'middle', orientation: 'vertical' } },
  rect: {
    style: { color: '#9c27b0', width: 1, lineStyle: 'solid', border: true, fill: true, fillColor: '#9c27b0', fillOpacity: 0.2 },
    text: { posH: 'center', posV: 'top', bold: true, italic: true },
  },
  arrowUp: { style: { color: '#1b5e20', size: 16 }, text: { posH: 'center', posV: 'below', size: 13 }, count: { mode: 'fromUp', suffix: '', value: null } },
  arrowDown: { style: { color: '#b22833', size: 16 }, text: { posH: 'center', posV: 'above', size: 13 }, count: { mode: 'fromUp', suffix: '', value: null } },
  text: { style: { color: '#131722' }, text: { color: '#131722', size: 14, bold: true, bg: true, bgColor: '#d1d4dc', bgOpacity: 0.9, posH: 'right', posV: 'middle' } },
  measure: { style: { color: '#2962ff' }, text: {} },
};

const STYLE_TEXT_KEYS = ['color', 'size', 'bold', 'italic', 'bg', 'bgColor', 'bgOpacity', 'posH', 'posV', 'orientation'];

export function createDrawing(type, pt, tf, toolDefaults, allTimeframes) {
  const base = TYPE_DEFAULTS[type];
  const pref = (toolDefaults && toolDefaults[type]) || {};
  const d = {
    id: uid(),
    type,
    points: TWO_POINT.has(type) ? [{ ...pt }, { ...pt }] : [{ ...pt }],
    style: merge(base.style, pref.style),
    text: merge(merge(TEXT_BASE, base.text), pref.text),
    visibility: allTimeframes ? [...TFS] : [tf],
    tf,
    locked: false,
    hidden: false,
    createdAt: Date.now(),
  };
  d.text.value = '';
  if (base.count) d.count = merge(base.count, pref.count ? { mode: pref.count.mode, suffix: pref.count.suffix } : null);
  if (d.count) d.count.value = null;
  return d;
}

// Šta pamtimo kao "poslednji korišćen stil" za alat (bez sadržaja teksta i vidljivosti)
export function toolDefaultsFrom(d) {
  const text = {};
  for (const k of STYLE_TEXT_KEYS) text[k] = d.text[k];
  const out = { style: { ...d.style }, text };
  if (d.count) out.count = { mode: d.count.mode, suffix: d.count.suffix };
  return out;
}

const LINE_STYLES = new Set(['solid', 'dashed', 'dotted']);

export function normalizeDrawing(d) {
  const base = d && Object.hasOwn(TYPE_DEFAULTS, d.type) ? TYPE_DEFAULTS[d.type] : null;
  if (!base) return null;
  d.style = merge(base.style, d.style);
  // Crteži stižu i iz tuđih JSON fajlova, a ova dva polja idu u SVG prikaz na traci: dozvoljene su samo prave vrednosti
  if ('width' in d.style) d.style.width = Math.min(20, Math.max(1, Number(d.style.width) || 1));
  if ('lineStyle' in d.style && !LINE_STYLES.has(d.style.lineStyle)) d.style.lineStyle = 'solid';
  d.text = merge(merge(TEXT_BASE, base.text), d.text);
  if (!Array.isArray(d.visibility)) d.visibility = [...TFS];
  if (base.count) d.count = merge(base.count, d.count);
  if (!d.id) d.id = uid();
  return d;
}

export function displayText(d) {
  if (ARROWS.has(d.type) && d.count && d.count.mode && d.count.mode !== 'off') {
    const v = d.count.value;
    return (v == null ? '' : String(v)) + (d.count.suffix || '');
  }
  return d.text.value || '';
}

// ---------- Tekst ----------
const mCache = new Map();
function measure(ctx, txt, ts) {
  const size = ts.size || 13;
  const font = `${ts.italic ? 'italic ' : ''}${ts.bold ? '700 ' : '400 '}${size}px ${FONT}`;
  const key = font + '|' + (ts.bg ? 1 : 0) + '|' + txt;
  let m = mCache.get(key);
  if (m) return m;
  ctx.save();
  ctx.font = font;
  const lines = String(txt).split('\n');
  let w = 0;
  for (const ln of lines) w = Math.max(w, ctx.measureText(ln).width);
  ctx.restore();
  const lh = Math.round(size * 1.3);
  const pad = ts.bg ? Math.max(3, Math.round(size * 0.4)) : 1;
  m = { lines, font, lh, pad, boxW: Math.ceil(w + pad * 2), boxH: lines.length * lh + pad * 2 };
  if (mCache.size > 3000) mCache.clear();
  mCache.set(key, m);
  return m;
}

// hA/vA = koja ivica kutije je na sidru (left/center/right, top/middle/bottom)
function placeBox(m, ax, ay, hA, vA) {
  const x = hA === 'left' ? ax : hA === 'right' ? ax - m.boxW : ax - m.boxW / 2;
  const y = vA === 'top' ? ay : vA === 'bottom' ? ay - m.boxH : ay - m.boxH / 2;
  return { x, y, w: m.boxW, h: m.boxH };
}

function textLayout(ctx, d, txt, box, align, extra) {
  return { m: measure(ctx, txt, d.text), txt, box, align, ...extra };
}

function inTextBox(T, x, y, pad = 2) {
  if (!T) return false;
  const b = T.box;
  let px = x;
  let py = y;
  if (b.rot) {
    const dx = x - b.ox;
    const dy = y - b.oy;
    const c = Math.cos(-b.rot);
    const s = Math.sin(-b.rot);
    px = dx * c - dy * s;
    py = dx * s + dy * c;
  }
  return px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad;
}

function drawText(ctx, d, L) {
  const T = L.text;
  if (!T) return;
  const ts = T.ts || d.text;
  const color = T.color || (T.placeholder ? '#9598a1' : ts.color || d.style.color || '#131722');
  const b = T.box;
  ctx.save();
  if (b.rot) {
    ctx.translate(b.ox, b.oy);
    ctx.rotate(b.rot);
  }
  if (ts.bg) {
    ctx.fillStyle = rgba(ts.bgColor || '#ffffff', ts.bgOpacity ?? 1);
    roundRect(ctx, b.x, b.y, b.w, b.h, 3);
    ctx.fill();
  }
  ctx.font = T.m.font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = T.align;
  const tx = T.align === 'left' ? b.x + T.m.pad : T.align === 'right' ? b.x + b.w - T.m.pad : b.x + b.w / 2;
  T.m.lines.forEach((ln, i) => ctx.fillText(ln, tx, b.y + T.m.pad + T.m.lh * (i + 0.5) + 0.5));
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function setLine(ctx, style) {
  const w = style.width || 1;
  ctx.lineWidth = w;
  ctx.strokeStyle = style.color;
  ctx.lineCap = 'butt';
  ctx.setLineDash(style.lineStyle === 'dashed' ? [w * 5, w * 4] : style.lineStyle === 'dotted' ? [w, w * 2.5] : []);
}

const crisp = (v, w) => (Math.round(w) % 2 ? Math.round(v) + 0.5 : Math.round(v));

// Da li tekst stoji preko same linije (tada se linija prekida iza teksta)
function textOnLine(d) {
  if (d.type === 'vline') return d.text.posH === 'center';
  if (d.type === 'hline' || d.type === 'hray' || d.type === 'trend') return d.text.posV === 'middle';
  return false;
}

// Isključuje pravougaonik teksta (i rotiran) iz oblasti crtanja linije
function clipOutText(ctx, T, pad = 4) {
  const b = T.box;
  const pts = [
    [b.x - pad, b.y - pad],
    [b.x + b.w + pad, b.y - pad],
    [b.x + b.w + pad, b.y + b.h + pad],
    [b.x - pad, b.y + b.h + pad],
  ].map(([x, y]) => (b.rot ? [b.ox + x * Math.cos(b.rot) - y * Math.sin(b.rot), b.oy + x * Math.sin(b.rot) + y * Math.cos(b.rot)] : [x, y]));
  ctx.beginPath();
  ctx.rect(-1e5, -1e5, 2e5, 2e5);
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.clip('evenodd');
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let k = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  k = clamp(k, 0, 1);
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

// ---------- Raspored po tipu ----------
// G: { w, h, x(t), y(p), timeMap, fmt(p), tf }
export function layoutDrawing(ctx, d, G) {
  switch (d.type) {
    case 'hline':
      return layoutHorizontal(ctx, d, G, false);
    case 'hray':
      return layoutHorizontal(ctx, d, G, true);
    case 'vline':
      return layoutVertical(ctx, d, G);
    case 'trend':
      return layoutTrend(ctx, d, G);
    case 'rect':
      return layoutRect(ctx, d, G);
    case 'arrowUp':
      return layoutArrow(ctx, d, G, true);
    case 'arrowDown':
      return layoutArrow(ctx, d, G, false);
    case 'text':
      return layoutText(ctx, d, G);
    case 'measure':
      return layoutMeasure(ctx, d, G);
    default:
      return null;
  }
}

function layoutHorizontal(ctx, d, G, ray) {
  const p = d.points[0];
  const y = G.y(p.p);
  if (y == null) return null;
  let x1 = 0;
  if (ray) {
    x1 = G.x(p.t);
    if (x1 == null) return null;
  }
  const L = { y, x1, x2: G.w, handles: [{ x: ray ? x1 : G.w / 2, y, id: 0 }] };
  const txt = displayText(d);
  if (txt) {
    const m = measure(ctx, txt, d.text);
    const s0 = Math.max(x1, 0);
    const posH = d.text.posH;
    const hA = posH === 'left' ? 'left' : posH === 'right' ? 'right' : 'center';
    const ax = posH === 'left' ? s0 + 6 : posH === 'right' ? G.w - 6 : (s0 + G.w) / 2;
    const lw = d.style.width || 1;
    const [ay, vA] = d.text.posV === 'below' ? [y + lw / 2 + 3, 'top'] : d.text.posV === 'middle' ? [y, 'middle'] : [y - lw / 2 - 3, 'bottom'];
    L.text = { m, txt, box: placeBox(m, ax, ay, hA, vA), align: hA };
  }
  return L;
}

function layoutVertical(ctx, d, G) {
  const x = G.x(d.points[0].t);
  if (x == null) return null;
  const L = { x, handles: [{ x, y: G.h / 2, id: 0 }] };
  const txt = displayText(d);
  if (txt) {
    const m = measure(ctx, txt, d.text);
    const ts = d.text;
    const lw = d.style.width || 1;
    if (ts.orientation !== 'horizontal') {
      // Tekst uspravno (čita se odozdo nagore), rotiran oko tačke (x, ay)
      const ay = ts.posV === 'top' ? 6 : ts.posV === 'bottom' ? G.h - 6 : G.h / 2;
      const hA = ts.posV === 'top' ? 'right' : ts.posV === 'bottom' ? 'left' : 'center';
      const [ly, vA] = ts.posH === 'left' ? [-(lw / 2 + 3), 'bottom'] : ts.posH === 'right' ? [lw / 2 + 3, 'top'] : [0, 'middle'];
      const box = placeBox(m, 0, ly, hA, vA);
      L.text = { m, txt, box: { ...box, rot: -Math.PI / 2, ox: x, oy: ay }, align: 'center' };
    } else {
      const [ay, vA] = ts.posV === 'top' ? [6, 'top'] : ts.posV === 'bottom' ? [G.h - 6, 'bottom'] : [G.h / 2, 'middle'];
      const [ax, hA] = ts.posH === 'left' ? [x - lw / 2 - 4, 'right'] : ts.posH === 'right' ? [x + lw / 2 + 4, 'left'] : [x, 'center'];
      L.text = { m, txt, box: placeBox(m, ax, ay, hA, vA), align: hA === 'center' ? 'center' : hA === 'right' ? 'right' : 'left' };
    }
  }
  return L;
}

function layoutTrend(ctx, d, G) {
  const [a, b] = d.points;
  const x1 = G.x(a.t);
  const y1 = G.y(a.p);
  const x2 = G.x(b.t);
  const y2 = G.y(b.p);
  if (x1 == null || y1 == null || x2 == null || y2 == null) return null;
  const P = x1 <= x2 ? [x1, y1] : [x2, y2];
  const Q = x1 <= x2 ? [x2, y2] : [x1, y1];
  const ux = Q[0] - P[0];
  const uy = Q[1] - P[1];
  const len = Math.hypot(ux, uy) || 1;
  const K = 20000 / len;
  const A = d.style.extendLeft ? [P[0] - ux * K, P[1] - uy * K] : P;
  const B = d.style.extendRight ? [Q[0] + ux * K, Q[1] + uy * K] : Q;
  const L = { x1, y1, x2, y2, A, B, handles: [{ x: x1, y: y1, id: 0 }, { x: x2, y: y2, id: 1 }] };
  const txt = displayText(d);
  if (txt) {
    const m = measure(ctx, txt, d.text);
    const ang = len > 1 ? Math.atan2(uy, ux) : 0;
    const posH = d.text.posH;
    const anchor = posH === 'left' ? P : posH === 'right' ? Q : [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
    const [lx, hA] = posH === 'left' ? [4, 'left'] : posH === 'right' ? [-4, 'right'] : [0, 'center'];
    const lw = d.style.width || 1;
    const [ly, vA] = d.text.posV === 'below' ? [lw / 2 + 3, 'top'] : d.text.posV === 'middle' ? [0, 'middle'] : [-(lw / 2 + 3), 'bottom'];
    const box = placeBox(m, lx, ly, hA, vA);
    L.text = { m, txt, box: { ...box, rot: ang, ox: anchor[0], oy: anchor[1] }, align: hA };
  }
  return L;
}

function layoutRect(ctx, d, G) {
  const [a, b] = d.points;
  const x1 = G.x(a.t);
  const x2 = G.x(b.t);
  const y1 = G.y(a.p);
  const y2 = G.y(b.p);
  if (x1 == null || x2 == null || y1 == null || y2 == null) return null;
  const l = Math.min(x1, x2);
  const r = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bot = Math.max(y1, y2);
  const L = {
    l,
    r,
    t: top,
    b: bot,
    handles: [
      { x: x1, y: y1, id: 'p0' },
      { x: x2, y: y2, id: 'p1' },
      { x: x1, y: y2, id: 'c01' },
      { x: x2, y: y1, id: 'c10' },
    ],
  };
  const txt = displayText(d);
  if (txt) {
    const m = measure(ctx, txt, d.text);
    const pv = d.text.posV;
    const [ay, vA] =
      pv === 'above' ? [top - 3, 'bottom'] : pv === 'top' ? [top + 4, 'top'] : pv === 'bottom' ? [bot - 4, 'bottom'] : pv === 'below' ? [bot + 3, 'top'] : [(top + bot) / 2, 'middle'];
    const inside = pv === 'top' || pv === 'bottom' || pv === 'middle';
    const ph = d.text.posH;
    const [ax, hA] = ph === 'left' ? [l + (inside ? 4 : 0), 'left'] : ph === 'right' ? [r - (inside ? 4 : 0), 'right'] : [(l + r) / 2, 'center'];
    L.text = { m, txt, box: placeBox(m, ax, ay, hA, vA), align: hA };
  }
  return L;
}

function layoutArrow(ctx, d, G, up) {
  const x = G.x(d.points[0].t);
  const y = G.y(d.points[0].p);
  if (x == null || y == null) return null;
  const S = d.style.size || 16;
  const H = Math.round(S * 1.3);
  const gap = 3;
  const tip = up ? y + gap : y - gap;
  const tail = up ? tip + H : tip - H;
  const L = { x, y, S, H, tip, tail, up, handles: [{ x, y, id: 0 }] };
  const txt = displayText(d);
  if (txt) {
    const m = measure(ctx, txt, d.text);
    const top = Math.min(tip, tail);
    const bot = Math.max(tip, tail);
    const pv = d.text.posV;
    const [ay, vA] = pv === 'above' ? [top - 2, 'bottom'] : pv === 'below' ? [bot + 2, 'top'] : [(top + bot) / 2, 'middle'];
    const ph = d.text.posH;
    const [ax, hA] = ph === 'left' ? [x - S / 2 - 3, 'right'] : ph === 'right' ? [x + S / 2 + 3, 'left'] : [x, 'center'];
    L.text = { m, txt, box: placeBox(m, ax, ay, hA, vA), align: 'center' };
  }
  return L;
}

function layoutText(ctx, d, G) {
  const x = G.x(d.points[0].t);
  const y = G.y(d.points[0].p);
  if (x == null || y == null) return null;
  const placeholder = !d.text.value;
  const txt = placeholder ? t('textPlaceholder') : d.text.value;
  const m = measure(ctx, txt, d.text);
  const ph = d.text.posH;
  const pv = d.text.posV;
  const hA = ph === 'right' ? 'left' : ph === 'left' ? 'right' : 'center';
  const vA = pv === 'below' ? 'top' : pv === 'above' ? 'bottom' : 'middle';
  return { x, y, handles: [{ x, y, id: 0 }], text: { m, txt, box: placeBox(m, x, y, hA, vA), align: hA, placeholder } };
}

function spanText(sec) {
  const days = sec / 86400;
  if (Math.abs(days) >= 1) {
    const whole = Math.trunc(days);
    const hrs = Math.round((Math.abs(days) - Math.abs(whole)) * 24);
    return hrs && Math.abs(days) < 10 ? `${whole}${t('daysShort')} ${hrs}${t('hoursShort')}` : `${Math.round(days)}${t('daysShort')}`;
  }
  return `${Math.round(sec / 3600)}${t('hoursShort')}`;
}

function layoutMeasure(ctx, d, G) {
  const [a, b] = d.points;
  const x1 = G.x(a.t);
  const y1 = G.y(a.p);
  const x2 = G.x(b.t);
  const y2 = G.y(b.p);
  if (x1 == null || y1 == null || x2 == null || y2 == null) return null;
  const up = b.p >= a.p;
  const color = up ? '#2962ff' : '#f23645';
  const l = Math.min(x1, x2);
  const r = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bot = Math.max(y1, y2);
  const dp = b.p - a.p;
  const pct = a.p ? (dp / a.p) * 100 : 0;
  const la = G.timeMap ? G.timeMap.timeToLogical(a.t) : null;
  const lb = G.timeMap ? G.timeMap.timeToLogical(b.t) : null;
  const bars = la != null && lb != null ? Math.round(lb - la) : 0;
  const sign = (v) => (v >= 0 ? '+' : '−');
  const txt = `${sign(dp)}${G.fmt(Math.abs(dp))} (${sign(pct)}${Math.abs(pct).toFixed(2)}%)\n${bars} ${t('barsShort')}, ${spanText(b.t - a.t)}`;
  const ts = { size: 12, bold: false, italic: false, bg: true, bgColor: color, bgOpacity: 0.92 };
  const m = measure(ctx, txt, ts);
  const box = placeBox(m, (l + r) / 2, up ? top - 6 : bot + 6, 'center', up ? 'bottom' : 'top');
  return {
    l,
    r,
    t: top,
    b: bot,
    x1,
    y1,
    x2,
    y2,
    up,
    color,
    handles: [{ x: x1, y: y1, id: 'p0' }, { x: x2, y: y2, id: 'p1' }],
    text: { m, txt, box, align: 'center', color: '#ffffff', ts },
  };
}

// ---------- Crtanje ----------
export function drawDrawingBackground(ctx, d, G) {
  if (d.type === 'rect' && d.style.fill && d.style.fillOpacity > 0) {
    const [a, b] = d.points;
    const x1 = G.x(a.t);
    const x2 = G.x(b.t);
    const y1 = G.y(a.p);
    const y2 = G.y(b.p);
    if (x1 == null || x2 == null || y1 == null || y2 == null) return;
    ctx.fillStyle = rgba(d.style.fillColor || d.style.color, d.style.fillOpacity);
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (d.type === 'measure') {
    const [a, b] = d.points;
    const x1 = G.x(a.t);
    const x2 = G.x(b.t);
    const y1 = G.y(a.p);
    const y2 = G.y(b.p);
    if (x1 == null || x2 == null || y1 == null || y2 == null) return;
    ctx.fillStyle = rgba(b.p >= a.p ? '#2962ff' : '#f23645', 0.12);
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  }
}

export function drawDrawing(ctx, d, L, selected, handleBg) {
  ctx.save();
  switch (d.type) {
    case 'hline':
    case 'hray': {
      ctx.save();
      if (L.text && textOnLine(d)) clipOutText(ctx, L.text);
      setLine(ctx, d.style);
      const yy = crisp(L.y, d.style.width || 1);
      ctx.beginPath();
      ctx.moveTo(Math.max(L.x1, -10), yy);
      ctx.lineTo(L.x2, yy);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'vline': {
      ctx.save();
      if (L.text && textOnLine(d)) clipOutText(ctx, L.text);
      setLine(ctx, d.style);
      const xx = crisp(L.x, d.style.width || 1);
      ctx.beginPath();
      ctx.moveTo(xx, -5);
      ctx.lineTo(xx, 100000);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'trend': {
      ctx.save();
      if (L.text && textOnLine(d)) clipOutText(ctx, L.text);
      setLine(ctx, d.style);
      ctx.beginPath();
      ctx.moveTo(L.A[0], L.A[1]);
      ctx.lineTo(L.B[0], L.B[1]);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'rect': {
      if (d.style.border !== false && (d.style.width || 0) > 0) {
        setLine(ctx, d.style);
        const w = d.style.width || 1;
        ctx.strokeRect(crisp(L.l, w), crisp(L.t, w), Math.round(L.r - L.l), Math.round(L.b - L.t));
      }
      break;
    }
    case 'arrowUp':
    case 'arrowDown': {
      const { x, S, H, tip, up } = L;
      const dir = up ? 1 : -1;
      const headH = S * 0.6;
      const shaft = S * 0.42;
      ctx.beginPath();
      ctx.moveTo(x, tip);
      ctx.lineTo(x + S / 2, tip + dir * headH);
      ctx.lineTo(x + shaft / 2, tip + dir * headH);
      ctx.lineTo(x + shaft / 2, tip + dir * H);
      ctx.lineTo(x - shaft / 2, tip + dir * H);
      ctx.lineTo(x - shaft / 2, tip + dir * headH);
      ctx.lineTo(x - S / 2, tip + dir * headH);
      ctx.closePath();
      ctx.fillStyle = d.style.color;
      ctx.fill();
      break;
    }
    case 'measure': {
      ctx.strokeStyle = L.color;
      ctx.fillStyle = L.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      const mx = (L.x1 + L.x2) / 2;
      const my = (L.y1 + L.y2) / 2;
      ctx.beginPath();
      ctx.moveTo(mx, L.y1);
      ctx.lineTo(mx, L.y2);
      ctx.moveTo(L.x1, my);
      ctx.lineTo(L.x2, my);
      ctx.stroke();
      arrowHead(ctx, mx, L.y2, 0, Math.sign(L.y2 - L.y1) || 1);
      arrowHead(ctx, L.x2, my, Math.sign(L.x2 - L.x1) || 1, 0);
      break;
    }
    default:
      break;
  }
  drawText(ctx, d, L);
  if (selected) drawHandles(ctx, L, d.type === 'measure' ? L.color : '#2962ff', handleBg);
  ctx.restore();
}

function arrowHead(ctx, x, y, dx, dy) {
  const s = 5;
  ctx.beginPath();
  if (dy) {
    ctx.moveTo(x, y);
    ctx.lineTo(x - s, y - dy * s * 1.4);
    ctx.lineTo(x + s, y - dy * s * 1.4);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * s * 1.4, y - s);
    ctx.lineTo(x - dx * s * 1.4, y + s);
  }
  ctx.closePath();
  ctx.fill();
}

function drawHandles(ctx, L, color, bg) {
  ctx.setLineDash([]);
  for (const h of L.handles) {
    ctx.beginPath();
    ctx.arc(h.x, h.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = bg || '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

// ---------- Pogađanje (hit test) ----------
// Vraća null, 'strong' (ivica/linija/tekst) ili 'weak' (unutrašnjost ispunjenog pravougaonika/merača)
export function hitDrawing(d, L, x, y, tol) {
  if (!L) return null;
  if (inTextBox(L.text, x, y, 2)) return 'strong';
  switch (d.type) {
    case 'hline':
      return Math.abs(y - L.y) <= tol ? 'strong' : null;
    case 'hray':
      return x >= L.x1 - tol && Math.abs(y - L.y) <= tol ? 'strong' : null;
    case 'vline':
      return Math.abs(x - L.x) <= tol ? 'strong' : null;
    case 'trend':
      return distToSeg(x, y, L.A[0], L.A[1], L.B[0], L.B[1]) <= tol ? 'strong' : null;
    case 'rect': {
      const nearBox = x >= L.l - tol && x <= L.r + tol && y >= L.t - tol && y <= L.b + tol;
      if (!nearBox) return null;
      const onEdge = Math.abs(x - L.l) <= tol || Math.abs(x - L.r) <= tol || Math.abs(y - L.t) <= tol || Math.abs(y - L.b) <= tol;
      if (onEdge && (d.style.border !== false || d.style.fill)) return 'strong';
      const inside = x >= L.l && x <= L.r && y >= L.t && y <= L.b;
      return inside && d.style.fill && d.style.fillOpacity > 0.01 ? 'weak' : null;
    }
    case 'arrowUp':
    case 'arrowDown': {
      const top = Math.min(L.tip, L.tail);
      const bot = Math.max(L.tip, L.tail);
      const pad = Math.max(3, tol - 3);
      return x >= L.x - L.S / 2 - pad && x <= L.x + L.S / 2 + pad && y >= top - pad && y <= bot + pad ? 'strong' : null;
    }
    case 'text':
      return null;
    case 'measure':
      return x >= L.l && x <= L.r && y >= L.t && y <= L.b ? 'weak' : null;
    default:
      return null;
  }
}
