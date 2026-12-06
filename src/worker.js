// Cloudflare Worker: služi statičke fajlove (public/) i API za naloge, crteže i podešavanja (D1 baza).
// Svaki korisnik ima svoj nalog i vidi samo svoje podatke: svaki upit nad podacima ide preko user_id iz njegove sesije.
// Cene uzima browser direktno (Binance, Frankfurter). Izuzetak je FRED (S&P 500), koji ne dozvoljava pozive iz browsera.

const enc = new TextEncoder();
const SYMBOLS = new Set(['BTCUSDT', 'BTCGOLD', 'SPX', 'SILVER', 'GOLD', 'DXY']);
const MAX_DRAWINGS_BYTES = 500_000; // po simbolu
const MAX_SETTINGS_BYTES = 50_000;
const MAX_AUTH_BYTES = 2_000;
const SESSION_MS = 365 * 86400e3;
const MAX_SESSIONS = 20; // po nalogu
const MAX_SIGNUPS_PER_DAY = 20; // po IP adresi (mobilne mreže dele adrese)
let tablesReady = false;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await handleApi(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code }, err.status);
      console.error(err);
      return json({ error: 'server' }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function handleApi(request, env, url) {
  const route = request.method + ' ' + url.pathname;
  if (route === 'GET /api/auth/providers') return json({ providers: Object.keys(PROVIDERS).filter((id) => credentials(env, id)) });
  await ensureTables(env);

  if (route === 'POST /api/register') return register(request, env);
  if (route === 'POST /api/login') return login(request, env);
  if (route === 'POST /api/auth/finish') return finishExternal(request, env, url);
  const ext = /^\/api\/auth\/([a-z]+)(\/callback)?$/.exec(url.pathname);
  if (ext && Object.hasOwn(PROVIDERS, ext[1])) {
    if (!ext[2] && request.method === 'POST') return startExternal(request, env, url, ext[1]);
    if (ext[2] && request.method === 'GET') return externalCallback(request, env, url, ext[1]);
  }

  const session = await requireSession(request, env);
  const userId = session.user_id;
  await limit(env.API_LIMIT, 'u' + userId);

  if (route === 'GET /api/state') return getState(env, userId, session.username);
  if (route === 'POST /api/logout') return logout(env, session);
  if (route === 'POST /api/password') return changePassword(request, env, session);
  if (route === 'POST /api/account/delete') return deleteAccount(request, env, session);
  if (route === 'GET /api/market/fred') return fredSeries(env, url, userId);
  if (route === 'PUT /api/settings') return putValue(request, env, userId, 'settings', MAX_SETTINGS_BYTES, isPlainObject);
  if (request.method === 'PUT' && url.pathname.startsWith('/api/drawings/')) {
    const symbol = url.pathname.slice('/api/drawings/'.length);
    if (SYMBOLS.has(symbol)) return putValue(request, env, userId, 'drawings:' + symbol, MAX_DRAWINGS_BYTES, Array.isArray);
  }
  return json({ error: 'not_found' }, 404);
}

// ---------- Baza ----------

async function ensureTables(env) {
  if (tablesReady) return;
  await env.DB.batch(
    [
      `CREATE TABLE IF NOT EXISTS users (
         id INTEGER PRIMARY KEY AUTOINCREMENT, name_key TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
         salt TEXT NOT NULL, verifier TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS sessions (
         token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) WITHOUT ROWID`,
      'CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id, created_at)',
      `CREATE TABLE IF NOT EXISTS user_data (
         user_id INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, k))`,
      'CREATE TABLE IF NOT EXISTS signups (day INTEGER NOT NULL, ip_hash TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, ip_hash)) WITHOUT ROWID',
    ].map((sql) => env.DB.prepare(sql))
  );
  tablesReady = true;
}

// ---------- Nalozi ----------
// Lozinka nikad ne stiže na server. Browser od nje i korisničkog imena računa ključ (PBKDF2, 600.000 koraka, public/js/api.js),
// a ovde se čuva samo HMAC tog ključa sa nasumičnom soli. Sporo računanje je u browseru jer besplatan Worker ima 10 ms procesora po zahtevu.

// Za prijavu služi korisničko ime ili mejl (mejl se ne proverava i na njega se ništa ne šalje). Isto pravilo je u public/js/api.js.
const NAME_RE = /^(?:[\p{L}\p{N}_.-]{3,24}|(?=.{6,100}$)[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)$/u;
const nameKey = (name) => name.normalize('NFC').toLowerCase();

async function readAuth(request, fields) {
  const body = await readJson(request, MAX_AUTH_BYTES);
  if (!isPlainObject(body)) throw new HttpError(400, 'invalid');
  for (const f of fields) {
    const ok = f === 'username' ? typeof body[f] === 'string' && NAME_RE.test(body[f].normalize('NFC')) : /^[0-9a-f]{64}$/.test(String(body[f]));
    if (!ok) throw new HttpError(400, f === 'username' ? 'bad_username' : 'invalid');
  }
  return body;
}

// Broji nove naloge po IP adresi i danu
async function countSignup(request, env, now) {
  const day = Math.floor(now / 86400e3);
  const ipHash = await sha256(day + '|' + clientIp(request));
  const [, used] = await env.DB.batch([
    env.DB.prepare('DELETE FROM signups WHERE day < ?1').bind(day),
    env.DB.prepare('INSERT INTO signups (day, ip_hash, n) VALUES (?1, ?2, 1) ON CONFLICT (day, ip_hash) DO UPDATE SET n = n + 1 RETURNING n').bind(day, ipHash),
  ]);
  if (used.results[0].n > MAX_SIGNUPS_PER_DAY) throw new HttpError(429, 'too_many');
}

async function register(request, env) {
  await limit(env.AUTH_LIMIT, 'r' + clientIp(request));
  if (env.SIGNUPS === 'closed') throw new HttpError(403, 'signups_closed');
  const { username, key } = await readAuth(request, ['username', 'key']);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE name_key = ?1').bind(nameKey(username)).first()) throw new HttpError(409, 'username_taken');

  const now = Date.now();
  await countSignup(request, env, now);
  const salt = randomHex(16);
  const row = await env.DB.prepare(
    'INSERT INTO users (name_key, username, salt, verifier, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (name_key) DO NOTHING RETURNING id'
  )
    .bind(nameKey(username), username.normalize('NFC'), salt, await hmac(salt, key), now)
    .first();
  if (!row) throw new HttpError(409, 'username_taken'); // dve registracije istog imena u istom trenutku
  return json({ token: await newSession(env, row.id), username: username.normalize('NFC') });
}

async function login(request, env) {
  await limit(env.AUTH_LIMIT, 'l' + clientIp(request));
  const { username, key } = await readAuth(request, ['username', 'key']);
  const user = await env.DB.prepare('SELECT id, username, salt, verifier FROM users WHERE name_key = ?1').bind(nameKey(username)).first();
  // Isti odgovor (i isti posao) za nepostojeće ime i pogrešnu lozinku
  const ok = safeEqual(await hmac(user ? user.salt : 'nema', key), user ? user.verifier : '0'.repeat(64));
  if (!user || !ok) throw new HttpError(401, 'bad_login');
  return json({ token: await newSession(env, user.id), username: user.username });
}

async function logout(env, session) {
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(session.token_hash).run();
  return json({ ok: true });
}

// Promena lozinke i brisanje naloga traže i trenutnu lozinku, ne samo prijavljen uređaj
async function confirmPassword(env, session, key) {
  await limit(env.AUTH_LIMIT, 'p' + session.user_id);
  const user = await env.DB.prepare('SELECT salt, verifier FROM users WHERE id = ?1').bind(session.user_id).first();
  if (!user || !user.verifier || !safeEqual(await hmac(user.salt, key), user.verifier)) throw new HttpError(403, 'wrong_password');
}

async function changePassword(request, env, session) {
  const { key, newKey } = await readAuth(request, ['key', 'newKey']);
  await confirmPassword(env, session, key);
  const salt = randomHex(16);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET salt = ?1, verifier = ?2 WHERE id = ?3').bind(salt, await hmac(salt, newKey), session.user_id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND token_hash <> ?2').bind(session.user_id, session.token_hash),
  ]);
  return json({ ok: true });
}

async function deleteAccount(request, env, session) {
  // Nalozi preko Google-a i GitHub-a nemaju lozinku
  if (session.has_password) {
    const { key } = await readAuth(request, ['key']);
    await confirmPassword(env, session, key);
  }
  await env.DB.batch(
    ['DELETE FROM user_data WHERE user_id = ?1', 'DELETE FROM sessions WHERE user_id = ?1', 'DELETE FROM users WHERE id = ?1'].map((sql) =>
      env.DB.prepare(sql).bind(session.user_id)
    )
  );
  return json({ ok: true });
}

// ---------- Prijava preko Google-a i GitHub-a ----------
// OAuth 2.0 sa PKCE. Servis radi tek kada su postavljene njegove tajne (npr. GOOGLE_CLIENT_ID i GOOGLE_CLIENT_SECRET, vidi README).
// Nalog se vezuje za stalni ID korisnika kod servisa, nikad za mejl: mejlovi naloga sa lozinkom nisu provereni,
// pa bi spajanje po mejlu omogućilo da neko unapred zauzme tuđi nalog.

const PROVIDERS = {
  google: {
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    params: { scope: 'openid email', prompt: 'select_account' },
    // id_token stiže direktno od Google-a preko HTTPS-a, pa potpis ne mora posebno da se proverava
    async profile(tokens, clientId, nonce) {
      const part = String(tokens.id_token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (ch) => ch.charCodeAt(0))));
      const ok = ['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) && c.aud === clientId && c.exp * 1000 > Date.now() && c.nonce === nonce;
      if (!ok) throw new Error('id_token');
      return { id: c.sub, name: c.email };
    },
  },
  github: {
    label: 'GitHub',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    params: { prompt: 'select_account' }, // bez scope-a: samo javni profil
    async profile(tokens) {
      const res = await fetch('https://api.github.com/user', {
        headers: { authorization: 'Bearer ' + tokens.access_token, accept: 'application/vnd.github+json', 'user-agent': 'CiklusChart/1.0' },
      });
      if (!res.ok) throw new Error('github user ' + res.status);
      const u = await res.json();
      return { id: u.id, name: u.login };
    },
  },
};

function credentials(env, id) {
  const clientId = (env[id.toUpperCase() + '_CLIENT_ID'] || '').trim();
  const secret = (env[id.toUpperCase() + '_CLIENT_SECRET'] || '').trim();
  return clientId && secret ? { clientId, secret } : null;
}

// Kolačići žive samo tokom prijave i nisu dostupni skriptama. Prefiks __Host- radi samo preko HTTPS-a (lokalno je HTTP).
const cookieName = (url, name) => (url.protocol === 'https:' ? '__Host-' : '') + name;
const setCookie = (url, name, value, maxAge, sameSite) =>
  `${cookieName(url, name)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;
function getCookie(request, url, name) {
  const prefix = cookieName(url, name) + '=';
  const part = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(prefix));
  return part ? part.slice(prefix.length) : '';
}

const callbackUrl = (url, id) => `${url.origin}/api/auth/${id}/callback`;

// 1. Aplikacija traži adresu za prijavu (POST, da tuđ link ne može da pokrene prijavu umesto korisnika)
async function startExternal(request, env, url, id) {
  await limit(env.AUTH_LIMIT, 'o' + clientIp(request));
  const cred = credentials(env, id);
  if (!cred) throw new HttpError(404, 'not_found');
  const [state, verifier, nonce] = [randomHex(32), randomHex(32), randomHex(16)];
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const target = new URL(PROVIDERS[id].authorizeUrl);
  target.search = new URLSearchParams({
    ...PROVIDERS[id].params,
    client_id: cred.clientId,
    redirect_uri: callbackUrl(url, id),
    response_type: 'code',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const res = json({ url: target.href });
  res.headers.append('set-cookie', setCookie(url, 'cc_oauth', [id, state, verifier, nonce].join('.'), 600, 'Lax'));
  return res;
}

// 2. Servis vraća korisnika ovde. Prijava se završava u aplikaciji (korak 3), da token ne bi bio u adresi.
async function externalCallback(request, env, url, id) {
  const back = (result, ...cookies) => {
    const res = new Response(null, { status: 302, headers: { location: '/#auth=' + result, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    for (const c of [setCookie(url, 'cc_oauth', '', 0, 'Lax'), ...cookies]) res.headers.append('set-cookie', c);
    return res;
  };
  try {
    await limit(env.AUTH_LIMIT, 'c' + clientIp(request));
    const cred = credentials(env, id);
    const [forId, state, verifier, nonce] = getCookie(request, url, 'cc_oauth').split('.');
    if (!cred || forId !== id || !state || !safeEqual(state, url.searchParams.get('state') || '')) return back('auth_failed');
    if (url.searchParams.get('error') === 'access_denied') return back('cancelled');
    const code = url.searchParams.get('code');
    if (!code) return back('auth_failed');

    const tokenRes = await fetch(PROVIDERS[id].tokenUrl, {
      method: 'POST',
      headers: { accept: 'application/json', 'user-agent': 'CiklusChart/1.0' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: cred.clientId,
        client_secret: cred.secret,
        redirect_uri: callbackUrl(url, id),
        code_verifier: verifier,
      }),
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || tokens.error) throw new Error(`${id} token: ${tokens.error || tokenRes.status}`);
    const profile = await PROVIDERS[id].profile(tokens, cred.clientId, nonce);
    if (!/^[\w-]{1,255}$/.test(String(profile.id ?? '')) || !profile.name) throw new Error(id + ' profile');
    const userId = await externalUser(request, env, id, profile);
    return back('ok', setCookie(url, 'cc_ticket', await newSession(env, userId), 120, 'Strict'));
  } catch (err) {
    if (err instanceof HttpError) return back(err.code);
    console.error(err);
    return back('auth_failed');
  }
}

async function externalUser(request, env, id, profile) {
  // Dvotačka i razmak nisu dozvoljeni u običnim imenima, pa se ovi nalozi ne mogu pomešati sa nalozima sa lozinkom
  const key = id + ':' + profile.id;
  const find = () => env.DB.prepare('SELECT id FROM users WHERE name_key = ?1').bind(key).first();
  const known = await find();
  if (known) return known.id;
  if (env.SIGNUPS === 'closed') throw new HttpError(403, 'signups_closed');
  const now = Date.now();
  await countSignup(request, env, now);
  const row = await env.DB.prepare(
    "INSERT INTO users (name_key, username, salt, verifier, created_at) VALUES (?1, ?2, '', '', ?3) ON CONFLICT (name_key) DO NOTHING RETURNING id"
  )
    .bind(key, `${profile.name} (${PROVIDERS[id].label})`, now)
    .first();
  return (row || (await find())).id;
}

// 3. Aplikacija preuzima token iz kolačića
async function finishExternal(request, env, url) {
  const token = getCookie(request, url, 'cc_ticket');
  const session = await findSession(env, token);
  const res = json({ token, username: session.username });
  res.headers.append('set-cookie', setCookie(url, 'cc_ticket', '', 0, 'Strict'));
  return res;
}

// ---------- Sesije ----------
// Token je nasumičan i poznat samo uređaju; u bazi je njegov SHA-256.

async function newSession(env, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)').bind(await sha256(token), userId, now, now + SESSION_MS),
    env.DB.prepare(
      'DELETE FROM sessions WHERE user_id = ?1 AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)'
    ).bind(userId, MAX_SESSIONS),
  ]);
  return token;
}

async function requireSession(request, env) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') || '');
  return findSession(env, m && m[1]);
}

async function findSession(env, token) {
  const session =
    token &&
    (await env.DB.prepare(
      "SELECT s.token_hash, s.user_id, u.username, u.verifier <> '' AS has_password FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2"
    )
      .bind(await sha256(token), Date.now())
      .first());
  if (!session) throw new HttpError(401, 'unauthorized');
  return session;
}

// ---------- Crteži i podešavanja ----------

async function getState(env, userId, username) {
  const { results } = await env.DB.prepare('SELECT k, v, updated_at FROM user_data WHERE user_id = ?1').bind(userId).all();
  // Vrednosti su proverene pri upisu, pa se JSON samo spaja (bez ponovnog parsiranja velikih crteža)
  let settings = 'null';
  const drawings = [];
  const updatedAt = {};
  for (const row of results) {
    updatedAt[row.k] = row.updated_at;
    if (row.k === 'settings') settings = row.v;
    else drawings.push(JSON.stringify(row.k.slice('drawings:'.length)) + ':' + row.v);
  }
  return rawJson(`{"username":${JSON.stringify(username)},"settings":${settings},"drawings":{${drawings.join(',')}},"updatedAt":${JSON.stringify(updatedAt)}}`);
}

async function putValue(request, env, userId, key, maxBytes, isValid) {
  const value = await readJson(request, maxBytes);
  if (!isValid(value)) throw new HttpError(400, 'invalid');
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO user_data (user_id, k, v, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (user_id, k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at'
  )
    .bind(userId, key, JSON.stringify(value), now)
    .run();
  return json({ ok: true, updatedAt: now });
}

// ---------- Tržišni podaci: FRED ----------
// Podaci S&P 500 su zaštićeni (S&P Dow Jones Indices) i FRED ih daje za ličnu upotrebu. Zato svaki korisnik koristi svoj besplatan
// FRED ključ (Podešavanja → Podaci), a odgovor ide samo njemu i ne kešira se na serveru. Keš je na njegovom uređaju.
const FRED_SERIES = new Set(['SP500']);

async function fredSeries(env, url, userId) {
  const id = url.searchParams.get('id') || '';
  if (!FRED_SERIES.has(id)) throw new HttpError(400, 'unknown_series');
  const row = await env.DB.prepare("SELECT v FROM user_data WHERE user_id = ?1 AND k = 'settings'").bind(userId).first();
  const apiKey = String((row && JSON.parse(row.v).fredKey) || '').trim();
  if (!apiKey) throw new HttpError(503, 'no_fred_key');
  if (!/^[0-9a-z]{32}$/.test(apiKey)) throw new HttpError(503, 'bad_fred_key');
  const from = url.searchParams.get('from') || '';
  const source =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${id}&file_type=json&api_key=${apiKey}` +
    (/^\d{4}-\d{2}-\d{2}$/.test(from) ? `&observation_start=${from}` : ''); // bez `from`: cela istorija (10 godina)
  const upstream = await fetch(source, { headers: { 'user-agent': 'CiklusChart/1.0 (personal charting app)' } });
  if (!upstream.ok) {
    // FRED vraća 400 sa porukom o api_key kada ključ nije ispravan
    const text = await upstream.text().catch(() => '');
    if (upstream.status < 500 && /api_key/i.test(text)) throw new HttpError(503, 'bad_fred_key');
    throw new HttpError(502, 'upstream');
  }
  const data = await upstream.json();
  const t = [];
  const c = [];
  for (const o of data.observations || []) {
    const x = parseFloat(o.value); // "." = praznik, nema vrednosti
    const d = o.date || '';
    if (d.length !== 10 || !(x > 0)) continue;
    t.push(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000);
    c.push(x);
  }
  return json({ id, t, c });
}

// ---------- Pomoćno ----------

const clientIp = (request) => request.headers.get('cf-connecting-ip') || 'local';
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

async function limit(limiter, key) {
  if (limiter && !(await limiter.limit({ key })).success) throw new HttpError(429, 'too_many');
}

async function readJson(request, maxBytes) {
  if (Number(request.headers.get('content-length')) > maxBytes) throw new HttpError(413, 'too_large');
  const text = await request.text();
  if (text.length > maxBytes || enc.encode(text).length > maxBytes) throw new HttpError(413, 'too_large');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid');
  }
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

// Oba teksta su heksadecimalni sažeci iste dužine
function safeEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function rawJson(text, status = 200) {
  return new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
const json = (data, status = 200) => rawJson(JSON.stringify(data), status);
