# Instructions for AI assistants

This folder is an Obsidian vault. It is plain Markdown, edited on Android, iOS and desktop.

## Layout
| Folder | Use |
|---|---|
| `00-Inbox/` | New, unsorted notes. Default place for anything you create. |
| `01-Daily/` | Daily notes, named `YYYY-MM-DD.md`. |
| `02-Projects/` | Work with a goal and an end. |
| `03-Areas/` | Ongoing responsibilities. |
| `04-Resources/` | Reference material. |
| `05-Archive/` | Finished or inactive notes. Do not edit. |
| `AI/Context/` | Background the user wants assistants to read first. |
| `AI/Prompts/` | Reusable prompts. |
| `Templates/` | Note templates. Do not fill these in; copy them. |
| `Attachments/` | Images and files. |

## Rules
- Read `AI/Context/` before answering questions about the user's work.
- Every note starts with YAML frontmatter holding at least `type`, `tags` and a one-line `summary`.
- Link notes with `[[Wiki Links]]`, using the file name without `.md`.
- Keep file names short and free of `/ \ : * ? " < > |` so they sync to phones.
- Never delete notes; move them to `05-Archive/`.
- Do not touch `.obsidian/` unless asked.
