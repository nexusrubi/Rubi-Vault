import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, View } from 'react-native';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';
import { SQUASH, Space, TILT } from './Space';
import { GNode, Graph, Velocity, bounds, step } from './graph';
import { DEFAULT_LOOK, Look, noteStars, styleNodes } from './look';

type Props = {
  graph: Graph;
  width: number;
  height: number;
  /** Full-screen mode: live physics, drag, pan, pinch-zoom, labels and tap-to-open. */
  interactive?: boolean;
  focus?: string;
  onOpen?: (id: string) => void;
  look?: Look;
  /** Room to keep clear at the top and bottom, for floating controls. */
  inset?: number;
  /** Height of a panel covering the bottom; the graph moves up into the free part. */
  covered?: number;
  onTapEmpty?: () => void;
  /** How finished the galaxy looks, 0 to 1 (see formation in look.ts). */
  formed: number;
};

const TURN = (-2 * Math.PI) / 80; // radians per second: one turn in 80 s

const radius = (n: GNode) => 2.6 + Math.sqrt(n.deg) * 1.9;

/** SVG path of a note's marker. */
function marker(shape: Look['nodeShape'], x: number, y: number, r: number) {
  const poly = (pts: [number, number][]) => 'M' + pts.map(([a, b]) => `${x + a * r} ${y + b * r}`).join('L') + 'Z';
  if (shape === 'square') return poly([[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]);
  if (shape === 'diamond') return poly([[0, -1.25], [1.25, 0], [0, 1.25], [-1.25, 0]]);
  return poly(
    Array.from({ length: 10 }, (_, i) => {
      const k = i % 2 ? 0.6 : 1.45;
      return [k * Math.sin((i * Math.PI) / 5), -k * Math.cos((i * Math.PI) / 5)];
    }),
  );
}

export function Galaxy({ graph, width, height, interactive, focus, onOpen, look = DEFAULT_LOOK, inset = 0, covered = 0, onTapEmpty, formed }: Props) {
  const styles = useMemo(() => styleNodes(graph, look), [graph, look]);
  const fit = useMemo(() => {
    if (graph.disc) return { cx: 0, cy: 0, sx: 1, sy: 1 };
    const b = bounds(graph);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    // Each axis is scaled on its own so the graph fills a tall screen.
    const axis = (half: number, span: number) => Math.max(half, 24) / Math.max(span / 2, 1);
    const ax = axis(width / 2 - (interactive ? 44 : 22), b.maxX - b.minX);
    const ay = axis((height - covered) / 2 - (interactive ? inset + 34 : 22), b.maxY - b.minY);
    const s = Math.min(ax, ay, 5);
    const stretch = graph.fixed ? 1.35 : 2.4;
    return { cx, cy, sx: Math.min(ax, s * stretch), sy: Math.min(ay, s * stretch) };
  }, [graph, width, height, interactive, inset, covered]);
  const midY = (height - covered) / 2;
  // Radius of the galaxy: as big as the screen allows, tilted along its long side.
  const R = interactive ? Math.min(width * 0.87, (midY - 36) / 0.94) : Math.max(width, height) * 0.75;
  const angle = useRef(0.6);
  const stars = useMemo(() => (graph.disc ? noteStars(graph, styles.map((x) => x.color)) : []), [graph, styles]);
  /** Disc coordinates (-1000..1000) to screen offsets, as [a, b, c, d] of an SVG matrix. */
  const disc = (z: number) => {
    const k = (R * z) / 1000;
    const [ct, st, ca, sa] = [Math.cos(TILT), Math.sin(TILT), Math.cos(angle.current), Math.sin(angle.current)];
    return [
      k * (ct * ca - st * SQUASH * sa),
      k * (st * ca + ct * SQUASH * sa),
      k * (-ct * sa - st * SQUASH * ca),
      k * (-st * sa + ct * SQUASH * ca),
    ];
  };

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
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const emptyRef = useRef(onTapEmpty);
  emptyRef.current = onTapEmpty;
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
    const fps = interactive ? 40 : 20;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 1000 / fps) return;
      // The galaxy holds still while a note is selected, so it is easy to read and tap.
      if (last && selectedRef.current === null) angle.current += (TURN * Math.min(t - last, 100)) / 1000;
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
        } else if (!graph.fixed) {
          step(S.nodes, graph.edges, S.alpha, S.vel, drag.current.idx);
          S.alpha *= 0.96;
        }
      }
      setFrame((f) => (f + 1) % 1e6);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [graph, fit, interactive]);

  const toScreen = (x: number, y: number, v = view) => {
    if (graph.disc) {
      const m = disc(v.z);
      return { x: width / 2 + m[0] * x + m[2] * y + v.x, y: midY + m[1] * x + m[3] * y + v.y };
    }
    return { x: width / 2 + (x - fit.cx) * fit.sx * v.z + v.x, y: midY + (y - fit.cy) * fit.sy * v.z + v.y };
  };
  const toWorld = (px: number, py: number, v = viewRef.current) => ({
    x: (px - width / 2 - v.x) / (fit.sx * v.z) + fit.cx,
    y: (py - midY - v.y) / (fit.sy * v.z) + fit.cy,
  });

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
          if (drag.current.idx >= 0 && !graph.disc) {
            // Drag a star: its neighbours follow through the live physics.
            const w = toWorld(e.nativeEvent.pageX - origin.current.x, e.nativeEvent.pageY - origin.current.y);
            const n = nodes[drag.current.idx];
            n.x = w.x;
            n.y = w.y;
            sim.current.alpha = Math.max(sim.current.alpha, 0.35);
            sim.current.born = 0;
            if (graph.fixed) sim.current.alpha = 0;
          } else {
            setView((v) => ({ ...v, x: drag.current.x + g.dx, y: drag.current.y + g.dy }));
          }
        },
        onPanResponderRelease: () => {
          const { moved, idx } = drag.current;
          drag.current.idx = -1;
          if (moved) return;
          if (idx < 0) {
            if (selected === null) emptyRef.current?.();
            return setSelected(null);
          }
          if (selected === idx && !graph.nodes[idx].ghost) openRef.current?.(graph.nodes[idx].id);
          else setSelected(idx);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [interactive, graph, selected, fit, width, height, R, midY],
  );

  const now = Date.now() / 1000;
  const zoom = view.z;
  const grow = Math.min(Math.max(zoom, 0.8), 1.8) * look.nodeSize * (interactive ? 1.15 : 0.95) *
    // In a big vault notes shrink to stars.
    (graph.disc ? Math.min(1, Math.max(0.2, Math.sqrt(18 / nodes.length))) : 1);
  const age = Math.min((Date.now() - sim.current.born) / 1400, 1);
  const bloom = 0.08 + 0.92 * (1 - Math.pow(1 - age, 3));
  // With many notes only the most linked are named, until you zoom in.
  const named = useMemo(() => {
    const order = graph.nodes.map((_, i) => i).sort((a, b) => graph.nodes[b].deg - graph.nodes[a].deg);
    return order;
  }, [graph]);
  const shownNames = new Set<number>();
  if (interactive && look.labels) {
    const crowded = nodes.length > 24;
    const boxes: { x: number; y: number; w: number }[] = [];
    for (const i of crowded ? named.slice(0, Math.ceil(24 * zoom * zoom)) : named) {
      const p = toScreen(nodes[i].x, nodes[i].y);
      const w = Math.min(nodes[i].name.length, 22) * look.labelSize * 0.55;
      const hit = boxes.some((o) => Math.abs(o.x - p.x) < (o.w + w) / 2 && Math.abs(o.y - p.y) < look.labelSize * 1.3);
      if (crowded && hit) continue;
      boxes.push({ x: p.x, y: p.y, w });
      shownNames.add(i);
    }
  }
  const sizeOf = (i: number) => radius(nodes[i]) * grow * (styles[i]?.size ?? 1) * (neighbours?.idx === i ? 1.4 : 1);

  // Hundreds of links would hide the galaxy, so they fade as they add up.
  const linkFade = graph.disc ? Math.min(1, Math.max(0.12, 35 / (graph.edges.length || 1))) : 1;

  // Each link is a quadratic curve; a straight one just has its bend in the middle.
  const links = graph.edges.map((e) => {
    const a = toScreen(nodes[e.a].x, nodes[e.a].y);
    const b = toScreen(nodes[e.b].x, nodes[e.b].y);
    const bend = look.curvedLinks ? 0.22 : 0;
    const c = { x: (a.x + b.x) / 2 - (b.y - a.y) * bend, y: (a.y + b.y) / 2 + (b.x - a.x) * bend };
    return { a, b, c, lit: !!neighbours && (e.a === neighbours.idx || e.b === neighbours.idx) };
  });

  return (
    <View
      ref={box}
      style={{ width, height, backgroundColor: look.background }}
      onLayout={() => box.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }))}
      {...responder.panHandlers}
    >
        <Space
          angle={angle.current}
          formed={formed}
          width={width}
          height={height}
          x={width / 2 + view.x}
          y={midY + view.y}
          zoom={zoom}
          radius={R}
        />
      <Svg width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
        {/* The stars every note adds to the galaxy */}
        {graph.disc && (
          <G transform={`matrix(${disc(zoom * bloom).join(' ')} ${width / 2 + view.x} ${midY + view.y})`}>
            {stars.map(([color, d]) => (
              <Path key={color} d={d} stroke={color} strokeWidth={6.5} strokeLinecap="round" opacity={neighbours ? 0.4 : 0.85} fill="none" />
            ))}
          </G>
        )}

        {look.showOutline &&
          graph.outline?.map((st, i) => (
            <Path
              key={'o' + i}
              d={'M' + st.map((p) => toScreen(p.x, p.y)).map((p) => `${p.x} ${p.y}`).join('L')}
              stroke={look.outlineColor}
              strokeOpacity={0.55}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
          ))}

        {links.map(({ a, b, c, lit }, i) => (
          <Path
            key={i}
            d={`M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}`}
            stroke={look.linkColor}
            strokeOpacity={lit ? 0.9 : look.linkOpacity * linkFade * (neighbours ? 0.3 : 1)}
            strokeWidth={look.linkWidth * (lit ? 1.8 : 1)}
            strokeDasharray={look.dashedLinks ? '5 5' : undefined}
            fill="none"
          />
        ))}

        {/* Sparks travelling along links */}
        {look.sparks &&
          links.slice(0, 80).map(({ a, b, c, lit }, i) => {
            if (neighbours && !lit) return null;
            const t = (now * (lit ? 0.6 : 0.25) + i * 0.618) % 1;
            const u = 1 - t;
            return (
              <Circle
                key={'p' + i}
                cx={u * u * a.x + 2 * u * t * c.x + t * t * b.x}
                cy={u * u * a.y + 2 * u * t * c.y + t * t * b.y}
                r={lit ? 1.8 : 1.2}
                fill={look.linkColor}
                opacity={Math.sin(Math.PI * t) * (lit ? 1 : 0.8)}
              />
            );
          })}

        {/* Notes: bigger with more links */}
        {nodes.map((n, i) => {
          const p = toScreen(n.x, n.y);
          const isSel = neighbours?.idx === i;
          const r = sizeOf(i);
          const color = styles[i]?.color ?? '#ffffff';
          const round = look.nodeShape === 'circle' || look.nodeShape === 'ring';
          return (
            <G key={n.id} opacity={neighbours && !neighbours.set.has(i) ? 0.25 : 1}>
              {look.glow && <Circle cx={p.x} cy={p.y} r={r * 3} fill={color} opacity={0.12} />}
              {look.glow && <Circle cx={p.x} cy={p.y} r={r * 1.9} fill={color} opacity={0.22} />}
              {round ? (
                <>
                  <Circle cx={p.x} cy={p.y} r={r + Math.min(2, r * 0.3)} fill={look.background} />
                  {look.nodeShape === 'ring' ? (
                    <Circle cx={p.x} cy={p.y} r={r} stroke={color} strokeWidth={Math.max(1.5, r * 0.35)} fill="none" />
                  ) : (
                    <Circle cx={p.x} cy={p.y} r={r} fill={color} />
                  )}
                </>
              ) : (
                <Path d={marker(look.nodeShape, p.x, p.y, r)} fill={color} stroke={look.background} strokeWidth={1.5} />
              )}
              {isSel && <Circle cx={p.x} cy={p.y} r={r + 5} stroke={color} strokeWidth={1.2} strokeOpacity={0.8} fill="none" />}
            </G>
          );
        })}

        {interactive &&
          look.labels &&
          nodes.map((n, i) => {
            const hi = neighbours?.idx === i;
            if (!neighbours?.set.has(i) && !shownNames.has(i)) return null;
            const o = neighbours ? (neighbours.set.has(i) ? 1 : 0.12) : Math.min(1, 0.45 + zoom * 0.5);
            const p = toScreen(n.x, n.y);
            const name = n.name.length > 22 ? n.name.slice(0, 21) + '…' : n.name;
            // Keep names from running off the sides of the screen.
            const half = name.length * look.labelSize * 0.27;
            const inside = p.x > 0 && p.x < width;
            const x = inside && half * 2 < width - 12 ? Math.min(Math.max(p.x, half + 6), width - half - 6) : p.x;
            const text = (outline: boolean) => (
              <SvgText
                x={x}
                y={p.y + sizeOf(i) + look.labelSize + 3}
                textAnchor="middle"
                fontSize={look.labelSize * (hi ? 1.18 : 1)}
                fontWeight={hi ? '700' : '500'}
                fontFamily={Platform.OS === 'ios' ? 'System' : 'sans-serif'}
                fill={outline ? look.background : look.labelColor}
                stroke={outline ? look.background : 'none'}
                strokeWidth={outline ? 3 : 0}
              >
                {name}
              </SvgText>
            );
            return (
              <G key={'t' + n.id} opacity={o}>
                {text(true)}
                {text(false)}
              </G>
            );
          })}
      </Svg>
    </View>
  );
}
