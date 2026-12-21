// File operations on the vault. Every path is checked to stay inside the vault folder.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['app', 'mcp', 'cloudflare', 'node_modules']);
const ARCHIVE = '05-Archive';

export class Vault {
  constructor(dir) {
    this.dir = path.resolve(dir);
  }

  /** Turns a vault path such as "02-Projects/Plan" into a safe absolute path. */
  async resolve(rel) {
    let p = String(rel).trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!p) throw new Error('Path is empty.');
    if (!p.toLowerCase().endsWith('.md')) p += '.md';
    const parts = p.split('/');
    if (parts.some((s) => !s || s.startsWith('.') || /[:*?"<>|\0]/.test(s)) || (parts.length > 1 && SKIP.has(parts[0])))
      throw new Error(`Path not allowed: ${rel}`);
    const abs = path.join(this.dir, ...parts);
    // Follow symlinks on the part that exists, so a link can't lead outside the vault.
    const root = await fs.realpath(this.dir);
    let probe = abs;
    for (;;) {
      try {
        const real = await fs.realpath(probe);
        if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`Path not allowed: ${rel}`);
        break;
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        probe = path.dirname(probe);
      }
    }
    return { abs, rel: parts.join('/') };
  }

  async list(folder = '') {
    const out = [];
    const walk = async (dir, prefix) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.') || (!prefix && SKIP.has(e.name))) continue;
        if (e.isDirectory()) await walk(path.join(dir, e.name), prefix + e.name + '/');
        else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) out.push(prefix + e.name);
      }
    };
    await walk(this.dir, '');
    const f = folder.replace(/^\/+|\/+$/g, '');
    return out.filter((p) => !f || p.startsWith(f + '/')).sort();
  }

  async all() {
    return Promise.all(
      (await this.list()).map(async (p) => ({
        path: p,
        name: path.posix.basename(p, '.md'),
        text: await fs.readFile(path.join(this.dir, p), 'utf8'),
      })),
    );
  }

  /** Accepts a full path or just a note name, like a [[wiki link]]. */
  async read(id) {
    const want = String(id).trim().replace(/\.md$/i, '').toLowerCase();
    const paths = await this.list();
    const hit =
      paths.find((p) => p.replace(/\.md$/i, '').toLowerCase() === want) ??
      paths.find((p) => path.posix.basename(p, '.md').toLowerCase() === want);
    if (!hit) throw new Error(`Note not found: ${id}`);
    const { abs, rel } = await this.resolve(hit);
    return { path: rel, name: path.posix.basename(rel, '.md'), text: await fs.readFile(abs, 'utf8') };
  }

  async search(query, limit = 20) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return (await this.all())
      .map((n) => {
        const name = n.name.toLowerCase();
        const text = n.text.toLowerCase();
        if (!words.every((w) => name.includes(w) || text.includes(w))) return null;
        const score = words.reduce((s, w) => s + (name.includes(w) ? 10 : 0) + Math.min(text.split(w).length - 1, 5), 0);
        const at = Math.max(0, text.indexOf(words[0]) - 60);
        return { path: n.path, name: n.name, score, snippet: n.text.slice(at, at + 200).replace(/\s+/g, ' ').trim() };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async create(rel, text) {
    const r = await this.resolve(rel);
    this.#writable(r.rel);
    await fs.mkdir(path.dirname(r.abs), { recursive: true });
    try {
      await fs.writeFile(r.abs, text, { flag: 'wx' }); // never overwrites
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`Note already exists: ${r.rel}`);
      throw e;
    }
    return r.rel;
  }

  async append(id, text) {
    const n = await this.read(id);
    this.#writable(n.path);
    const { abs } = await this.resolve(n.path);
    await fs.appendFile(abs, (n.text.endsWith('\n') || !n.text ? '' : '\n') + text + '\n');
    return n.path;
  }

  async edit(id, oldText, newText) {
    const n = await this.read(id);
    this.#writable(n.path);
    if (!oldText) throw new Error('old_text is empty.');
    const count = n.text.split(oldText).length - 1;
    if (count !== 1) throw new Error(`old_text must appear exactly once in ${n.path}; found ${count}.`);
    const { abs } = await this.resolve(n.path);
    await fs.writeFile(abs, n.text.replace(oldText, () => newText));
    return n.path;
  }

  /** Notes are never deleted; they move to the archive. */
  async archive(id) {
    const n = await this.read(id);
    this.#writable(n.path);
    let target = `${ARCHIVE}/${n.name}.md`;
    const taken = new Set(await this.list(ARCHIVE));
    for (let i = 2; taken.has(target); i++) target = `${ARCHIVE}/${n.name} ${i}.md`;
    const from = await this.resolve(n.path);
    const to = await this.resolve(target);
    await fs.mkdir(path.dirname(to.abs), { recursive: true });
    await fs.rename(from.abs, to.abs);
    return target;
  }

  async graph() {
    const notes = await this.all();
    const byName = new Map(notes.map((n) => [n.name.toLowerCase(), n.path]));
    const links = [];
    for (const n of notes) {
      const targets = new Set([...n.text.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().toLowerCase()));
      for (const t of targets) {
        const to = byName.get(t.split('/').pop());
        if (to && to !== n.path) links.push({ from: n.path, to });
      }
    }
    return { notes: notes.map((n) => n.path), links };
  }

  #writable(rel) {
    if (rel.startsWith(ARCHIVE + '/')) throw new Error('Archived notes are read-only.');
    if (/^(AGENTS|CLAUDE|README)\.md$/i.test(rel)) throw new Error(`${rel} is read-only.`);
  }
}
