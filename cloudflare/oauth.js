// OAuth 2.1 for MCP clients that sign in through a browser (ChatGPT, Claude, Gemini CLI...).
// There are no accounts: the sign-in page waits until the owner taps Approve in the app.
// Every MCP link has its own authorization server at /oauth/<vault>/<connection>.

export const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export const pick = (alphabet, n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => alphabet[b & 31]).join('');
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
const fail = (error, error_description, status = 400) => json({ error, error_description }, status);

export function serverMetadata(origin, vault, conn) {
  const issuer = `${origin}/oauth/${vault}/${conn}`;
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['vault.read', 'vault.write'],
    authorization_response_iss_parameter_supported: true,
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const BAD_SCHEMES = new Set(['javascript:', 'data:', 'blob:', 'file:', 'vbscript:', 'about:', 'ws:', 'wss:', 'ftp:', 'intent:']);

export function goodRedirect(uri) {
  try {
    const u = new URL(uri);
    if (uri.length > 1000 || u.hash || u.username || u.password) return false;
    if (u.protocol === 'http:') return LOOPBACK.has(u.hostname);
    return !BAD_SCHEMES.has(u.protocol);
  } catch {
    return false;
  }
}

/** Exact match, except that desktop apps may pick any port on this computer. */
function sameRedirect(a, b) {
  if (a === b) return true;
  const [x, y] = [new URL(a), new URL(b)];
  if (x.protocol !== 'http:' || !LOOPBACK.has(x.hostname)) return false;
  x.port = y.port = '';
  return x.href === y.href;
}

export async function oauth(request, { origin, vault, conn, action, session, limited }) {
  const issuer = `${origin}/oauth/${vault}/${conn}`;

  if (action === 'register') {
    if (request.method !== 'POST') return fail('invalid_request', 'Use POST', 405);
    if (await limited('register', 60, 600)) return fail('temporarily_unavailable', 'Too many requests', 429);
    const body = await request.json().catch(() => null);
    const uris = body?.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === 'string' && goodRedirect(u)))
      return fail('invalid_redirect_uri', 'redirect_uris must be https, a loopback address or an app scheme');
    const name = typeof body.client_name === 'string' ? body.client_name.slice(0, 80) : 'MCP client';
    const client_id = await session.registerClient(conn, { name, uris });
    if (!client_id) return fail('invalid_client_metadata', 'This MCP link was disconnected', 404);
    return json({
      client_id,
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }, 201);
  }

  if (action === 'authorize') {
    const post = request.method === 'POST';
    if (!post && request.method !== 'GET') return page('Not allowed', '<p>Use GET.</p>', 405);
    const p = post ? new URLSearchParams(await request.text()) : new URL(request.url).searchParams;
    const q = (k) => p.get(k) ?? '';
    const client = await session.client(conn, q('client_id'));
    if (!client) return page('Link not found', '<p>This MCP link was disconnected or replaced. Copy the current link from Connect AI in the app.</p>', 404);
    const redirect = q('redirect_uri') || (client.uris.length === 1 ? client.uris[0] : '');
    if (!goodRedirect(redirect) || !client.uris.some((u) => sameRedirect(u, redirect)))
      return page('Not allowed', '<p>The app that sent you here gave a wrong return address.</p>', 400);

    const back = (params) => {
      const u = new URL(redirect);
      for (const [k, v] of Object.entries({ ...params, state: p.get('state'), iss: issuer })) if (v) u.searchParams.set(k, v);
      return new Response(null, { status: 302, headers: { location: u.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    };
    if (q('response_type') !== 'code') return back({ error: 'unsupported_response_type' });
    if (q('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(q('code_challenge')))
      return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required' });
    if (q('resource') && q('resource').replace(/\/$/, '') !== `${origin}/mcp/${vault}/${conn}`) return back({ error: 'invalid_target' });

    const u = new URL(redirect);
    const place = u.protocol === 'https:' ? u.host : u.protocol === 'http:' ? 'an app on this computer' : `the app "${u.protocol.slice(0, -1)}"`;
    const formTarget = u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : u.protocol;
    const ask = { client: await sha256(q('client_id')), redirect, challenge: q('code_challenge') };
    let wait = q('request');
    let number = '';

    if (post) {
      const from = request.headers.get('origin');
      if (from && from !== 'null' && from !== origin) return page('Not allowed', '<p>Open this page from your AI app.</p>', 403);
      const code = `rvc_${secret()}`;
      const r = await session.redeem(conn, { ...ask, request: await sha256(wait), code: await sha256(code) });
      if (r.state === 'approved') return back({ code });
      if (r.state === 'denied') return back({ error: 'access_denied' });
      if (r.state === 'gone') return page('This request ran out', '<p>Go back to your AI app and connect again.</p>', 410);
      number = r.number;
    } else {
      if (await limited('authorize', 30, 600)) return page('Too many tries', '<p>Wait a few minutes and try again.</p>', 429);
      wait = `rvq_${secret()}`;
      number = await session.askOwner(conn, { ...ask, request: await sha256(wait), name: client.name, place });
      if (!number) return page('Link not found', '<p>This MCP link was disconnected.</p>', 404);
    }

    const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource', 'scope']
      .filter((k) => p.has(k)).map((k) => `<input type="hidden" name="${k}" value="${esc(q(k))}">`).join('');
    return page(
      'Approve in RubiVault',
      `<p><b>${esc(client.name)}</b> wants to ${client.access === 'write' ? '<b>read and change</b>' : '<b>read</b>'} your notes. Access goes to <b>${esc(place)}</b>.</p>
       <p>Open the RubiVault app and tap <b>Approve</b>. Check that it shows this number:</p>
       <p class="number">${esc(number)}</p>
       <p id="state" role="status">Waiting for you to approve…</p>
       <a class="button phone" href="rubivault://connect">Open RubiVault</a>
       <form method="post" action="${esc(`${issuer}/authorize`)}">${hidden}<input type="hidden" name="request" value="${esc(wait)}">
         <button id="go" class="plain">I approved it</button>
       </form>`,
      200,
      formTarget,
      `const form = document.querySelector('form'), state = document.getElementById('state');
       let busy = false;
       async function look() {
         if (busy) return;
         busy = true;
         try {
           const r = await fetch(${JSON.stringify(`${issuer}/wait`)}, { method: 'POST', body: new URLSearchParams({ request: form.request.value }) });
           const now = r.ok ? (await r.json()).state : 'waiting';
           if (now !== 'waiting') {
             clearInterval(timer);
             state.textContent = now === 'approved' ? 'Approved. Taking you back…' : now === 'denied' ? 'You said no. Taking you back…' : 'This request ran out.';
             document.getElementById('go').textContent = 'Continue';
             form.requestSubmit();
           }
         } catch {}
         busy = false;
       }
       const timer = setInterval(look, 2000);
       document.addEventListener('visibilitychange', () => document.hidden || look());`,
    );
  }

  if (action === 'wait') {
    if (request.method !== 'POST') return fail('invalid_request', 'Use POST', 405);
    const p = new URLSearchParams(await request.text());
    return json({ state: await session.requestState(conn, await sha256(p.get('request') ?? '')) });
  }

  if (action === 'token') {
    if (request.method !== 'POST') return fail('invalid_request', 'Use POST', 405);
    const p = new URLSearchParams(await request.text());
    const q = (k) => p.get(k) ?? '';
    const access = `rvo_${vault}_${conn}_${secret()}`;
    const refresh = `rvr_${vault}_${conn}_${secret()}`;
    const next = { access: await sha256(access), refresh: await sha256(refresh) };
    const client = await sha256(q('client_id'));
    let grant = null;
    if (q('grant_type') === 'authorization_code') {
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(q('code_verifier'))));
      grant = await session.exchangeCode(conn, { code: await sha256(q('code')), client, redirect: p.get('redirect_uri'), challenge, next });
    } else if (q('grant_type') === 'refresh_token') {
      grant = await session.exchangeRefresh(conn, { refresh: await sha256(q('refresh_token')), client, next });
    } else return fail('unsupported_grant_type', 'Use authorization_code or refresh_token');
    if (!grant) return fail('invalid_grant', 'Expired, already used or disconnected');
    return json({
      access_token: access,
      token_type: 'Bearer',
      expires_in: grant.expires,
      refresh_token: refresh,
      scope: grant.access === 'write' ? 'vault.read vault.write' : 'vault.read',
    });
  }
  return fail('not_found', 'Not found', 404);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function page(title, body, status = 200, formTarget = '', script = '') {
  const nonce = script && secret();
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${esc(title)} · RubiVault</title><style>
body{background:#000;color:#ececec;font:16px/1.5 system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:0 20px}
h1{font-size:24px}p{color:#b5b5b5}b{color:#fff;overflow-wrap:anywhere}
button,.button{display:block;box-sizing:border-box;text-align:center;text-decoration:none;width:100%;margin-top:12px;padding:13px;border:0;border-radius:10px;background:#fff;color:#000;font:600 16px system-ui;cursor:pointer}
.plain{background:#141414;color:#ececec}.number{font:700 52px/1.1 system-ui;letter-spacing:8px;color:#fff;text-align:center;margin:28px 0}
#state{text-align:center}.phone{display:none}@media(pointer:coarse){.phone{display:block}}</style><h1>${esc(title)}</h1>${body}${script && `<script nonce="${nonce}">${script}</script>`}</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      // Browsers apply form-action to the redirect that follows the form, so the client's address is listed too.
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; ${script && `script-src 'nonce-${nonce}'; connect-src 'self'; `}base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${formTarget}`,
    },
  });
}
