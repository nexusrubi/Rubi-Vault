import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Disc, MilkyWay, SQUASH, Sky, TILT } from './Space';
import { GNode, Graph, Velocity, bounds, step } from './graph';
import { DEFAULT_LOOK, Look, noteStars, styleNodes } from './look';
import { Clock, NATIVE, PER_MS, useMaxFps } from './motion';

// Nothing here runs per frame in JavaScript. The background, links and small stars are drawn once and then only
// turned and moved by the phone's UI thread, at whatever rate its screen has. The most linked notes in view are
// views of their own, so they stay round and their names upright.

type Props = {
  graph: Graph;
  width: number;
  height: number;
  /** Full-screen mode: drag, pan, pinch-zoom, labels and tap-to-open. */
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

const TURN = 80000; // ms for the galaxy to go around once
const START = 0.6; // radians
const MAX_ROUND = 48; // notes drawn as views of their own
const MAX_SPARKS = 24;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 6;
type Num = number | Animated.AnimatedInterpolation<number>;
type XY = { x: number; y: number };

const angleAt = (turn: number) => START - 2 * Math.PI * turn;
const radius = (n: GNode) => 2.6 + Math.sqrt(n.deg) * 1.9;
/** Notes grow a little when zoomed in, but much less than the space between them. */
const growAt = (zoom: number) => Math.min(Math.max(zoom, 0.8), 1.8);

/** Samples a function of the turn, 0 to 1, for the UI thread. */
const TURN_KEYS = Array.from({ length: 181 }, (_, i) => i / 180);
const ZOOM_KEYS = Array.from({ length: 33 }, (_, i) => MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** (i / 32));

const dot = (x: number, y: number, r: number) => `M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export function Galaxy({ graph, width, height, interactive, focus, onOpen, look = DEFAULT_LOOK, inset = 0, covered = 0, onTapEmpty, formed }: Props) {
  useMaxFps();
  const disc = !!graph.disc;
  const styles = useMemo(() => styleNodes(graph, look), [graph, look]);

  /* ----- Clocks: `turning` moves the galaxy, `clock` everything that never stops ----- */

  const [{ turning, clock, rotate, cos, sin }] = useState(() => {
    const turning = new Clock();
    const turn = turning.every(TURN);
    const inputRange = TURN_KEYS.map((k) => k * TURN * PER_MS);
    const deg = (r: number) => `${(r * 180) / Math.PI}deg`;
    return {
      turning,
      clock: new Clock(),
      rotate: turn.interpolate({ inputRange: [0, TURN * PER_MS], outputRange: [deg(angleAt(0)), deg(angleAt(1))] }),
      cos: turn.interpolate({ inputRange, outputRange: TURN_KEYS.map((k) => Math.cos(angleAt(k))) }),
      sin: turn.interpolate({ inputRange, outputRange: TURN_KEYS.map((k) => Math.sin(angleAt(k))) }),
    };
  });
  useEffect(() => {
    clock.start();
    return () => clock.stop();
  }, [clock]);

  /* ----- Pan and zoom ----- */

  const [cam] = useState(() => {
    const zoom = new Animated.Value(1);
    const by = (f: (z: number) => number) => zoom.interpolate({ inputRange: ZOOM_KEYS, outputRange: ZOOM_KEYS.map(f), extrapolate: 'clamp' });
    return { x: new Animated.Value(0), y: new Animated.Value(0), zoom, noteScale: by((z) => growAt(z) / z), textScale: by((z) => 1 / z) };
  });
  const view = useRef({ x: 0, y: 0, z: 1 });
  const moveTo = useCallback(
    (v: { x: number; y: number; z: number }) => {
      view.current = v;
      cam.x.setValue(v.x);
      cam.y.setValue(v.y);
      cam.zoom.setValue(v.z);
    },
    [cam],
  );
  const [appear] = useState(() => new Animated.Value(0));
  useEffect(() => {
    // useNativeDriver on the values that are only set by hand: attaches them to the UI thread too.
    Animated.parallel([
      Animated.timing(appear, { toValue: 1, duration: 900, useNativeDriver: NATIVE, isInteraction: false }),
      ...[cam.x, cam.y].map((v) => Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: NATIVE })),
      Animated.timing(cam.zoom, { toValue: 1, duration: 0, useNativeDriver: NATIVE }),
    ]).start();
  }, [appear, cam]);

  /* ----- Where notes are, relative to the centre, at zoom 1 ----- */

  const midY = (height - covered) / 2;
  // Radius of the galaxy: as big as the screen allows, tilted along its long side.
  const R = interactive ? Math.min(width * 0.87, (midY - 36) / 0.94) : Math.max(width, height) * 0.75;

  const fit = useMemo(() => {
    const b = disc ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : bounds(graph);
    // Each axis is scaled on its own so the graph fills a tall screen.
    const axis = (half: number, span: number) => Math.max(half, 24) / Math.max(span / 2, 1);
    const ax = axis(width / 2 - (interactive ? 44 : 22), b.maxX - b.minX);
    const ay = axis(midY - (interactive ? inset + 34 : 22), b.maxY - b.minY);
    const s = Math.min(ax, ay, 5);
    const stretch = graph.fixed ? 1.35 : 2.4;
    return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, sx: Math.min(ax, s * stretch), sy: Math.min(ay, s * stretch) };
  }, [graph, disc, width, midY, interactive, inset]);

  // Dragged notes move here; `rev` counts the changes.
  const [rev, setRev] = useState(0);
  const sim = useMemo(() => {
    const n = graph.nodes.length;
    return { nodes: graph.nodes.map((g) => ({ ...g })), vel: { vx: new Float32Array(n), vy: new Float32Array(n) } as Velocity, alpha: 0 };
  }, [graph]);
  const nodes = sim.nodes;

  /** A disc position is a * cos(angle) + b * sin(angle), for each axis. */
  const turned = useCallback(
    (p: XY) => {
      const k = R / 1000;
      const [ct, st] = [Math.cos(TILT), Math.sin(TILT)];
      return {
        ax: k * (ct * p.x - st * SQUASH * p.y),
        bx: k * (-ct * p.y - st * SQUASH * p.x),
        ay: k * (st * p.x + ct * SQUASH * p.y),
        by: k * (-st * p.y + ct * SQUASH * p.x),
      };
    },
    [R],
  );
  const flat = useCallback((p: XY) => ({ x: (p.x - fit.cx) * fit.sx, y: (p.y - fit.cy) * fit.sy }), [fit]);

  /** Where a note is on the screen right now. */
  const toScreen = (n: XY) => {
    const v = view.current;
    let p = n;
    if (disc) {
      const a = angleAt((turning.now() / (TURN * PER_MS)) % 1);
      const t = turned(n);
      p = { x: t.ax * Math.cos(a) + t.bx * Math.sin(a), y: t.ay * Math.cos(a) + t.by * Math.sin(a) };
    } else p = flat(n);
    return { x: width / 2 + v.x + p.x * v.z, y: midY + v.y + p.y * v.z };
  };

  /* ----- Selection ----- */

  const [selected, setSelected] = useState<string | null>(null);
  const near = useMemo(() => {
    const idx = graph.nodes.findIndex((n) => n.id === (selected ?? focus));
    if (idx < 0) return null;
    const set = new Set<number>([idx]);
    for (const e of graph.edges) {
      if (e.a === idx) set.add(e.b);
      if (e.b === idx) set.add(e.a);
    }
    return { idx, set };
  }, [selected, focus, graph]);
  // The galaxy holds still while a note is selected, so it is easy to read and tap.
  const held = selected !== null;
  useEffect(() => {
    if (!disc || held) return;
    turning.start();
    // The phone's animation clock can stand still while the app is in the background.
    const sub = AppState.addEventListener('change', (st) => st === 'active' && turning.resync());
    return () => {
      sub.remove();
      turning.stop();
    };
  }, [turning, disc, held]);

  /* ----- Which notes get a view and which a name: the most linked in view, checked now and then ----- */

  const order = useMemo(() => graph.nodes.map((_, i) => i).sort((a, b) => graph.nodes[b].deg - graph.nodes[a].deg), [graph]);
  const grow = look.nodeSize * (interactive ? 1.15 : 0.95) * (disc ? Math.min(1, Math.max(0.2, Math.sqrt(18 / nodes.length))) : 1); // in a big vault notes shrink to stars
  const sizeOf = (i: number) => radius(nodes[i]) * grow * (styles[i]?.size ?? 1) * (near?.idx === i ? 1.4 : 1);
  const crowded = nodes.length > 24;
  const choose = () => {
    const z = view.current.z;
    const round: number[] = [];
    const named: number[] = [];
    const boxes: { x: number; y: number; w: number }[] = [];
    for (const i of order) {
      const lit = !!near?.set.has(i);
      const p = nodes.length > MAX_ROUND || (crowded && look.labels) ? toScreen(nodes[i]) : null;
      if (p && !lit && (p.x < -20 || p.y < -20 || p.x > width + 20 || p.y > height + 20)) continue;
      if (round.length < MAX_ROUND) round.push(i);
      else if (lit && round.length < MAX_ROUND * 2) round.push(i);
      else continue;
      if (!interactive || !look.labels) continue;
      if (crowded && p) {
        const w = Math.min(nodes[i].name.length, 22) * look.labelSize * 0.55;
        const hit = boxes.some((o) => Math.abs(o.x - p.x) < (o.w + w) / 2 && Math.abs(o.y - p.y) < look.labelSize * 1.3);
        if (!lit && (hit || boxes.length >= 24)) continue;
        boxes.push({ x: p.x, y: p.y, w });
      }
      named.push(i);
    }
    return { round: round.sort((a, b) => a - b), named: new Set(named), z, key: `${round}|${named.sort((a, b) => a - b)}|${growAt(z)}` };
  };
  const [, setChosen] = useState('');
  // Worked out again whenever this renders; the timer and gestures only render when the outcome changed.
  const chosen = choose();
  const check = useRef(() => {});
  check.current = () => setChosen(choose().key);
  useEffect(() => {
    if (!disc || held || !crowded) return;
    const t = setInterval(() => check.current(), 1500);
    return () => clearInterval(t);
  }, [disc, held, crowded]);

  /* ----- Touch ----- */

  const box = useRef<React.ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const pick = (px: number, py: number) => {
    let best = -1;
    let bestD = 26 * 26;
    nodes.forEach((n, i) => {
      const p = toScreen(n);
      const d = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };

  // Physics runs only while a note is dragged and until the others have settled.
  const raf = useRef(0);
  const pinned = useRef(-1);
  const settle = () => {
    if (raf.current) return;
    const tick = () => {
      raf.current = 0;
      if (!graph.fixed) {
        step(sim.nodes, graph.edges, sim.alpha, sim.vel, pinned.current);
        sim.alpha *= 0.96;
      }
      setRev((r) => r + 1);
      if (sim.alpha > 0.003 && !graph.fixed) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    },
    [sim],
  );

  const drag = useRef({ idx: -1, x: 0, y: 0, z: 1, dist: 0, moved: false, dx: 0, dy: 0 });
  const touch = {
    grant: (pageX: number, pageY: number) => {
      drag.current = { ...view.current, idx: pick(pageX - origin.current.x, pageY - origin.current.y), dist: 0, moved: false, dx: 0, dy: 0 };
    },
    move: (touches: readonly { pageX: number; pageY: number }[], pageX: number, pageY: number, dx: number, dy: number) => {
      const d = drag.current;
      if (touches?.length === 2) {
        const dist = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
        d.dist ||= dist;
        d.moved = true;
        d.idx = -1;
        moveTo({ ...view.current, z: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (d.z * dist) / d.dist)) });
        return;
      }
      if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true;
      if (!d.moved || d.dist) return; // one finger left over from a pinch
      if (d.idx >= 0 && !disc) {
        // Drag a note: its neighbours follow through the physics.
        const v = view.current;
        nodes[d.idx].x = (pageX - origin.current.x - width / 2 - v.x) / (fit.sx * v.z) + fit.cx;
        nodes[d.idx].y = (pageY - origin.current.y - midY - v.y) / (fit.sy * v.z) + fit.cy;
        pinned.current = d.idx;
        sim.alpha = Math.max(sim.alpha, 0.35);
        settle();
      } else moveTo({ ...view.current, x: d.x + dx, y: d.y + dy });
    },
    release: () => {
      const { moved, idx } = drag.current;
      drag.current.idx = pinned.current = -1;
      if (moved) return check.current();
      if (idx < 0) {
        if (!held) onTapEmpty?.();
        return setSelected(null);
      }
      const n = graph.nodes[idx];
      if (selected === n.id && !n.ghost) onOpen?.(n.id);
      else setSelected(n.id);
    },
  };
  const latest = useRef(touch);
  latest.current = touch;
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => latest.current.grant(e.nativeEvent.pageX, e.nativeEvent.pageY),
      onPanResponderMove: (e, g) => latest.current.move(e.nativeEvent.touches, e.nativeEvent.pageX, e.nativeEvent.pageY, g.dx, g.dy),
      onPanResponderRelease: () => latest.current.release(),
      onPanResponderTerminate: () => {
        drag.current.idx = pinned.current = -1;
        check.current();
      },
    }),
  );

  /* ----- Layers that are drawn once ----- */

  // Links and small stars are drawn on the disc (-1000 to 1000) or, for other shapes, in screen points.
  const unit = disc ? 1000 / R : 1;
  const place = useCallback((n: XY) => (disc ? n : flat(n)), [disc, flat]);
  const links = useMemo(() => {
    const bend = look.curvedLinks ? 0.22 : 0;
    return graph.edges.map((e) => {
      const a = place(nodes[e.a]);
      const b = place(nodes[e.b]);
      // A straight link just has its bend in the middle.
      const c = { x: (a.x + b.x) / 2 - (b.y - a.y) * bend, y: (a.y + b.y) / 2 + (b.x - a.x) * bend };
      return { a, b, c, d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}` };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, nodes, place, look.curvedLinks, rev]);
  const stars = useMemo(() => {
    const out = disc ? noteStars(graph, styles.map((x) => x.color)) : [];
    return out.map(([color, d]) => <Path key={color} d={d} stroke={color} strokeWidth={6.5} strokeLinecap="round" opacity={0.85} fill="none" />);
  }, [graph, disc, styles]);
  const small = useMemo(() => {
    if (nodes.length <= MAX_ROUND) return null; // every note has its own view
    const byColor = new Map<string, string>();
    nodes.forEach((n, i) => {
      const p = place(n);
      const r = +(radius(n) * grow * (styles[i]?.size ?? 1) * unit * 0.6).toFixed(2);
      const color = styles[i]?.color ?? '#ffffff';
      byColor.set(color, (byColor.get(color) ?? '') + dot(p.x, p.y, r));
    });
    return [...byColor].map(([color, d]) => <Path key={'s' + color} d={d} fill={color} />);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, place, styles, grow, unit, rev]);

  const frame = disc
    ? { box: '-1000 -1000 2000 2000', w: R * 2, h: R * 2, at: StyleSheet.absoluteFill }
    : { box: `${-width / 2} ${-midY} ${width} ${height}`, w: width, h: height, at: { position: 'absolute' as const, left: -width / 2, top: -midY } };
  const still = useMemo(() => {
    // Hundreds of links would hide the galaxy, so they fade as they add up.
    const fade = disc ? Math.min(1, Math.max(0.12, 35 / (graph.edges.length || 1))) : 1;
    return (
      <Svg width={frame.w} height={frame.h} viewBox={frame.box} preserveAspectRatio="none">
        {stars}
        {look.showOutline &&
          graph.outline?.map((st, i) => (
            <Path
              key={'o' + i}
              d={'M' + st.map(place).map((p) => `${p.x} ${p.y}`).join('L')}
              stroke={look.outlineColor}
              strokeOpacity={0.55}
              strokeWidth={2 * unit}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
          ))}
        <Path
          d={links.map((l) => l.d).join('')}
          stroke={look.linkColor}
          strokeOpacity={look.linkOpacity * fade}
          strokeWidth={look.linkWidth * unit}
          strokeDasharray={look.dashedLinks ? [5 * unit, 5 * unit] : undefined}
          fill="none"
        />
        {small}
      </Svg>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [links, stars, small, look, graph, disc, place, frame.w, frame.h, frame.box]);

  const isLit = (i: number) => !!near && (graph.edges[i].a === near.idx || graph.edges[i].b === near.idx);
  const sparkling = look.sparks ? links.map((_, i) => i).filter((i) => !near || isLit(i)).slice(0, MAX_SPARKS) : [];
  const layer = (
    <>
      <View style={[frame.at, near && s.dim]}>{still}</View>
      {near && (
        <View style={frame.at}>
          <Svg width={frame.w} height={frame.h} viewBox={frame.box} preserveAspectRatio="none">
            <Path
              d={links.filter((_, i) => isLit(i)).map((l) => l.d).join('')}
              stroke={look.linkColor}
              strokeOpacity={0.9}
              strokeWidth={look.linkWidth * 1.8 * unit}
              fill="none"
            />
          </Svg>
        </View>
      )}
      {sparkling.map((i) => (
        <Spark key={`${i}${near ? 'n' : ''}`} link={links[i]} unit={unit} cx={disc ? R : 0} cy={disc ? R : 0} phase={(i * 0.618) % 1} ms={near ? 1700 : 4000} color={look.linkColor} clock={clock} />
      ))}
    </>
  );

  return (
    <View
      ref={box}
      style={{ width, height, backgroundColor: look.background, overflow: 'hidden' }}
      onLayout={() => box.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }))}
      {...(interactive ? responder.panHandlers : null)}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Sky width={width} height={height} clock={clock} />
        <Animated.View style={[s.point, { left: width / 2, top: midY, transform: [{ translateX: cam.x }, { translateY: cam.y }, { scale: cam.zoom }] }]}>
          <MilkyWay radius={R} rotate={rotate} formed={formed} />
          <Animated.View style={[s.point, { transform: [{ scale: appear.interpolate({ inputRange: [0, 0.4, 0.75, 1], outputRange: [0.08, 0.8, 0.98, 1] }) }] }]}>
            {disc ? (
              <Disc radius={R} rotate={rotate}>
                {layer}
              </Disc>
            ) : (
              layer
            )}
            {chosen.round.map((i) => (
              <Note
                key={nodes[i].id}
                name={chosen.named.has(i) ? nodes[i].name : null}
                {...(disc ? turned(nodes[i]) : { ax: flat(nodes[i]).x, bx: 0, ay: flat(nodes[i]).y, by: 0 })}
                turns={disc}
                cos={cos}
                sin={sin}
                noteScale={cam.noteScale}
                textScale={cam.textScale}
                r={sizeOf(i)}
                grown={growAt(chosen.z)}
                color={styles[i]?.color ?? '#ffffff'}
                look={look}
                picked={near?.idx === i}
                faint={!!near && !near.set.has(i)}
              />
            ))}
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

type NoteProps = {
  name: string | null;
  ax: number;
  bx: number;
  ay: number;
  by: number;
  turns: boolean;
  cos: Animated.AnimatedInterpolation<number>;
  sin: Animated.AnimatedInterpolation<number>;
  noteScale: Num;
  textScale: Num;
  r: number;
  grown: number;
  color: string;
  look: Look;
  picked: boolean;
  faint: boolean;
};

/** A note that stays round and upright while it rides along with the galaxy. */
const Note = memo(function Note(p: NoteProps) {
  const { ax, bx, ay, by, turns, cos, sin, r, color, look } = p;
  const at = useMemo(() => {
    if (!turns) return [{ translateX: ax }, { translateY: ay }];
    const times = (v: Animated.AnimatedInterpolation<number>, k: number) => v.interpolate({ inputRange: [-1, 1], outputRange: [-k, k] });
    return [{ translateX: times(cos, ax) }, { translateX: times(sin, bx) }, { translateY: times(cos, ay) }, { translateY: times(sin, by) }];
  }, [ax, bx, ay, by, turns, cos, sin]);
  const disk = (size: number, style: object) => (
    <View style={[{ position: 'absolute', left: -size, top: -size, width: size * 2, height: size * 2, borderRadius: size }, style]} />
  );
  const rim = Math.min(1.6, r * 0.22);
  const name = p.name && p.name.length > 22 ? p.name.slice(0, 21) + '…' : p.name;
  const opacity = p.faint ? 0.25 : 1;
  return (
    <Animated.View style={[s.point, { transform: at }]}>
      <Animated.View style={[s.point, { transform: [{ scale: p.noteScale }] }]}>
        {look.glow && disk(r * 3, { backgroundColor: color, opacity: 0.12 * opacity })}
        {look.glow && disk(r * 1.9, { backgroundColor: color, opacity: 0.22 * opacity })}
        {look.nodeShape === 'circle' && disk(r + rim, { backgroundColor: color, borderWidth: rim, borderColor: look.background, opacity })}
        {look.nodeShape === 'ring' && disk(r + 1, { backgroundColor: look.background, borderWidth: Math.max(1.5, r * 0.35), borderColor: color, opacity })}
        {(look.nodeShape === 'square' || look.nodeShape === 'diamond') &&
          disk(r * 0.95, {
            backgroundColor: color,
            borderRadius: 0,
            opacity,
            transform: look.nodeShape === 'diamond' ? [{ rotate: '45deg' }] : [],
          })}
        {look.nodeShape === 'star' && (
          <View style={{ position: 'absolute', left: -r * 1.5, top: -r * 1.5, opacity }}>
            <Svg width={r * 3} height={r * 3} viewBox="-1.5 -1.5 3 3">
              <Path d={STAR} fill={color} />
            </Svg>
          </View>
        )}
        {p.picked && disk(r + 5, { borderWidth: 1.2, borderColor: color, opacity: 0.8 })}
      </Animated.View>
      {!!name && (
        <Animated.View style={[s.point, { transform: [{ scale: p.textScale }] }]}>
          <View style={[s.labelBox, { top: r * p.grown + 3 }]}>
            <Text
            numberOfLines={1}
            allowFontScaling={false}
            style={[
              s.label,
              {
                color: look.labelColor,
                fontSize: look.labelSize * (p.picked ? 1.18 : 1),
                fontWeight: p.picked ? '700' : '500',
                textShadowColor: look.background,
                opacity: p.faint ? 0.12 : 0.95,
              },
            ]}
          >
            {name}
          </Text>
          </View>
        </Animated.View>
      )}
    </Animated.View>
  );
});

const STAR =
  'M' +
  Array.from({ length: 10 }, (_, i) => {
    const k = i % 2 ? 0.6 : 1.45;
    return `${k * Math.sin((i * Math.PI) / 5)} ${-k * Math.cos((i * Math.PI) / 5)}`;
  }).join('L') +
  'Z';

type SparkProps = { link: { a: XY; b: XY; c: XY }; unit: number; cx: number; cy: number; phase: number; ms: number; color: string; clock: Clock };

/** A point of light travelling along a link. */
const Spark = memo(
  function Spark({ link: { a, b, c }, unit, cx, cy, phase, ms, color, clock }: SparkProps) {
    const style = useMemo(() => {
      // The trip starts over at `jump`, where the spark can't be seen.
      const jump = 1 - phase;
      const keys = [...Array.from({ length: 13 }, (_, i) => i / 12).filter((k) => Math.abs(k - jump) > 0.002), jump - 0.001, jump].sort((x, y) => x - y).filter((k) => k >= 0 && k <= 1);
      const time = clock.every(ms);
      const along = (f: (t: number) => number) =>
        time.interpolate({ inputRange: keys.map((k) => k * ms * PER_MS), outputRange: keys.map((k) => f(k >= jump ? k - jump : k + phase)), extrapolate: 'clamp' });
      const curve = (p: number, q: number, r: number) => along((t) => ((1 - t) ** 2 * p + 2 * (1 - t) * t * q + t * t * r) / unit);
      return { opacity: along((t) => 0.85 * Math.sin(Math.PI * Math.min(t, 1))), transform: [{ translateX: curve(a.x, c.x, b.x) }, { translateY: curve(a.y, c.y, b.y) }] };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [a.x, a.y, b.x, b.y, c.x, c.y, unit, phase, ms, clock]);
    return <Animated.View style={[{ position: 'absolute', left: cx - 1.4, top: cy - 1.4, width: 2.8, height: 2.8, borderRadius: 1.4, backgroundColor: color }, style]} />;
  },
  (p, q) => p.link.a.x === q.link.a.x && p.link.a.y === q.link.a.y && p.link.b.x === q.link.b.x && p.link.b.y === q.link.b.y && p.link.c.x === q.link.c.x && p.link.c.y === q.link.c.y && p.unit === q.unit && p.cx === q.cx && p.cy === q.cy && p.phase === q.phase && p.ms === q.ms && p.color === q.color,
);

const s = StyleSheet.create({
  /** A place to hang things from. No opacity here: Android would cut off what sticks out. */
  point: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  dim: { opacity: 0.35 },
  labelBox: { position: 'absolute', left: -90, width: 180, alignItems: 'center' },
  label: { textAlign: 'center', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 4 },
});
