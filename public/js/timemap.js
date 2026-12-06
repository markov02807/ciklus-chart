// Preslikavanje vremena (unix sekunde) u logički indeks sveće na trenutnom timeframe-u i nazad.
// Crteži se čuvaju u vremenu i ceni, pa se isti crtež pravilno vidi na 1h, 4h, 1D, 1W i 1M.

import { TF_SEC } from './data.js';

export class TimeMap {
  constructor(tf, realTimes, futureTimes) {
    this.tf = tf;
    this.times = futureTimes.length ? realTimes.concat(futureTimes) : realTimes.slice();
    this.lastReal = realTimes.length - 1;
    this.period = TF_SEC[tf];
  }

  // Indeks sveće koja sadrži trenutak t (van podataka: ekstrapolacija po periodu)
  timeToLogical(t) {
    const a = this.times;
    const n = a.length;
    if (!n || t == null || !isFinite(t)) return null;
    if (t < a[0]) return -Math.ceil(this.periodsBetween(t, a[0]) - 1e-9);
    if (t >= a[n - 1]) return n - 1 + Math.floor(this.periodsBetween(a[n - 1], t) + 1e-9);
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  logicalToTime(logical) {
    const a = this.times;
    const n = a.length;
    if (!n || logical == null || !isFinite(logical)) return null;
    const i = Math.round(logical);
    if (i < 0) return this.addPeriods(a[0], i);
    if (i >= n) return this.addPeriods(a[n - 1], i - (n - 1));
    return a[i];
  }

  periodsBetween(t1, t2) {
    if (this.tf === '1M') {
      const d1 = new Date(t1 * 1000);
      const d2 = new Date(t2 * 1000);
      return (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 + (d2.getUTCMonth() - d1.getUTCMonth()) + (d2.getUTCDate() - d1.getUTCDate()) / 31;
    }
    return (t2 - t1) / this.period;
  }

  addPeriods(t, k) {
    if (this.tf === '1M') {
      const d = new Date(t * 1000);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1) / 1000;
    }
    return t + k * this.period;
  }
}
