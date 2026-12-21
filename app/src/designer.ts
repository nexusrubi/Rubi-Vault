import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_LOOK, Look, NODE_SHAPES, SHAPES, toLook } from './look';

export type Design = { look: Look; reply: string };

/* ---------- API key: kept in the phone's keychain / keystore ---------- */

const KEY = 'anthropic-api-key';
let webKey: string | null = null; // the browser preview forgets it on reload

export async function getKey() {
  return Platform.OS === 'web' ? webKey : SecureStore.getItemAsync(KEY);
}
export async function setKey(key: string | null) {
  if (Platform.OS === 'web') webKey = key;
  else if (key) await SecureStore.setItemAsync(KEY, key);
  else await SecureStore.deleteItemAsync(KEY);
}

/* ---------- Claude ---------- */

const str = { type: 'string' };
const num = { type: 'number' };
const bool = { type: 'boolean' };
const pick = (values: readonly string[]) => ({ type: 'string', enum: [...values] });
const list = (items: object) => ({ type: 'array', items });
const shape = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const SCHEMA = shape({
  reply: str,
  look: shape({
    backdrop: pick(['galaxy', 'stars', 'none']),
    background: str,
    shape: pick(SHAPES),
    strokes: list(list(shape({ x: num, y: num }))),
    showOutline: bool,
    outlineColor: str,
    nodeColors: list(str),
    colorBy: pick(['none', 'folder', 'links']),
    nodeShape: pick(NODE_SHAPES),
    nodeSize: num,
    glow: bool,
    linkColor: str,
    linkWidth: num,
    linkOpacity: num,
    curvedLinks: bool,
    dashedLinks: bool,
    sparks: bool,
    labels: bool,
    labelColor: str,
    labelSize: num,
    groups: list(shape({ match: str, color: str, size: num })),
  }),
});

const SYSTEM = `You design the graph view of a notes app on a phone. Notes are dots and links between notes are lines. The user says how they want it to look. You are given the current look; return the complete new look, changing what they asked for and keeping the rest.

Fields:
- backdrop: "galaxy" is a turning Milky Way picture, "stars" a plain starfield, "none" a flat background. The galaxy and stars are drawn for dark backgrounds.
- All colours are #rrggbb.
- shape: how notes are placed. "free" is a live force layout. "rings", "spiral" and "tree" put the most linked note first. For any figure not in the list (a cat, a letter, a rocket, a word) use "custom" and draw it in strokes.
- strokes: only for "custom", otherwise []. Each stroke is a line through points, x from -1 (left) to 1 (right), y from -1 (top) to 1 (bottom). Repeat the first point to close a stroke. Notes are spread evenly along the strokes, so draw clear silhouettes with enough points for smooth curves, up to 80 points a stroke and 24 strokes. The screen is taller than it is wide.
- showOutline: draws the shape's line behind the notes in outlineColor. Use it for custom figures, or the figure is hard to recognise with few notes.
- nodeColors with colorBy: "none" uses the first colour, "folder" gives each folder one, "links" runs from fewest links to most.
- nodeSize 0.4 to 3 (1 normal), linkWidth 0.3 to 5 (0.8 normal), linkOpacity 0 to 1, labelSize 8 to 20 (11.5 normal).
- sparks: dots of light moving along links.
- groups: notes whose folder or name contains match (ignoring case) get their own colour and size (1 normal).

Keep labels readable against the background. reply is one or two short plain sentences saying what you changed. If something they asked for can't be done with these fields, say so in reply and do the closest thing.`;

export async function askClaude(key: string, want: string, look: Look, folders: string[], signal: AbortSignal): Promise<Design> {
  // The official SDK doesn't support React Native, so this calls the HTTP API directly.
  const send = () =>
    fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
        ...(Platform.OS === 'web' ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
      },
      body: JSON.stringify({
        model: 'claude-opus-5-6',
        max_tokens: 16000,
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
        system: SYSTEM,
        messages: [
          {
            role: 'user',
            content: `Folders in my vault: ${folders.join(', ') || 'none'}\n\nCurrent look:\n${JSON.stringify(look)}\n\nWhat I want: ${want}`,
          },
        ],
      }),
    });

  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (!res.ok) {
      if (res.status === 401) throw new Error('That API key was not accepted. Check it and try again.');
      if (res.status === 429) throw new Error('Too many requests right now. Wait a minute and try again.');
      if (res.status >= 500) throw new Error('Claude is busy right now. Try again in a moment.');
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.error?.message ?? `The request failed (${res.status}).`);
    }
    const msg = await res.json();
    if (msg.stop_reason === 'refusal') throw new Error("Claude wouldn't make that one. Try describing it differently.");
    if (msg.stop_reason === 'end_turn') {
      const text = (msg.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').pop()?.text;
      try {
        const out = JSON.parse(text ?? '');
        return { look: toLook(out.look, look), reply: String(out.reply || 'Done.') };
      } catch {
        // Fall through and ask once more.
      }
    }
    if (attempt) throw new Error("The design didn't come back complete. Try again, or ask for something simpler.");
  }
}

/* ---------- Simple commands, for when there is no API key ---------- */

const COLORS: Record<string, string> = {
  red: '#ff4d4d', ruby: '#e0115f', orange: '#ff9f43', gold: '#ffcf5c', yellow: '#ffe066', green: '#4cd97b', lime: '#b6f24a',
  teal: '#2dd4bf', cyan: '#4de1ff', blue: '#4d8dff', navy: '#0a1a3f', purple: '#a66bff', violet: '#8f6bff', pink: '#ff7ac6',
  white: '#ffffff', black: '#000000', grey: '#9a9a9a', gray: '#9a9a9a', silver: '#cfd3da', brown: '#a9744f',
};
const RAINBOW = ['#ff4d4d', '#ff9f43', '#ffe066', '#4cd97b', '#4d8dff', '#a66bff', '#ff7ac6'];
const SHAPE_WORDS: [RegExp, Look['shape']][] = [
  [/\bhearts?\b/, 'heart'], [/\bspiral\b/, 'spiral'], [/\brings?\b/, 'rings'], [/\bcircle\b/, 'circle'], [/\bgrid\b/, 'grid'],
  [/\btree\b/, 'tree'], [/\bwavy?e?\b/, 'wave'], [/\bstar shape|shape of a star|like a star\b/, 'star'], [/\bfree|normal layout\b/, 'free'],
];

/** Understands plain requests such as "red links, blue notes, heart shape". Null when nothing matched. */
export function simpleDesign(want: string, look: Look, folders: string[]): Design | null {
  let next: Look = { ...look };
  const did: string[] = [];
  const set = (change: Partial<Look>, what: string) => {
    next = { ...next, ...change };
    did.push(what);
  };

  for (const part of want.toLowerCase().split(/[,.;\n]|\band\b|\bwith\b/)) {
    const has = (re: RegExp) => re.test(part);
    const off = has(/\b(no|hide|remove|without|off|stop)\b/);
    const name = Object.keys(COLORS).find((c) => new RegExp(`\\b${c}\\b`).test(part));
    const color = name && COLORS[name];
    const folder = folders.find((f) => {
      const word = f.toLowerCase().replace(/^\d+-/, '');
      return word.length > 1 && has(new RegExp(`\\b${word.replace(/[^a-z0-9 ]/g, '.').replace(/s$/, '')}s?\\b`));
    });

    if (has(/\b(reset|default)\b/)) set(DEFAULT_LOOK, 'reset the look');
    if (has(/\b(galaxy|milky way)\b/)) set({ backdrop: off ? 'none' : 'galaxy' }, off ? 'galaxy off' : 'galaxy on');
    else if (has(/\bstar(s|ry|field)\b/)) set({ backdrop: off ? 'none' : 'stars' }, off ? 'stars off' : 'starfield on');

    const found = SHAPE_WORDS.find(([re]) => has(re));
    if (found) set({ shape: found[1] }, `${found[1]} layout`);
    if (has(/\bglow/)) set({ glow: !off }, off ? 'glow off' : 'glow on');
    if (has(/\bsparks?\b/)) set({ sparks: !off }, off ? 'sparks off' : 'sparks on');
    if (has(/\bcurv/)) set({ curvedLinks: !off }, off ? 'straight links' : 'curved links');
    if (has(/\bstraight\b/)) set({ curvedLinks: false }, 'straight links');
    if (has(/\b(dash|dotted)/)) set({ dashedLinks: !off }, off ? 'solid links' : 'dashed links');
    if (has(/\brainbow|colou?rful\b/)) set({ nodeColors: RAINBOW, colorBy: 'folder' }, 'a colour for each folder');
    const dot = NODE_SHAPES.find((n) => has(new RegExp(`\\b${n}s? (dots?|notes?|nodes?)\\b`)));
    if (dot) set({ nodeShape: dot }, `${dot} notes`);

    const label = has(/\b(labels?|names?|text)\b/);
    const link = has(/\b(links?|lines?)\b/);
    if (label && off) set({ labels: false }, 'labels off');
    else if (label && !color && has(/\b(show|on)\b/)) set({ labels: true }, 'labels on');
    const by = has(/\b(big|bigger|large|larger|thick|thicker|huge)\b/) ? 1.4 : has(/\b(small|smaller|tiny|thin|thinner)\b/) ? 0.7 : 0;
    if (by && label) set({ labelSize: next.labelSize * by }, by > 1 ? 'bigger labels' : 'smaller labels');
    else if (by && link) set({ linkWidth: next.linkWidth * by * by }, by > 1 ? 'thicker links' : 'thinner links');
    else if (by && !folder) set({ nodeSize: next.nodeSize * by }, by > 1 ? 'bigger notes' : 'smaller notes');

    if (color) {
      if (folder) {
        const rest = next.groups.filter((g) => g.match !== folder);
        set({ groups: [{ match: folder, color, size: by || 1 }, ...rest] }, `${name} ${folder}`);
      } else if (has(/\b(background|sky)\b/)) set({ background: color, backdrop: name === 'black' ? next.backdrop : 'none' }, `${name} background`);
      else if (link) set({ linkColor: color, linkOpacity: Math.max(next.linkOpacity, 0.55) }, `${name} links`);
      else if (label) set({ labelColor: color, labels: true }, `${name} labels`);
      else set({ nodeColors: [color], colorBy: 'none' }, `${name} notes`);
    }
  }
  if (!did.length) return null;
  return { look: toLook(next), reply: `Changed: ${did.join(', ')}.` };
}
