// In-memory stand-in for expo-file-system so the app can be previewed in a browser.
const files = new Map<string, string>();
const times = new Map<string, number>();
let clock = 1;
const dirs = new Set<string>(['/doc']);
const join = (...parts: (string | Entry)[]) =>
  parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/').replace(/\/+/g, '/');
const parent = (u: string) => u.slice(0, u.lastIndexOf('/'));
const mkdirs = (u: string) => {
  for (let d = u; d && d !== '/'; d = parent(d)) dirs.add(d);
};

abstract class Entry {
  uri: string;
  constructor(...parts: (string | Entry)[]) {
    this.uri = join(...parts);
  }
  get name() {
    return this.uri.split('/').pop()!;
  }
}

export class File extends Entry {
  get exists() {
    return files.has(this.uri);
  }
  create(_o?: { intermediates?: boolean }) {
    mkdirs(parent(this.uri));
    files.set(this.uri, '');
  }
  textSync() {
    return files.get(this.uri) ?? '';
  }
  get modificationTime() {
    return times.get(this.uri) ?? 0;
  }
  writeSync(t: string) {
    files.set(this.uri, t);
    times.set(this.uri, clock++);
  }
  delete() {
    files.delete(this.uri);
  }
  rename(n: string) {
    const t = this.textSync();
    files.delete(this.uri);
    this.uri = parent(this.uri) + '/' + n;
    files.set(this.uri, t);
  }
}

export class Directory extends Entry {
  get exists() {
    return dirs.has(this.uri);
  }
  create(_o?: { intermediates?: boolean }) {
    mkdirs(this.uri);
  }
  list(): (File | Directory)[] {
    const kids = (all: Iterable<string>) => [...all].filter((u) => parent(u) === this.uri);
    return [...kids(dirs).map((u) => new Directory(u)), ...kids(files.keys()).map((u) => new File(u))];
  }
}

export const Paths = { document: new Directory('/doc') };

// Pictures are kept as their blob or data address.
export function importFile(from: string, to: File) {
  to.create({ intermediates: true });
  to.writeSync(from);
}
export const uriOf = (f: File) => f.textSync();
