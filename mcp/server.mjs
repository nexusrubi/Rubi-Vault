#!/usr/bin/env node
// Rubi Vault MCP server.
//   node server.mjs          stdio, for apps on this computer (Claude Desktop, Claude Code, Cursor)
//   node server.mjs --http   HTTP, for web apps such as ChatGPT (needs VAULT_TOKEN)
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { Vault } from './vault.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const vault = new Vault(process.env.VAULT_DIR || path.join(here, '..'));

function buildServer() {
  const server = new McpServer(
    { name: 'rubi-vault', version: '1.0.0' },
    {
      instructions:
        'Notes in a Markdown vault. Search first, then fetch. New notes go in 00-Inbox and start with YAML frontmatter (type, tags, summary). Link notes with [[Note Name]]. Read AI/Context/About for background on the user. Notes are never deleted, only archived.',
    },
  );
  const url = (p) => `rubi-vault://note/${encodeURI(p)}`;
  const tool = (name, title, description, inputSchema, annotations, run) =>
    server.registerTool(name, { title, description, inputSchema, annotations: { openWorldHint: false, ...annotations } }, async (args) => {
      try {
        const data = await run(args);
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] };
      }
    });
  const READ = { readOnlyHint: true };
  const ADD = { readOnlyHint: false, destructiveHint: false };
  const CHANGE = { readOnlyHint: false, destructiveHint: true };
  const note = z.string().describe('Note path such as "02-Projects/Plan.md", or just its name');

  // "search" and "fetch" use the names and result shapes ChatGPT expects.
  tool('search', 'Search notes', 'Find notes containing all the given words.', { query: z.string() }, READ, async ({ query }) => ({
    results: (await vault.search(query)).map((r) => ({ id: r.path, title: r.name, url: url(r.path), text: r.snippet })),
  }));
  tool('fetch', 'Read a note', 'Get the full text of one note.', { id: note }, READ, async ({ id }) => {
    const n = await vault.read(id);
    return { id: n.path, title: n.name, text: n.text, url: url(n.path) };
  });
  tool('list_notes', 'List notes', 'List note paths, optionally in one folder.', { folder: z.string().optional() }, READ, async ({ folder }) => ({
    notes: await vault.list(folder),
  }));
  tool('get_graph', 'Get note graph', 'List every note and every link between notes.', {}, READ, () => vault.graph());
  tool(
    'get_backlinks', 'Get backlinks', 'List notes that link to a note.', { note }, READ,
    async ({ note: id }) => {
      const n = await vault.read(id);
      return { note: n.path, backlinks: (await vault.graph()).links.filter((l) => l.to === n.path).map((l) => l.from) };
    },
  );
  tool(
    'create_note', 'Create a note', 'Create a new note. Fails if it already exists.',
    {
      title: z.string().min(1).describe('File name without .md'),
      body: z.string().describe('Markdown body, without frontmatter'),
      folder: z.string().default('00-Inbox'),
      tags: z.array(z.string()).default([]),
      summary: z.string().default(''),
    },
    ADD,
    async ({ title, body, folder, tags, summary }) => {
      if (title.includes('/')) throw new Error('Title cannot contain "/". Use folder instead.');
      const fm = `---\ntype: note\ncreated: ${new Date().toISOString().slice(0, 10)}\ntags: ${JSON.stringify(tags)}\nsummary: ${JSON.stringify(summary)}\n---\n`;
      return { created: await vault.create(`${folder}/${title}`, `${fm}# ${title}\n\n${body}\n`) };
    },
  );
  tool('append_to_note', 'Append to a note', 'Add Markdown to the end of a note.', { note, text: z.string() }, ADD, async (a) => ({
    updated: await vault.append(a.note, a.text),
  }));
  tool(
    'edit_note', 'Edit a note', 'Replace one passage in a note. old_text must appear exactly once.',
    { note, old_text: z.string(), new_text: z.string() }, CHANGE,
    async (a) => ({ updated: await vault.edit(a.note, a.old_text, a.new_text) }),
  );
  tool('archive_note', 'Archive a note', 'Move a note to 05-Archive.', { note }, CHANGE, async (a) => ({ archived: await vault.archive(a.note) }));
  return server;
}

function startHttp() {
  const token = process.env.VAULT_TOKEN ?? '';
  if (token.length < 24) {
    console.error('Set VAULT_TOKEN to a long random secret first, for example: openssl rand -hex 32');
    process.exit(1);
  }
  const hash = (s) => createHash('sha256').update(s).digest();
  const good = (s) => timingSafeEqual(hash(s ?? ''), hash(token));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8787);
  const http = createServer(async (req, res) => {
    const send = (code, msg) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify({ error: msg }));
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/health') return res.writeHead(200).end('ok');
    // The secret goes in the Authorization header, or in the URL for apps that can't send headers.
    const inUrl = pathname.match(/^\/mcp\/([^/]+)$/)?.[1];
    if (pathname !== '/mcp' && !inUrl) return send(404, 'Not found');
    if (!good(inUrl ?? req.headers.authorization?.replace(/^Bearer /i, ''))) return send(401, 'Wrong or missing token');
    if (req.method !== 'POST') return send(405, 'Use POST');
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(500, 'Server error');
    }
  });
  http.listen(port, host, () => console.error(`Rubi Vault MCP on http://${host}:${port}/mcp`));
}

if (process.argv.includes('--http')) startHttp();
else await buildServer().connect(new StdioServerTransport());
