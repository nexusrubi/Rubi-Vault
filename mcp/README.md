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

## ChatGPT, Claude and other web apps: RubiVault cloud

Web apps can't start a program from a GitHub repository. They need a server at a public HTTPS address:
[`cloudflare/`](../cloudflare/worker.js), a Cloudflare Worker that serves many users at once.

**Users** need no account. In the phone app: sidebar, **Connect AI**, choose what the AI may do, **Generate MCP Link**, **Copy Link**.

- Apps that sign in through the browser (ChatGPT, Claude): paste the link as a custom connector. When the RubiVault page opens, tap **Approve** in the app.
- Apps that take a token: use the link as a remote (Streamable HTTP) MCP server and send the token as `Authorization: Bearer ...`. For example, Gemini CLI's `settings.json`:

```json
{ "mcpServers": { "rubi-vault": { "httpUrl": "YOUR_LINK", "headers": { "Authorization": "Bearer YOUR_TOKEN" } } } }
```

The link alone opens nothing: it holds no credential.

### How it works

| | |
|---|---|
| Vault | One Durable Object per phone. No D1, no other database |
| Phone's credential | 256-bit random, kept in the phone's keychain / keystore |
| AI connection | Its own link, 256-bit bearer token and read or write permission. Up to 20 per vault |
| Browser sign-in | OAuth 2.1 with PKCE. The page waits up to 10 minutes for **Approve** in the app; both show the same number. Access lasts 1 hour and renews itself |
| On the server | Only SHA-256 hashes of credentials. The notes themselves are stored readable, not end-to-end encrypted |
| Regenerate, Disconnect | Take effect on the next request |
| Sync | On start, on return to the app, after edits and every 30 seconds while open. If a note changed on both sides, both versions are kept |
| Limits | 20,000 notes or 200 MB per vault, 1.9 MB per note, 240 requests a minute per connection |

Losing the phone, or uninstalling the app on Android, loses the only credential for that cloud vault. It can't be recovered.

### Website

[`cloudflare/site/`](../cloudflare/site/index.html) is served at the Worker's own address.

### Deploy

```bash
cd cloudflare
npx wrangler login
npx wrangler deploy                      # prints https://rubivault.YOUR-NAME.workers.dev
```

Put that address in [`app/src/config.ts`](../app/src/config.ts) so the app doesn't have to ask for it.

### Coming from the old shared vault

The old `VAULT_TOKEN` no longer opens anything. Its notes are still there: **Connect AI**, **Import from the old shared vault** copies them for whoever has that token.
Once that is done: `npx wrangler secret delete VAULT_TOKEN`.

To copy this repository's notes into a cloud vault, use the bearer token of a read and write connection:

```bash
RUBI_TOKEN=rva_... node upload.mjs https://rubivault.YOUR-NAME.workers.dev
```

## On your own computer over HTTP

`npm run http` runs the version in this folder. It needs `VAULT_TOKEN` (your own choice, 24 characters or more); other settings are `VAULT_DIR` (notes folder, default this repository), `PORT` (8787) and `HOST` (127.0.0.1). It reads the files in this folder and does not sync with the phone.

## Test

```bash
npm test               # the server in this folder
npm run test:cloud     # the Worker, run locally: sign-in, isolation, revocation, sync (Node 22.18 or newer)
```
