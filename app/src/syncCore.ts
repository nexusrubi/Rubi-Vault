// Two-way sync between the notes on this phone and the cloud vault. No React Native in here, so it can be tested in Node.
// The rule: when both sides changed a note, keep both. The cloud's text stays at the path and the phone's goes in a copy.

export type SyncState = {
  vault: string;
  /** Last cloud revision seen. */
  cursor: number;
  /** For each synced note: the cloud revision and a fingerprint of the text both sides had then. */
  files: Record<string, { rev: number; hash: string }>;
};
export type Change = { path: string; text: string | null; base: number };
export type Remote = { path: string; text: string | null; rev: number };
export type Reply = {
  results: { path: string; rev?: number; error?: string; conflict?: { path: string; text: string; rev: number } }[];
  changes: Remote[];
  cursor: number;
  more: boolean;
};
export type Disk = {
  list(): { path: string; text: string }[];
  /** Null when there is no such file. */
  read(path: string): string | null;
  write(path: string, text: string): void;
  remove(path: string): void;
  /** The note open in the editor must not change under the user's fingers. */
  locked(path: string): boolean;
  /** True for an untouched starter note, which may be replaced by the cloud's version. */
  untouched(path: string, text: string): boolean;
};
export type Outcome = { pulled: number; pushed: number; conflicts: string[]; problems: string[] };

export const newState = (vault: string): SyncState => ({ vault, cursor: 0, files: {} });

const BATCH_CHARS = 1_000_000;
const BATCH_NOTES = 200;

export function fingerprint(s: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${s.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

const seen = new Map<string, { text: string; hash: string }>();
/** Remembers each note's fingerprint, so a sync only works on notes that changed. */
function hashOf(path: string, text: string) {
  const old = seen.get(path);
  if (old?.text === text) return old.hash;
  const hash = fingerprint(text);
  seen.set(path, { text, hash });
  return hash;
}

/** Runs one full sync. `state` is updated in place; `save` is called whenever it is safe to store it. */
export async function syncOnce(
  state: SyncState,
  disk: Disk,
  send: (body: { since: number; changes: Change[] }) => Promise<Reply>,
  save: () => void,
): Promise<Outcome> {
  const out: Outcome = { pulled: 0, pushed: 0, conflicts: [], problems: [] };
  const first = state.cursor === 0 && !Object.keys(state.files).length;
  const settled = new Set<string>(); // not to be sent again in this run
  let cursor = state.cursor;
  let skipped = Infinity; // lowest revision left out because its note is open
  const record = (path: string, rev: number, text: string) => (state.files[path] = { rev, hash: hashOf(path, text) });
  const localPath = (path: string) => {
    if (disk.read(path) !== null) return path;
    const low = path.toLowerCase();
    return disk.list().find((n) => n.path.toLowerCase() === low)?.path ?? null;
  };

  const pull = (r: Remote) => {
    const at = localPath(r.path);
    const low = r.path.toLowerCase();
    const key = at ?? Object.keys(state.files).find((p) => p.toLowerCase() === low) ?? r.path;
    const known = state.files[key];
    if (known && known.rev >= r.rev) return; // our own change coming back
    const mine = at === null ? null : disk.read(at);
    if (mine === r.text) {
      if (r.text === null) delete state.files[key];
      else record(at!, r.rev, r.text);
      return;
    }
    if (disk.locked(key)) {
      skipped = Math.min(skipped, r.rev);
      return;
    }
    const changedHere = mine === null ? !!known : !known || known.hash !== hashOf(key, mine);
    // Changed on both sides: leave it; sending ours makes the cloud report the conflict.
    if (changedHere && !(first && mine !== null && disk.untouched(at!, mine))) return;
    if (at !== null && (r.text === null || at !== r.path)) {
      disk.remove(at);
      delete state.files[at];
    }
    if (r.text !== null) {
      disk.write(r.path, r.text);
      record(r.path, r.rev, r.text);
    }
    out.pulled++;
  };

  const settle = (sent: Change, r: Reply['results'][number]) => {
    if (r.error) {
      settled.add(sent.path);
      out.problems.push(r.error);
      return;
    }
    if (!r.conflict) {
      if (sent.text === null) delete state.files[sent.path];
      else record(sent.path, r.rev!, sent.text);
      out.pushed++;
      return;
    }
    const cloud = r.conflict;
    const mine = disk.read(sent.path);
    if (disk.locked(sent.path)) {
      settled.add(sent.path); // sorted out once the editor closes
      return;
    }
    if (mine !== null && mine !== cloud.text) {
      const day = new Date().toISOString().slice(0, 10);
      let copy = '';
      for (let i = 1; !copy || localPath(copy) !== null; i++) copy = `${sent.path.slice(0, -3)} (conflict ${day}${i > 1 ? ` ${i}` : ''}).md`;
      disk.write(copy, mine);
      out.conflicts.push(copy);
    }
    if (sent.path !== cloud.path) {
      if (mine !== null) disk.remove(sent.path);
      delete state.files[sent.path];
    }
    disk.write(cloud.path, cloud.text);
    record(cloud.path, cloud.rev, cloud.text);
    out.pulled++;
  };

  const exchange = async (changes: Change[]) => {
    const reply = await send({ since: cursor, changes });
    reply.results.forEach((r, i) => settle(changes[i], r));
    reply.changes.forEach(pull);
    cursor = reply.cursor;
    state.cursor = Math.min(cursor, skipped - 1);
    save();
    return reply.more;
  };

  // Losing most files at once is not someone tidying up. Fetch them again instead of removing them from the cloud.
  const synced = Object.keys(state.files);
  const here = new Set(disk.list().map((n) => n.path));
  const lost = synced.filter((p) => !here.has(p));
  if (lost.length > 10 && lost.length > synced.length / 2) {
    for (const p of lost) delete state.files[p];
    cursor = 0;
  }

  while (await exchange([]));

  // Conflict copies are new notes, so sending can take a few rounds.
  for (let round = 0; round < 50; round++) {
    const notes = disk.list();
    const present = new Set(notes.map((n) => n.path));
    const todo: Change[] = Object.keys(state.files)
      .filter((p) => !present.has(p) && !settled.has(p))
      .map((path) => ({ path, text: null, base: state.files[path].rev }));
    for (const n of notes) {
      const known = state.files[n.path];
      if (!settled.has(n.path) && known?.hash !== hashOf(n.path, n.text)) todo.push({ path: n.path, text: n.text, base: known?.rev ?? 0 });
    }
    if (!todo.length) break;
    let chars = 0;
    const batch = todo.filter((c, i) => (i === 0 || i < BATCH_NOTES) && (chars += c.text?.length ?? 0) <= BATCH_CHARS + (i === 0 ? Infinity : 0));
    if (await exchange(batch)) while (await exchange([]));
  }
  return out;
}
