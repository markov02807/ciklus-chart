// Stanje aplikacije: podešavanja i crteži po simbolu, poništi/ponovi, čuvanje na server i lokalno.

import { merge, clone, debounce } from './util.js';
import { normalizeDrawing, toolDefaultsFrom } from './drawings.js';

export const DEFAULT_SETTINGS = {
  lang: 'sr',
  tz: 'UTC',
  theme: { bg: '#ffffff', grid: true, gridColor: '#f0f3fa', text: '#131722' },
  candles: { up: '#ffffff', down: '#000000', borderUp: '#000000', borderDown: '#000000', wickUp: '#000000', wickDown: '#000000' },
  lineColor: '#2962ff',
  chartType: 'candles',
  logScale: true,
  volume: true,
  magnet: true,
  newVisibility: 'current',
  keepTool: false,
  hideDrawings: false,
  toolDefaults: {},
  fredKey: '', // lični FRED ključ za dnevni S&P 500
};

export const PRESETS = {
  bw: {
    theme: { bg: '#ffffff', grid: true, gridColor: '#f0f3fa', text: '#131722' },
    candles: { up: '#ffffff', down: '#000000', borderUp: '#000000', borderDown: '#000000', wickUp: '#000000', wickDown: '#000000' },
  },
  tv: {
    theme: { bg: '#ffffff', grid: true, gridColor: '#f0f3fa', text: '#131722' },
    candles: { up: '#089981', down: '#f23645', borderUp: '#089981', borderDown: '#f23645', wickUp: '#089981', wickDown: '#f23645' },
  },
  dark: {
    theme: { bg: '#131722', grid: true, gridColor: '#1e222d', text: '#d1d4dc' },
    candles: { up: '#089981', down: '#f23645', borderUp: '#089981', borderDown: '#f23645', wickUp: '#089981', wickDown: '#f23645' },
  },
};

const LS_PREFIX = 'cc_state_v2:'; // + korisničko ime: nalozi na istom uređaju ne dele keš

export class Store {
  constructor(api) {
    this.api = api;
    this.settings = clone(DEFAULT_SETTINGS);
    this.drawings = {};
    this.updatedAt = {};
    this.dirty = new Set();
    this.version = {};
    this.undoStack = {};
    this.redoStack = {};
    this.listeners = new Set();
    this.status = 'saved';
    this.serverKeys = new Set();
    this.flushing = false;
    this.retryTimer = null;
    this.saveSoon = debounce(() => this.flush(), 700);
    this.lsKey = null;
  }

  // Posle prijave: kreće od praznog stanja i učitava keš samo tog naloga
  open(username) {
    this.settings = clone(DEFAULT_SETTINGS);
    this.drawings = {};
    this.updatedAt = {};
    this.dirty.clear();
    this.lsKey = LS_PREFIX + username.toLowerCase();
    this.readLocal();
  }

  // Kraj rada sa ovim nalogom: ništa nesačuvano ne sme da ode u sledeći. `erase` briše i keš sa uređaja (odjava, brisanje naloga).
  close(erase) {
    if (erase && this.lsKey) localStorage.removeItem(this.lsKey);
    this.lsKey = null;
    this.dirty.clear();
    clearTimeout(this.retryTimer);
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(type, data) {
    for (const fn of this.listeners) {
      try {
        fn(type, data);
      } catch (err) {
        console.error(err);
      }
    }
  }

  readLocal() {
    try {
      const j = JSON.parse(localStorage.getItem(this.lsKey) || 'null');
      if (!j) return;
      this.settings = merge(DEFAULT_SETTINGS, j.settings || {});
      this.updatedAt = j.updatedAt || {};
      this.dirty = new Set(j.dirty || []);
      this.drawings = {};
      for (const [sym, list] of Object.entries(j.drawings || {})) this.drawings[sym] = (list || []).map(normalizeDrawing).filter(Boolean);
    } catch {
      /* oštećen lokalni keš – krećemo od servera */
    }
  }

  writeLocal() {
    if (!this.lsKey) return;
    try {
      localStorage.setItem(this.lsKey, JSON.stringify({ settings: this.settings, drawings: this.drawings, updatedAt: this.updatedAt, dirty: [...this.dirty] }));
    } catch {
      /* pun localStorage – server je glavni izvor */
    }
  }

  async loadRemote() {
    const remote = await this.api.getState();
    this.applyRemote(remote);
    if (this.dirty.size) this.saveSoon();
  }

  applyRemote(remote) {
    let changed = false;
    const ua = remote.updatedAt || {};
    this.serverKeys = new Set(Object.keys(ua));
    if (remote.settings && !this.dirty.has('settings') && (ua.settings || 0) > (this.updatedAt.settings || 0)) {
      this.settings = merge(DEFAULT_SETTINGS, remote.settings);
      this.updatedAt.settings = ua.settings;
      changed = true;
      this.emit('settings');
    }
    for (const [sym, list] of Object.entries(remote.drawings || {})) {
      const key = 'drawings:' + sym;
      if (this.dirty.has(key)) continue;
      if ((ua[key] || 0) > (this.updatedAt[key] || 0)) {
        this.drawings[sym] = (list || []).map(normalizeDrawing).filter(Boolean);
        this.updatedAt[key] = ua[key];
        changed = true;
        this.emit('drawings', sym);
      }
    }
    if (changed) this.writeLocal();
    return changed;
  }

  async syncFromServer() {
    if (this.dirty.size || this.flushing) return false;
    try {
      return this.applyRemote(await this.api.getState());
    } catch {
      return false;
    }
  }

  // ---------- Crteži ----------
  list(sym) {
    if (!this.drawings[sym]) this.drawings[sym] = [];
    return this.drawings[sym];
  }
  find(sym, id) {
    return this.list(sym).find((d) => d.id === id) || null;
  }

  snapshot(sym) {
    const u = this.undoStack[sym] || (this.undoStack[sym] = []);
    u.push(JSON.stringify(this.list(sym)));
    if (u.length > 150) u.shift();
    this.redoStack[sym] = [];
  }
  dropSnapshot(sym) {
    const u = this.undoStack[sym];
    if (u && u.length) u.pop();
  }
  undo(sym) {
    const u = this.undoStack[sym];
    if (!u || !u.length) return false;
    (this.redoStack[sym] || (this.redoStack[sym] = [])).push(JSON.stringify(this.list(sym)));
    this.drawings[sym] = JSON.parse(u.pop()).map(normalizeDrawing).filter(Boolean);
    this.changed(sym);
    return true;
  }
  redo(sym) {
    const r = this.redoStack[sym];
    if (!r || !r.length) return false;
    (this.undoStack[sym] || (this.undoStack[sym] = [])).push(JSON.stringify(this.list(sym)));
    this.drawings[sym] = JSON.parse(r.pop()).map(normalizeDrawing).filter(Boolean);
    this.changed(sym);
    return true;
  }
  // Vraća stanje pre poslednje izmene, bez upisa u "Ponovi" (npr. otkazan novi tekst)
  revertLast(sym) {
    const u = this.undoStack[sym];
    if (!u || !u.length) return false;
    this.drawings[sym] = JSON.parse(u.pop()).map(normalizeDrawing).filter(Boolean);
    this.changed(sym);
    return true;
  }
  canUndo(sym) {
    return !!(this.undoStack[sym] && this.undoStack[sym].length);
  }
  canRedo(sym) {
    return !!(this.redoStack[sym] && this.redoStack[sym].length);
  }

  add(sym, d) {
    this.snapshot(sym);
    this.list(sym).push(d);
    this.rememberTool(d);
    this.changed(sym);
  }
  remove(sym, id) {
    this.snapshot(sym);
    this.drawings[sym] = this.list(sym).filter((d) => d.id !== id);
    this.changed(sym);
  }
  replaceAll(sym, list) {
    this.snapshot(sym);
    this.drawings[sym] = list;
    this.changed(sym);
  }

  markDirty(key) {
    this.dirty.add(key);
    this.version[key] = (this.version[key] || 0) + 1;
  }

  changed(sym) {
    this.markDirty('drawings:' + sym);
    this.writeLocal();
    this.setStatus('pending');
    this.saveSoon();
    this.emit('drawings', sym);
  }

  // Promena bez obaveštavanja (npr. auto-brojanje), da ne bi nastala petlja
  changedQuiet(sym) {
    this.markDirty('drawings:' + sym);
    this.writeLocal();
    this.saveSoon();
  }

  rememberTool(d) {
    this.settings.toolDefaults = { ...this.settings.toolDefaults, [d.type]: toolDefaultsFrom(d) };
    this.markDirty('settings');
  }

  setSettings(patch) {
    this.settings = merge(this.settings, patch);
    this.markDirty('settings');
    this.writeLocal();
    this.saveSoon();
    this.emit('settings');
  }

  // ---------- Čuvanje ----------
  setStatus(s) {
    if (this.status !== s) {
      this.status = s;
      this.emit('status', s);
    }
  }

  async flush() {
    if (this.flushing) {
      this.saveSoon();
      return;
    }
    if (!this.dirty.size) {
      this.setStatus('saved');
      return;
    }
    this.flushing = true;
    this.setStatus('saving');
    let failed = false;
    let offline = false;
    for (const key of [...this.dirty]) {
      const v = this.version[key];
      try {
        const res = key === 'settings' ? await this.api.putSettings(this.settings) : await this.api.putDrawings(key.slice(9), this.drawings[key.slice(9)] || []);
        if (this.version[key] === v) this.dirty.delete(key);
        this.updatedAt[key] = res.updatedAt;
        this.serverKeys.add(key);
      } catch (err) {
        failed = true;
        if (err.status === 401) {
          this.flushing = false;
          this.setStatus('error');
          this.emit('unauthorized');
          return;
        }
        if (!err.status) offline = true;
      }
    }
    this.flushing = false;
    this.writeLocal();
    if (failed) {
      this.setStatus(offline ? 'offline' : 'error');
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.flush(), 15000);
    } else if (this.dirty.size) {
      this.saveSoon();
    } else {
      this.setStatus('saved');
    }
  }
}
