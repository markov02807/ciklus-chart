// Ulaz u aplikaciju: prijava, učitavanje stanja sa servera, pokretanje charta.

import { Api } from './api.js';
import { Store } from './store.js';
import { UI } from './ui.js';
import { ChartController, readLast } from './chart.js';
import { setDataApi } from './data.js';
import { setLang } from './i18n.js';

const api = new Api();
const store = new Store(api);
setDataApi(api); // S&P 500 (FRED) ide preko našeg servera
setLang(store.settings.lang);

const app = { api, store, ui: null, chart: null, clipboard: null };
window.ciklus = app; // za proveru iz konzole
const ui = new UI(app);
app.ui = ui;

let started = false;

async function start() {
  store.open(api.username);
  let offline = false;
  try {
    await store.loadRemote();
  } catch (err) {
    if (err.status === 401) {
      api.forget();
      ui.showLogin(start);
      return;
    }
    offline = true;
  }
  if (started) return;
  started = true;
  setLang(store.settings.lang);
  ui.lang = store.settings.lang;
  ui.build();
  ui.applyUiTheme();
  app.chart = new ChartController(app, ui.chartHost);
  if (offline) store.setStatus('offline');
  const last = readLast();
  app.chart.load(last.sym, last.tf);

  // Usklađivanje sa drugim uređajima (telefon ↔ računar)
  setInterval(() => {
    if (!document.hidden) store.syncFromServer();
  }, 120000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) store.saveSoon.flush();
    else store.syncFromServer();
  });
  window.addEventListener('online', () => store.flush());
}

async function boot() {
  // Povratak sa Google-a ili GitHub-a: /#auth=ok ili /#auth=<greška>
  const back = /^#auth=(\w+)$/.exec(location.hash);
  let error = '';
  if (back) {
    history.replaceState(null, '', location.pathname + location.search);
    if (back[1] === 'ok') {
      await api.finishExternal().catch((err) => (error = err.status ? 'auth_failed' : 'network'));
    } else if (back[1] !== 'cancelled') {
      error = back[1];
    }
  }
  if (api.hasToken) start();
  else ui.showLogin(start, error);
}

if (!window.LightweightCharts) {
  document.getElementById('app').textContent = 'Lightweight Charts nije učitan.';
} else {
  boot();
}
