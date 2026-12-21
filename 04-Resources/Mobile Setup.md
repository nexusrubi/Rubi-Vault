---
type: resource
tags: [setup, mobile]
summary: How to open and sync this vault on Android and iPhone/iPad.
---
# Mobile setup

Install the official Obsidian app: Google Play (Android) or the App Store (iOS/iPadOS).
Obsidian also publishes Android APKs on its GitHub releases page.

## Option A: Obsidian Sync (easiest, paid)
1. Open the vault on desktop, then Settings, Sync, and connect a remote vault.
2. On the phone, create an empty vault, then connect it to the same remote vault.

## Option B: Git (free)
### Android
1. In Obsidian, create a vault named `Rubi-Vault`.
2. Install the community plugin **Git**, then use "Clone an existing remote repo"
   with this repo's HTTPS URL and a GitHub personal access token.

### iOS / iPadOS
1. Install **Working Copy**, clone this repo with your GitHub account.
2. In Obsidian, create a vault named `Rubi-Vault`.
3. In Working Copy, use "Link Repository to Folder" and pick that vault folder.
4. Commit and push from Working Copy after edits.

## Option C: iCloud (iPhone + Mac only)
Create the vault with "Store in iCloud" turned on.

## Tips
- Pull down in a note to open today's daily note.
- The mobile toolbar has links, checklists, tags, templates and attachments.
- `.gitignore` keeps per-device layout files out of Git so devices don't conflict.
