import { Directory, File, Paths } from './fs';
import { SEED } from './seed';

export type Note = { path: string; name: string; folder: string; text: string; mtime: number };
export type Vault = { notes: Note[]; folders: string[] };

const root = () => new Directory(Paths.document, 'RubiVault');
const fileAt = (path: string) => new File(root(), ...path.split('/'));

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

export function loadVault(): Vault {
  ensureVault();
  const v: Vault = { notes: [], folders: [] };
  walk(root(), '', v);
  v.notes.sort((a, b) => a.name.localeCompare(b.name));
  v.folders.sort();
  return v;
}

export function saveNote(path: string, text: string) {
  const f = fileAt(path);
  if (!f.exists) f.create({ intermediates: true });
  f.writeSync(text);
}

export function noteExists(path: string) {
  return fileAt(path).exists;
}

/** Null when there is no such note. */
export function noteText(path: string) {
  const f = fileAt(path);
  return f.exists ? f.textSync() : null;
}

/** Only for sync, when a note was moved or archived somewhere else. */
export function removeNote(path: string) {
  const f = fileAt(path);
  if (f.exists) f.delete();
}

export function createFolder(path: string) {
  const d = new Directory(root(), ...path.split('/'));
  if (!d.exists) d.create({ intermediates: true });
}

/** Notes are never deleted: they move to 05-Archive. */
export function archiveNote(path: string) {
  const f = fileAt(path);
  const name = path.split('/').pop()!;
  let target = '05-Archive/' + name;
  for (let i = 2; noteExists(target); i++) target = `05-Archive/${name.slice(0, -3)} ${i}.md`;
  const text = f.textSync();
  saveNote(target, text);
  f.delete();
  return target;
}

export function renameNote(path: string, newName: string) {
  const clean = newName.replace(/[\/\\:*?"<>|]/g, '').trim();
  if (!clean) return path;
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  const target = folder + clean + '.md';
  if (target === path || noteExists(target)) return path;
  const oldName = path.split('/').pop()!.slice(0, -3);
  fileAt(path).rename(clean + '.md');
  // Keep every [[link]] pointing at the renamed note.
  const link = new RegExp(`\\[\\[${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\]|#])`, 'gi');
  for (const n of loadVault().notes) {
    const next = n.text.replace(link, () => '[[' + clean);
    if (next !== n.text) saveNote(n.path, next);
  }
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
