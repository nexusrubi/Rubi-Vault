import { Directory, File, Paths } from './fs';
import { SEED } from './seed';

export type Note = { path: string; name: string; folder: string; text: string; mtime: number };
export type Vault = { notes: Note[]; folders: string[] };

const root = () => new Directory(Paths.document, 'RubiVault');
const fileAt = (path: string) => new File(root(), ...path.split('/'));

/** Pictures live in Attachments/, next to the notes. */
export const imageFile = (name: string) => new File(root(), 'Attachments', name);
export function ensureAttachments() {
  const d = new Directory(root(), 'Attachments');
  if (!d.exists) d.create({ intermediates: true });
}

export function ensureVault() {
  const r = root();
  if (r.exists) return;
  r.create({ intermediates: true });
  for (const [path, text] of Object.entries(SEED)) {
    const f = fileAt(path);
    f.create({ intermediates: true });
    f.writeSync(text);
  }
}

function walk(dir: Directory, prefix: string, v: Vault) {
  for (const e of dir.list()) {
    if (e.name.startsWith('.')) continue; // hidden files and .keep.md placeholders
    if (e instanceof Directory) {
      v.folders.push(prefix + e.name);
      walk(e, prefix + e.name + '/', v);
    } else if (e.name.toLowerCase().endsWith('.md')) {
      v.notes.push({
        path: prefix + e.name,
        name: e.name.slice(0, -3),
        folder: prefix.replace(/\/$/, ''),
        text: e.textSync(),
        mtime: e.modificationTime ?? 0,
      });
    }
  }
}

// The app is the only one writing these files, so they are read once and kept in memory after that.
let notes: Map<string, Note> | null = null;
let folders = new Set<string>();
let snapshot: Vault | null = null;

function open() {
  if (notes) return notes;
  ensureVault();
  const v: Vault = { notes: [], folders: [] };
  walk(root(), '', v);
  folders = new Set(v.folders);
  return (notes = new Map(v.notes.map((n) => [n.path, n])));
}

function addFolders(path: string) {
  for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) folders.add(path.slice(0, at));
}

/** The same object until something changes, so screens don't redraw for nothing. */
export function loadVault(): Vault {
  if (snapshot) return snapshot;
  const all = open();
  return (snapshot = { notes: [...all.values()].sort((a, b) => a.name.localeCompare(b.name)), folders: [...folders].sort() });
}

export function saveNote(path: string, text: string) {
  const all = open();
  if (all.get(path)?.text === text) return;
  const f = fileAt(path);
  if (!f.exists) f.create({ intermediates: true });
  f.writeSync(text);
  const name = path.split('/').pop()!;
  if (!name.startsWith('.'))
    all.set(path, { path, name: name.slice(0, -3), folder: path.slice(0, Math.max(0, path.lastIndexOf('/'))), text, mtime: Date.now() });
  addFolders(path);
  snapshot = null;
}

export function noteExists(path: string) {
  return fileAt(path).exists;
}

/** Null when there is no such note. */
export function noteText(path: string) {
  return open().get(path)?.text ?? null;
}

/** Only for sync, when a note was moved or archived somewhere else. */
export function removeNote(path: string) {
  const f = fileAt(path);
  if (f.exists) f.delete();
  open().delete(path);
  snapshot = null;
}

export function createFolder(path: string) {
  const d = new Directory(root(), ...path.split('/'));
  open();
  if (!d.exists) d.create({ intermediates: true });
  addFolders(path + '/');
  snapshot = null;
}

/** Notes are never deleted: they move to 05-Archive. */
export function archiveNote(path: string) {
  const name = path.split('/').pop()!;
  let target = '05-Archive/' + name;
  for (let i = 2; noteExists(target); i++) target = `05-Archive/${name.slice(0, -3)} ${i}.md`;
  const text = noteText(path);
  if (text === null) return path;
  saveNote(target, text);
  removeNote(path);
  return target;
}

export function renameNote(path: string, newName: string) {
  const clean = newName.replace(/[\/\\:*?"<>|]/g, '').trim();
  const text = noteText(path);
  if (!clean || text === null) return path;
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  const target = folder + clean + '.md';
  if (target === path || noteExists(target)) return path;
  const oldName = path.split('/').pop()!.slice(0, -3);
  // A heading that repeats the title changes with it.
  const heading = text.match(/^(?:---\n[\s\S]*?\n---\n)?\s*# (.*)$/m);
  const same = heading?.index === 0 && heading[1].trim() === oldName;
  saveNote(target, same ? heading[0].slice(0, -heading[1].length) + clean + text.slice(heading[0].length) : text);
  removeNote(path);
  // Keep every [[link]] pointing at the renamed note.
  const link = new RegExp(`\\[\\[${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\]|#])`, 'gi');
  for (const n of loadVault().notes) {
    const next = n.text.replace(link, () => '[[' + clean);
    if (next !== n.text) saveNote(n.path, next);
  }
  return target;
}

/** Links are by name, so they keep working. */
export function moveNote(path: string, folder: string) {
  const text = noteText(path);
  const target = `${folder}/${path.split('/').pop()}`;
  if (text === null || target === path || noteExists(target)) return path;
  saveNote(target, text);
  removeNote(path);
  return target;
}

export const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`,
  };
};

export function fillTemplate(tpl: string, title: string) {
  const { date, time } = today();
  return tpl.replace(/{{date}}/g, date).replace(/{{time}}/g, time).replace(/{{title}}/g, title);
}

export const NOTE_TEMPLATE = `---\ntype: note\ncreated: {{date}}\ntags: []\nsummary: \n---\n# {{title}}\n\n`;

export function findByName(v: Vault, name: string) {
  const n = name.trim().toLowerCase();
  return v.notes.find((x) => x.name.toLowerCase() === n || x.path.toLowerCase() === n + '.md');
}

export function backlinks(v: Vault, note: Note) {
  const re = new RegExp(`\\[\\[${note.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\|[^\\]]*)?\\]\\]`, 'i');
  return v.notes.filter((n) => n.path !== note.path && re.test(n.text));
}
