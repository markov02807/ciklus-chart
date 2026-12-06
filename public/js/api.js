// Komunikacija sa serverom (Cloudflare Worker): nalog, učitavanje i čuvanje stanja.

const TOKEN_KEY = 'cc_token';
const USER_KEY = 'cc_user';

// Korisničko ime ili mejl (isto pravilo kao na serveru, src/worker.js)
export const NAME_RE = /^(?:[\p{L}\p{N}_.-]{3,24}|(?=.{6,100}$)[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)$/u;

// Lozinka ne napušta uređaj: serveru se šalje samo ključ izračunat od nje i korisničkog imena (namerno sporo, protiv pogađanja).
async function deriveKey(username, password) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode('ciklus-chart:v1:' + username.normalize('NFC').toLowerCase());
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Api {
  constructor() {
    this.token = localStorage.getItem(TOKEN_KEY) || '';
    this.username = localStorage.getItem(USER_KEY) || '';
  }

  get hasToken() {
    return !!(this.token && this.username);
  }

  async request(method, path, body) {
    let res;
    try {
      res = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json', ...(this.token ? { authorization: 'Bearer ' + this.token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      const err = new Error('network');
      err.status = 0;
      err.code = 'network';
      throw err;
    }
    if (!res.ok) {
      const err = new Error('http ' + res.status);
      err.status = res.status;
      try {
        err.code = (await res.json()).error || ''; // npr. bad_login, username_taken, no_fred_key
      } catch {
        err.code = '';
      }
      throw err;
    }
    return res.json();
  }

  // mode: 'login' ili 'register'
  async signIn(mode, username, password) {
    this.remember(await this.request('POST', '/api/' + mode, { username, key: await deriveKey(username, password) }));
  }

  // Prijava preko Google-a ili GitHub-a: odlazi na njihovu stranicu, a po povratku finishExternal() preuzima prijavu
  async externalProviders() {
    return (await this.request('GET', '/api/auth/providers')).providers;
  }
  async startExternal(id) {
    location.assign((await this.request('POST', '/api/auth/' + id)).url);
  }
  async finishExternal() {
    this.remember(await this.request('POST', '/api/auth/finish'));
  }

  // Nalozi preko Google-a i GitHub-a nemaju lozinku. Ime im je npr. „ana@gmail.com (Google)“, što kao obično ime nije dozvoljeno.
  get hasPassword() {
    return NAME_RE.test(this.username);
  }

  remember(r) {
    this.token = r.token;
    this.username = r.username;
    localStorage.setItem(TOKEN_KEY, r.token);
    localStorage.setItem(USER_KEY, r.username);
  }

  // Zaboravlja prijavu na ovom uređaju (ako je u drugoj kartici već prijavljen neko drugi, njegovu ne dira)
  forget() {
    if (localStorage.getItem(TOKEN_KEY) === this.token) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
    this.token = '';
  }

  async logout() {
    await this.request('POST', '/api/logout').catch(() => {}); // i bez interneta se odjavljuje ovaj uređaj
    this.forget();
  }

  async changePassword(oldPassword, newPassword) {
    const [key, newKey] = await Promise.all([deriveKey(this.username, oldPassword), deriveKey(this.username, newPassword)]);
    await this.request('POST', '/api/password', { key, newKey });
  }

  async deleteAccount(password) {
    await this.request('POST', '/api/account/delete', this.hasPassword ? { key: await deriveKey(this.username, password) } : {});
    this.forget();
  }

  getState() {
    return this.request('GET', '/api/state');
  }
  putDrawings(symbol, list) {
    return this.request('PUT', '/api/drawings/' + symbol, list);
  }
  putSettings(settings) {
    return this.request('PUT', '/api/settings', settings);
  }
}
