// The MCP tools and the rules for note paths. `v` is a Session (see worker.js).

export const ARCHIVE = '05-Archive';
export const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const INSTRUCTIONS =
  'Notes in a Markdown vault. Search first, then fetch. New notes go in 00-Inbox and start with YAML frontmatter (type, tags, summary). Link notes with [[Note Name]]. Read AI/Context/About for background on the user. Notes are never deleted, only archived. ![[name.jpg]] is a picture kept on the user\'s phone: leave those lines in place.';

/** An error whose message is safe and useful to show to the caller. */
export class Problem extends Error {}

export const baseName = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, '');

export function cleanPath(rel) {
  let p = String(rel).trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p) throw new Problem('Path is empty.');
  if (!p.toLowerCase().endsWith('.md')) p += '.md';
  // eslint-disable-next-line no-control-regex
  if (p.length > 500 || p.split('/').some((s) => !s || s.startsWith('.') || /[:*?"<>|\x00-\x1f]/.test(s)))
    throw new Problem(`Path not allowed: ${rel}`);
  return p;
}

/** AI apps can't change the archive or the rules files. */
export function assertWritable(p) {
  if (p.toLowerCase().startsWith(ARCHIVE.toLowerCase() + '/')) throw new Problem('Archived notes are read-only.');
  if (/^(AGENTS|CLAUDE|README)\.md$/i.test(p)) throw new Problem(`${p} is read-only.`);
}

const str = (description) => ({ type: 'string', ...(description && { description }) });
const NOTE = str('Note path such as "02-Projects/Plan.md", or just its name');
const READ = { readOnlyHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const CHANGE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const url = (p) => `rubi-vault://note/${encodeURI(p)}`;

/** name: [title, description, properties, required, annotations, run] */
export const TOOLS = {
  // "search" and "fetch" use the names and result shapes ChatGPT expects.
  search: ['Search notes', 'Find notes containing all the given words.', { query: str() }, ['query'], READ, (v, a) => ({
    results: v.search(a.query).map((r) => ({ id: r.path, title: r.name, url: url(r.path), text: r.snippet })),
  })],
  fetch: ['Read a note', 'Get the full text of one note.', { id: NOTE }, ['id'], READ, (v, a) => {
    const n = v.read(a.id);
    return { id: n.path, title: n.name, text: n.text, url: url(n.path) };
  }],
  list_notes: ['List notes', 'List note paths, optionally in one folder.', { folder: str() }, [], READ, (v, a) => ({
    notes: v.list(a.folder),
  })],
  get_graph: ['Get note graph', 'List every note and every link between notes.', {}, [], READ, (v) => v.graph()],
  get_backlinks: ['Get backlinks', 'List notes that link to a note.', { note: NOTE }, ['note'], READ, (v, a) => {
    const n = v.read(a.note);
    return { note: n.path, backlinks: v.graph().links.filter((l) => l.to === n.path).map((l) => l.from) };
  }],
  create_note: [
    'Create a note', 'Create a new note. Fails if it already exists.',
    {
      title: str('File name without .md'),
      body: str('Markdown body, without frontmatter'),
      folder: str('Folder for the note. Default: 00-Inbox'),
      tags: { type: 'array', items: str() },
      summary: str('One-line summary'),
    },
    ['title', 'body'], ADD,
    (v, { title, body, folder = '00-Inbox', tags = [], summary = '' }) => {
      if (title.includes('/')) throw new Problem('Title cannot contain "/". Use folder instead.');
      const fm = `---\ntype: note\ncreated: ${new Date().toISOString().slice(0, 10)}\ntags: ${JSON.stringify(tags)}\nsummary: ${JSON.stringify(summary)}\n---\n`;
      return { created: v.create(`${folder}/${title}`, `${fm}# ${title}\n\n${body}\n`) };
    },
  ],
  append_to_note: ['Append to a note', 'Add Markdown to the end of a note.', { note: NOTE, text: str() }, ['note', 'text'], ADD, (v, a) => ({
    updated: v.append(a.note, a.text),
  })],
  edit_note: [
    'Edit a note', 'Replace one passage in a note. old_text must appear exactly once.',
    { note: NOTE, old_text: str(), new_text: str() }, ['note', 'old_text', 'new_text'], CHANGE,
    (v, a) => ({ updated: v.edit(a.note, a.old_text, a.new_text) }),
  ],
  archive_note: ['Archive a note', `Move a note to ${ARCHIVE}.`, { note: NOTE }, ['note'], CHANGE, (v, a) => ({ archived: v.archive(a.note) })],
};

export const isWrite = (name) => !TOOLS[name][4].readOnlyHint;

export const toolList = (access) =>
  Object.entries(TOOLS)
    .filter(([name]) => access === 'write' || !isWrite(name))
    .map(([name, [title, description, properties, required, annotations]]) => ({
      name, title, description, annotations,
      inputSchema: { type: 'object', properties, required },
    }));

export function checkArgs(name, args) {
  const [, , props, required] = TOOLS[name];
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Problem('Arguments must be an object.');
  for (const k of required) if (args[k] === undefined) throw new Problem(`Missing argument: ${k}`);
  for (const [k, v] of Object.entries(args)) {
    if (!Object.hasOwn(props, k)) throw new Problem(`Unknown argument: ${k}`);
    const ok = props[k].type === 'array' ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === 'string';
    if (!ok) throw new Problem(`Wrong type for argument: ${k}`);
  }
}
