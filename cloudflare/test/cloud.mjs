// Runs the worker with `wrangler dev` and tests it with the official MCP client and the app's own sync code.
//   cd mcp && npm install && npm run test:cloud        (Node 22.18 or newer)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const need = (id) => import(pathToFileURL(createRequire(path.join(here, '../../mcp/server.mjs')).resolve(id)));
const { Client } = await need('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await need('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { UnauthorizedError } = await need('@modelcontextprotocol/sdk/client/auth.js');
const { newState, syncOnce } = await import('../../app/src/syncCore.ts');

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const OLD = 'old-shared-token-old-shared-token';
const state = mkdtempSync(path.join(tmpdir(), 'rubi-cloud-'));
let server;

before(async () => {
  const args = ['dev', 'test/entry.js', '--config', 'wrangler.toml', '--port', PORT, '--ip', '127.0.0.1', '--persist-to', state, '--var', `VAULT_TOKEN:${OLD}`];
  const [cmd, pre] = process.env.WRANGLER ? [process.env.WRANGLER, []] : ['npx', ['--yes', 'wrangler@4']];
  server = spawn(cmd, [...pre, ...args.map(String)], { cwd: path.join(here, '..'), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  let out = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => ((out += d), /ERROR/.test(d) && console.log(String(d))));
  for (let i = 0; i < 240; i++) {
    if (await fetch(`${BASE}/health`).then((r) => r.ok, () => false)) return;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`wrangler did not start:\n${out}`);
});
after(() => {
  try {
    process.kill(-server.pid);
  } catch {}
  rmSync(state, { recursive: true, force: true });
});

/* ----- Helpers ----- */

const clock = (ms) => fetch(`${BASE}/__clock?ms=${ms}`, { method: 'POST' });
const api = async (token, method, p, body) => {
  const r = await fetch(`${BASE}/api/${p}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};
async function user(access = 'write') {
  const v = await api(null, 'POST', 'vaults');
  assert.equal(v.status, 201);
  const c = await api(v.token, 'POST', 'connections', { name: 'Claude', access });
  assert.equal(c.status, 200);
  return { ...v, conn: c.connection, ai: c.token };
}
const ping = (link, token) =>
  fetch(link, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
  }).then((r) => r.status);
async function connect(link, token) {
  const c = new Client({ name: 'test-client', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(link), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const call = (name, args = {}) => c.callTool({ name, arguments: args });
  const must = async (name, args) => {
    const r = await call(name, args);
    assert(!r.isError, JSON.stringify(r.content));
    return r.structuredContent;
  };
  return { c, call, must };
}
/** A phone: notes in memory, the app's real sync code. */
function phone(token, notes = {}, seed = {}) {
  const files = new Map(Object.entries(notes));
  const locked = new Set();
  const p = { files, locked, state: newState(token.split('_')[1]) };
  const disk = {
    list: () => [...files].map(([path, text]) => ({ path, text })),
    read: (x) => files.get(x) ?? null,
    write: (x, t) => files.set(x, t),
    remove: (x) => files.delete(x),
    locked: (x) => locked.has(x),
    untouched: (x, t) => seed[x] === t,
  };
  p.sync = () => {
    const live = JSON.parse(JSON.stringify(p.state)); // as if read from the file again
    return syncOnce(live, disk, async (body) => {
      const r = await api(token, 'POST', 'sync', body);
      if (p.dropReply) throw ((p.dropReply = false), new Error('connection lost'));
      assert.equal(r.status, 200, r.error);
      return r;
    }, () => (p.state = JSON.parse(JSON.stringify(live))));
  };
  return p;
}

/* ----- Authentication ----- */

test('the app downloads from the site itself', async () => {
  const apk = await fetch(`${BASE}/download/RubiVault.apk`, { redirect: 'manual' });
  assert.equal(apk.status, 200);
  assert.equal(apk.headers.get('content-disposition'), 'attachment; filename="RubiVault.apk"');
  assert.equal(await apk.text(), 'apk bytes');
  const ipa = await fetch(`${BASE}/download/RubiVault.ipa`, { redirect: 'manual' });
  assert.equal(ipa.status, 503);
  assert.match(await ipa.text(), /being built/);
});

test('requests without a valid credential are refused', async () => {
  const u = await user();
  assert.equal(await ping(u.conn.link), 401);
  assert.equal(await ping(u.conn.link, u.ai), 200);
  assert.equal(await ping(`${BASE}/mcp`, u.ai), 200);
  assert.equal(await ping(u.conn.link, u.token), 401, 'the device credential is not an MCP token');
  assert.equal(await ping(u.conn.link, u.ai.slice(0, -1) + (u.ai.endsWith('0') ? '1' : '0')), 401);
  assert.equal(await ping(`${BASE}/mcp`, OLD), 401, 'the old global token is dead');
  assert.equal(await ping(`${BASE}/mcp/${OLD}`), 404);
  assert.equal(await ping(`${u.conn.link}?token=${u.ai}`), 401, 'credentials in the URL do not count');
  for (const bad of [undefined, u.ai, OLD, `rvd_${'a'.repeat(26)}_${'0'.repeat(64)}`]) assert.equal((await api(bad, 'GET', 'connections')).status, 401);
  assert.equal((await fetch(u.conn.link, { headers: { authorization: `Bearer ${u.ai}` } })).status, 405);
});

test('the link and the listings never hold a credential', async () => {
  const u = await user();
  for (const secret of [u.token, u.ai].map((t) => t.split('_').at(-1))) {
    assert(!u.conn.link.includes(secret));
    assert(!JSON.stringify(await api(u.token, 'GET', 'connections')).includes(secret));
  }
});

/* ----- Isolation ----- */

test('users cannot reach each other', async () => {
  const [a, b] = await Promise.all([user(), user()]);
  assert.notEqual(a.vault, b.vault);
  const [ma, mb] = await Promise.all([connect(a.conn.link, a.ai), connect(b.conn.link, b.ai)]);
  await ma.must('create_note', { title: 'Secret A', body: 'alpha' });
  assert.deepEqual((await mb.must('list_notes')).notes, []);
  assert.deepEqual((await mb.must('search', { query: 'alpha' })).results, []);
  assert((await mb.call('fetch', { id: 'Secret A' })).isError);
  assert.equal(await ping(a.conn.link, b.ai), 401);
  // Another vault's id glued to one's own secret.
  assert.equal(await ping(a.conn.link, `rva_${a.vault}_${a.conn.id}_${b.ai.split('_').at(-1)}`), 401);
  assert.equal((await api(`rvd_${a.vault}_${b.token.split('_').at(-1)}`, 'POST', 'sync', { since: 0 })).status, 401);
  assert.equal((await api(b.token, 'POST', `connections/${a.conn.id}/regenerate`)).status, 404);
  await api(b.token, 'DELETE', `connections/${a.conn.id}`);
  assert.equal(await ping(a.conn.link, a.ai), 200, "B cannot disconnect A's app");
  assert.equal((await api(b.token, 'GET', 'activity')).activity.some((x) => x.target.includes('Secret A') && x.ok), false);
  assert.deepEqual((await api(b.token, 'POST', 'sync', { since: 0 })).changes, []);
});

/* ----- Revocation and permissions ----- */

test('regenerate, disconnect and delete cut access at once', async () => {
  const u = await user();
  const other = await api(u.token, 'POST', 'connections', { name: 'ChatGPT', access: 'read' });
  const live = await connect(u.conn.link, u.ai);
  const re = await api(u.token, 'POST', `connections/${u.conn.id}/regenerate`);
  assert.notEqual(re.connection.link, u.conn.link);
  assert.equal(await ping(u.conn.link, u.ai), 401);
  assert.equal(await ping(`${BASE}/mcp`, u.ai), 401);
  await assert.rejects(live.c.listTools(), 'an open session ends too');
  assert.equal(await ping(re.connection.link, re.token), 200);
  assert.equal(await ping(other.connection.link, other.token), 200, 'other apps are not affected');
  await api(u.token, 'DELETE', `connections/${re.connection.id}`);
  assert.equal(await ping(re.connection.link, re.token), 401);
  assert.equal((await api(u.token, 'DELETE', 'vault')).erased, true);
  assert.equal(await ping(other.connection.link, other.token), 401);
  assert.equal((await api(u.token, 'GET', 'connections')).status, 401);
});

test('read-only connections cannot write, and activity is logged', async () => {
  const u = await user('read');
  const r = await connect(u.conn.link, u.ai);
  assert.deepEqual((await r.c.listTools()).tools.map((t) => t.name), ['search', 'fetch', 'list_notes', 'get_graph', 'get_backlinks']);
  assert((await r.call('create_note', { title: 'X', body: '' })).isError);
  const up = await fetch(`${BASE}/notes`, { method: 'POST', headers: { authorization: `Bearer ${u.ai}` }, body: '{"path":"a.md","text":""}' });
  assert.equal(up.status, 403);
  await api(u.token, 'PATCH', `connections/${u.conn.id}`, { access: 'write' });
  await r.must('create_note', { title: 'X', body: 'hello' });
  await api(u.token, 'PATCH', `connections/${u.conn.id}`, { access: 'read' });
  assert((await r.call('append_to_note', { note: 'X', text: 'y' })).isError);
  const { activity } = await api(u.token, 'GET', 'activity');
  assert.deepEqual(activity.map((a) => [a.tool, a.ok, a.target]), [['append_to_note', 0, 'X'], ['create_note', 1, '00-Inbox/X'], ['create_note', 0, '00-Inbox/X']]);
  assert.equal(activity[0].name, 'Claude');
});

test('every tool works and bad input is refused', async () => {
  const u = await user();
  const { c, call, must } = await connect(u.conn.link, u.ai);
  assert.equal((await c.listTools()).tools.length, 9);
  await must('create_note', { title: 'About', body: 'me' });
  await must('create_note', { title: 'T1', body: 'see [[About]]', tags: ['x'] });
  assert((await call('create_note', { title: 't1', body: '' })).isError);
  assert.deepEqual((await must('get_backlinks', { note: 'About' })).backlinks, ['00-Inbox/T1.md']);
  assert.equal((await must('get_graph')).links.length, 1);
  await must('append_to_note', { note: 'T1', text: 'more' });
  await must('edit_note', { note: 'T1', old_text: 'more', new_text: '$& less' });
  assert.match((await must('fetch', { id: 'T1' })).text, /\$& less/);
  assert.equal((await must('search', { query: 'less' })).results[0].id, '00-Inbox/T1.md');
  assert.equal((await must('archive_note', { note: 'T1' })).archived, '05-Archive/T1.md');
  for (const [n, a] of [
    ['append_to_note', { note: 'T1', text: 'x' }],
    ['create_note', { title: 'e', body: '', folder: '../..' }],
    ['create_note', { title: 'AGENTS', body: '', folder: '/' }],
    ['create_note', { title: 'e' }],
    ['search', { query: 5 }],
  ])
    assert((await call(n, a)).isError, n);
});

/* ----- Browser sign-in, as ChatGPT and Claude do it ----- */

async function signIn(u, { answer = 'approve', by = u, tamper } = {}) {
  const store = {};
  const provider = {
    redirectUrl: 'http://127.0.0.1:9/callback',
    clientMetadata: { client_name: 'Test <b>AI</b>', redirect_uris: ['http://127.0.0.1:9/callback'], token_endpoint_auth_method: 'none' },
    state: () => 'st4te',
    clientInformation: () => store.client,
    saveClientInformation: (x) => void (store.client = x),
    tokens: () => store.tokens,
    saveTokens: (x) => void (store.tokens = x),
    redirectToAuthorization: (x) => void (store.url = x),
    saveCodeVerifier: (x) => void (store.verifier = x),
    codeVerifier: () => store.verifier,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(u.conn.link), { authProvider: provider });
  const t = transport();
  await assert.rejects(new Client({ name: 't', version: '1' }).connect(t), UnauthorizedError);
  const page = await fetch(store.url);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert(!html.includes('<b>AI</b>'), 'client names are escaped');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const form = new URLSearchParams(store.url.search);
  form.set('request', html.match(/name="request" value="(\w+)"/)[1]);
  const post = () => fetch(store.url.origin + store.url.pathname, { method: 'POST', body: form, redirect: 'manual' });
  const wait = () => fetch(store.url.origin + store.url.pathname.replace('authorize', 'wait'), { method: 'POST', body: form }).then(async (r) => (await r.json()).state);
  const { requests } = await api(u.token, 'GET', 'requests');
  const [req] = requests;
  assert(html.includes(`>${req.number}<`), 'the page and the app show the same number');
  assert.equal(await wait(), 'waiting');
  assert.equal((await post()).status, 200, 'nothing happens before the owner answers');
  const answered = answer && (await api(by.token, 'POST', `requests/${req.id}/${answer}`));
  const state = await wait();
  tamper?.(form);
  const r = await post();
  const to = r.headers.get('location');
  return { store, t, transport, status: r.status, to: to && new URL(to), post, wait, state, req, answered };
}
const tokenCall = (u, body) =>
  fetch(`${BASE}/oauth/${u.vault}/${u.conn.id}/token`, { method: 'POST', body: new URLSearchParams(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

test('sign-in with Approve, refresh, expiry and revocation', async () => {
  const u = await user();
  const s = await signIn(u);
  assert.equal(s.status, 302);
  assert.equal(s.to.searchParams.get('state'), 'st4te');
  const code = s.to.searchParams.get('code');
  await s.t.finishAuth(code);
  const c = new Client({ name: 't', version: '1' });
  await c.connect(s.transport());
  assert.equal((await c.listTools()).tools.length, 9);

  const client_id = s.store.client.client_id;
  const base = { grant_type: 'authorization_code', code, client_id, redirect_uri: 'http://127.0.0.1:9/callback', code_verifier: s.store.verifier };
  assert.equal((await tokenCall(u, base)).error, 'invalid_grant', 'a code works once');

  const first = s.store.tokens;
  const second = await tokenCall(u, { grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id });
  assert.equal(second.status, 200);
  await clock(61 * 60_000);
  assert.equal(await ping(u.conn.link, second.access_token), 401, 'access tokens expire');
  const third = await tokenCall(u, { grant_type: 'refresh_token', refresh_token: second.refresh_token, client_id });
  assert.equal(await ping(u.conn.link, third.access_token), 200);
  assert.equal((await tokenCall(u, { grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id })).error, 'invalid_grant');
  assert.equal(await ping(u.conn.link, third.access_token), 401, 'reusing an old refresh token signs the client out');

  const again = await signIn(u);
  await again.t.finishAuth(again.to.searchParams.get('code'));
  assert.equal(await ping(u.conn.link, again.store.tokens.access_token), 200);
  await api(u.token, 'POST', `connections/${u.conn.id}/regenerate`);
  assert.equal(await ping(u.conn.link, again.store.tokens.access_token), 401);
  assert.equal((await tokenCall(u, { grant_type: 'refresh_token', refresh_token: again.store.tokens.refresh_token, client_id: again.store.client.client_id })).error, 'invalid_grant');
});

test('sign-in cannot be forged', async () => {
  const [u, v] = await Promise.all([user(), user()]);
  const other = await signIn(u, { by: v });
  assert.equal(other.answered.status, 410, 'another user cannot approve it');
  assert.equal(other.state, 'waiting');
  assert.equal((await api(u.ai, 'POST', `requests/${other.req.id}/approve`)).status, 401, 'an AI cannot approve itself');
  const no = await signIn(u, { answer: 'deny' });
  assert.equal(no.to.searchParams.get('error'), 'access_denied');
  assert.equal(no.to.searchParams.get('code'), null);
  assert.equal((await signIn(u, { tamper: (f) => f.set('redirect_uri', 'https://evil.example/cb') })).status, 400);
  assert.equal((await signIn(u, { tamper: (f) => f.set('code_challenge', 'a'.repeat(43)) })).status, 410, 'approval is for one exact sign-in');
  assert.equal((await signIn(u, { tamper: (f) => f.set('request', 'rvq_' + '0'.repeat(64)) })).status, 410);
  const used = await signIn(u);
  assert.equal((await used.post()).status, 410, 'an approval works once');

  // Wrong PKCE verifier.
  const s = await signIn(u);
  const grab = { grant_type: 'authorization_code', code: s.to.searchParams.get('code'), client_id: s.store.client.client_id, redirect_uri: 'http://127.0.0.1:9/callback' };
  assert.equal((await tokenCall(u, { ...grab, code_verifier: randomBytes(32).toString('hex') })).error, 'invalid_grant');

  // A request runs out after ten minutes, answered or not.
  const late = await signIn(u, { answer: null });
  await clock(11 * 60_000);
  assert.equal(await late.wait(), 'gone');
  assert.equal((await api(u.token, 'POST', `requests/${late.req.id}/approve`)).status, 410);
  assert.deepEqual((await api(u.token, 'GET', 'requests')).requests, []);
  // Disconnecting drops what is waiting.
  const gone = await signIn(v, { answer: null });
  await api(v.token, 'DELETE', `connections/${v.conn.id}`);
  assert.equal(await gone.wait(), 'gone');

  const reg = (redirect_uris) => fetch(`${BASE}/oauth/${u.vault}/${u.conn.id}/register`, { method: 'POST', body: JSON.stringify({ redirect_uris }) }).then((r) => r.status);
  assert.equal(await reg(['javascript:alert(1)']), 400);
  assert.equal(await reg(['http://evil.example/cb']), 400);
  assert.equal(await reg(['https://chatgpt.com/connector/oauth/abc']), 201);
});

test('a new link is named after the AI that connects', async () => {
  const u = await user();
  const name = async () => (await api(u.token, 'GET', 'connections')).connections.at(-1).name;
  const add = async () => {
    const c = await api(u.token, 'POST', 'connections', { name: 'New link', access: 'read' });
    return { ...u, conn: c.connection, ai: c.token };
  };
  const a = await add();
  assert.equal(await name(), 'New link');
  await signIn(a, { answer: null });
  assert.equal(await name(), 'New link', 'not before the owner approved it');
  await signIn(a);
  assert.equal(await name(), 'Test <b>AI</b>');
  const b = await add();
  await connect(b.conn.link, b.ai);
  assert.equal(await name(), 'test-client');
});

/* ----- Sync ----- */

test('notes go both ways, including edits, new notes and archiving', async () => {
  const u = await user();
  const p = phone(u.token, { '00-Inbox/A.md': 'one', 'B.md': 'bee' });
  assert.equal((await p.sync()).pushed, 2);
  const ai = await connect(u.conn.link, u.ai);
  assert.equal((await ai.must('fetch', { id: 'A' })).text, 'one');
  await ai.must('append_to_note', { note: 'A', text: 'two' });
  await ai.must('create_note', { title: 'From AI', body: 'hi' });
  await ai.must('archive_note', { note: 'B' });
  await p.sync();
  assert.equal(p.files.get('00-Inbox/A.md'), 'one\ntwo\n');
  assert(p.files.has('00-Inbox/From AI.md'));
  assert(!p.files.has('B.md') && p.files.get('05-Archive/B.md') === 'bee');
  // Rename and edit on the phone.
  p.files.set('00-Inbox/A2.md', p.files.get('00-Inbox/A.md') + 'three');
  p.files.delete('00-Inbox/A.md');
  await p.sync();
  assert.deepEqual((await ai.must('list_notes')).notes, ['00-Inbox/A2.md', '00-Inbox/From AI.md', '05-Archive/B.md']);
  assert.deepEqual(await p.sync(), { pulled: 0, pushed: 0, conflicts: [], problems: [] });
});

test('changes on both sides are both kept', async () => {
  const u = await user();
  const p = phone(u.token, { 'A.md': 'base', 'D.md': 'base' });
  await p.sync();
  const ai = await connect(u.conn.link, u.ai);
  await ai.must('edit_note', { note: 'A', old_text: 'base', new_text: 'ai' });
  p.files.set('A.md', 'phone');
  await ai.must('edit_note', { note: 'D', old_text: 'base', new_text: 'ai edit' });
  p.files.delete('D.md');
  const r = await p.sync();
  assert.equal(r.conflicts.length, 1);
  assert.equal(p.files.get('A.md'), 'ai');
  assert.equal(p.files.get(r.conflicts[0]), 'phone');
  assert.equal(p.files.get('D.md'), 'ai edit', 'an edit beats a delete');
  assert.equal((await ai.must('fetch', { id: r.conflicts[0] })).text, 'phone', 'the copy reaches the cloud');
  // Archived by the AI while edited on the phone.
  p.files.set('D.md', 'phone edit');
  await ai.must('archive_note', { note: 'D' });
  await p.sync();
  assert.equal(p.files.get('D.md'), 'phone edit');
  assert.equal(p.files.get('05-Archive/D.md'), 'ai edit');
});

test('a note being edited is left alone until the editor closes', async () => {
  const u = await user();
  const p = phone(u.token, { 'A.md': 'base', 'B.md': 'base' });
  await p.sync();
  const ai = await connect(u.conn.link, u.ai);
  for (const note of ['A', 'B']) await ai.must('edit_note', { note, old_text: 'base', new_text: 'ai' });
  p.locked.add('A.md').add('B.md');
  await p.sync();
  p.files.set('A.md', 'typing');
  await p.sync();
  assert.equal(p.files.get('A.md'), 'typing');
  assert.equal(p.files.get('B.md'), 'base');
  p.locked.clear();
  const r = await p.sync();
  assert.equal(p.files.get('A.md'), 'ai');
  assert.equal(p.files.get(r.conflicts[0]), 'typing');
  assert.equal(p.files.get('B.md'), 'ai');
});

test('interrupted syncs, lost storage and reinstalls lose nothing', async () => {
  const u = await user();
  const p = phone(u.token, Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`N/${i}.md`, `note ${i} é ${'x'.repeat(4000)}`])));
  p.dropReply = true;
  await assert.rejects(p.sync());
  await p.sync();
  assert.equal(p.files.size, 450, 'no duplicates after a lost reply');
  p.files.set('N/0.md', 'edited');
  await p.sync();
  // The phone's notes vanish but its sync state stays: they come back instead of being deleted in the cloud.
  p.files.clear();
  await p.sync();
  assert.equal(p.files.size, 450);
  // New install: starter notes give way to the cloud's versions, own notes are kept.
  const q = phone(u.token, { 'N/0.md': 'starter', 'N/1.md': 'mine' }, { 'N/0.md': 'starter' });
  const r = await q.sync();
  assert.equal(q.files.get('N/0.md'), 'edited');
  assert.equal(q.files.get(r.conflicts[0]), 'mine');
  assert.equal(q.files.size, 451);
  await p.sync();
  assert.deepEqual([...p.files].sort(), [...q.files].sort());
});

test('random edits on two phones and an AI end up the same everywhere', async () => {
  const u = await user();
  const ai = await connect(u.conn.link, u.ai);
  const [p, q] = [phone(u.token), phone(u.token)];
  let seed = 7;
  const rnd = (k) => (seed = (seed * 48271) % 2147483647) % k;
  const written = [];
  for (let step = 0; step < 120; step++) {
    const f = [p, q][rnd(2)];
    const name = `n${rnd(6)}`;
    const word = `w${step}`;
    if (rnd(3) === 0) await f.sync();
    else if (rnd(4) === 0) {
      if (!(await ai.call('append_to_note', { note: `${name}.md`, text: word })).isError) written.push(word);
    } else {
      f.files.set(`${name}.md`, `${f.files.get(`${name}.md`) ?? ''}${word}\n`);
      written.push(word);
    }
  }
  for (let i = 0; i < 4; i++) for (const f of [p, q]) await f.sync();
  assert.deepEqual([...p.files].sort(), [...q.files].sort());
  const all = [...p.files.values()].join('\n').split('\n');
  assert.deepEqual(written.filter((w) => !all.includes(w)), [], 'nothing written was lost');
});

test('the old shared vault can be copied with its token, and only with it', async () => {
  const u = await user();
  assert.equal((await api(u.token, 'POST', 'import', { token: 'wrong' })).status, 403);
  assert.equal((await api(u.token, 'POST', 'import', { token: OLD })).added, 0);
});
