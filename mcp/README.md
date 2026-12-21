# Rubi Vault MCP server

Lets AI assistants search, read and write the notes in this repository.

| Tool | What it does |
|---|---|
| `search`, `fetch` | Find notes, read one (the names ChatGPT expects) |
| `list_notes`, `get_backlinks`, `get_graph` | Browse the vault and its links |
| `create_note`, `append_to_note`, `edit_note` | Write notes |
| `archive_note` | Move a note to `05-Archive` (nothing is ever deleted) |

It can only touch Markdown notes inside the vault folder. Archived notes, `README.md`, `AGENTS.md` and `CLAUDE.md` are read-only.

## Install

Needs Node 20 or newer.

```bash
cd mcp
npm install
```

## Claude Desktop, Cursor and other apps on your computer

Add this to the app's MCP settings, with the real path:

```json
{
  "mcpServers": {
    "rubi-vault": { "command": "node", "args": ["/path/to/Rubi-Vault/mcp/server.mjs"] }
  }
}
```

Claude Code picks up `.mcp.json` in this repository by itself after `npm install`.

## ChatGPT and other web apps: Cloudflare

ChatGPT can't start a program from a GitHub repository. It needs a server at a public HTTPS address.
[`cloudflare/`](../cloudflare/worker.js) is this same server for Cloudflare Workers, with its own copy of the notes in a Durable Object.

```bash
cd cloudflare
npx wrangler login
npx wrangler deploy                      # prints https://rubivault.YOUR-NAME.workers.dev
openssl rand -hex 32                     # make a token and keep it somewhere safe
npx wrangler secret put VAULT_TOKEN      # paste the token

cd ../mcp                                # copy this repository's notes to it
VAULT_TOKEN=YOUR_TOKEN node upload.mjs https://rubivault.YOUR-NAME.workers.dev
```

Then add a custom connector in ChatGPT (this may need developer mode and a paid plan), with no authentication and this URL:

    https://rubivault.YOUR-NAME.workers.dev/mcp/YOUR_TOKEN

**Treat that URL like a password.** Anyone who has it can read and change your notes. Clients that can send headers should use `/mcp` with `Authorization: Bearer YOUR_TOKEN` instead.

`npm run http` runs the version in this folder over HTTP on your own computer instead. It needs `VAULT_TOKEN`; other settings are `VAULT_DIR` (notes folder, default this repository), `PORT` (8787) and `HOST` (127.0.0.1).

## Not connected yet

The phone app keeps its notes on the phone. The server here reads the notes in this folder, and the Cloudflare one keeps its own copy. The three do not sync yet.

## Test

```bash
npm test
```
