# Rubi Vault app

A Markdown notes app for Android and iOS. Notes are plain `.md` files stored on the device.

## Features
- Folders, notes, and an **Edit / Read** toggle
- `[[Wiki links]]` you can tap; a link to a missing note creates it
- Four named tabs: Notes (recent notes and folders), Galaxy, Search and AI, with a + button for a note, photo or folder
- Pictures from the photo library or camera, saved in `Attachments/` and shown with `![[name.jpg]]`. They stay on the phone:
  Connect AI syncs only the text
- Full-screen graph view where your notes are the stars of a turning Milky Way. A few notes make a loose, forming cloud; every
  note adds stars, and about 150 finish the spiral (`scripts/make_galaxy.py`).
- The graph runs at the screen's top refresh rate (120 fps on ProMotion iPhones, 60 in Low Power Mode): it is drawn once and then
  moved by the phone's UI thread, see `src/motion.ts` and `modules/max-fps`
- Graph designer (sparkle button): type how the graph should look and it is redrawn. Simple words work offline. With your own
  Claude API key you can ask for anything, such as "a neon cat". Claude is sent your request, the current look and your folder
  names, never your notes. The key is kept in the phone's secure storage
- Renaming a note updates the links that point to it
- "Linked from" list (backlinks) under every note
- Tappable checkboxes, #tags, headings, bold, italic, code, quotes
- **Today** button for daily notes (`01-Daily/YYYY-MM-DD`) from `Templates/Daily`
- Search across names, text and tags
- **Connect AI** (the AI tab): makes a private cloud vault for this phone and an MCP link that works in ChatGPT, Claude,
  Gemini CLI or any other MCP app. Read or write permission per link, AI activity log, regenerate and disconnect. Notes sync both
  ways; if a note changed on both sides, both versions are kept. Off until you turn it on. See [`mcp/README.md`](../mcp/README.md)
- Share any note to another app, such as an AI chat app
- Notes are never deleted: **Move to archive** sends them to `05-Archive`
- A starter vault with `AGENTS.md` rules for AI assistants

## Get the APK / IPA
GitHub Actions builds both on every push that touches `app/`
(workflow **Build Rubi Vault app**). Download them from the run's **Artifacts**.

- **APK**: install on Android directly (allow "install unknown apps").
- **IPA**: unsigned. Sign and install it with a sideloading tool such as AltStore or Sideloadly,
  using your Apple ID. App Store / TestFlight needs an Apple Developer account and signing secrets.

## Run in development
```bash
npm install
npx expo start
```
