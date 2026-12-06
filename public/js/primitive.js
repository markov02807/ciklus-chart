// Plugin za Lightweight Charts koji crta sve crteže i njihove oznake na osama (cena / datum).

import { layoutDrawing, drawDrawing, drawDrawingBackground } from './drawings.js';
import { contrastColor } from './util.js';

class AxisLabel {
  constructor(coord, text, bg) {
    this.c = coord;
    this.t = text;
    this.bg = bg;
    this.fg = contrastColor(bg);
  }
  coordinate() {
    return this.c;
  }
  text() {
    return this.t;
  }
  textColor() {
    return this.fg;
  }
  backColor() {
    return this.bg;
  }
  visible() {
    return true;
  }
  tickVisible() {
    return true;
  }
}

class Renderer {
  constructor(prim) {
    this.prim = prim;
  }
  draw(target) {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => this.prim.drawForeground(context, mediaSize));
  }
  drawBackground(target) {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => this.prim.drawBackgroundLayer(context, mediaSize));
  }
}

class PaneView {
  constructor(prim) {
    this._renderer = new Renderer(prim);
  }
  zOrder() {
    return 'normal';
  }
  renderer() {
    return this._renderer;
  }
}

export class DrawingsPrimitive {
  constructor(ctrl) {
    this.ctrl = ctrl;
    this._paneViews = [new PaneView(this)];
    this._priceViews = [];
    this._timeViews = [];
    this.layouts = new Map();
    this.order = [];
    this._requestUpdate = null;
  }

  attached({ requestUpdate }) {
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._requestUpdate = null;
  }
  requestUpdate() {
    if (this._requestUpdate) this._requestUpdate();
  }

  updateAllViews() {
    this.rebuildAxisViews();
  }
  paneViews() {
    return this._paneViews;
  }
  priceAxisViews() {
    return this._priceViews;
  }
  timeAxisViews() {
    return this._timeViews;
  }

  // Kursor: krstić dok je alat aktivan, "move" iznad crteža
  hitTest(x, y) {
    const c = this.ctrl;
    if (!c.ready) return null;
    if (c.app.ui.tool !== 'cursor') return { cursorStyle: 'crosshair', externalId: 'tool', zOrder: 'top' };
    const hit = c.interaction.hitTest(x, y, false);
    if (!hit) return null;
    const d = c.findDrawing(hit.id);
    const cursor = hit.weak ? 'pointer' : d && d.locked ? 'pointer' : 'move';
    return { cursorStyle: cursor, externalId: hit.id, zOrder: 'top' };
  }

  drawBackgroundLayer(ctx, size) {
    const c = this.ctrl;
    if (!c.ready) return;
    const G = c.geometry(size);
    for (const d of c.visibleDrawings()) drawDrawingBackground(ctx, d, G);
  }

  drawForeground(ctx, size) {
    const c = this.ctrl;
    this.layouts.clear();
    this.order = [];
    if (!c.ready) return;
    const G = c.geometry(size);
    const selectedId = c.selectedId;
    const handleBg = c.app.store.settings.theme.bg;
    let selected = null;
    for (const d of c.visibleDrawings()) {
      const L = layoutDrawing(ctx, d, G);
      if (!L) continue;
      this.layouts.set(d.id, L);
      this.order.push(d);
      if (d.id === selectedId) {
        selected = { d, L };
        continue;
      }
      drawDrawing(ctx, d, L, false, handleBg);
    }
    if (selected) drawDrawing(ctx, selected.d, selected.L, true, handleBg);
  }

  rebuildAxisViews() {
    const c = this.ctrl;
    const pv = [];
    const tv = [];
    if (c.ready) {
      // Poslednja cena (i odbrojavanje do zatvaranja sveće za kripto) u boji sveće
      const lp = c.lastPriceInfo();
      if (lp) {
        pv.push(new AxisLabel(lp.y, lp.text, lp.color));
        if (lp.countdown) pv.push(new AxisLabel(lp.y + 17, lp.countdown, lp.color));
      }
      // Oznake samo za ono što je na ekranu (inače bi se zalepile za ivicu ose)
      const size = c.paneSize();
      const inY = (y) => y != null && y >= 0 && y <= size.height;
      const inX = (x) => x != null && x >= 0 && x <= size.width;
      for (const d of c.visibleDrawings()) {
        if ((d.type === 'hline' || d.type === 'hray') && d.style.axisLabel !== false) {
          const y = c.yOf(d.points[0].p);
          if (inY(y) && (d.type === 'hline' || !(c.xOf(d.points[0].t) > size.width))) pv.push(new AxisLabel(y, c.fmtPrice(d.points[0].p), d.style.color));
        } else if (d.type === 'vline' && d.style.axisLabel !== false) {
          const x = c.xOf(d.points[0].t);
          if (inX(x)) tv.push(new AxisLabel(x, c.fmtTimeLabel(d.points[0].t), d.style.color));
        }
      }
      const sel = c.selectedDrawing();
      if (sel && sel.visibility.includes(c.tf) && !['hline', 'hray', 'vline'].includes(sel.type)) {
        for (const p of sel.points) {
          const y = c.yOf(p.p);
          const x = c.xOf(p.t);
          if (inY(y)) pv.push(new AxisLabel(y, c.fmtPrice(p.p), '#2962ff'));
          if (inX(x)) tv.push(new AxisLabel(x, c.fmtTimeLabel(p.t), '#2962ff'));
        }
      }
    }
    this._priceViews = pv;
    this._timeViews = tv;
  }
}
