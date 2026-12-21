import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { GNode, Graph, Velocity, bounds, step } from './graph';

type Props = {
  graph: Graph;
  width: number;
  height: number;
  /** Full-screen mode: live physics, drag, pan, pinch-zoom, labels and tap-to-open. */
  interactive?: boolean;
  focus?: string;
  onOpen?: (id: string) => void;
};

/* ---------- Milky Way particles ---------- */

type Dust = { x: number; y: number; r: number; o: number; c: string };

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const CORE = ['#fff8ec', '#ffe9c7', '#ffd9a8', '#fff2dc'];
const ARM = ['#ffffff', '#e8efff', '#cfdcff', '#b4c8ff', '#dfe6ff'];
const NEBULA = ['#ff9ec4', '#ffb3d1', '#f08ab8'];

/** Milky-Way particle field: bulge, spiral arms, dust lanes and star-forming clumps, in rings that spin at different speeds. */
function makeGalaxy(R: number, count: number, seed = 3): Dust[][] {
  const rnd = rng(seed);
  const rings: Dust[][] = [[], [], [], []];
  const ringOf = (r: number) => (r < 0.22 ? 0 : r < 0.45 ? 1 : r < 0.7 ? 2 : 3);
  const arms = 4;
  const armAngle = (arm: number, t: number) => (arm / arms) * Math.PI * 2 + t * 5.2;
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  // bulge
  for (let i = 0; i < count * 0.28; i++) {
    const r = Math.abs(gauss()) * 0.2;
    const a = rnd() * Math.PI * 2;
    rings[0].push({ x: Math.cos(a) * r * R, y: Math.sin(a) * r * R, r: 0.4 + rnd() * 1.1, o: 0.35 + rnd() * 0.6, c: CORE[Math.floor(rnd() * CORE.length)] });
  }
  // arms
  for (let i = 0; i < count * 0.62; i++) {
    const t = 0.12 + Math.pow(rnd(), 0.8) * 0.9;
    const arm = Math.floor(rnd() * arms);
    const a = armAngle(arm, t) + gauss() * (0.18 + t * 0.22);
    const r = t + gauss() * 0.03;
    const bright = rnd() < 0.08;
    rings[ringOf(r)].push({ x: Math.cos(a) * r * R, y: Math.sin(a) * r * R, r: bright ? 1.3 + rnd() * 1.0 : 0.45 + rnd() * 0.95, o: (1 - t * 0.35) * (0.5 + rnd() * 0.5), c: ARM[Math.floor(rnd() * ARM.length)] });
  }
  // star-forming clumps along the arms
  for (let k = 0; k < 14; k++) {
    const t = 0.3 + rnd() * 0.6;
    const arm = Math.floor(rnd() * arms);
    const a0 = armAngle(arm, t);
    for (let j = 0; j < 9; j++) {
      const a = a0 + gauss() * 0.05;
      const r = t + gauss() * 0.015;
      rings[ringOf(r)].push({ x: Math.cos(a) * r * R, y: Math.sin(a) * r * R, r: 0.6 + rnd() * 1.4, o: 0.25 + rnd() * 0.5, c: NEBULA[Math.floor(rnd() * NEBULA.length)] });
    }
  }
  // dark dust lanes trail just inside each arm
  for (let i = 0; i < count * 0.06; i++) {
    const t = 0.18 + rnd() * 0.7;
    const arm = Math.floor(rnd() * arms);
    const a = armAngle(arm, t) - 0.22 + gauss() * 0.06;
    rings[ringOf(t)].push({ x: Math.cos(a) * t * R, y: Math.sin(a) * t * R, r: 1.5 + rnd() * 2.5, o: 0.35 + rnd() * 0.35, c: '#000000' });
  }
  // extra fine dust that gives the arms their milky haze
  for (let i = 0; i < count * 0.5; i++) {
    const t = 0.15 + rnd() * 0.85;
    const arm = Math.floor(rnd() * arms);
    const a = armAngle(arm, t) + gauss() * (0.25 + t * 0.2);
    rings[ringOf(t)].push({ x: Math.cos(a) * t * R, y: Math.sin(a) * t * R, r: 0.25 + rnd() * 0.35, o: 0.12 + rnd() * 0.25, c: t < 0.3 ? '#ffe9cc' : '#dfe6ff' });
  }
  // faint halo stars
  for (let i = 0; i < count * 0.08; i++) {
    const r = 0.3 + rnd() * 0.9;
    const a = rnd() * Math.PI * 2;
    rings[3].push({ x: Math.cos(a) * r * R, y: Math.sin(a) * r * R, r: 0.3 + rnd() * 0.5, o: 0.15 + rnd() * 0.3, c: '#ffffff' });
  }
  return rings;
}

/** The black hole, built only from particles (units: shadow radius = 1.3). */
type Hole = { disk: Dust[]; inflow: Dust[]; lensed: Dust[]; photon: Dust[]; front: Dust[]; halo: Dust[] };
const HOT = ['#ffffff', '#fff6e0', '#ffe2b0', '#ffc77a', '#ffa552', '#ff8a3d'];
function makeHole(scale: number): Hole {
  const rnd = rng(29);
  const n = (k: number) => Math.round(k * scale);
  const pick = (r: number) => HOT[Math.min(HOT.length - 1, Math.floor(((r - 1.5) / 3) * HOT.length + rnd() * 1.5))];
  // accretion disk: dense and white-hot inside, thinning and cooling outward (spins as a flat ring)
  const disk = Array.from({ length: n(1500) }, () => {
    const r = 1.55 + Math.pow(rnd(), 1.7) * 3.1;
    const a = rnd() * Math.PI * 2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.035 + rnd() * 0.055, o: (1 - (r - 1.55) / 3.4) * (0.45 + rnd() * 0.55), c: pick(r) };
  });
  // matter spiralling in, on two trailing arms (spins faster)
  const inflow = Array.from({ length: n(420) }, () => {
    const u = rnd();
    const r = 1.5 + u * 4.2;
    const arm = rnd() < 0.5 ? 0 : Math.PI;
    const a = arm + Math.log(r) * 2.6 + (rnd() - 0.5) * 0.35;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.028 + rnd() * 0.045, o: (1 - u) * (0.35 + rnd() * 0.5), c: pick(r) };
  });
  // gravitationally lensed far side of the disk: a bright halo hugging the shadow, densest top and bottom
  const lensed: Dust[] = [];
  while (lensed.length < n(950)) {
    const a = rnd() * Math.PI * 2;
    const weight = 0.35 + 0.65 * Math.abs(Math.sin(a));
    if (rnd() > weight) continue;
    const r = 1.42 + Math.pow(rnd(), 2) * 0.55 * (0.6 + Math.abs(Math.sin(a)));
    lensed.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.025 + rnd() * 0.035, o: (0.45 + rnd() * 0.55) * (1 - (r - 1.42) / 0.9), c: HOT[Math.floor(rnd() * 4)] });
  }
  // photon ring: a razor-thin circle of white light at the edge of the shadow
  const photon = Array.from({ length: n(520) }, () => {
    const a = rnd() * Math.PI * 2;
    const r = 1.33 + (rnd() - 0.5) * 0.035;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: 0.02 + rnd() * 0.025, o: 0.7 + rnd() * 0.3, c: '#ffffff' };
  });
  // near side of the disk crossing in front of the shadow; brighter on the left (Doppler beaming)
  const front: Dust[] = [];
  while (front.length < n(900)) {
    const r = 1.55 + Math.pow(rnd(), 1.6) * 3.0;
    const a = rnd() * Math.PI; // lower half only
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r * 0.26;
    const beam = 0.55 + 0.45 * (-x / r);
    if (rnd() > 0.35 + beam * 0.65) continue;
    front.push({ x, y, r: 0.032 + rnd() * 0.05, o: Math.min(1, beam * (1 - (r - 1.55) / 3.4) * (0.6 + rnd() * 0.5)), c: pick(r) });
  }
  // faint warm haze of scattered light around everything
  const halo = Array.from({ length: n(380) }, () => {
    const r = 2 + Math.pow(rnd(), 0.7) * 5.5;
    const a = rnd() * Math.PI * 2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.75, r: 0.02 + rnd() * 0.035, o: 0.08 + rnd() * 0.22 * (1 - r / 8), c: HOT[1 + Math.floor(rnd() * 5)] };
  });
  return { disk, inflow, lensed, photon, front, halo };
}

function makeStars(w: number, h: number, count: number) {
  const rnd = rng(11);
  return Array.from({ length: count }, () => ({ x: rnd() * w, y: rnd() * h, r: rnd() * 0.9 + 0.2, o: rnd() * 0.5 + 0.1 }));
}

/** Memoised so React skips the thousands of dots; only the parent rotation changes each frame. */
const DustLayer = memo(function DustLayer({ dust }: { dust: Dust[] }) {
  return (
    <>
      {dust.map((d, i) => (
        <Circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.c} opacity={d.o} />
      ))}
    </>
  );
});

const StarLayer = memo(function StarLayer({ stars }: { stars: { x: number; y: number; r: number; o: number }[] }) {
  return (
    <>
      {stars.map((s, i) => (
        <Circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />
      ))}
    </>
  );
});

/* ---------- Component ---------- */

const v0 = (z: number) => Math.min(Math.max(z, 0.6), 2.5);
const radius = (n: GNode) => 2.6 + Math.sqrt(n.deg) * 1.9;

export function Galaxy({ graph, width, height, interactive, focus, onOpen }: Props) {
  const fit = useMemo(() => {
    const b = bounds(graph);
    const pad = interactive ? 60 : 26;
    const s = Math.min(
      (width - pad * 2) / Math.max(b.maxX - b.minX, 1),
      (height - pad * 2) / Math.max(b.maxY - b.minY, 1),
      5,
    );
    return { s, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
  }, [graph, width, height, interactive]);

  // Live copy of node positions for the simulation.
  const sim = useRef<{ nodes: GNode[]; vel: Velocity; alpha: number; born: number }>(null as any);
  if (!sim.current || sim.current.nodes.length !== graph.nodes.length || (sim.current as any).graph !== graph) {
    const nodes = graph.nodes.map((n) => ({ ...n, x: fit.cx + (n.x - fit.cx) * 0.08, y: fit.cy + (n.y - fit.cy) * 0.08 }));
    sim.current = { nodes, vel: { vx: new Float32Array(nodes.length), vy: new Float32Array(nodes.length) }, alpha: 0.7, born: Date.now() };
    (sim.current as any).graph = graph;
  }

  const [, setFrame] = useState(0);
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [selected, setSelected] = useState<number | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<{ idx: number; x: number; y: number; z: number; dist: number; moved: boolean }>({
    idx: -1, x: 0, y: 0, z: 1, dist: 0, moved: false,
  });
  const origin = useRef({ x: 0, y: 0 });
  const box = useRef<React.ComponentRef<typeof View>>(null);

  // Animation loop: physics while hot, plus the galaxy's rotation.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const fps = interactive ? 40 : 24;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 1000 / fps) return;
      last = t;
      const S = sim.current;
      if (S.alpha > 0.003) {
        // A fresh graph blooms out: settle towards the precomputed layout, then live physics.
        const age = (Date.now() - S.born) / 1000;
        if (age < 1.4 && drag.current.idx < 0) {
          const e = 1 - Math.pow(1 - Math.min(age / 1.4, 1), 3);
          S.nodes.forEach((n, i) => {
            const g = graph.nodes[i];
            n.x = fit.cx + (g.x - fit.cx) * (0.08 + 0.92 * e);
            n.y = fit.cy + (g.y - fit.cy) * (0.08 + 0.92 * e);
          });
        } else {
          step(S.nodes, graph.edges, S.alpha, S.vel, drag.current.idx);
          S.alpha *= 0.96;
        }
      }
      setFrame((f) => (f + 1) % 1e6);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [graph, fit, interactive]);

  const clear = Math.min(width, height) * (interactive ? 0.17 : 0.2) * v0(view.z);
  const toScreen = (x: number, y: number, v = view) => {
    const dx = (x - fit.cx) * fit.s * v.z;
    const dy = (y - fit.cy) * fit.s * v.z;
    const d = Math.hypot(dx, dy) || 1;
    const k = (d + clear) / d; // keep every star outside the black hole
    return { x: width / 2 + dx * k + v.x, y: height / 2 + dy * k + v.y };
  };
  const toWorld = (px: number, py: number, v = viewRef.current) => {
    const sx = px - width / 2 - v.x;
    const sy = py - height / 2 - v.y;
    const D = Math.hypot(sx, sy) || 1;
    const k = Math.max(D - clear, 1) / D;
    return { x: (sx * k) / (fit.s * v.z) + fit.cx, y: (sy * k) / (fit.s * v.z) + fit.cy };
  };

  const nodes = sim.current.nodes;
  const neighbours = useMemo(() => {
    const idx = selected ?? graph.nodes.findIndex((n) => n.id === focus);
    if (idx < 0) return null;
    const set = new Set<number>([idx]);
    for (const e of graph.edges) {
      if (e.a === idx) set.add(e.b);
      if (e.b === idx) set.add(e.a);
    }
    return { idx, set };
  }, [selected, focus, graph]);

  const pick = (px: number, py: number) => {
    let best = -1;
    let bestD = 26 * 26;
    nodes.forEach((n, i) => {
      const p = toScreen(n.x, n.y, viewRef.current);
      const d = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !!interactive,
        onMoveShouldSetPanResponder: () => !!interactive,
        onPanResponderGrant: (e) => {
          const v = viewRef.current;
          const px = e.nativeEvent.pageX - origin.current.x;
          const py = e.nativeEvent.pageY - origin.current.y;
          drag.current = { idx: pick(px, py), x: v.x, y: v.y, z: v.z, dist: 0, moved: false };
        },
        onPanResponderMove: (e, g) => {
          const t = e.nativeEvent.touches;
          if (t && t.length === 2) {
            const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
            if (!drag.current.dist) drag.current.dist = d;
            drag.current.moved = true;
            drag.current.idx = -1;
            const z = Math.min(6, Math.max(0.35, (drag.current.z * d) / drag.current.dist));
            setView((v) => ({ ...v, z }));
            return;
          }
          if (Math.abs(g.dx) + Math.abs(g.dy) > 6) drag.current.moved = true;
          if (!drag.current.moved) return;
          if (drag.current.idx >= 0) {
            // Drag a star: its neighbours follow through the live physics.
            const w = toWorld(e.nativeEvent.pageX - origin.current.x, e.nativeEvent.pageY - origin.current.y);
            const n = nodes[drag.current.idx];
            n.x = w.x;
            n.y = w.y;
            sim.current.alpha = Math.max(sim.current.alpha, 0.35);
            sim.current.born = 0;
          } else {
            setView((v) => ({ ...v, x: drag.current.x + g.dx, y: drag.current.y + g.dy }));
          }
        },
        onPanResponderRelease: () => {
          const { moved, idx } = drag.current;
          drag.current.idx = -1;
          if (moved) return;
          if (idx < 0) return setSelected(null);
          if (selected === idx && !graph.nodes[idx].ghost) onOpen?.(graph.nodes[idx].id);
          else setSelected(idx);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [interactive, graph, selected, fit, width, height],
  );

  // Galaxy sized to the screen, centred on the black hole.
  const R = Math.min(width, height) * (interactive ? 0.7 : 0.75);
  const galaxy = useMemo(() => makeGalaxy(R, interactive ? 2600 : 1000), [R, interactive]);
  const bh = useMemo(() => makeHole(interactive ? 1 : 0.5), [interactive]);
  const gz = Math.min(Math.max(view.z, 0.5), 3);
  const stars = useMemo(() => makeStars(width, height, interactive ? 140 : 50), [width, height, interactive]);
  const now = Date.now() / 1000;
  const core = { x: width / 2 + view.x, y: height / 2 + view.y };
  const zoom = view.z;
  const hole = clear * 0.42;

  return (
    <View
      ref={box}
      style={{ width, height, backgroundColor: '#000' }}
      onLayout={() => box.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }))}
      {...responder.panHandlers}
    >
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#dfe6ff" stopOpacity="0.14" />
            <Stop offset="0.5" stopColor="#8fa6ff" stopOpacity="0.05" />
            <Stop offset="1" stopColor="#000" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="bulge" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#fff4e0" stopOpacity="1" />
            <Stop offset="0.25" stopColor="#ffd59e" stopOpacity="0.6" />
            <Stop offset="0.6" stopColor="#ff9f6b" stopOpacity="0.12" />
            <Stop offset="1" stopColor="#000" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="nodeGlow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#fff" stopOpacity="0.45" />
            <Stop offset="1" stopColor="#fff" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="#000" />
        <StarLayer stars={stars} />

        {/* Milky Way: a tilted disk whose rings spin at different speeds, inner fastest. */}
        <G transform={`translate(${core.x} ${core.y}) scale(${gz}) rotate(-22) scale(1 0.58)`}>
          <Circle cx={0} cy={0} r={R * 1.15} fill="url(#halo)" />
          {galaxy.map((ring, i) => (
            <G key={i} transform={`rotate(${((now * [7, 4.2, 2.6, 1.6][i]) % 360).toFixed(2)})`}>
              <DustLayer dust={ring} />
            </G>
          ))}
          <Circle cx={0} cy={0} r={R * 0.34} fill="url(#bulge)" opacity={0.7} />
        </G>

        {/* Black hole, all particles: haze, spinning disk and inflow behind, shadow, lensed light, photon ring, then the near side of the disk */}
        <G transform={`translate(${core.x} ${core.y}) scale(${hole}) rotate(-8)`}>
          <DustLayer dust={bh.halo} />
          <G transform={`scale(1 0.26) rotate(${((now * 38) % 360).toFixed(1)})`}>
            <DustLayer dust={bh.disk} />
          </G>
          <G transform={`scale(1 0.26) rotate(${((now * 70) % 360).toFixed(1)})`}>
            <DustLayer dust={bh.inflow} />
          </G>
          <Circle cx={0} cy={0} r={1.3} fill="#000" />
          <G transform={`rotate(${(Math.sin(now * 0.7) * 2).toFixed(2)})`}>
            <DustLayer dust={bh.lensed} />
          </G>
          <G opacity={0.85 + 0.15 * Math.sin(now * 3)}>
            <DustLayer dust={bh.photon} />
          </G>
          <G transform={`translate(${(Math.sin(now * 1.3) * 0.04).toFixed(3)} 0)`}>
            <DustLayer dust={bh.front} />
          </G>
        </G>

        {/* Links */}
        {graph.edges.map((e, i) => {
          const a = toScreen(nodes[e.a].x, nodes[e.a].y);
          const b = toScreen(nodes[e.b].x, nodes[e.b].y);
          const lit = neighbours && (e.a === neighbours.idx || e.b === neighbours.idx);
          return (
            <Line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#ffffff"
              strokeOpacity={lit ? 0.75 : neighbours ? 0.05 : 0.18}
              strokeWidth={lit ? 1.4 : 0.7}
            />
          );
        })}

        {/* Sparks travelling along links */}
        {graph.edges.slice(0, 200).map((e, i) => {
          const lit = neighbours && (e.a === neighbours.idx || e.b === neighbours.idx);
          if (neighbours && !lit) return null;
          const t = (now * (lit ? 0.6 : 0.25) + i * 0.618) % 1;
          const a = toScreen(nodes[e.a].x, nodes[e.a].y);
          const b = toScreen(nodes[e.b].x, nodes[e.b].y);
          return (
            <Circle
              key={'p' + i}
              cx={a.x + (b.x - a.x) * t}
              cy={a.y + (b.y - a.y) * t}
              r={lit ? 2 : 1.2}
              fill="#fff"
              opacity={Math.sin(Math.PI * t) * (lit ? 1 : 0.6)}
            />
          );
        })}

        {/* Notes as stars */}
        {nodes.map((n, i) => {
          const p = toScreen(n.x, n.y);
          const r = radius(n) * Math.min(Math.max(zoom, 0.8), 1.8) * (interactive ? 1 : 0.85);
          const dim = neighbours && !neighbours.set.has(i);
          const isSel = neighbours?.idx === i;
          const c = n.ghost ? '#555' : '#e6e6e6';
          const twinkle = 0.85 + 0.15 * Math.sin(now * 2 + i);
          const filled = isSel || n.deg >= 4;
          return (
            <G key={n.id} opacity={dim ? 0.18 : twinkle}>
              <Circle cx={p.x} cy={p.y} r={r * 3.4} fill="url(#nodeGlow)" opacity={isSel ? 0.9 : 0.35} />
              <Circle
                cx={p.x}
                cy={p.y}
                r={isSel ? r * 1.5 : r}
                fill={filled ? '#fff' : '#000'}
                stroke={c}
                strokeWidth={filled ? 0.8 : 1.4}
              />
            </G>
          );
        })}

        {/* Labels fade in as you zoom, like a map */}
        {interactive &&
          nodes.map((n, i) => {
            const near = neighbours?.set.has(i);
            const base = Math.min(1, Math.max(0, (zoom - 0.9) * 1.6)) + (n.deg >= 3 ? 0.6 : 0);
            const o = neighbours ? (near ? 1 : 0.1) : Math.min(base, 0.85);
            if (o < 0.05) return null;
            const p = toScreen(n.x, n.y);
            const r = radius(n) * Math.min(Math.max(zoom, 0.8), 1.8);
            const hi = neighbours?.idx === i;
            return (
              <SvgText
                key={'t' + n.id}
                x={p.x + r + 6}
                y={p.y + 4}
                fill={hi ? '#fff' : '#a8a8a8'}
                fontSize={hi ? 14 : 11.5}
                fontWeight={hi ? '700' : '400'}
                fontFamily="System, -apple-system, Roboto, sans-serif"
                opacity={o}
              >
                {n.name.length > 24 ? n.name.slice(0, 23) + '…' : n.name}
              </SvgText>
            );
          })}
      </Svg>
    </View>
  );
}
