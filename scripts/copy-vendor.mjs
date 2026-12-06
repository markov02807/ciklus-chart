// Kopira Lightweight Charts (TradingView open-source biblioteka, Apache-2.0) i njenu licencu u public/vendor
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync(new URL('../public/vendor/', import.meta.url), { recursive: true });
copyFileSync(
  new URL('../node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js', import.meta.url),
  new URL('../public/vendor/lightweight-charts.standalone.production.js', import.meta.url)
);
copyFileSync(
  new URL('../node_modules/lightweight-charts/LICENSE', import.meta.url),
  new URL('../public/vendor/lightweight-charts.LICENSE.txt', import.meta.url)
);
console.log('lightweight-charts i licenca kopirani u public/vendor');
