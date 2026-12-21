import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const server = path.join(import.meta.dirname, 'server.mjs');
async function makeVault() {
  const dir = await mkdtemp(path.join(tmpdir(), 'vault-'));
  await mkdir(path.join(dir, '02-Projects'));
  await writeFile(path.join(dir, '02-Projects/Plan.md'), '# Plan\nSee [[Ideas]].\n');
  await writeFile(path.join(dir, 'Ideas.md'), '# Ideas\nblack hole\n');
  return dir;
}
const call = async (c, name, args = {}) => c.callTool({ name, arguments: args });

test('stdio: search, read, write, archive', async () => {
  const dir = await makeVault();
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [server], env: { ...process.env, VAULT_DIR: dir } }));
  try {
    assert.equal((await call(c, 'search', { query: 'black hole' })).structuredContent.results[0].id, 'Ideas.md');
    assert.match((await call(c, 'fetch', { id: 'Plan' })).structuredContent.text, /See/);
    assert.deepEqual((await call(c, 'get_backlinks', { note: 'Ideas' })).structuredContent.backlinks, ['02-Projects/Plan.md']);
    assert.equal((await call(c, 'create_note', { title: 'New', body: 'hi' })).structuredContent.created, '00-Inbox/New.md');
    assert.equal((await call(c, 'create_note', { title: 'New', body: 'again' })).isError, true);
    await call(c, 'append_to_note', { note: 'New', text: 'more' });
    await call(c, 'edit_note', { note: 'New', old_text: 'more', new_text: '$& less' });
    assert.match((await call(c, 'fetch', { id: 'New' })).structuredContent.text, /\$& less/);
    assert.equal((await call(c, 'archive_note', { note: 'New' })).structuredContent.archived, '05-Archive/New.md');
    assert.equal((await call(c, 'append_to_note', { note: 'New', text: 'x' })).isError, true);
    // Can't leave the vault
    await symlink(tmpdir(), path.join(dir, 'link'));
    for (const folder of ['../..', '.git', 'app', 'link'])
      assert.equal((await call(c, 'create_note', { title: 'evil', body: '', folder })).isError, true, folder);
  } finally {
    await c.close();
  }
});

test('http: needs the token, then works', async () => {
  const token = 'a'.repeat(32);
  const port = 18787;
  const p = spawn(process.execPath, [server, '--http'], { env: { ...process.env, VAULT_DIR: await makeVault(), VAULT_TOKEN: token, PORT: port } });
  try {
    await new Promise((r) => p.stderr.once('data', r));
    const base = `http://127.0.0.1:${port}/mcp`;
    assert.equal((await fetch(base, { method: 'POST' })).status, 401);
    assert.equal((await fetch(base + '/wrong', { method: 'POST' })).status, 401);
    const c = new Client({ name: 't', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/${token}`)));
    assert.equal((await c.listTools()).tools.length, 9);
    assert.equal((await call(c, 'list_notes')).structuredContent.notes.length, 2);
    await c.close();
  } finally {
    p.kill();
  }
});
