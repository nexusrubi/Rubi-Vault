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

Rules for AI assistants are in [[AGENTS]].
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
  '02-Projects/.keep.md': '',
  '03-Areas/.keep.md': '',
  '04-Resources/.keep.md': '',
  '05-Archive/.keep.md': '',
};
