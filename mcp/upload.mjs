#!/usr/bin/env node
// Copies the notes in this repository to a cloud vault, with the bearer token of a read and write connection. Notes already there are left alone.
//   RUBI_TOKEN=... node upload.mjs https://rubivault.YOUR-NAME.workers.dev
import path from 'node:path';
import { Vault } from './vault.mjs';

const base = process.argv[2];
const token = process.env.RUBI_TOKEN;
if (!base || !token) {
  console.error('Usage: RUBI_TOKEN=... node upload.mjs https://rubivault.YOUR-NAME.workers.dev');
  process.exit(1);
}
const vault = new Vault(process.env.VAULT_DIR || path.join(import.meta.dirname, '..'));
let failed = 0;
for (const n of await vault.all()) {
  if (/^(README|CLAUDE)\.md$/i.test(n.path)) continue; // about the repository, not notes
  const res = await fetch(new URL('/notes', base), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ path: n.path, text: n.text }),
  });
  const out = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (out.error) failed++;
  console.log(out.added ? 'added  ' : out.exists ? 'exists ' : 'FAILED ', n.path, out.error ?? '');
  if (res.status === 401 || res.status === 403) break;
}
process.exitCode = failed ? 1 : 0;
