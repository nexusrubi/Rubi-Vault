// Notes written into a brand-new vault on first launch.
export const SEED: Record<string, string> = {
  '00-Inbox/Welcome.md': `---
type: note
tags: [start]
summary: Start here.
---
# Welcome to Rubi Vault

Your notes live on this device as plain Markdown files.

- [ ] Tap **Today** to open your daily note
- [ ] Tap **＋** to make a new note
- [ ] Link notes by typing [[Note name]] and tapping it in Read mode
- [ ] Fill in [[About]] so AI assistants know who you are

Tags work too: #idea #todo

Rules for AI assistants are in [[AGENTS]]. Open the [[Galaxy View]] to see how everything connects.
Current project: [[Rubi Vault App]].
`,
  'AGENTS.md': `---
type: context
tags: [ai]
summary: Rules for AI assistants that read or edit this vault.
---
# Instructions for AI assistants

This vault is plain Markdown.

- New notes go in 00-Inbox. Daily notes are 01-Daily/YYYY-MM-DD.
- Read AI/Context first.
- Every note starts with YAML frontmatter: type, tags, summary.
- Link with [[Wiki Links]]. Never delete notes; move them to 05-Archive.
`,
  'AI/Context/About.md': `---
type: context
tags: [ai, context]
summary: Who I am and how I like answers.
---
# About me

- Role:
- Current focus:
- How I like answers:
`,
  'AI/Prompts/Summarize Note.md': `---
type: prompt
tags: [prompt]
summary: Turn a long note into a short summary with action items.
---
# Summarize note

\`\`\`
Summarize the note below in 5 bullets, then list action items as checkboxes.
Keep [[wiki links]] intact.
\`\`\`
`,
  'Templates/Daily.md': `---
type: daily
date: {{date}}
tags: [daily]
summary: 
---
# {{date}}

## Focus
- [ ] 

## Log
- {{time}} 
`,
  '02-Projects/Rubi Vault App.md': `---
type: project
status: active
tags: [project]
summary: Our own notes app for Android and iOS.
---
# Rubi Vault App

Goal: a fast notes app with a [[Galaxy View]] of every idea.

- [x] Markdown editor
- [ ] Sync between phones, see [[Sync Plan]]
- [ ] Ask an AI about my notes, see [[AI Workflow]]

Related: [[Ideas]], [[Design Notes]]
`,
  '02-Projects/Sync Plan.md': `---
type: project
tags: [project, sync]
summary: How notes should move between devices.
---
# Sync Plan

Options: Git, a folder in the cloud, or our own server.
Ties into [[Rubi Vault App]] and [[Privacy]].
`,
  '03-Areas/Ideas.md': `---
type: note
tags: [idea]
summary: Loose ideas to grow into notes.
---
# Ideas

- A [[Galaxy View]] where notes are stars #idea
- Voice notes that turn into text
- [[AI Workflow]] that tags notes for me
- Reading list in [[Books]]
`,
  '03-Areas/Health.md': `---
type: area
tags: [area]
summary: Habits and routines.
---
# Health

Track sleep and workouts in the [[Daily Notes Guide]].
`,
  '04-Resources/Galaxy View.md': `---
type: resource
tags: [graph]
summary: Every note is a star; every link is a line between them.
---
# Galaxy View

Bigger stars have more links. Tap a star to light up its neighbours, tap again to open it.
Colours follow folders. Linked from [[Ideas]] and [[Rubi Vault App]].
`,
  '04-Resources/Design Notes.md': `---
type: resource
tags: [design]
summary: Look and feel of the app.
---
# Design Notes

Deep space background, ruby accents, glowing stars.
See [[Galaxy View]].
`,
  '04-Resources/Books.md': `---
type: resource
tags: [reading]
summary: Books to read and notes from them.
---
# Books

- [ ] How to Take Smart Notes
- [ ] Building a Second Brain

Ideas from these feed into [[Ideas]].
`,
  '04-Resources/Daily Notes Guide.md': `---
type: resource
tags: [daily]
summary: How to use daily notes.
---
# Daily Notes Guide

Tap **Today** every morning. Link anything important, like [[Health]] or [[Ideas]].
`,
  '04-Resources/Privacy.md': `---
type: resource
tags: [privacy]
summary: Notes stay on the device unless you share them.
---
# Privacy

Your vault is plain files on your phone. Nothing leaves unless you share it. See [[Sync Plan]].
`,
  'AI/AI Workflow.md': `---
type: context
tags: [ai]
summary: How AI assistants should work with this vault.
---
# AI Workflow

1. Read [[About]] and [[AGENTS]] first
2. Use [[Summarize Note]] on long notes
3. Suggest links between related notes
`,
  '02-Projects/.keep.md': '',
  '03-Areas/.keep.md': '',
  '04-Resources/.keep.md': '',
  '05-Archive/.keep.md': '',
};
