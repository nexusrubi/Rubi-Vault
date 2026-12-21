import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, View } from 'react-native';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';
import { Space } from './Space';
import { GNode, Graph, Velocity, bounds, step } from './graph';

type Props = {
  graph: Graph;
  width: number;
  height: number;
  /** Full-screen mode: live physics, drag, pan, pinch-zoom, labels and tap-to-open. */
  interactive?: boolean;
  focus?: string;
  onOpen?: (id: string) => void;
  /** Graph settings */
  labels?: boolean;
  nodeScale?: number;
  space?: boolean;
};

/* ---------- Component ---------- */

const radius = (n: GNode) => 2.6 + Math.sqrt(n.deg) * 1.9;

export function Galaxy({ graph, width, height, interactive, focus, onOpen, labels = true, nodeScale = 1, space = true }: Props) {
  const clearance = Math.min(width, height) * (interactive ? 0.17 : 0.2);
  const fit = useMemo(() => {
    const b = bounds(graph);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    // Scale each axis so every star, pushed out by the black hole, still lands on screen.
    const axis = (half: number, span: number) => Math.max(half - clearance, 24) / Math.max(span / 2, 1);
    const ax = axis(width / 2 - (interactive ? 40 : 16), b.maxX - b.minX);
    const ay = axis(height / 2 - (interactive ? 90 : 18), b.maxY - b.minY);
    const s = Math.min(ax, ay, 5);
    return { cx, cy, sx: Math.min(ax, s * 1.8), sy: Math.min(ay, s * 1.8) };
  }, [graph, width, height, interactive, clearance]);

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
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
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

  const toScreen = (x: number, y: number, v = view) => {
    const dx = (x - fit.cx) * fit.sx * v.z;
    const dy = (y - fit.cy) * fit.sy * v.z;
    const d = Math.hypot(dx, dy) || 1;
    const k = (d + clearance * v.z) / d; // keep every star outside the black hole
    return { x: width / 2 + dx * k + v.x, y: height / 2 + dy * k + v.y };
  };
  const toWorld = (px: number, py: number, v = viewRef.current) => {
    const sx = px - width / 2 - v.x;
    const sy = py - height / 2 - v.y;
    const D = Math.hypot(sx, sy) || 1;
    const k = Math.max(D - clearance * v.z, 1) / D;
    return { x: (sx * k) / (fit.sx * v.z) + fit.cx, y: (sy * k) / (fit.sy * v.z) + fit.cy };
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
          if (selected === idx && !graph.nodes[idx].ghost) openRef.current?.(graph.nodes[idx].id);
          else setSelected(idx);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [interactive, graph, selected, fit, width, height],
  );

  const now = Date.now() / 1000;
  const zoom = view.z;
  const grow = Math.min(Math.max(zoom, 0.8), 1.8) * nodeScale * (interactive ? 1 : 0.85);

  return (
    <View
      ref={box}
      style={{ width, height, backgroundColor: '#000' }}
      onLayout={() => box.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }))}
      {...responder.panHandlers}
    >
      {space && (
        <Space
          width={width}
          height={height}
          x={width / 2 + view.x}
          y={height / 2 + view.y}
          zoom={zoom}
          radius={Math.min(width, height) * (interactive ? 0.95 : 0.9)}
          shadow={clearance * 0.42}
        />
      )}
      <Svg width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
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
              strokeOpacity={lit ? 0.8 : neighbours ? 0.08 : 0.28}
              strokeWidth={lit ? 1.4 : 0.8}
            />
          );
        })}

        {/* Sparks travelling along links */}
        {graph.edges.slice(0, 150).map((e, i) => {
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
              r={lit ? 1.8 : 1.1}
              fill="#fff"
              opacity={Math.sin(Math.PI * t) * (lit ? 1 : 0.7)}
            />
          );
        })}

        {/* Notes: flat dots, bigger with more links */}
        {nodes.map((n, i) => {
          const p = toScreen(n.x, n.y);
          const isSel = neighbours?.idx === i;
          const r = radius(n) * grow * (isSel ? 1.4 : 1);
          return (
            <G key={n.id} opacity={neighbours && !neighbours.set.has(i) ? 0.25 : 1}>
              <Circle cx={p.x} cy={p.y} r={r + 2} fill="#000" />
              <Circle cx={p.x} cy={p.y} r={r} fill={isSel ? '#ffffff' : n.deg ? '#c4c4c4' : '#7a7a7a'} />
              {isSel && <Circle cx={p.x} cy={p.y} r={r + 4} stroke="#fff" strokeWidth={1} strokeOpacity={0.6} fill="none" />}
            </G>
          );
        })}

        {interactive &&
          labels &&
          nodes.map((n, i) => {
            const hi = neighbours?.idx === i;
            const o = neighbours ? (neighbours.set.has(i) ? 1 : 0.12) : Math.min(1, 0.35 + zoom * 0.5);
            const p = toScreen(n.x, n.y);
            const name = n.name.length > 22 ? n.name.slice(0, 21) + '…' : n.name;
            const text = (outline: boolean) => (
              <SvgText
                x={p.x}
                y={p.y + radius(n) * grow * (hi ? 1.4 : 1) + 14}
                textAnchor="middle"
                fontSize={hi ? 13.5 : 11.5}
                fontWeight={hi ? '700' : '500'}
                fontFamily={Platform.OS === 'ios' ? 'System' : 'sans-serif'}
                fill={outline ? '#000' : hi ? '#fff' : '#dcdcdc'}
                stroke={outline ? '#000' : 'none'}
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
