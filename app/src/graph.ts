import type { Note, Vault } from './vault';

export type GNode = { id: string; name: string; folder: string; x: number; y: number; deg: number; ghost?: boolean; length?: number };
export type GEdge = { a: number; b: number };
export type Graph = {
  nodes: GNode[];
  edges: GEdge[];
  /** Placed by hand (see look.ts), so physics must not move the notes. */
  fixed?: boolean;
  /** Notes are stars on the turning galaxy: x and y are -1000..1000 on its disc. */
  disc?: boolean;
  outline?: { x: number; y: number }[][];
};

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function linksOf(n: Note) {
  const out = new Set<string>();
  for (const m of n.text.matchAll(LINK)) out.add(m[1].trim().toLowerCase());
  return [...out];
}

/** Builds the note graph. Its notes have no places yet: see layout and arrange. */
export function buildGraph(v: Vault, opts: { includeGhosts?: boolean } = {}): Graph {
  const notes = v.notes.filter((n) => !n.name.startsWith('.') && !n.folder.startsWith('Templates'));
  const nodes: GNode[] = notes.map((n) => ({ id: n.path, name: n.name, folder: n.folder, x: 0, y: 0, deg: 0, length: n.text.length }));
  const byName = new Map<string, number>();
  nodes.forEach((n, i) => byName.set(n.name.toLowerCase(), i));
  const edges: GEdge[] = [];
  const seen = new Set<string>();
  notes.forEach((n, i) => {
    for (const target of linksOf(n)) {
      let j = byName.get(target);
      if (j === undefined) {
        if (!opts.includeGhosts) continue;
        j = nodes.push({ id: 'ghost:' + target, name: target, folder: '', x: 0, y: 0, deg: 0, ghost: true }) - 1;
        byName.set(target, j);
      }
      if (j === i) continue;
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a: i, b: j });
      nodes[i].deg++;
      nodes[j].deg++;
    }
  });
  return { nodes, edges };
}

/** Places notes with a small force simulation. Slow for big vaults, so only for the looks that need it. */
export function layout(graph: Graph): Graph {
  const nodes = graph.nodes.map((n) => ({ ...n }));
  const edges = graph.edges;
  const n = nodes.length;
  if (!n) return graph;
  // Golden-angle spiral start: deterministic and evenly spread.
  nodes.forEach((p, i) => {
    const r = 18 * Math.sqrt(i + 1);
    const t = i * 2.399963;
    p.x = r * Math.cos(t);
    p.y = r * Math.sin(t);
  });
  const steps = n > 400 ? 120 : 260;
  const vel = { vx: new Float32Array(n), vy: new Float32Array(n) };
  for (let i = 0; i < steps; i++) step(nodes, edges, 1 - i / steps, vel);
  return { ...graph, nodes };
}

export type Velocity = { vx: Float32Array; vy: Float32Array };
const K = 46;

/** One tick of the force simulation. `alpha` (0..1) is how hot it runs. */
export function step(nodes: GNode[], edges: GEdge[], alpha: number, vel: Velocity, pinned = -1) {
  const n = nodes.length;
  const { vx, vy } = vel;
  const fx = new Float32Array(n);
  const fy = new Float32Array(n);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      let dx = nodes[i].x - nodes[j].x;
      let dy = nodes[i].y - nodes[j].y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 0.01) {
        dx = Math.random() - 0.5;
        dy = Math.random() - 0.5;
        d2 = 0.5;
      }
      if (d2 > 90000) continue;
      const f = (K * K) / d2;
      fx[i] += dx * f;
      fy[i] += dy * f;
      fx[j] -= dx * f;
      fy[j] -= dy * f;
    }
  for (const e of edges) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const f = (d - K) * 0.08;
    fx[e.a] += (dx / d) * f * d * 0.1;
    fy[e.a] += (dy / d) * f * d * 0.1;
    fx[e.b] -= (dx / d) * f * d * 0.1;
    fy[e.b] -= (dy / d) * f * d * 0.1;
  }
  const cap = 12 * alpha + 0.3;
  for (let i = 0; i < n; i++) {
    if (i === pinned) {
      vx[i] = vy[i] = 0;
      continue;
    }
    fx[i] -= nodes[i].x * 0.02; // gravity keeps loose notes in orbit
    fy[i] -= nodes[i].y * 0.02;
    const m = Math.sqrt(fx[i] * fx[i] + fy[i] * fy[i]) || 1;
    const sx = (fx[i] / m) * Math.min(m, cap);
    const sy = (fy[i] / m) * Math.min(m, cap);
    vx[i] = vx[i] * 0.55 + sx * 0.45;
    vy[i] = vy[i] * 0.55 + sy * 0.45;
    nodes[i].x += vx[i];
    nodes[i].y += vy[i];
  }
}

export function bounds(g: Graph) {
  if (!g.nodes.length) return { minX: -1, minY: -1, maxX: 1, maxY: 1 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of [...g.nodes, ...(g.outline?.flat() ?? [])]) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

/** The note plus everything it links to and everything linking to it. */
export function localGraph(v: Vault, path: string): Graph {
  const me = v.notes.find((n) => n.path === path);
  if (!me) return { nodes: [], edges: [] };
  const out = new Set(linksOf(me));
  const re = me.name.toLowerCase();
  const subset = v.notes.filter(
    (n) => n.path === path || out.has(n.name.toLowerCase()) || linksOf(n).includes(re),
  );
  return layout(buildGraph({ notes: subset, folders: [] }));
}

export function allTags(v: Vault) {
  const count = new Map<string, number>();
  const add = (t: string) => count.set(t, (count.get(t) ?? 0) + 1);
  for (const n of v.notes) {
    if (n.folder.startsWith('Templates')) continue;
    const found = new Set<string>();
    for (const m of n.text.matchAll(/(?:^|\s)(#[A-Za-z][\w/-]*)/g)) found.add(m[1]);
    const fm = n.text.match(/^---\n[\s\S]*?\ntags:\s*\[([^\]]*)\]/);
    if (fm) for (const t of fm[1].split(',')) if (t.trim()) found.add('#' + t.trim());
    found.forEach(add);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]);
}
