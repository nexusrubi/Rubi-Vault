# Rubi Vault app

A Markdown notes app for Android and iOS. Notes are plain `.md` files stored on the device.

## Features
- Folders, notes, and an **Edit / Read** toggle
- `[[Wiki links]]` you can tap; a link to a missing note creates it
- Slide-out sidebar with a file tree and search, plus back and forward buttons
- Full-screen graph view where your notes are the stars of a turning Milky Way. A few notes make a loose, forming cloud; every
  note adds stars, and about 150 finish the spiral (`scripts/make_galaxy.py`). Tap an empty spot to hide the buttons
- Graph designer (sparkle button): type how the graph should look and it is redrawn. Simple words work offline. With your own
  Claude API key you can ask for anything, such as "a neon cat". Claude is sent your request, the current look and your folder
  names, never your notes. The key is kept in the phone's secure storage
- Renaming a note updates the links that point to it
- "Linked from" list (backlinks) under every note
- Tappable checkboxes, #tags, headings, bold, italic, code, quotes
- **Today** button for daily notes (`01-Daily/YYYY-MM-DD`) from `Templates/Daily`
- Search across names, text and tags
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
