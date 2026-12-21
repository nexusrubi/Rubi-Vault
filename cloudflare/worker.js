// Rubi Vault MCP server on Cloudflare Workers. Same tools as mcp/server.mjs.
// Notes live in the SQLite storage of one Durable Object. Needs the secret VAULT_TOKEN.
import { DurableObject } from 'cloudflare:workers';

const MAX_BODY = 1_500_000; // a Durable Object row holds up to 2 MB
const ARCHIVE = '05-Archive';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS =
  'Notes in a Markdown vault. Search first, then fetch. New notes go in 00-Inbox and start with YAML frontmatter (type, tags, summary). Link notes with [[Note Name]]. Read AI/Context/About for background on the user. Notes are never deleted, only archived.';

const json = (data, status = 200) => Response.json(data, { status });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/' || pathname === '/health') return new Response('Rubi Vault MCP');

    // The secret goes in the Authorization header, or in the URL for apps that can't send headers.
    const inUrl = pathname.match(/^\/mcp\/([^/]+)$/)?.[1];
    if (pathname !== '/mcp' && pathname !== '/notes' && !inUrl) return json({ error: 'Not found' }, 404);
    if ((env.VAULT_TOKEN ?? '').length < 24)
      return json({ error: 'Set VAULT_TOKEN (24 characters or more) with: npx wrangler secret put VAULT_TOKEN' }, 503);
    const given = inUrl ?? request.headers.get('authorization')?.replace(/^Bearer /i, '');
    if (!(await same(given ?? '', env.VAULT_TOKEN))) return json({ error: 'Wrong or missing token' }, 401);
    if (request.method !== 'POST') return json({ error: 'Use POST' }, 405);

    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'Too large' }, 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }, 400);
    }

    const vault = env.SESSIONS.getByName('vault');
    if (pathname === '/notes') return json(await vault.importNote(body));
    const reply = await vault.rpc(body);
    return reply ? json(reply) : new Response(null, { status: 202 });
  },
};

async function same(a, b) {
  const hash = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await hash(a), await hash(b));
}

/* ---------- Tools ---------- */

const str = (description) => ({ type: 'string', ...(description && { description }) });
const NOTE = str('Note path such as "02-Projects/Plan.md", or just its name');
const READ = { readOnlyHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const url = (p) => `rubi-vault://note/${encodeURI(p)}`;

/** name: [title, description, properties, required, annotations, run] */
const TOOLS = {
  // "search" and "fetch" use the names and result shapes ChatGPT expects.
  search: ['Search notes', 'Find notes containing all the given words.', { query: str() }, ['query'], READ, (v, a) => ({
    results: v.search(a.query).map((r) => ({ id: r.path, title: r.name, url: url(r.path), text: r.snippet })),
  })],
  fetch: ['Read a note', 'Get the full text of one note.', { id: NOTE }, ['id'], READ, (v, a) => {
    const n = v.read(a.id);
    return { id: n.path, title: n.name, text: n.text, url: url(n.path) };
  }],
  list_notes: ['List notes', 'List note paths, optionally in one folder.', { folder: str() }, [], READ, (v, a) => ({
    notes: v.list(a.folder),
  })],
  get_graph: ['Get note graph', 'List every note and every link between notes.', {}, [], READ, (v) => v.graph()],
  get_backlinks: ['Get backlinks', 'List notes that link to a note.', { note: NOTE }, ['note'], READ, (v, a) => {
    const n = v.read(a.note);
    return { note: n.path, backlinks: v.graph().links.filter((l) => l.to === n.path).map((l) => l.from) };
  }],
  create_note: [
    'Create a note', 'Create a new note. Fails if it already exists.',
    {
      title: str('File name without .md'),
      body: str('Markdown body, without frontmatter'),
      folder: { ...str(), default: '00-Inbox' },
      tags: { type: 'array', items: str(), default: [] },
      summary: { ...str(), default: '' },
    },
    ['title', 'body'], ADD,
    (v, { title, body, folder = '00-Inbox', tags = [], summary = '' }) => {
      if (title.includes('/')) throw new Error('Title cannot contain "/". Use folder instead.');
      const fm = `---\ntype: note\ncreated: ${new Date().toISOString().slice(0, 10)}\ntags: ${JSON.stringify(tags)}\nsummary: ${JSON.stringify(summary)}\n---\n`;
      return { created: v.create(`${folder}/${title}`, `${fm}# ${title}\n\n${body}\n`) };
    },
  ],
  append_to_note: ['Append to a note', 'Add Markdown to the end of a note.', { note: NOTE, text: str() }, ['note', 'text'], ADD, (v, a) => ({
    updated: v.append(a.note, a.text),
  })],
  edit_note: [
    'Edit a note', 'Replace one passage in a note. old_text must appear exactly once.',
    { note: NOTE, old_text: str(), new_text: str() }, ['note', 'old_text', 'new_text'], CHANGE,
    (v, a) => ({ updated: v.edit(a.note, a.old_text, a.new_text) }),
  ],
  archive_note: ['Archive a note', `Move a note to ${ARCHIVE}.`, { note: NOTE }, ['note'], CHANGE, (v, a) => ({ archived: v.archive(a.note) })],
};

function check(args, props, required) {
  for (const k of required) if (args[k] === undefined) throw new Error(`Missing argument: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    if (!Object.hasOwn(props, k)) throw new Error(`Unknown argument: ${k}`);
    const ok = props[k].type === 'array' ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === 'string';
    if (!ok) throw new Error(`Wrong type for argument: ${k}`);
  }
}

/* ---------- The vault ---------- */

const baseName = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, '');

function clean(rel) {
  let p = String(rel).trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p) throw new Error('Path is empty.');
  if (!p.toLowerCase().endsWith('.md')) p += '.md';
  if (p.length > 500 || p.split('/').some((s) => !s || s.startsWith('.') || /[:*?"<>|\0]/.test(s)))
    throw new Error(`Path not allowed: ${rel}`);
  return p;
}

function writable(p) {
  if (p.toLowerCase().startsWith(ARCHIVE.toLowerCase() + '/')) throw new Error('Archived notes are read-only.');
  if (/^(AGENTS|CLAUDE|README)\.md$/i.test(p)) throw new Error(`${p} is read-only.`);
}

export class Session extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // NOCASE: two notes can't differ only by case, which phones and Windows can't store.
    this.sql.exec('CREATE TABLE IF NOT EXISTS notes (path TEXT PRIMARY KEY COLLATE NOCASE, text TEXT NOT NULL)');
  }

  /** Answers one MCP (JSON-RPC) message; null when it needs no answer. */
  rpc(msg) {
    const id = msg?.id ?? null;
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (!msg || msg.jsonrpc !== '2.0') return fail(-32600, 'Invalid request');
    if (msg.id === undefined || typeof msg.method !== 'string') return null;

    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return ok({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'rubi-vault', version: '1.0.0' },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({
          tools: Object.entries(TOOLS).map(([name, [title, description, properties, required, annotations]]) => ({
            name, title, description, annotations,
            inputSchema: { type: 'object', properties, required, additionalProperties: false },
          })),
        });
      case 'tools/call': {
        const name = msg.params?.name;
        if (!Object.hasOwn(TOOLS, name)) return fail(-32602, `Unknown tool: ${name}`);
        const [, , properties, required, , run] = TOOLS[name];
        const args = msg.params.arguments ?? {};
        try {
          check(args, properties, required);
          const data = run(this, args);
          return ok({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
        } catch (e) {
          return ok({ isError: true, content: [{ type: 'text', text: e.message }] });
        }
      }
      default:
        return fail(-32601, `Unknown method: ${msg.method}`);
    }
  }

  /** Used by mcp/upload.mjs. Adds a note as it is; never replaces one. */
  importNote(body) {
    try {
      if (typeof body?.text !== 'string') throw new Error('Expected {path, text}.');
      const path = clean(body.path);
      return this.#insert(path, body.text) ? { added: path } : { exists: path };
    } catch (e) {
      return { error: e.message };
    }
  }

  #insert(path, text) {
    return this.sql.exec('INSERT OR IGNORE INTO notes (path, text) VALUES (?, ?)', path, text).rowsWritten > 0;
  }

  all() {
    return this.sql.exec('SELECT path, text FROM notes ORDER BY path').toArray().map((n) => ({ ...n, name: baseName(n.path) }));
  }

  list(folder = '') {
    const f = folder.replace(/^\/+|\/+$/g, '');
    return this.sql.exec('SELECT path FROM notes ORDER BY path').toArray().map((r) => r.path).filter((p) => !f || p.startsWith(f + '/'));
  }

  /** Accepts a full path or just a note name, like a [[wiki link]]. */
  read(id) {
    const want = String(id).trim().replace(/\.md$/i, '').toLowerCase();
    const paths = this.list();
    const path = paths.find((p) => p.replace(/\.md$/i, '').toLowerCase() === want) ?? paths.find((p) => baseName(p).toLowerCase() === want);
    if (!path) throw new Error(`Note not found: ${id}`);
    return { path, name: baseName(path), text: this.sql.exec('SELECT text FROM notes WHERE path = ?', path).one().text };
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
    const path = clean(rel);
    writable(path);
    if (!this.#insert(path, text)) throw new Error(`Note already exists: ${path}`);
    return path;
  }

  #save(n, text) {
    writable(n.path);
    if (text.length > MAX_BODY) throw new Error('That would make the note too long.');
    this.sql.exec('UPDATE notes SET text = ? WHERE path = ?', text, n.path);
    return n.path;
  }

  append(id, text) {
    const n = this.read(id);
    return this.#save(n, n.text + (n.text.endsWith('\n') || !n.text ? '' : '\n') + text + '\n');
  }

  edit(id, oldText, newText) {
    const n = this.read(id);
    if (!oldText) throw new Error('old_text is empty.');
    const count = n.text.split(oldText).length - 1;
    if (count !== 1) throw new Error(`old_text must appear exactly once in ${n.path}; found ${count}.`);
    return this.#save(n, n.text.replace(oldText, () => newText));
  }

  /** Notes are never deleted; they move to the archive. */
  archive(id) {
    const n = this.read(id);
    writable(n.path);
    const taken = new Set(this.list().map((p) => p.toLowerCase()));
    let target = `${ARCHIVE}/${n.name}.md`;
    for (let i = 2; taken.has(target.toLowerCase()); i++) target = `${ARCHIVE}/${n.name} ${i}.md`;
    this.sql.exec('UPDATE notes SET path = ? WHERE path = ?', target, n.path);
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
