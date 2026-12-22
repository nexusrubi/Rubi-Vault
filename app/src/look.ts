import { File, Paths } from './fs';
import { GNode, Graph, layout } from './graph';

/** Everything about how the graph is drawn. The AI designer writes one of these. */
export type Point = { x: number; y: number };
export type Look = {
  /** Colour of the sky behind the galaxy; kept dark so the galaxy always shows. */
  background: string;
  shape: (typeof SHAPES)[number];
  /** Strokes to place notes along when shape is "custom". x and y run from -1 to 1, y down. */
  strokes: Point[][];
  showOutline: boolean;
  outlineColor: string;
  nodeColors: string[];
  colorBy: 'none' | 'folder' | 'links';
  nodeShape: (typeof NODE_SHAPES)[number];
  nodeSize: number;
  glow: boolean;
  linkColor: string;
  linkWidth: number;
  linkOpacity: number;
  curvedLinks: boolean;
  dashedLinks: boolean;
  sparks: boolean;
  labels: boolean;
  labelColor: string;
  labelSize: number;
  /** Notes whose folder or name contains `match` get their own colour and size. */
  groups: { match: string; color: string; size: number }[];
};

export const SHAPES = ['galaxy', 'free', 'circle', 'rings', 'spiral', 'grid', 'tree', 'wave', 'heart', 'star', 'custom'] as const;
export const NODE_SHAPES = ['circle', 'square', 'diamond', 'star', 'ring'] as const;
const COLOR_BY = ['none', 'folder', 'links'] as const;

export const DEFAULT_LOOK: Look = {
  background: '#000000',
  shape: 'galaxy',
  strokes: [],
  showOutline: false,
  outlineColor: '#ffffff',
  nodeColors: ['#c4c4c4'],
  colorBy: 'none',
  nodeShape: 'circle',
  nodeSize: 1,
  glow: false,
  linkColor: '#ffffff',
  linkWidth: 0.8,
  linkOpacity: 0.2,
  curvedLinks: false,
  dashedLinks: false,
  sparks: true,
  labels: true,
  labelColor: '#dcdcdc',
  labelSize: 11.5,
  groups: [],
};

const HEX = /^#[0-9a-f]{6}$/i;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Same hue, but never brighter than a night sky. */
function darken(hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const k = Math.min(1, 56 / Math.max(...rgb, 1));
  return '#' + rgb.map((v) => Math.round(v * k).toString(16).padStart(2, '0')).join('');
}

/** Turns anything (AI output, a saved file) into a safe Look; bad values keep `base`. */
export function toLook(input: unknown, base: Look = DEFAULT_LOOK): Look {
  const o = obj(input);
  const color = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : d);
  const num = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const one = <T extends string>(v: unknown, all: readonly T[], d: T) => (all.includes(v as T) ? (v as T) : d);
  const list = (v: unknown) => (Array.isArray(v) ? v : null);

  const strokes =
    list(o.strokes)
      ?.slice(0, 24)
      .map((st) =>
        (list(st) ?? []).slice(0, 80).map((p) => ({ x: num(obj(p).x, 0, -1, 1), y: num(obj(p).y, 0, -1, 1) })),
      )
      .filter((st) => st.length > 0) ?? base.strokes;
  const colors = list(o.nodeColors)?.filter((c) => typeof c === 'string' && HEX.test(c)).slice(0, 12) as string[] | undefined;
  let shape = one(o.shape, SHAPES, base.shape);
  if (shape === 'custom' && !strokes.length) shape = 'galaxy';

  return {
    background: darken(color(o.background, base.background)),
    shape,
    strokes,
    showOutline: bool(o.showOutline, base.showOutline),
    outlineColor: color(o.outlineColor, base.outlineColor),
    nodeColors: colors?.length ? colors : base.nodeColors,
    colorBy: one(o.colorBy, COLOR_BY, base.colorBy),
    nodeShape: one(o.nodeShape, NODE_SHAPES, base.nodeShape),
    nodeSize: num(o.nodeSize, base.nodeSize, 0.4, 3),
    glow: bool(o.glow, base.glow),
    linkColor: color(o.linkColor, base.linkColor),
    linkWidth: num(o.linkWidth, base.linkWidth, 0.3, 5),
    linkOpacity: num(o.linkOpacity, base.linkOpacity, 0, 1),
    curvedLinks: bool(o.curvedLinks, base.curvedLinks),
    dashedLinks: bool(o.dashedLinks, base.dashedLinks),
    sparks: bool(o.sparks, base.sparks),
    labels: bool(o.labels, base.labels),
    labelColor: color(o.labelColor, base.labelColor),
    labelSize: num(o.labelSize, base.labelSize, 8, 20),
    groups:
      list(o.groups)
        ?.slice(0, 20)
        .map(obj)
        .filter((g) => typeof g.match === 'string' && g.match.trim())
        .map((g) => ({ match: String(g.match).trim(), color: color(g.color, '#ffffff'), size: num(g.size, 1, 0.4, 3) })) ??
      base.groups,
  };
}

/* ---------- Saving ---------- */

const file = () => new File(Paths.document, 'graph-look.json');

export function loadLook(): Look {
  try {
    const f = file();
    return f.exists ? toLook(JSON.parse(f.textSync())) : DEFAULT_LOOK;
  } catch {
    return DEFAULT_LOOK;
  }
}

export function saveLook(look: Look) {
  const f = file();
  if (!f.exists) f.create({ intermediates: true });
  f.writeSync(JSON.stringify(look));
}

/* ---------- Colour ---------- */

export function styleNodes(graph: Graph, look: Look) {
  const folders = [...new Set(graph.nodes.map((n) => n.folder.split('/')[0]))].sort();
  const most = Math.max(1, ...graph.nodes.map((n) => n.deg));
  const cs = look.nodeColors;
  return graph.nodes.map((n) => {
    const path = n.id.toLowerCase();
    const group = look.groups.find((g) => path.includes(g.match.toLowerCase()));
    if (group) return { color: group.color, size: group.size };
    let i = 0;
    if (look.colorBy === 'folder') i = folders.indexOf(n.folder.split('/')[0]) % cs.length;
    if (look.colorBy === 'links') i = Math.round((n.deg / most) * (cs.length - 1));
    return { color: cs[i], size: 1 };
  });
}

/* ---------- Shapes ---------- */

const R = 100;
const TAU = Math.PI * 2;
const curve = (n: number, f: (t: number) => Point) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

function outlineOf(look: Look): Point[][] {
  switch (look.shape) {
    case 'circle':
      return [curve(72, (t) => ({ x: Math.sin(t * TAU), y: -Math.cos(t * TAU) }))];
    case 'heart':
      return [
        curve(80, (t) => {
          const a = t * TAU;
          return {
            x: Math.sin(a) ** 3,
            y: -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16,
          };
        }),
      ];
    case 'star':
      return [
        curve(10, (t) => {
          const i = Math.round(t * 10);
          const r = i % 2 ? 0.42 : 1;
          return { x: r * Math.sin((i * TAU) / 10), y: -r * Math.cos((i * TAU) / 10) };
        }),
      ];
    case 'wave':
      return [curve(80, (t) => ({ x: Math.sin(t * TAU * 1.5) * 0.8, y: t * 2 - 1 }))];
    case 'spiral':
      return [
        curve(120, (t) => {
          const r = 0.12 + 0.88 * t;
          return { x: r * Math.cos(t * TAU * 2.25), y: r * Math.sin(t * TAU * 2.25) };
        }),
      ];
    case 'custom':
      return look.strokes;
    default:
      return [];
  }
}

/** How finished the galaxy is, 0 to 1. Every note adds stars; about 150 notes complete it. */
export const formation = (notes: number) => Math.min(1, Math.sqrt(notes / 150));

/** Angle of a spiral arm at radius r (0..1). Same formula as scripts/make_galaxy.py. */
const PITCH = 3.1;
const armAngle = (arm: number, r: number) => (arm * Math.PI) / 2 + PITCH * Math.log(r / 0.08);

/** Repeatable random numbers, so a note always has the same stars. */
function randomFrom(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Puts notes on the galaxy's arms, the most linked nearest the core. */
function onArms(graph: Graph, order: number[]): Graph {
  const n = order.length;
  const loose = 1 - formation(n); // a young galaxy has untidy arms
  const nodes = [...graph.nodes];
  order.forEach((i, k) => {
    const rand = randomFrom(nodes[i].id);
    // Scattered over the width of the arm, thickest in its middle.
    const across = rand() + rand() + rand() - 1.5;
    const r = 0.17 + (0.75 - 0.12 * loose) * Math.sqrt((k + 0.5) / n);
    const a = armAngle(k % 4, r) + across * (0.42 + 0.2 * loose);
    nodes[i] = { ...nodes[i], x: r * Math.cos(a) * 1000, y: r * Math.sin(a) * 1000 };
  });
  return { nodes, edges: graph.edges, fixed: true, disc: true };
}

/** The stars each note brings with it, as one SVG path per colour. Longer notes bring more. */
export function noteStars(graph: Graph, colors: string[]) {
  const out = new Map<string, string>();
  const each = Math.min(1, 3000 / (graph.nodes.length * 25 || 1));
  graph.nodes.forEach((g, i) => {
    const rand = randomFrom(g.id + '*');
    const bell = () => rand() + rand() + rand() - 1.5;
    const r0 = Math.hypot(g.x, g.y) / 1000;
    const a0 = Math.atan2(g.y, g.x);
    let d = '';
    for (let c = Math.ceil((14 + Math.min(26, (g.length ?? 0) / 50)) * each); c > 0; c--) {
      const r = Math.max(0.04, r0 + bell() * 0.07);
      const a = a0 + PITCH * Math.log(r / r0) + (bell() * 0.075) / r; // stretched along the arm
      d += `M${(r * Math.cos(a) * 1000).toFixed(1)} ${(r * Math.sin(a) * 1000).toFixed(1)}h.1`;
    }
    out.set(colors[i], (out.get(colors[i]) ?? '') + d);
  });
  return [...out];
}

/** `count` points spread evenly over the total length of all strokes. */
function along(strokes: Point[][], count: number): Point[] {
  const segs: { a: Point; b: Point; len: number }[] = [];
  for (const st of strokes)
    for (let i = 0; i < Math.max(1, st.length - 1); i++) {
      const a = st[i];
      const b = st[i + 1] ?? a;
      segs.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y) || 0.02 });
    }
  const total = segs.reduce((t, g) => t + g.len, 0);
  return Array.from({ length: count }, (_, i) => {
    let d = (i / count) * total;
    let k = 0;
    while (k < segs.length - 1 && d > segs[k].len) d -= segs[k++].len;
    const { a, b, len } = segs[k];
    const t = Math.min(1, d / len);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  });
}

/** Moves the notes into the look's shape. "free" keeps the live physics layout. */
export function arrange(graph: Graph, look: Look): Graph {
  const n = graph.nodes.length;
  if (!n) return graph;
  if (look.shape === 'free') return layout(graph);
  const spots: Point[] = new Array(n);
  const byDeg = graph.nodes.map((_, i) => i).sort((a, b) => graph.nodes[b].deg - graph.nodes[a].deg);
  if (look.shape === 'galaxy') return onArms(graph, byDeg);
  const byFolder = graph.nodes.map((_, i) => i).sort((a, b) => graph.nodes[a].id.localeCompare(graph.nodes[b].id));
  const outline = outlineOf(look);

  if (look.shape === 'grid') {
    const cols = Math.max(1, Math.round(Math.sqrt(n / 1.7)));
    byFolder.forEach((i, k) => (spots[i] = { x: k % cols, y: Math.floor(k / cols) }));
  } else if (look.shape === 'rings') {
    // Most linked note in the middle, then rings of 6, 12, 18...
    byDeg.forEach((i, k) => {
      let ring = 0;
      let start = 0;
      let size = 1;
      while (k >= start + size) {
        start += size;
        ring++;
        size = ring * 6;
      }
      const inRing = Math.min(size, n - start);
      const a = ((k - start) / inRing) * TAU + ring * 0.5;
      spots[i] = { x: ring * Math.cos(a), y: ring * Math.sin(a) };
    });
  } else if (look.shape === 'tree') {
    // Links followed outwards from the most linked note.
    const depth = new Array<number>(n).fill(-1);
    const near: number[][] = graph.nodes.map(() => []);
    graph.edges.forEach((e) => (near[e.a].push(e.b), near[e.b].push(e.a)));
    const rows: number[][] = [];
    for (const root of byDeg) {
      if (depth[root] >= 0) continue;
      depth[root] = 0;
      const queue = [root];
      for (let q = 0; q < queue.length; q++) {
        const i = queue[q];
        (rows[depth[i]] ??= []).push(i);
        for (const j of near[i])
          if (depth[j] < 0) {
            depth[j] = depth[i] + 1;
            queue.push(j);
          }
      }
    }
    // Wide rows wrap so labels stay readable.
    const lines = rows.flatMap((r) => {
      const out: number[][] = [];
      for (let i = 0; i < r.length; i += 5) out.push(r.slice(i, i + 5));
      return out;
    });
    lines.forEach((r, y) => r.forEach((i, k) => (spots[i] = { x: (k + 0.5) / r.length - 0.5 + (y % 2) * 0.03, y: y * 0.25 })));
  } else {
    const pts = along(outline, n);
    (look.shape === 'spiral' ? byDeg : byFolder).forEach((i, k) => (spots[i] = pts[k]));
  }

  const nodes: GNode[] = graph.nodes.map((g, i) => ({ ...g, x: spots[i].x * R, y: spots[i].y * R }));
  return { nodes, edges: graph.edges, fixed: true, outline: outline.map((st) => st.map((p) => ({ x: p.x * R, y: p.y * R }))) };
}
