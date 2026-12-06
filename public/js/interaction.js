// Miš i prst: postavljanje novih elemenata, selekcija, pomeranje i menjanje tačaka, pomeranje charta mišem.
// Dok korisnik radi sa crtežom, chart ne dobija događaje (nema pomeranja charta ispod prsta).
//
// Ponašanje kao na TradingView-u:
//   prevlačenje praznog dela  – chart se pomera u svim pravcima (gore-dole isključuje auto skalu)
//   Cmd/Ctrl (drži)           – tačka se lepi za vrh/dno sveće (pravougaonik) ili za najbliži OHLC (ostali alati)
//   Shift (drži)              – linija vodoravno ili pod 45°, pravougaonik kao kvadrat, pomeranje elementa po jednoj osi
//   Shift + klik              – privremeni merač (nestaje na sledeći klik ili Esc)
//   Cmd/Ctrl + prevlačenje    – kopija elementa
//   srednji klik na element   – brisanje

import { createDrawing, hitDrawing, TWO_POINT, ARROWS } from './drawings.js';
import { clone } from './util.js';

const PAN_START_PX = 3; // pomeranje charta počinje posle 3 px (da klik ostane klik)
const VERTICAL_PAN_PX = 6; // uz auto skalu chart kreće gore-dole tek posle 6 px uspravnog pomeraja

export class Interaction {
  constructor(ctrl, container) {
    this.ctrl = ctrl;
    this.el = container;
    this.creating = null;
    this.dragging = null;
    this.pending = null;
    this.pan = null;
    this.temp = null; // privremeni merač (Shift + klik), ne čuva se
    this.owning = false;
    this.pointerId = null;
    this.lastPos = null;
    this.lastTap = null;
    this.mods = { cmd: false, shift: false };

    const cap = { capture: true };
    container.addEventListener('pointerdown', (e) => this.onDown(e), cap);
    container.addEventListener('pointermove', (e) => this.onMove(e), cap);
    container.addEventListener('pointerup', (e) => this.onUp(e), cap);
    container.addEventListener('pointercancel', (e) => this.onCancel(e), cap);
    container.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.owning) this.lastPos = null;
    });
    const block = (e) => {
      if (!this.owning) return;
      e.stopPropagation();
      if (e.cancelable && e.type.startsWith('touch')) e.preventDefault();
    };
    for (const type of ['mousedown', 'touchstart', 'touchmove', 'touchend']) container.addEventListener(type, block, { capture: true, passive: false });
    container.addEventListener('dblclick', (e) => this.onDblClick(e), cap);

    this.onPanMove = (e) => this.panMove(e);
    this.onPanEnd = (e) => this.panEnd(e);
    // Cmd/Ctrl i Shift deluju odmah, i kada se pritisnu bez pomeranja miša
    const onKeyMods = (e) => this.setMods(e);
    window.addEventListener('keydown', onKeyMods, true);
    window.addEventListener('keyup', onKeyMods, true);
    window.addEventListener('blur', () => this.setMods({}));
  }

  local(e) {
    const r = this.el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const ps = this.ctrl.paneSize();
    return { x, y, inPane: x >= 0 && y >= 0 && x <= ps.width && y <= ps.height, touch: e.pointerType !== 'mouse' };
  }

  readMods(e) {
    this.mods = { cmd: !!(e.metaKey || e.ctrlKey), shift: !!e.shiftKey };
  }

  // Taster pritisnut ili pušten dok se crta ili pomera: tačka se odmah ponovo računa
  setMods(e) {
    const before = this.mods;
    this.readMods(e);
    if (before.cmd === this.mods.cmd && before.shift === this.mods.shift) return;
    const p = this.lastPos;
    if (!p) return;
    if (this.creating) {
      this.setCreatingPoint(p);
      this.ctrl.redraw();
    } else if (this.dragging && this.dragging.moved) this.dragTo(p);
  }

  own(e) {
    this.owning = true;
    this.pointerId = e.pointerId;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* ignoriši */
    }
    e.preventDefault();
    e.stopPropagation();
  }

  release() {
    const id = this.pointerId;
    this.pointerId = null;
    try {
      if (id != null) this.el.releasePointerCapture(id);
    } catch {
      /* ignoriši */
    }
    setTimeout(() => {
      if (this.pointerId == null) this.owning = false;
    }, 0);
  }

  onDown(e) {
    const c = this.ctrl;
    if (!c.ready) return;
    this.readMods(e);
    if (e.pointerType === 'mouse' && e.button === 1) {
      this.middleClick(e);
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.pointerId != null && e.pointerId !== this.pointerId) {
      // drugi prst: otkaži crtanje da bi pinch/zoom radio
      if (this.creating) this.cancelCreating();
      if (this.dragging) this.endDrag(false);
      this.release();
      return;
    }
    const p = this.local(e);
    this.lastPos = p;
    if (!p.inPane) return;
    this.pending = null;
    this.clearTemp(); // privremeni merač nestaje na sledeći klik
    const tool = c.app.ui.tool;
    const mouse = e.pointerType !== 'touch';

    if (this.creating && this.creating.stage === 'second') {
      this.own(e);
      this.setCreatingPoint(p);
      this.finishCreating();
      return;
    }

    if (tool !== 'cursor') {
      const pt = this.pointAt(p, tool);
      if (!pt) return;
      this.own(e);
      const s = c.app.store.settings;
      const d = createDrawing(tool, pt, c.tf, s.toolDefaults, s.newVisibility === 'all');
      this.creating = { d, stage: TWO_POINT.has(tool) ? 'drag' : 'single', start: p, moved: false };
      c.setSelected(null);
      c.redraw();
      return;
    }

    const hit = this.hitTest(p.x, p.y, p.touch);

    // Shift + klik pored elementa: merač kao na TradingView-u
    if (mouse && e.shiftKey && (!hit || hit.weak)) {
      this.startTempMeasure(e, p);
      return;
    }

    if (!hit) {
      if (c.selectedId) c.setSelected(null);
      if (mouse) this.startPan(e);
      return;
    }
    const cloneDrag = mouse && this.mods.cmd && hit.handle === 'body';
    if (hit.weak && hit.id !== c.selectedId && !cloneDrag) {
      // klik u ispunjen pravougaonik ga selektuje, a prevlačenje pomera chart
      this.pending = { id: hit.id, start: p };
      if (mouse) this.startPan(e);
      return;
    }
    const now = Date.now();
    if (this.lastTap && this.lastTap.id === hit.id && now - this.lastTap.time < 350 && p.touch) {
      this.lastTap = null;
      this.own(e);
      this.release();
      const d0 = c.findDrawing(hit.id);
      if (d0) c.app.ui.openDrawingDialog(d0, d0.type === 'text' ? 'text' : 'style');
      return;
    }
    this.lastTap = { id: hit.id, time: now };
    c.setSelected(hit.id);
    const d = c.findDrawing(hit.id);
    if (!d) return;
    if (cloneDrag) {
      // Cmd/Ctrl + prevlačenje: kopija se pravi tek kada miš krene (klik ništa ne kopira)
      this.own(e);
      this.dragging = { id: hit.id, handle: 'body', start: p, orig: clone(d), moved: false, cloneOnMove: true };
      return;
    }
    if (d.locked) return;
    this.own(e);
    this.dragging = { id: hit.id, handle: hit.handle, start: p, orig: clone(d), moved: false };
  }

  onMove(e) {
    const p = this.local(e);
    if (e.pointerType === 'mouse' || this.owning) {
      this.lastPos = p;
      this.readMods(e);
    }
    if (this.pending && Math.hypot(p.x - this.pending.start.x, p.y - this.pending.start.y) > 5) this.pending = null;
    if (this.creating) {
      const st = this.creating.stage;
      if (st === 'single' && e.pointerId === this.pointerId) {
        this.setCreatingPoint(p);
        this.ctrl.redraw();
      } else if (st === 'drag' || (st === 'second' && e.pointerType === 'mouse')) {
        this.setCreatingPoint(p);
        if (Math.hypot(p.x - this.creating.start.x, p.y - this.creating.start.y) > 5) this.creating.moved = true;
        this.ctrl.redraw();
      }
      return;
    }
    if (this.dragging && e.pointerId === this.pointerId) this.dragTo(p);
  }

  onUp(e) {
    if (this.pending) {
      const pd = this.pending;
      this.pending = null;
      const p = this.local(e);
      if (Math.hypot(p.x - pd.start.x, p.y - pd.start.y) <= 5) this.ctrl.setSelected(pd.id);
      return;
    }
    if (e.pointerId !== this.pointerId) return;
    if (this.creating) {
      const cr = this.creating;
      if (cr.stage === 'single') this.finishCreating();
      else if (cr.stage === 'drag') {
        if (cr.moved) this.finishCreating();
        else cr.stage = 'second';
      }
      this.release();
      return;
    }
    if (this.dragging) {
      this.endDrag(true);
      this.release();
      return;
    }
    this.release();
  }

  onCancel(e) {
    if (e.pointerId !== this.pointerId) return;
    if (this.creating && this.creating.stage !== 'second') this.cancelCreating();
    if (this.dragging) this.endDrag(true);
    this.release();
  }

  onDblClick(e) {
    const p = this.local(e);
    if (!p.inPane || this.ctrl.app.ui.tool !== 'cursor') return;
    const hit = this.hitTest(p.x, p.y, false);
    if (!hit || hit.weak) return;
    e.stopPropagation();
    e.preventDefault();
    const d = this.ctrl.findDrawing(hit.id);
    if (d) this.ctrl.app.ui.openDrawingDialog(d, d.type === 'text' ? 'text' : 'style');
  }

  // Srednji klik (točkić) na element: brisanje, kao na TradingView-u
  middleClick(e) {
    const c = this.ctrl;
    const p = this.local(e);
    if (!p.inPane || this.creating || this.dragging) return;
    const hit = this.hitTest(p.x, p.y, false);
    if (!hit) return;
    e.preventDefault();
    const d = c.findDrawing(hit.id);
    if (d && !d.locked) c.deleteDrawing(d.id);
  }

  // ---------- Pomeranje charta mišem (u svim pravcima) ----------
  startPan(e) {
    const c = this.ctrl;
    const range = c.chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    this.endPan();
    this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY, range, spacing: c.barSpacing(), moved: false, v: null };
    window.addEventListener('pointermove', this.onPanMove, true);
    window.addEventListener('pointerup', this.onPanEnd, true);
    window.addEventListener('pointercancel', this.onPanEnd, true);
  }

  panMove(e) {
    const pn = this.pan;
    if (!pn || e.pointerId !== pn.id) return;
    if (!(e.buttons & 1)) {
      this.endPan(); // dugme je pušteno van prozora
      return;
    }
    const c = this.ctrl;
    const dx = e.clientX - pn.x;
    const dy = e.clientY - pn.y;
    if (!pn.moved) {
      if (Math.hypot(dx, dy) < PAN_START_PX) return;
      pn.moved = true;
      this.pending = null;
      c.chartEl.classList.add('panning');
    }
    const shift = dx / pn.spacing;
    c.chart.timeScale().setVisibleLogicalRange({ from: pn.range.from - shift, to: pn.range.to - shift });
    if (!pn.v) {
      const auto = c.isAutoScale();
      // Bez auto skale chart odmah prati miš i gore-dole. Sa auto skalom tek posle nekoliko piksela,
      // a pomeraj se računa od te tačke, da chart ne skoči.
      if (!auto || Math.abs(dy) >= VERTICAL_PAN_PX) {
        const st = c.beginPricePan();
        if (st) pn.v = { st, y: auto ? e.clientY : pn.y };
      }
    }
    if (pn.v) c.pricePanTo(pn.v.st, e.clientY - pn.v.y);
  }

  panEnd(e) {
    if (!this.pan || (e && e.pointerId !== this.pan.id)) return;
    this.endPan();
  }

  endPan() {
    if (!this.pan) return;
    this.pan = null;
    window.removeEventListener('pointermove', this.onPanMove, true);
    window.removeEventListener('pointerup', this.onPanEnd, true);
    window.removeEventListener('pointercancel', this.onPanEnd, true);
    this.ctrl.chartEl.classList.remove('panning');
    this.ctrl.syncScaleBtns();
  }

  // ---------- Privremeni merač (Shift + klik) ----------
  startTempMeasure(e, p) {
    const c = this.ctrl;
    const pt = this.pointAt(p, 'measure');
    if (!pt) return;
    this.own(e);
    c.setSelected(null);
    const d = createDrawing('measure', pt, c.tf, c.app.store.settings.toolDefaults, false);
    this.creating = { d, stage: 'drag', start: p, moved: false, temp: true };
    c.redraw();
  }

  clearTemp() {
    if (!this.temp) return;
    this.temp = null;
    this.ctrl.redraw();
  }

  // ---------- Tačke ----------
  // Tačka (vreme sveće + cena) ispod kursora, sa magnetom.
  // Cmd/Ctrl uvek lepi: pravougaonik za vrh ili dno sveće, ostali alati za najbliži OHLC.
  pointAt(p, type) {
    const c = this.ctrl;
    const L = c.chart.timeScale().coordinateToLogical(p.x);
    if (L == null || !c.timeMap) return null;
    const idx = Math.round(L);
    const time = c.timeMap.logicalToTime(idx);
    let price = c.series.coordinateToPrice(p.y);
    if (time == null || price == null) return null;
    const bar = c.barAt(idx);
    const strong = this.mods.cmd;
    if (bar && (strong || c.app.store.settings.magnet)) {
      if (type === 'arrowUp') price = bar.low;
      else if (type === 'arrowDown') price = bar.high;
      else if (type !== 'vline' && type !== 'text') {
        const levels = strong && type === 'rect' ? [bar.high, bar.low] : [bar.open, bar.high, bar.low, bar.close];
        let best = null;
        let bestDist = strong ? Infinity : 12;
        for (const v of levels) {
          const y = c.series.priceToCoordinate(v);
          if (y != null && Math.abs(y - p.y) < bestDist) {
            bestDist = Math.abs(y - p.y);
            best = v;
          }
        }
        if (best != null) price = best;
      }
    }
    return { t: time, p: price };
  }

  // Shift: linija vodoravno ili pod 45°, pravougaonik kao kvadrat (na ekranu)
  constrain(type, anchor, pt, p) {
    if (type !== 'trend' && type !== 'rect') return pt;
    const c = this.ctrl;
    const ax = c.xOf(anchor.t);
    const ay = c.yOf(anchor.p);
    const bx = c.xOf(pt.t);
    if (ax == null || ay == null || bx == null) return pt;
    const dx = Math.abs(bx - ax);
    const dy = p.y - ay;
    if (type === 'trend' && Math.abs(dy) < dx * Math.tan(Math.PI / 8)) return { t: pt.t, p: anchor.p };
    const np = c.series.coordinateToPrice(ay + (dy < 0 ? -dx : dx));
    return np == null ? pt : { t: pt.t, p: np };
  }

  setCreatingPoint(p) {
    const cr = this.creating;
    if (!cr) return;
    let pt = this.pointAt(p, cr.d.type);
    if (!pt) return;
    const two = TWO_POINT.has(cr.d.type);
    if (two && this.mods.shift) pt = this.constrain(cr.d.type, cr.d.points[0], pt, p);
    cr.d.points[two ? 1 : 0] = pt;
  }

  finishCreating() {
    const cr = this.creating;
    this.creating = null;
    if (!cr) return;
    const c = this.ctrl;
    const d = cr.d;
    if (TWO_POINT.has(d.type)) {
      const [a, b] = d.points;
      if (a.t === b.t && a.p === b.p) {
        c.redraw();
        return;
      }
    }
    if (cr.temp) {
      this.temp = d;
      c.redraw();
      return;
    }
    c.addDrawing(d);
    if (!c.app.store.settings.keepTool) c.app.ui.setTool('cursor');
    if (d.type === 'text') c.app.ui.openDrawingDialog(d, 'text', true);
  }

  cancelCreating() {
    this.creating = null;
    this.ctrl.redraw();
  }

  endDrag(commit) {
    const dr = this.dragging;
    this.dragging = null;
    if (!dr) return;
    if (dr.moved && commit) this.ctrl.commitDrawing(dr.id);
  }

  dragTo(p) {
    const c = this.ctrl;
    const dr = this.dragging;
    if (!dr) return;
    if (!dr.moved) {
      if (Math.hypot(p.x - dr.start.x, p.y - dr.start.y) < 3) return;
      dr.moved = true;
      if (dr.cloneOnMove) {
        // kopija dobija svoj snimak za Poništi (dodavanje), pa se samo pomera
        const src = c.findDrawing(dr.id);
        const copy = src && c.cloneDrawing(src);
        if (!copy) {
          this.dragging = null;
          return;
        }
        dr.id = copy.id;
        dr.orig = clone(copy);
      } else c.app.store.snapshot(c.symbol);
    }
    const d = c.findDrawing(dr.id);
    if (!d) return;
    const o = dr.orig;
    const ts = c.chart.timeScale();
    const L0 = ts.coordinateToLogical(dr.start.x);
    const L1 = ts.coordinateToLogical(p.x);
    let dL = L0 != null && L1 != null ? Math.round(L1) - Math.round(L0) : 0;
    let dy = p.y - dr.start.y;
    const tm = c.timeMap;
    const h = dr.handle;
    const whole = h === 'body' || d.type === 'hline' || d.type === 'vline' || ((d.type === 'hray' || d.type === 'text' || ARROWS.has(d.type)) && h === 0);
    if (whole) {
      // Shift: samo vodoravno ili samo uspravno
      if (this.mods.shift) {
        if (Math.abs(p.x - dr.start.x) >= Math.abs(dy)) dy = 0;
        else dL = 0;
      }
      const shiftT = (time) => tm.logicalToTime(tm.timeToLogical(time) + dL);
      const shiftP = (price) => {
        const y = c.series.priceToCoordinate(price);
        if (y == null) return price;
        const np = c.series.coordinateToPrice(y + dy);
        return np == null ? price : np;
      };
      d.points = o.points.map((pt) => ({ t: d.type === 'hline' ? pt.t : shiftT(pt.t), p: d.type === 'vline' ? pt.p : shiftP(pt.p) }));
      if (ARROWS.has(d.type) && (c.app.store.settings.magnet || this.mods.cmd)) {
        const bar = c.barAt(tm.timeToLogical(d.points[0].t));
        if (bar) d.points[0].p = d.type === 'arrowUp' ? bar.low : bar.high;
      }
    } else if (h === 0 || h === 1 || h === 'p0' || h === 'p1') {
      const i = h === 1 || h === 'p1' ? 1 : 0;
      let pt = this.pointAt(p, d.type);
      if (pt && this.mods.shift && TWO_POINT.has(d.type)) pt = this.constrain(d.type, o.points[1 - i], pt, p);
      if (pt) d.points[i] = pt;
    } else if (h === 'c01' || h === 'c10') {
      const pt = this.pointAt(p, d.type);
      if (pt) {
        if (h === 'c01') {
          d.points[0] = { t: pt.t, p: o.points[0].p };
          d.points[1] = { t: o.points[1].t, p: pt.p };
        } else {
          d.points[1] = { t: pt.t, p: o.points[1].p };
          d.points[0] = { t: o.points[0].t, p: pt.p };
        }
      }
    }
    if (ARROWS.has(d.type)) c.recount(false);
    c.redraw();
  }

  // Šta je ispod tačke (ručice selektovanog crteža imaju prednost)
  hitTest(x, y, touch) {
    const c = this.ctrl;
    const prim = c.primitive;
    const store = c.app.store;
    const tol = touch ? 14 : 6;
    const selId = c.selectedId;
    const creatingId = this.creating && this.creating.d.id;
    if (selId) {
      const L = prim.layouts.get(selId);
      const d = prim.order.find((o) => o.id === selId);
      if (L && d) {
        for (const hd of L.handles) if (Math.hypot(hd.x - x, hd.y - y) <= tol + 2) return { id: selId, handle: hd.id, weak: false };
        if (hitDrawing(d, L, x, y, tol)) return { id: selId, handle: 'body', weak: false };
      }
    }
    let weak = null;
    for (let i = prim.order.length - 1; i >= 0; i--) {
      const d = prim.order[i];
      if (d.id === creatingId || !store.find(c.symbol, d.id)) continue; // privremeni merač se ne bira
      const r = hitDrawing(d, prim.layouts.get(d.id), x, y, tol);
      if (r === 'strong') return { id: d.id, handle: 'body', weak: false };
      if (r === 'weak' && !weak) weak = { id: d.id, handle: 'body', weak: true };
    }
    return weak;
  }
}
