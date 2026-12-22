// RubiVault cloud: a public MCP server and sync service. No accounts and no database besides Durable Objects.
//
// Every vault is its own Durable Object (class Session, binding SESSIONS), named "v:<vault id>".
//   rvd_<vault>_<secret>         device credential: the app that owns the vault (sync, connections, activity)
//   rva_<vault>_<conn>_<secret>  bearer token of one AI connection
//   rvo_ / rvr_                  short-lived OAuth access token / refresh token of one AI connection
// Only SHA-256 hashes of these are stored. An MCP link holds ids, never a credential.
import { DurableObject } from 'cloudflare:workers';
import { oauth, pick, secret, serverMetadata, sha256, page } from './oauth.js';
import { ARCHIVE, INSTRUCTIONS, PROTOCOLS, Problem, TOOLS, assertWritable, baseName, checkArgs, cleanPath, isWrite, toolList } from './tools.js';

const KB = 1024;
const MAX_BODY = 8 * KB * KB;
const MAX_NOTE = 1900 * KB; // a Durable Object row holds up to 2 MB
const MAX_NOTES = 20_000;
const MAX_VAULT = 200 * KB * KB;
const PAGE = 1500 * KB;
const MAX_CONNECTIONS = 20;
const KEEP_ACTIVITY = 1000;
const CALLS_PER_MINUTE = 240;
const MINUTE = 60_000;
const REQUEST_LIFE = 10 * MINUTE;
const MAX_REQUESTS = 5; // waiting for the owner, per link
const ACCESS_LIFE = 60 * MINUTE;
const REFRESH_LIFE = 90 * 24 * 60 * MINUTE;

const V = '[a-z2-7]{26}';
const C = '[a-z2-7]{16}';
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const RE = {
  mcp: new RegExp(`^/mcp/(${V})/(${C})/?$`),
  oauth: new RegExp(`^/oauth/(${V})/(${C})/(register|authorize|wait|token)$`),
  resource: new RegExp(`^/\\.well-known/oauth-protected-resource/mcp/(${V})/(${C})/?$`),
  server: new RegExp(`^/\\.well-known/(?:oauth-authorization-server|openid-configuration)/oauth/(${V})/(${C})/?$`),
  serverInside: new RegExp(`^/oauth/(${V})/(${C})/\\.well-known/(?:oauth-authorization-server|openid-configuration)$`),
  device: new RegExp(`^rvd_(${V})_[0-9a-f]{64}$`),
  ai: new RegExp(`^rv([ao])_(${V})_(${C})_[0-9a-f]{64}$`),
};

const CORS = {
  'access-control-allow-origin': '*', // safe: credentials are bearer tokens, never cookies
  'access-control-expose-headers': 'www-authenticate, mcp-protocol-version',
};
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { ...CORS, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

const utf8 = new TextEncoder();
const size = (s) => utf8.encode(s).length;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) return json({ error: 'Use https' }, 403);
    if (request.method === 'OPTIONS')
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS,
          'access-control-allow-methods': 'GET, POST, PATCH, DELETE',
          'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
          'access-control-max-age': '86400',
        },
      });
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'Too large' }, 413);
    try {
      return await route(request, env, url);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Refused(413, 'Too large');
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new Refused(400, 'Invalid JSON');
  }
}

// The newest builds, published by .github/workflows/build-app.yml. Too big for static assets, so they are passed through.
const RELEASE = 'https://github.com/nexusrubi/Rubi-Vault/releases/download/app-latest/';
const DOWNLOADS = {
  '/download/RubiVault.apk': { file: 'RubiVault.apk', type: 'application/vnd.android.package-archive' },
  '/download/RubiVault.ipa': { file: 'RubiVault-unsigned.ipa', type: 'application/octet-stream' },
};

async function download(request, { file, type }) {
  const range = request.headers.get('range');
  const from = await fetch(RELEASE + file, { method: request.method, headers: { 'user-agent': 'RubiVault', ...(range && { range }) } }).catch(() => null);
  if (!from?.ok) {
    await from?.body?.cancel();
    return page('Almost ready', '<p>A new version is being built. Try again in a few minutes.</p><a class="button" href="/#get">Back to RubiVault</a>', 503);
  }
  const headers = new Headers({
    'content-type': type,
    'content-disposition': `attachment; filename="${file.replace('-unsigned', '')}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  for (const h of ['content-length', 'content-range', 'accept-ranges', 'etag']) if (from.headers.has(h)) headers.set(h, from.headers.get(h));
  return new Response(from.body, { status: from.status, headers });
}

async function route(request, env, url) {
  const { pathname, origin } = url;
  const vaultOf = (id) => env.SESSIONS.getByName(`v:${id}`);
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const limited = (what, max, seconds) => env.SESSIONS.getByName(`limit:${what}:${ip}`).hit(max, seconds);
  const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1].trim() ?? '';
  let m;

  if (pathname === '/health') return new Response('RubiVault MCP. Open Connect AI in the RubiVault app to get your link.', { headers: CORS });

  if (Object.hasOwn(DOWNLOADS, pathname) && ['GET', 'HEAD'].includes(request.method)) return download(request, DOWNLOADS[pathname]);

  /* ----- Discovery and sign-in for MCP clients ----- */
  if ((m = pathname.match(RE.resource)))
    return json({
      resource: `${origin}/mcp/${m[1]}/${m[2]}`,
      authorization_servers: [`${origin}/oauth/${m[1]}/${m[2]}`],
      bearer_methods_supported: ['header'],
      scopes_supported: ['vault.read', 'vault.write'],
      resource_name: 'RubiVault',
    });
  if ((m = pathname.match(RE.server) ?? pathname.match(RE.serverInside))) return json(serverMetadata(origin, m[1], m[2]));
  if ((m = pathname.match(RE.oauth)))
    return oauth(request, { origin, vault: m[1], conn: m[2], action: m[3], session: vaultOf(m[1]), limited });

  /* ----- MCP, and note upload for scripts ----- */
  m = pathname.match(RE.mcp);
  if (m || pathname === '/mcp' || pathname === '/notes') {
    const token = bearer.match(RE.ai);
    const denied = () =>
      json({ error: 'Not connected. Sign in, or send a bearer token from Connect AI in the app.' }, 401, {
        'www-authenticate': m
          ? `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/${m[1]}/${m[2]}", scope="vault.read vault.write"`
          : 'Bearer',
      });
    // A token only works on the link it was made for.
    if (!token || (m && (m[1] !== token[2] || m[2] !== token[3]))) return denied();
    const session = vaultOf(token[2]);
    const auth = { conn: token[3], oauth: token[1] === 'o', hash: await sha256(bearer) };
    if (request.method !== 'POST') return (await session.authorized(auth)) ? json({ error: 'Use POST' }, 405, { allow: 'POST' }) : denied();
    const body = await readJson(request);
    const version = request.headers.get('mcp-protocol-version');
    if (version && !PROTOCOLS.includes(version)) return json({ error: `Unsupported protocol version: ${version}` }, 400);
    const out = pathname === '/notes' ? await session.upload(auth, body) : await session.mcp(auth, body);
    if (out.status === 401) return denied();
    return out.body === undefined ? new Response(null, { status: out.status, headers: CORS }) : json(out.body, out.status);
  }

  /* ----- The app ----- */
  if (pathname === '/api/vaults' && request.method === 'POST') {
    if (await limited('vaults', 20, 3600)) throw new Refused(429, 'Too many new vaults from this network. Try again later.');
    const vault = pick(BASE32, 26);
    const token = `rvd_${vault}_${secret()}`;
    if (!(await vaultOf(vault).setup(await sha256(token)))) throw new Refused(500, 'Try again');
    return json({ vault, token }, 201);
  }
  if (pathname.startsWith('/api/')) {
    const vault = bearer.match(RE.device)?.[1];
    if (!vault) throw new Refused(401, 'Wrong or missing device credential');
    const device = await sha256(bearer);
    const session = vaultOf(vault);
    const [, , what, id, action] = pathname.split('/');
    const call = `${request.method} ${[what, id && ':id', action].filter(Boolean).join('/')}`;
    const withLink = (c) => ({ ...c, link: `${origin}/mcp/${vault}/${c.id}` });
    const newKeys = async () => {
      const conn = pick(BASE32, 16);
      const token = `rva_${vault}_${conn}_${secret()}`;
      return { conn, token, hash: await sha256(token) };
    };
    let out;
    switch (call) {
      case 'POST sync':
        out = await session.sync(device, await readJson(request));
        break;
      case 'GET connections':
        out = await session.connections(device);
        if (out) out = { connections: out.map(withLink) };
        break;
      case 'POST connections': {
        const keys = await newKeys();
        out = await session.addConnection(device, keys.conn, keys.hash, await readJson(request));
        if (out && !out.error) out = { connection: withLink(out), token: keys.token };
        break;
      }
      case 'POST connections/:id/regenerate': {
        const keys = await newKeys();
        out = await session.regenerate(device, id, keys.conn, keys.hash);
        if (out && !out.error) out = { connection: withLink(out), token: keys.token };
        break;
      }
      case 'POST connections/:id/code':
        throw new Refused(410, 'Update RubiVault. Codes were replaced by an Approve button.');
      case 'GET requests':
        out = await session.requests(device);
        break;
      case 'POST requests/:id/approve':
      case 'POST requests/:id/deny':
        out = await session.answer(device, id, action === 'approve');
        break;
      case 'PATCH connections/:id':
        out = await session.setAccess(device, id, (await readJson(request)).access);
        if (out && !out.error) out = { connection: withLink(out) };
        break;
      case 'DELETE connections/:id':
        out = await session.disconnect(device, id);
        break;
      case 'GET activity':
        out = await session.activity(device);
        break;
      case 'POST import':
        out = await importShared(env, session, device, (await readJson(request)).token);
        break;
      case 'DELETE vault':
        out = await session.erase(device);
        break;
      default:
        throw new Refused(404, 'Not found');
    }
    if (!out) throw new Refused(401, 'This cloud vault no longer exists or this device lost access to it');
    return json(out, out.error ? (out.status ?? 400) : 200);
  }
  throw new Refused(404, 'Not found');
}

/**
 * Before vaults were separate, everyone with VAULT_TOKEN shared the object named "vault".
 * That token no longer opens anything; it only lets its owner copy those notes into their own vault.
 */
async function importShared(env, session, device, token) {
  if (!(await session.owns(device))) return null;
  const real = env.VAULT_TOKEN ?? '';
  if (real.length < 24 || typeof token !== 'string' || (await sha256(token)) !== (await sha256(real)))
    return { error: 'That is not the old vault token.', status: 403 };
  const old = env.SESSIONS.getByName('vault');
  let added = 0;
  for (let after = ''; ; ) {
    const notes = await old.sharedNotes(after);
    if (!notes.length) return { added };
    const r = await session.importNotes(device, notes);
    if (r.error) return r;
    added += r.added;
    after = notes.at(-1).path;
  }
}

/* ---------- One vault ---------- */

export class Session extends DurableObject {
  #ready; // does this vault exist?
  #usage; // { notes, bytes }
  #calls = new Map(); // connection id -> { minute, count }

  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Nothing is written here: asking for a made-up vault must not create one.
    this.#ready = this.#has('meta');
    if (this.#ready && !this.#has('requests')) this.#addRequests(); // vaults from before the Approve button
  }

  /** Sign-ins waiting for the owner. `ok`: null until answered, then 1 or 0. */
  #addRequests() {
    this.sql.exec(`CREATE TABLE requests (hash TEXT PRIMARY KEY, conn TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL,
      challenge TEXT NOT NULL, name TEXT NOT NULL, place TEXT NOT NULL, number TEXT NOT NULL, expires INTEGER NOT NULL, ok INTEGER)`);
  }

  #has(table) {
    return this.#rows("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;
  }
  #rows(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }
  #tx(fn) {
    return this.ctx.storage.transactionSync(fn);
  }
  /** Runs fn; a Problem becomes { error }. */
  #try(fn) {
    try {
      return this.#tx(fn);
    } catch (e) {
      this.#usage = undefined; // the transaction was rolled back
      if (e instanceof Problem) return { error: e.message };
      throw e;
    }
  }
  #meta(key) {
    return this.#rows('SELECT value FROM meta WHERE key = ?', key)[0]?.value;
  }

  /* ----- Rate limits (objects named "limit:...") ----- */

  async hit(max, seconds) {
    const n = ((await this.ctx.storage.get('hits')) ?? 0) + 1;
    if (n === 1) await this.ctx.storage.setAlarm(Date.now() + seconds * 1000);
    if (n <= max + 1) await this.ctx.storage.put('hits', n);
    return n > max;
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }

  /* ----- The old shared vault (object named "vault") ----- */

  sharedNotes(after) {
    if (this.#ready || !this.#has('notes')) return [];
    const out = [];
    let bytes = 0;
    for (const n of this.sql.exec('SELECT path, text FROM notes WHERE path > ? ORDER BY path', after)) {
      out.push(n);
      if ((bytes += n.text.length) > PAGE) break;
    }
    return out;
  }

  /* ----- Owner ----- */

  setup(device) {
    if (this.#ready || this.#has('notes')) return false;
    this.#tx(() => {
      this.sql.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value) WITHOUT ROWID;
        -- NOCASE: two notes can't differ only by case, which phones and Windows can't store.
        CREATE TABLE notes (path TEXT PRIMARY KEY COLLATE NOCASE, text TEXT NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX notes_rev ON notes (rev);
        CREATE TABLE connections (id TEXT PRIMARY KEY, name TEXT NOT NULL, access TEXT NOT NULL, token TEXT NOT NULL,
          created INTEGER NOT NULL, used INTEGER, client TEXT);
        CREATE TABLE codes (hash TEXT PRIMARY KEY, conn TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL,
          challenge TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE tokens (hash TEXT PRIMARY KEY, conn TEXT NOT NULL, family TEXT NOT NULL, client TEXT NOT NULL,
          kind TEXT NOT NULL, expires INTEGER NOT NULL, replaced INTEGER);
        CREATE TABLE activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, conn TEXT NOT NULL,
          name TEXT NOT NULL, tool TEXT NOT NULL, target TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT);
      `);
      this.#addRequests();
      this.sql.exec("INSERT INTO meta VALUES ('device', ?), ('rev', 0), ('client_key', ?)", device, secret());
    });
    return (this.#ready = true);
  }

  owns(device) {
    return this.#ready && this.#meta('device') === device;
  }

  async erase(device) {
    if (!this.owns(device)) return null;
    this.#ready = false;
    this.#usage = undefined;
    await this.ctx.storage.deleteAll();
    return { erased: true };
  }

  /* ----- Connections ----- */

  #connection(id) {
    const c = this.#rows('SELECT * FROM connections WHERE id = ?', String(id))[0];
    return c && { id: c.id, name: c.name, access: c.access, created: c.created, used: c.used, client: c.client };
  }

  connections(device) {
    if (!this.owns(device)) return null;
    return this.#rows('SELECT id FROM connections ORDER BY created').map((c) => this.#connection(c.id));
  }

  addConnection(device, id, hash, { name, access } = {}) {
    if (!this.owns(device)) return null;
    if (access !== 'read' && access !== 'write') return { error: 'access must be "read" or "write"' };
    if (typeof name !== 'string' || !name.trim()) return { error: 'name is missing' };
    if (this.#rows('SELECT id FROM connections').length >= MAX_CONNECTIONS) return { error: 'Too many connections. Disconnect one first.' };
    this.sql.exec('INSERT INTO connections (id, name, access, token, created) VALUES (?, ?, ?, ?, ?)', id, name.trim().slice(0, 40), access, hash, Date.now());
    return this.#connection(id);
  }

  /** New links get the name of the first AI that connects, for the list and the activity log. */
  #nameAfter(id, client) {
    const name = String(client ?? '').trim().slice(0, 40);
    if (name) this.sql.exec("UPDATE connections SET name = ? WHERE id = ? AND name = 'New link'", name, id);
  }

  #revoke(id) {
    for (const t of ['tokens', 'codes', 'requests']) this.sql.exec(`DELETE FROM ${t} WHERE conn = ?`, id);
    this.sql.exec('DELETE FROM connections WHERE id = ?', id);
    this.#calls.delete(id);
  }

  /** New link and token; everything made for the old link stops working at once. */
  regenerate(device, old, id, hash) {
    if (!this.owns(device)) return null;
    const c = this.#connection(old);
    if (!c) return { error: 'No such connection', status: 404 };
    this.#tx(() => {
      this.#revoke(old);
      this.sql.exec('INSERT INTO connections (id, name, access, token, created) VALUES (?, ?, ?, ?, ?)', id, c.name, c.access, hash, c.created);
    });
    return this.#connection(id);
  }

  disconnect(device, id) {
    if (!this.owns(device)) return null;
    this.#tx(() => this.#revoke(id));
    return { disconnected: true };
  }

  setAccess(device, id, access) {
    if (!this.owns(device)) return null;
    if (access !== 'read' && access !== 'write') return { error: 'access must be "read" or "write"' };
    this.sql.exec('UPDATE connections SET access = ? WHERE id = ?', access, id);
    return this.#connection(id) ?? { error: 'No such connection', status: 404 };
  }

  activity(device) {
    if (!this.owns(device)) return null;
    return { activity: this.#rows('SELECT id, at, conn, name, tool, target, ok, detail FROM activity ORDER BY id DESC LIMIT 100') };
  }

  #log(c, tool, target, ok, detail = null) {
    this.sql.exec('INSERT INTO activity (at, conn, name, tool, target, ok, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      Date.now(), c.id, c.name, tool, String(target ?? '').slice(0, 200), ok ? 1 : 0, detail?.slice(0, 200) ?? null);
    this.sql.exec('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - ?', KEEP_ACTIVITY);
  }

  /* ----- OAuth (see oauth.js) ----- */

  async #sign(data) {
    const key = await crypto.subtle.importKey('raw', utf8.encode(this.#meta('client_key')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(data)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** The client id carries its own signed registration, so strangers can't fill the vault with rows. */
  async registerClient(conn, info) {
    if (!this.#ready || !this.#connection(conn)) return null;
    const data = btoa(String.fromCharCode(...utf8.encode(JSON.stringify(info)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    return `${data}.${await this.#sign(`${conn}.${data}`)}`;
  }

  async client(conn, id) {
    if (!this.#ready) return null;
    const [data, sig] = String(id).split('.');
    if (!sig || (await this.#sign(`${conn}.${data}`)) !== sig) return null;
    const c = this.#connection(conn);
    if (!c) return null;
    const info = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0))));
    return { ...info, access: c.access, connection: c.name };
  }

  /** Remembers a sign-in until the owner answers it in the app. Returns the number both screens show. */
  askOwner(conn, { request, client, redirect, challenge, name, place }) {
    if (!this.#ready || !this.#connection(conn)) return null;
    const number = String(crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000);
    this.#tx(() => {
      this.sql.exec('DELETE FROM requests WHERE expires < ?', Date.now());
      this.sql.exec('DELETE FROM requests WHERE conn = ? AND hash NOT IN (SELECT hash FROM requests WHERE conn = ? ORDER BY expires DESC LIMIT ?)', conn, conn, MAX_REQUESTS - 1);
      this.sql.exec('INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)', request, conn, client, redirect, challenge, name, place, number, Date.now() + REQUEST_LIFE);
    });
    return number;
  }

  #request(conn, hash) {
    return this.#rows('SELECT * FROM requests WHERE hash = ? AND conn = ? AND expires > ?', hash, conn, Date.now())[0];
  }

  requestState(conn, hash) {
    const r = this.#ready && this.#request(conn, hash);
    return !r ? 'gone' : r.ok === null ? 'waiting' : r.ok ? 'approved' : 'denied';
  }

  #waiting() {
    return this.#rows(
      `SELECT r.hash AS id, r.name, r.place, r.number, r.expires, c.access FROM requests r JOIN connections c ON c.id = r.conn
       WHERE r.ok IS NULL AND r.expires > ? ORDER BY r.expires DESC`, Date.now());
  }

  requests(device) {
    return this.owns(device) ? { requests: this.#waiting() } : null;
  }

  answer(device, id, ok) {
    if (!this.owns(device)) return null;
    const done = this.sql.exec('UPDATE requests SET ok = ? WHERE hash = ? AND ok IS NULL AND expires > ?', ok ? 1 : 0, String(id), Date.now()).rowsWritten;
    if (done && ok) {
      const r = this.#rows('SELECT conn, name FROM requests WHERE hash = ?', String(id))[0];
      this.#nameAfter(r.conn, r.name);
    }
    return done ? { requests: this.#waiting() } : { error: 'This request ran out. Connect again from the AI app.', status: 410 };
  }

  /** Turns an approved request into a code for the client, once, and only for the exact sign-in the owner saw. */
  redeem(conn, { request, code, client, redirect, challenge }) {
    if (!this.#ready) return { state: 'gone' };
    return this.#tx(() => {
      const r = this.#request(conn, request);
      if (!r || r.client !== client || r.redirect !== redirect || r.challenge !== challenge) return { state: 'gone' };
      if (r.ok === null) return { state: 'waiting', number: r.number };
      this.sql.exec('DELETE FROM requests WHERE hash = ?', request);
      if (!r.ok) return { state: 'denied' };
      this.sql.exec('INSERT INTO codes VALUES (?, ?, ?, ?, ?, ?)', code, conn, client, redirect, challenge, Date.now() + MINUTE);
      return { state: 'approved' };
    });
  }

  #issue(conn, family, client, next) {
    const now = Date.now();
    this.sql.exec('DELETE FROM tokens WHERE expires < ?', now);
    this.sql.exec("INSERT INTO tokens VALUES (?, ?, ?, ?, 'access', ?, NULL), (?, ?, ?, ?, 'refresh', ?, NULL)",
      next.access, conn, family, client, now + ACCESS_LIFE, next.refresh, conn, family, client, now + REFRESH_LIFE);
    return { access: this.#connection(conn).access, expires: ACCESS_LIFE / 1000 };
  }

  exchangeCode(conn, { code, client, redirect, challenge, next }) {
    if (!this.#ready) return null;
    return this.#tx(() => {
      const c = this.#rows('SELECT * FROM codes WHERE hash = ? AND conn = ?', code, conn)[0];
      this.sql.exec('DELETE FROM codes WHERE hash = ? OR expires < ?', code, Date.now());
      if (!c || c.expires < Date.now() || c.client !== client || c.challenge !== challenge || (redirect !== null && redirect !== c.redirect)) return null;
      return this.#issue(conn, next.refresh, client, next);
    });
  }

  exchangeRefresh(conn, { refresh, client, next }) {
    if (!this.#ready) return null;
    return this.#tx(() => {
      const t = this.#rows("SELECT * FROM tokens WHERE hash = ? AND conn = ? AND kind = 'refresh'", refresh, conn)[0];
      if (!t || t.expires < Date.now() || t.client !== client) return null;
      // An old refresh token used again means it leaked: sign that client out. A minute of grace covers network retries.
      if (t.replaced && Date.now() - t.replaced > MINUTE) {
        this.sql.exec('DELETE FROM tokens WHERE family = ?', t.family);
        return null;
      }
      this.sql.exec('UPDATE tokens SET replaced = COALESCE(replaced, ?) WHERE hash = ?', Date.now(), refresh);
      return this.#issue(conn, t.family, client, next);
    });
  }

  /* ----- MCP ----- */

  authorized({ conn, oauth: isOauth, hash }) {
    if (!this.#ready) return null;
    const ok = isOauth
      ? this.#rows("SELECT 1 FROM tokens WHERE hash = ? AND conn = ? AND kind = 'access' AND expires > ?", hash, conn, Date.now()).length
      : this.#rows('SELECT 1 FROM connections WHERE id = ? AND token = ?', conn, hash).length;
    return ok ? this.#connection(conn) : null;
  }

  #busy(id) {
    const minute = Math.floor(Date.now() / MINUTE);
    const c = this.#calls.get(id);
    if (c?.minute !== minute) this.#calls.set(id, { minute, count: 1 });
    else c.count++;
    return this.#calls.get(id).count > CALLS_PER_MINUTE;
  }

  mcp(auth, body) {
    const c = this.authorized(auth);
    if (!c) return { status: 401 };
    if (this.#busy(c.id)) return { status: 429, body: { error: 'Too many requests. Wait a minute.' } };
    if (!c.used || Date.now() - c.used > MINUTE) this.sql.exec('UPDATE connections SET used = ? WHERE id = ?', Date.now(), c.id);
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return { status: 400, body: rpcError(null, -32600, 'Invalid batch') };
      const replies = body.map((x) => this.#rpc(c, x)).filter(Boolean);
      return replies.length ? { status: 200, body: replies } : { status: 202 };
    }
    const reply = this.#rpc(c, body);
    return reply ? { status: 200, body: reply } : { status: 202 };
  }

  /** Answers one JSON-RPC message; null when it needs no answer. */
  #rpc(c, msg) {
    const id = msg?.id ?? null;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (!msg || msg.jsonrpc !== '2.0') return rpcError(id, -32600, 'Invalid request');
    if (msg.id === undefined || typeof msg.method !== 'string') return null;

    switch (msg.method) {
      case 'initialize': {
        const { protocolVersion, clientInfo } = msg.params ?? {};
        this.#nameAfter(c.id, clientInfo?.title ?? clientInfo?.name);
        if (typeof clientInfo?.name === 'string') this.sql.exec('UPDATE connections SET client = ? WHERE id = ?', clientInfo.name.slice(0, 80), c.id);
        return ok({
          protocolVersion: PROTOCOLS.includes(protocolVersion) ? protocolVersion : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'rubi-vault', title: 'RubiVault', version: '2.0.0' },
          instructions: INSTRUCTIONS + (c.access === 'write' ? '' : ' This connection can only read.'),
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: toolList(c.access) });
      case 'tools/call': {
        const { name, arguments: args = {} } = msg.params ?? {};
        if (typeof name !== 'string' || !Object.hasOwn(TOOLS, name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const out = this.#try(() => {
          if (isWrite(name) && c.access !== 'write')
            throw new Problem('This connection can only read notes. The owner can allow changes under Connect AI in the app.');
          checkArgs(name, args);
          return { data: TOOLS[name][5](this, args) };
        });
        const target = args?.id ?? args?.note ?? args?.query ?? (args?.title ? `${args.folder ?? '00-Inbox'}/${args.title}` : args?.folder);
        this.#log(c, name, target, !out.error, out.error);
        if (out.error) return ok({ isError: true, content: [{ type: 'text', text: out.error }] });
        return ok({ content: [{ type: 'text', text: JSON.stringify(out.data) }], structuredContent: out.data });
      }
      default:
        return rpcError(id, -32601, `Unknown method: ${msg.method}`);
    }
  }

  /** Used by mcp/upload.mjs. Adds a note as it is; never replaces one. */
  upload(auth, body) {
    const c = this.authorized(auth);
    if (!c) return { status: 401 };
    if (c.access !== 'write') return { status: 403, body: { error: 'This connection can only read notes.' } };
    const out = this.#try(() => {
      if (typeof body?.text !== 'string') throw new Problem('Expected {path, text}.');
      const path = cleanPath(body.path);
      const row = this.#row(path);
      if (row && !row.deleted) return { exists: row.path };
      this.#put(path, body.text);
      return { added: path };
    });
    if (!out.exists) this.#log(c, 'upload', body?.path, !out.error, out.error);
    return { status: out.error ? 400 : 200, body: out };
  }

  /* ----- Notes. Every change gets the next revision number, which is what sync runs on. ----- */

  #row(path) {
    return this.#rows('SELECT path, text, rev, deleted FROM notes WHERE path = ?', path)[0];
  }

  #nextRev() {
    this.sql.exec("UPDATE meta SET value = value + 1 WHERE key = 'rev'");
    return this.#meta('rev');
  }

  #put(path, text) {
    const bytes = size(text);
    if (bytes > MAX_NOTE) throw new Problem(`Note is too long: ${path}`);
    this.#usage ??= this.#rows('SELECT COUNT(*) AS notes, COALESCE(SUM(LENGTH(CAST(text AS BLOB))), 0) AS bytes FROM notes WHERE deleted = 0')[0];
    const old = this.#row(path);
    const isNew = !old || old.deleted;
    const after = { notes: this.#usage.notes + (isNew ? 1 : 0), bytes: this.#usage.bytes + bytes - (isNew ? 0 : size(old.text)) };
    if ((isNew && after.notes > MAX_NOTES) || (after.bytes > MAX_VAULT && after.bytes > this.#usage.bytes)) throw new Problem('The cloud vault is full.');
    const rev = this.#nextRev();
    this.sql.exec(
      'INSERT INTO notes (path, text, rev) VALUES (?, ?, ?) ON CONFLICT (path) DO UPDATE SET path = excluded.path, text = excluded.text, rev = excluded.rev, deleted = 0',
      path, text, rev);
    this.#usage = after;
    return rev;
  }

  /** Leaves a marker so other copies of the vault learn that the note is gone from this path. */
  #drop(path) {
    this.#usage = undefined;
    const rev = this.#nextRev();
    this.sql.exec("UPDATE notes SET text = '', deleted = 1, rev = ? WHERE path = ?", rev, path);
    return rev;
  }

  /** Puts text at path, or next to it under a free name if another text is there. Returns whether it was added. */
  #addBeside(path, text, label) {
    for (let i = 1; ; i++) {
      const p = i === 1 ? path : `${path.slice(0, -3)} (${label}${i === 2 ? '' : ` ${i - 1}`}).md`;
      const row = this.#row(p);
      if (row && !row.deleted && row.text === text) return false;
      if (!row || row.deleted) {
        this.#put(p, text);
        return true;
      }
    }
  }

  importNotes(device, notes) {
    if (!this.owns(device)) return null;
    return this.#try(() => ({ added: notes.filter((n) => this.#addBeside(cleanPath(n.path), n.text, 'imported')).length }));
  }

  /**
   * Two-way sync. The app sends { since, changes: [{ path, text | null, base }] }, where base is the revision
   * its copy came from (0: new). A change is taken only if nobody else changed the note after base; otherwise
   * the reply holds the cloud's text and the app keeps both. Nothing is ever silently overwritten.
   */
  sync(device, { since = 0, changes = [] } = {}) {
    if (!this.owns(device)) return null;
    if (!Number.isInteger(since) || since < 0 || !Array.isArray(changes) || changes.length > 500) return { error: 'Bad sync request' };
    const results = changes.map((ch) => {
      const path = String(ch?.path);
      const r = this.#try(() => this.#apply(ch));
      return { path, ...r };
    });
    const top = this.#meta('rev');
    if (since > top) since = 0;
    const out = [];
    let bytes = 0;
    let more = false;
    for (const n of this.sql.exec('SELECT path, text, rev, deleted FROM notes WHERE rev > ? ORDER BY rev', since)) {
      if (bytes > PAGE) {
        more = true;
        break;
      }
      out.push({ path: n.path, text: n.deleted ? null : n.text, rev: n.rev });
      bytes += n.text.length + 100;
    }
    return { results, changes: out, cursor: more ? out.at(-1).rev : top, more, requests: this.#waiting() };
  }

  #apply(ch) {
    if (!ch || typeof ch.path !== 'string' || !(ch.text === null || typeof ch.text === 'string') || !Number.isInteger(ch.base)) throw new Problem('Bad change');
    const path = cleanPath(ch.path);
    if (path !== ch.path) throw new Problem(`Path not allowed: ${ch.path}`);
    const row = this.#row(path);
    const gone = !row || row.deleted;
    if (ch.text === null) {
      if (gone) return { rev: row?.rev ?? 0 };
      if (row.rev !== ch.base) return { conflict: { path: row.path, text: row.text, rev: row.rev } };
      return { rev: this.#drop(path) };
    }
    if (gone || row.rev === ch.base) return { rev: this.#put(path, ch.text) };
    if (row.text === ch.text) return { rev: row.rev };
    return { conflict: { path: row.path, text: row.text, rev: row.rev } };
  }

  /* ----- What the tools use ----- */

  all() {
    return this.#rows('SELECT path, text FROM notes WHERE deleted = 0 ORDER BY path').map((n) => ({ ...n, name: baseName(n.path) }));
  }

  list(folder = '') {
    const f = folder.replace(/^\/+|\/+$/g, '').toLowerCase();
    return this.#rows('SELECT path FROM notes WHERE deleted = 0 ORDER BY path').map((r) => r.path).filter((p) => !f || p.toLowerCase().startsWith(f + '/'));
  }

  /** Accepts a full path or just a note name, like a [[wiki link]]. */
  read(id) {
    const want = String(id).trim().replace(/\.md$/i, '').toLowerCase();
    const paths = this.list();
    const path = paths.find((p) => p.replace(/\.md$/i, '').toLowerCase() === want) ?? paths.find((p) => baseName(p).toLowerCase() === want);
    if (!path) throw new Problem(`Note not found: ${id}`);
    return { path, name: baseName(path), text: this.#row(path).text };
  }

  search(query, limit = 20) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return this.all()
      .map((n) => {
        const name = n.name.toLowerCase();
        const text = n.text.toLowerCase();
        if (!words.every((w) => name.includes(w) || text.includes(w))) return null;
        const score = words.reduce((s, w) => s + (name.includes(w) ? 10 : 0) + Math.min(text.split(w).length - 1, 5), 0);
        const at = Math.max(0, text.indexOf(words[0]) - 60);
        return { path: n.path, name: n.name, score, snippet: n.text.slice(at, at + 200).replace(/\s+/g, ' ').trim() };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  create(rel, text) {
    const path = cleanPath(rel);
    assertWritable(path);
    const row = this.#row(path);
    if (row && !row.deleted) throw new Problem(`Note already exists: ${row.path}`);
    this.#put(path, text);
    return path;
  }

  append(id, text) {
    const n = this.read(id);
    assertWritable(n.path);
    this.#put(n.path, n.text + (n.text.endsWith('\n') || !n.text ? '' : '\n') + text + '\n');
    return n.path;
  }

  edit(id, oldText, newText) {
    const n = this.read(id);
    assertWritable(n.path);
    if (!oldText) throw new Problem('old_text is empty.');
    const count = n.text.split(oldText).length - 1;
    if (count !== 1) throw new Problem(`old_text must appear exactly once in ${n.path}; found ${count}.`);
    this.#put(n.path, n.text.replace(oldText, () => newText));
    return n.path;
  }

  /** Notes are never deleted; they move to the archive. */
  archive(id) {
    const n = this.read(id);
    assertWritable(n.path);
    const taken = new Set(this.list(ARCHIVE).map((p) => p.toLowerCase()));
    let target = `${ARCHIVE}/${n.name}.md`;
    for (let i = 2; taken.has(target.toLowerCase()); i++) target = `${ARCHIVE}/${n.name} ${i}.md`;
    this.#put(target, n.text);
    this.#drop(n.path);
    return target;
  }

  graph() {
    const notes = this.all();
    const byName = new Map(notes.map((n) => [n.name.toLowerCase(), n.path]));
    const links = [];
    for (const n of notes) {
      const targets = new Set([...n.text.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().toLowerCase()));
      for (const t of targets) {
        const to = byName.get(t.split('/').pop());
        if (to && to !== n.path) links.push({ from: n.path, to });
      }
    }
    return { notes: notes.map((n) => n.path), links };
  }
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
