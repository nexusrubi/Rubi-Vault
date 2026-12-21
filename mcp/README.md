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

## ChatGPT and other web apps

ChatGPT can't start a program from a GitHub repository. It needs the server running at a public HTTPS address.

```bash
export VAULT_TOKEN=$(openssl rand -hex 32)
echo $VAULT_TOKEN
npm run http                                      # http://127.0.0.1:8787
cloudflared tunnel --url http://localhost:8787    # in a second terminal: gives a public HTTPS address
```

Then add a custom connector in ChatGPT (this may need developer mode and a paid plan), with no authentication and this URL:

    https://YOUR-ADDRESS/mcp/YOUR_VAULT_TOKEN

**Treat that URL like a password.** Anyone who has it can read and change your notes. Clients that can send headers should use `/mcp` with `Authorization: Bearer YOUR_VAULT_TOKEN` instead.

Settings: `VAULT_DIR` (notes folder, default this repository), `PORT` (8787), `HOST` (127.0.0.1).

## Not connected yet

The phone app keeps its notes on the phone. This server reads the notes in this folder, so the two do not sync yet.

## Test

```bash
npm test
```
