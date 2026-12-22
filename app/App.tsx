import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Galaxy } from './src/Galaxy';
import { Graph, allTags, buildGraph, localGraph } from './src/graph';
import { Markdown, splitFrontmatter } from './src/Markdown';
import * as I from './src/icons';
import { ApproveSheet } from './src/ApproveSheet';
import { ConnectScreen } from './src/ConnectScreen';
import { editor, onSync, syncNow, syncSoon } from './src/cloud';
import { Designer } from './src/DesignerSheet';
import { BackBar, FolderScreen, HomeScreen, shownNote as visible } from './src/HomeScreen';
import { IMAGE, addImages, embed, imagesIn } from './src/images';
import { Thumb } from './src/NoteImage';
import { Choice, IconBtn, IconType, Pill, SheetHost, closeSheet, niceName, openSheet } from './src/ui';
import { Look, arrange, formation, loadLook, saveLook } from './src/look';
import { C } from './src/theme';
import {
  NOTE_TEMPLATE,
  Note,
  Vault,
  archiveNote,
  backlinks,
  createFolder,
  fillTemplate,
  findByName,
  loadVault,
  moveNote,
  noteExists,
  renameNote,
  saveNote,
  today,
} from './src/vault';

type Tab = 'home' | 'graph' | 'search' | 'connect';
type Place = { kind: Tab } | { kind: 'folder'; path: string } | { kind: 'note'; path: string; edit?: boolean };
const INBOX = '00-Inbox';

export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.root} edges={['top']}>
        <StatusBar style="light" />
        <Main />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Main() {
  const [vault, setVault] = useState<Vault>(() => loadVault());
  const [query, setQuery] = useState('');
  // The tab at the bottom of the pile, then every page opened from it.
  const [stack, setStack] = useState<Place[]>([{ kind: 'home' }]);
  const place = stack[stack.length - 1];
  const graph = useMemo(() => buildGraph(vault), [vault]);
  const [look, setLook] = useState<Look>(loadLook);
  const changeLook = (next: Look) => {
    setLook(next);
    saveLook(next);
  };
  const reload = useCallback(() => {
    setVault(loadVault());
    syncSoon();
  }, []);
  /** Set by the open note. Saves it; true when it only left the editor and the page should stay. */
  const beforeLeaving = useRef<((goingBack: boolean) => boolean) | null>(null);

  // Sync on start, on return to the app and every 30 seconds while it is open.
  useEffect(() => {
    const off = onSync((_, changed) => changed && setVault(loadVault()));
    void syncNow();
    const timer = setInterval(() => AppState.currentState === 'active' && void syncNow(), 30000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && void syncNow());
    return () => {
      off();
      clearInterval(timer);
      sub.remove();
    };
  }, []);

  const go = (to: Place) => {
    beforeLeaving.current?.(false);
    setStack((st) => {
      const cur = st[st.length - 1];
      if (cur.kind === to.kind && (!('path' in to) || ('path' in cur && cur.path === to.path))) return st;
      // Pages below open in reading view when you come back to them.
      return [...st.map((x) => (x.kind === 'note' ? { kind: x.kind, path: x.path } : x)), to];
    });
  };
  const openTab = (kind: Tab) => {
    beforeLeaving.current?.(false);
    setStack([{ kind }]);
  };
  const back = () => {
    if (beforeLeaving.current?.(true)) return;
    setStack((st) => (st.length > 1 ? st.slice(0, -1) : [{ kind: 'home' }]));
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (closeSheet()) return true;
      if (stack.length === 1 && place.kind === 'home') return false;
      back();
      return true;
    });
    return () => sub.remove();
  });

  // Swipe from the left edge to go back, like other iPhone apps.
  const goBack = useRef(back);
  goBack.current = back;
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dx > 12 && g.dx > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => g.dx > 60 && goBack.current(),
      }),
    [],
  );

  const openNote = (path: string) => go({ kind: 'note', path });

  // rubivault://connect, from the page an AI app opens to sign in.
  useEffect(() => {
    const visit = (url?: string | null) => {
      if (url?.startsWith('rubivault://connect')) openTab('connect');
    };
    void Linking.getInitialURL().then(visit, () => {});
    const sub = Linking.addEventListener('url', (e) => visit(e.url));
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openOrCreate = (name: string, folder = INBOX, body = '') => {
    const target = name.split('#')[0].trim();
    const found = findByName(vault, target);
    if (found) return openNote(found.path);
    const clean = target.replace(/[\/\\:*?"<>|]/g, '') || 'Untitled';
    const path = `${folder}/${clean}.md`;
    saveNote(path, fillTemplate(NOTE_TEMPLATE, clean) + body);
    reload();
    go({ kind: 'note', path, edit: !body });
  };

  const newNote = (folder = INBOX, body = '') => {
    let n = 1;
    while (findByName(vault, `Untitled ${n}`) || noteExists(`${folder}/Untitled ${n}.md`)) n++;
    openOrCreate(`Untitled ${n}`, folder, body);
  };

  const openToday = () => {
    const { date } = today();
    const path = `01-Daily/${date}.md`;
    if (!noteExists(path)) {
      const tpl = vault.notes.find((x) => x.path === 'Templates/Daily.md')?.text ?? `# {{date}}\n`;
      saveNote(path, fillTemplate(tpl, date));
      reload();
    }
    openNote(path);
  };

  // New things go in the folder you are looking at.
  const here = place.kind === 'folder' && place.path !== '05-Archive' && place.path !== 'Templates' ? place.path : INBOX;
  const withImages = (from: 'library' | 'camera') => async () => {
    try {
      const names = await addImages(from);
      if (names.length) newNote(here, embed(names) + '\n');
    } catch (e) {
      Alert.alert('Could not add the picture', (e as Error).message);
    }
  };
  const add = () => {
    beforeLeaving.current?.(false);
    openSheet({
      title: `Add to ${niceName(here)}`,
      choices: [
        { icon: I.Pencil, text: 'New note', onPress: () => newNote(here) },
        { icon: I.Image, text: 'Note from photos', onPress: withImages('library') },
        { icon: I.Camera, text: 'Take a picture', onPress: withImages('camera') },
        { icon: I.Calendar, text: "Today's note", onPress: openToday },
        {
          icon: I.FolderPlus,
          text: 'New folder',
          onPress: () =>
            openSheet({
              title: 'New folder',
              ask: {
                placeholder: 'Folder name',
                button: 'Create folder',
                onDone: (v) => {
                  const name = v.replace(/[\/\\:*?"<>|]/g, '').replace(/^\.+/, '').trim();
                  if (!name) return;
                  const path = place.kind === 'folder' ? `${place.path}/${name}` : name;
                  createFolder(path);
                  reload();
                  go({ kind: 'folder', path });
                },
              },
            }),
        },
      ],
    });
  };

  const below = stack[stack.length - 2];
  const backTo = !below ? 'Notes' : 'path' in below ? niceName(below.path).replace(/\.md$/, '') : TABS.find((t) => t.kind === below.kind)!.text;
  const [editing, setEditing] = useState(false);

  return (
    <View style={s.flex}>
      <View style={s.flex}>
        {place.kind === 'note' ? (
          <NoteScreen
            key={place.path}
            vault={vault}
            path={place.path}
            startInEdit={!!place.edit}
            backTo={backTo}
            onBack={back}
            beforeLeaving={beforeLeaving}
            onEditing={setEditing}
            onLink={(n) => openOrCreate(n)}
            onTag={(t) => {
              setQuery(t);
              go({ kind: 'search' });
            }}
            onOpen={openNote}
            onMoved={(to, edit) => {
              reload();
              setStack((st) => st.map((x) => (x.kind === 'note' && x.path === place.path ? { kind: 'note', path: to, edit } : x)));
            }}
            onArchived={() => {
              reload();
              setStack((st) => {
                const left = st.filter((x) => x.kind !== 'note' || x.path !== place.path);
                return left.length ? left : [{ kind: 'home' }];
              });
            }}
            onSaved={reload}
          />
        ) : place.kind === 'folder' ? (
          <FolderScreen
            key={place.path}
            vault={vault}
            path={place.path}
            backTo={backTo}
            onBack={back}
            onOpen={openNote}
            onFolder={(path) => go({ kind: 'folder', path })}
            onNew={() => newNote(place.path)}
          />
        ) : place.kind === 'connect' ? (
          <ConnectScreen />
        ) : place.kind === 'search' ? (
          <SearchScreen vault={vault} query={query} onQuery={setQuery} onOpen={openNote} onBack={below && back} backTo={backTo} />
        ) : place.kind === 'graph' ? (
          <GraphScreen graph={graph} folders={vault.folders} look={look} onLook={changeLook} onOpen={openNote} />
        ) : (
          <HomeScreen
            vault={vault}
            count={graph.nodes.length}
            onOpen={openNote}
            onFolder={(path) => go({ kind: 'folder', path })}
            onGalaxy={() => openTab('graph')}
            onToday={openToday}
          />
        )}
        {stack.length > 1 && Platform.OS === 'ios' && <View style={s.edge} {...swipe.panHandlers} />}
      </View>
      {!(place.kind === 'note' && editing) && <TabBar on={stack[0].kind as Tab} onTab={openTab} onAdd={add} />}
      <SheetHost />
      <ApproveSheet />
    </View>
  );
}

/* ---------------- Navigation ---------------- */

const TABS: { kind: Tab; text: string; icon: IconType }[] = [
  { kind: 'home', text: 'Notes', icon: I.Notebook },
  { kind: 'graph', text: 'Galaxy', icon: I.Waypoints },
  { kind: 'search', text: 'Search', icon: I.Search },
  { kind: 'connect', text: 'AI', icon: I.Bot },
];

function TabBar(p: { on: Tab; onTab: (t: Tab) => void; onAdd: () => void }) {
  const insets = useSafeAreaInsets();
  const tab = ({ kind, text, icon: Icon }: (typeof TABS)[number]) => {
    const on = kind === p.on;
    return (
      <Pressable key={kind} onPress={() => p.onTab(kind)} style={s.tab} accessibilityRole="tab" accessibilityLabel={text} accessibilityState={{ selected: on }}>
        <Icon size={24} strokeWidth={on ? 2.25 : 1.75} color={on ? '#fff' : C.dim} />
        <Text style={[s.tabText, on && s.tabOn]}>{text}</Text>
      </Pressable>
    );
  };
  return (
    <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 8) }]} accessibilityRole="tablist">
      {TABS.slice(0, 2).map(tab)}
      <Pressable onPress={p.onAdd} style={({ pressed }) => [s.add, pressed && s.addOn]} accessibilityRole="button" accessibilityLabel="Add">
        <I.Plus size={27} strokeWidth={2.25} color="#000" />
      </Pressable>
      {TABS.slice(2).map(tab)}
    </View>
  );
}

/* ---------------- Graph ---------------- */

function GraphScreen(p: {
  graph: Graph;
  folders: string[];
  look: Look;
  onLook: (l: Look) => void;
  onOpen: (path: string) => void;
}) {
  const { graph, look } = p;
  const { width } = useWindowDimensions();
  const [h, setH] = useState(0);
  const [panel, setPanel] = useState<'settings' | 'designer' | null>(null);
  const [covered, setCovered] = useState(0);
  const [filter, setFilter] = useState('');
  const [orphans, setOrphans] = useState(true);
  const change = (c: Partial<Look>) => p.onLook({ ...look, ...c });

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q && orphans) return graph;
    const map = new Map<number, number>();
    const nodes = graph.nodes.filter((n, i) => {
      const keep = (orphans || n.deg > 0) && (!q || n.id.toLowerCase().includes(q));
      if (keep) map.set(i, map.size);
      return keep;
    });
    const edges = graph.edges.flatMap((e) =>
      map.has(e.a) && map.has(e.b) ? [{ a: map.get(e.a)!, b: map.get(e.b)! }] : [],
    );
    return { nodes, edges };
  }, [graph, filter, orphans]);
  const placed = useMemo(() => arrange(shown, look), [shown, look.shape, look.strokes]);

  return (
    <View style={s.flex} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      {h > 0 && (
        <Galaxy
          graph={placed}
          width={width}
          height={h}
          interactive
          onOpen={p.onOpen}
          look={look}
          inset={40}
          formed={formation(graph.nodes.length)}
          covered={panel === 'designer' ? covered : 0}
          onTapEmpty={() => setPanel(null)}
        />
      )}
      <View style={s.graphTop} pointerEvents="box-none">
        <View style={s.flex} pointerEvents="none">
          <Text style={s.graphTitle}>Galaxy</Text>
          <Text style={s.graphInfo}>
            {graph.nodes.length} {graph.nodes.length === 1 ? 'note' : 'notes'}, {Math.round(formation(graph.nodes.length) * 100)}% formed
          </Text>
        </View>
        <Pill icon={I.Sparkles} text="Design" on={panel === 'designer'} onPress={() => setPanel(panel === 'designer' ? null : 'designer')} />
        <IconBtn icon={I.Sliders} on={panel === 'settings'} onPress={() => setPanel(panel === 'settings' ? null : 'settings')} label="Graph settings" />
      </View>
      {panel === 'designer' && (
        <Designer look={look} folders={p.folders} onLook={p.onLook} onHeight={setCovered} onClose={() => setPanel(null)} />
      )}
      {panel === 'settings' && (
          <View style={s.settings}>
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder="Filter by name or folder"
              placeholderTextColor={C.faint}
              autoCapitalize="none"
              autoCorrect={false}
              style={s.settingsInput}
            />
            <Toggle label="Notes without links" value={orphans} onChange={setOrphans} />
            <Toggle label="Names" value={look.labels} onChange={(labels) => change({ labels })} />
            <View style={s.setting}>
              <Text style={[s.settingText, s.flex]}>Star size</Text>
              <Pressable hitSlop={8} onPress={() => change({ nodeSize: Math.max(0.5, look.nodeSize - 0.25) })} style={s.stepBtn}>
                <Text style={s.settingText}>−</Text>
              </Pressable>
              <Text style={s.stepValue}>{Math.round(look.nodeSize * 100)}%</Text>
              <Pressable hitSlop={8} onPress={() => change({ nodeSize: Math.min(3, look.nodeSize + 0.25) })} style={s.stepBtn}>
                <Text style={s.settingText}>+</Text>
              </Pressable>
            </View>
          </View>
      )}
    </View>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable
      style={s.setting}
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
    >
      <Text style={[s.settingText, s.flex]}>{label}</Text>
      <View style={[s.track, value && s.trackOn]}>
        <View style={[s.knob, value && s.knobOn]} />
      </View>
    </Pressable>
  );
}

/* ---------------- Search ---------------- */

function excerpt(text: string, q: string) {
  const body = splitFrontmatter(text).body.replace(/^\s*# .*\n+/, '').replace(IMAGE, '');
  const i = body.toLowerCase().indexOf(q);
  if (i < 0) return null;
  const start = Math.max(0, i - 40);
  return {
    before: (start > 0 ? '…' : '') + body.slice(start, i).replace(/\n/g, ' '),
    match: body.slice(i, i + q.length),
    after: body.slice(i + q.length, i + q.length + 70).replace(/\n/g, ' ') + '…',
  };
}

function Excerpt({ ex }: { ex: NonNullable<ReturnType<typeof excerpt>> }) {
  return (
    <Text style={s.excerpt} numberOfLines={3}>
      {ex.before}
      <Text style={s.mark}>{ex.match}</Text>
      {ex.after}
    </Text>
  );
}

function SearchScreen(p: {
  vault: Vault;
  query: string;
  onQuery: (q: string) => void;
  onOpen: (path: string) => void;
  onBack?: () => void;
  backTo: string;
}) {
  const q = p.query.trim().toLowerCase();
  const tags = useMemo(() => allTags(p.vault).slice(0, 20), [p.vault]);
  const results = q
    ? p.vault.notes.filter((n) => visible(n) && (n.name.toLowerCase().includes(q) || n.text.toLowerCase().includes(q)))
    : [];
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 30 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {p.onBack ? <BackBar text={p.backTo} onBack={p.onBack} /> : <Text style={s.pageTitle}>Search</Text>}
      <View style={s.searchField}>
        <I.Search size={17} color={C.dim} />
        <TextInput
          autoFocus={!p.query}
          value={p.query}
          onChangeText={p.onQuery}
          placeholder="Search your notes"
          placeholderTextColor={C.faint}
          style={s.searchInput}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {!!p.query && (
          <Pressable onPress={() => p.onQuery('')} hitSlop={14} accessibilityLabel="Clear search">
            <I.X size={17} color={C.dim} />
          </Pressable>
        )}
      </View>
      {!q && (
        <>
          {tags.length > 0 && <Text style={[s.section, s.pad]}>Tags</Text>}
          <View style={s.chips}>
            {tags.map(([t, n]) => (
              <Pressable key={t} onPress={() => p.onQuery(t)} style={s.chip}>
                <Text style={s.chipText}>
                  {t} <Text style={s.count}>{n}</Text>
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {!!q && (
        <Text style={[s.muted, s.pad]}>
          {results.length === 0 ? 'No notes found' : results.length === 1 ? '1 note' : `${results.length} notes`}
        </Text>
      )}
      {results.map((n) => {
        const ex = excerpt(n.text, q);
        return (
          <Pressable key={n.path} onPress={() => p.onOpen(n.path)} style={({ pressed }) => [s.result, pressed && s.pressed]}>
            <Text style={s.resultName}>{n.name}</Text>
            {!!n.folder && <Text style={s.resultPath}>{niceName(n.folder)}</Text>}
            {ex && <Excerpt ex={ex} />}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/* ---------------- Note ---------------- */

function mentions(v: Vault, note: Note) {
  const name = note.name.toLowerCase();
  const linked = backlinks(v, note);
  const linkedSet = new Set(linked.map((n) => n.path));
  const unlinked = v.notes.filter(
    (n) =>
      visible(n) &&
      n.path !== note.path &&
      !linkedSet.has(n.path) &&
      splitFrontmatter(n.text).body.toLowerCase().includes(name),
  );
  return { linked, unlinked };
}

/** The details block at the top, and a first heading that repeats the title. */
function hiddenHead(text: string, name = '') {
  const front = text.match(/^---\n[\s\S]*?\n---\n/)?.[0] ?? '';
  const heading = text.slice(front.length).match(/^\s*# (.*)\n+/);
  return front + (heading && heading[1].trim().toLowerCase() === name.toLowerCase() ? heading[0] : '');
}

function NoteScreen(p: {
  vault: Vault;
  path: string;
  startInEdit: boolean;
  backTo: string;
  onBack: () => void;
  beforeLeaving: React.RefObject<((goingBack: boolean) => boolean) | null>;
  onEditing: (on: boolean) => void;
  onLink: (name: string) => void;
  onTag: (tag: string) => void;
  onOpen: (path: string) => void;
  onMoved: (path: string, edit: boolean) => void;
  onArchived: () => void;
  onSaved: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const note = p.vault.notes.find((n) => n.path === p.path);
  const [text, setText] = useState(note?.text ?? '');
  const [edit, setEdit] = useState(p.startInEdit);
  const [title, setTitle] = useState(note?.name ?? '');
  const [showUnlinked, setShowUnlinked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(text);
  // The editor leaves out the details block and the heading that repeats the title. They stay in the file.
  const [head, setHead] = useState(() => hiddenHead(text, note?.name));
  const body = text.slice(head.length);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const sel = useRef({ start: body.length, end: body.length });

  const flush = useCallback(() => {
    if (!timer.current) return; // nothing typed since the last save
    clearTimeout(timer.current);
    timer.current = null;
    if (noteExists(p.path)) saveNote(p.path, latest.current);
    syncSoon();
  }, [p.path]);

  useEffect(() => flush, [flush]);

  // Sync leaves this note alone while it is being edited. Otherwise show what sync brought in.
  const editing = useRef(edit);
  editing.current = edit;
  useEffect(() => {
    editor.path = p.path;
    editor.busy = () => editing.current || !!timer.current;
    return () => {
      if (editor.path === p.path) editor.path = null;
    };
  }, [p.path]);
  const stored = note?.text;
  useEffect(() => {
    if (stored === undefined || editor.busy()) return;
    latest.current = stored;
    setText(stored);
    setHead(hiddenHead(stored, note?.name));
  }, [stored, note?.name]);

  const change = (t: string) => {
    setText(t);
    latest.current = t;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  };

  const toggleTask = (lineIndex: number) => {
    const lines = text.split('\n');
    const l = lines[lineIndex];
    if (!l) return;
    lines[lineIndex] = l.replace(/\[( |x|X)\]/, (m) => (m === '[ ]' ? '[x]' : '[ ]'));
    change(lines.join('\n'));
  };

  const ment = useMemo(() => (note ? mentions(p.vault, note) : { linked: [], unlinked: [] }), [p.vault, note]);
  const local = useMemo(() => localGraph(p.vault, p.path), [p.vault, p.path]);

  /** Saves the text and a new title. Returns where the note is now. */
  const store = () => {
    flush();
    return note && title.trim() !== note.name ? renameNote(p.path, title) : p.path;
  };
  const setMode = (on: boolean) => {
    const next = store();
    if (next !== p.path) return p.onMoved(next, on);
    if (note && title.trim() && title.trim() !== note.name) Alert.alert('Name not changed', 'This folder already has a note with that name.');
    setTitle(note?.name ?? '');
    p.onSaved();
    if (on) {
      const h = hiddenHead(latest.current, note?.name);
      setHead(h);
      sel.current = { start: latest.current.length - h.length, end: latest.current.length - h.length };
    }
    setEdit(on);
  };

  p.beforeLeaving.current = (goingBack) => {
    if (goingBack && edit) {
      setMode(false);
      return true;
    }
    const next = store();
    if (next !== p.path) p.onMoved(next, false);
    else p.onSaved();
    return false;
  };
  const { beforeLeaving, onEditing } = p;
  useEffect(() => () => void (beforeLeaving.current = null), [beforeLeaving]);
  useEffect(() => {
    onEditing(edit);
    return () => onEditing(false);
  }, [edit, onEditing]);

  if (!note)
    return (
      <View style={s.flex}>
        <BackBar text={p.backTo} onBack={p.onBack} />
        <Text style={s.tip}>This note was moved or archived.</Text>
      </View>
    );

  const insert = (ins: string) => {
    const { start, end } = sel.current;
    const picked = body.slice(start, end);
    const half = ins === '[[]]' || ins === '****' ? ins.length / 2 : 0;
    const mid = half ? ins.slice(0, half) + picked + ins.slice(half) : ins;
    change(head + body.slice(0, start) + mid + body.slice(end));
    const at = start + (half ? half + picked.length : ins.length);
    sel.current = { start: at, end: at };
    // Put the cursor where typing should go on, once the new text is in.
    setTimeout(() => input.current?.setSelection?.(at, at), 40);
  };

  const pictures = (from: 'library' | 'camera') => async () => {
    try {
      const names = await addImages(from);
      if (!names.length) return;
      if (edit) {
        const before = body.slice(0, sel.current.start);
        insert(`${before && !before.endsWith('\n') ? '\n' : ''}${embed(names)}\n`);
      } else {
        change(`${latest.current.replace(/\n*$/, '\n\n')}${embed(names)}\n`);
        flush();
        p.onSaved();
      }
    } catch (e) {
      Alert.alert('Could not add the picture', (e as Error).message);
    }
  };
  const addPicture = () =>
    openSheet({
      title: 'Add to this note',
      choices: [
        { icon: I.Image, text: 'Choose photos', onPress: pictures('library') },
        { icon: I.Camera, text: 'Take a picture', onPress: pictures('camera') },
      ],
    });
  /** Only takes it out of the note. The file stays in Attachments. */
  const removePicture = (line: number, name: string) => {
    const lines = latest.current.split('\n');
    const at = lines[line].indexOf(`![[${name}`);
    if (at < 0) return;
    lines[line] = lines[line].slice(0, at) + lines[line].slice(lines[line].indexOf(']]', at) + 2);
    if (!lines[line].trim()) lines.splice(line, 1);
    change(lines.join('\n'));
  };

  const move = () =>
    openSheet({
      title: 'Move to',
      choices: p.vault.folders
        .filter((f) => f !== note.folder && !/^(Attachments|Templates|05-Archive)(\/|$)/.test(f))
        .map((f): Choice => ({
          icon: I.Folder,
          text: f.split('/').map(niceName).join(' / '),
          onPress: () => {
            const next = moveNote(store(), f);
            if (next === p.path) Alert.alert('Not moved', 'That folder already has a note with this name.');
            else p.onMoved(next, false);
          },
        })),
    });

  const more = () =>
    openSheet({
      title: note.name,
      choices: [
        { icon: I.ImagePlus, text: 'Add a picture', onPress: addPicture },
        { icon: I.FolderInput, text: 'Move to folder', hint: note.folder ? `Now in ${niceName(note.folder)}` : undefined, onPress: move },
        {
          icon: I.Share,
          text: 'Share text',
          onPress: () => void Share.share({ title: note.name, message: `# ${note.name}\n\n${latest.current.slice(hiddenHead(latest.current, note.name).length)}` }),
        },
        ...(note.folder.startsWith('05-Archive')
          ? []
          : [
              {
                icon: I.Archive,
                text: 'Archive',
                hint: 'Nothing is deleted. You find it in the Archive folder.',
                onPress: () => {
                  archiveNote(store());
                  p.onArchived();
                },
              },
            ]),
      ],
    });

  const mentionRow = (n: Note) => {
    const ex = excerpt(n.text, note.name.toLowerCase());
    return (
      <Pressable key={n.path} onPress={() => p.onOpen(n.path)} style={({ pressed }) => [s.mention, pressed && s.pressed]}>
        <Text style={s.resultName}>{n.name}</Text>
        {ex && <Excerpt ex={ex} />}
      </Pressable>
    );
  };

  const pics = edit ? imagesIn(text) : [];

  return (
    <KeyboardAvoidingView style={s.flex} behavior="padding">
      <BackBar text={edit ? 'Done' : p.backTo} onBack={p.onBack}>
        {edit ? null : (
          <>
            <IconBtn icon={I.ImagePlus} onPress={addPicture} label="Add a picture" />
            <IconBtn icon={I.Ellipsis} onPress={more} label="More options" />
            <Pressable onPress={() => setMode(true)} style={s.editBtn} accessibilityRole="button" accessibilityLabel="Edit">
              <Text style={s.editText}>Edit</Text>
            </Pressable>
          </>
        )}
      </BackBar>

      {edit ? (
        <View style={s.flex}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            selectTextOnFocus={/^Untitled \d+$/.test(note.name)}
            returnKeyType="next"
            onSubmitEditing={() => input.current?.focus()}
            style={[s.inlineTitle, s.padX]}
            placeholder="Untitled"
            placeholderTextColor={C.faint}
          />
          <TextInput
            ref={input}
            value={body}
            onChangeText={(t) => change(head + t)}
            onSelectionChange={(e) => (sel.current = e.nativeEvent.selection)}
            multiline
            autoFocus={p.startInEdit}
            textAlignVertical="top"
            style={s.editor}
            placeholder="Start writing"
            placeholderTextColor={C.faint}
          />
          {pics.length > 0 && (
            <ScrollView horizontal style={s.pics} contentContainerStyle={s.picsInner} keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
              {pics.map((n, i) => (
                <Thumb key={n + i} name={n} size={60} />
              ))}
            </ScrollView>
          )}
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            style={[s.toolbar, { paddingBottom: insets.bottom }]}
            contentContainerStyle={s.toolbarInner}
            showsHorizontalScrollIndicator={false}
          >
            <IconBtn icon={I.ImagePlus} label="Add a picture" onPress={addPicture} />
            {(
              [
                [I.Brackets, 'Link', '[[]]'],
                [I.ListChecks, 'Checkbox', '\n- [ ] '],
                [I.List, 'List', '\n- '],
                [I.Heading, 'Heading', '\n## '],
                [I.Bold, 'Bold', '****'],
                [I.Hash, 'Tag', '#'],
                [I.Clock, 'Time', ' ' + today().time + ' '],
              ] as [IconType, string, string][]
            ).map(([icon, label, ins]) => (
              <IconBtn key={label} icon={icon} label={label} onPress={() => insert(ins)} />
            ))}
          </ScrollView>
        </View>
      ) : (
        <ScrollView style={s.flex} contentContainerStyle={[s.padX, { paddingBottom: 40 }]}>
          <Text style={s.inlineTitle} accessibilityRole="header" onPress={() => setMode(true)}>
            {note.name}
          </Text>
          <Markdown hideTitle={note.name} text={text} onLink={p.onLink} onTag={p.onTag} onToggle={toggleTask} onRemoveImage={removePicture} />

          <Text style={s.section}>Connections</Text>
          {local.nodes.length > 1 ? (
            <View style={s.localGraph}>
              <Galaxy formed={formation(p.vault.notes.length)} graph={local} width={width - 42} height={360} focus={p.path} />
            </View>
          ) : (
            <Text style={s.muted}>No links yet. While editing, tap the [[ ]] button and type the name of another note.</Text>
          )}

          {ment.linked.length > 0 && <Text style={s.section}>Linked from</Text>}
          {ment.linked.map(mentionRow)}

          {ment.unlinked.length > 0 && (
            <Pressable onPress={() => setShowUnlinked(!showUnlinked)} style={s.unlinked} accessibilityRole="button">
              <Text style={s.muted}>
                {showUnlinked ? 'Hide' : 'Show'} {ment.unlinked.length} more {ment.unlinked.length === 1 ? 'note that mentions' : 'notes that mention'} this
              </Text>
            </Pressable>
          )}
          {showUnlinked && ment.unlinked.map(mentionRow)}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  flex: { flex: 1 },
  pad: { paddingHorizontal: 20 },
  padX: { paddingHorizontal: 20 },
  pressed: { backgroundColor: '#141414' },

  count: { color: C.faint, fontSize: 12 },
  tip: { color: C.dim, fontSize: 15, textAlign: 'center', marginTop: 24, paddingHorizontal: 30 },
  muted: { color: C.dim, fontSize: 15, lineHeight: 21 },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    margin: 16,
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 16, paddingVertical: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 },
  chip: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { color: C.text, fontSize: 15 },
  result: { paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  resultName: { color: C.text, fontSize: 17, fontWeight: '600' },
  resultPath: { color: C.faint, fontSize: 13, marginTop: 2 },
  excerpt: { color: C.dim, fontSize: 15, lineHeight: 21, marginTop: 6 },
  mark: { color: '#000', backgroundColor: '#e6e6e6', fontWeight: '600' },
  inlineTitle: { color: C.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.5, paddingTop: 8, paddingBottom: 6 },
  editor: { flex: 1, color: C.text, fontSize: 18, lineHeight: 27, paddingHorizontal: 20, paddingTop: 6 },
  localGraph: { borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: C.line },
  mention: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },

  toolbar: { flexGrow: 0, backgroundColor: '#000', borderTopWidth: 1, borderTopColor: C.line },
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#000', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8, paddingHorizontal: 6 },
  tab: { flex: 1, height: 48, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabText: { color: C.dim, fontSize: 12, fontWeight: '500' },
  tabOn: { color: '#fff', fontWeight: '700' },
  add: { width: 52, height: 52, borderRadius: 18, marginHorizontal: 8, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  addOn: { backgroundColor: '#c8c8c8' },
  edge: { position: 'absolute', left: 0, top: 60, bottom: 0, width: 18 },
  section: { color: C.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.3, marginTop: 32, marginBottom: 10 },
  pageTitle: { color: C.text, fontSize: 34, fontWeight: '800', letterSpacing: -0.8, paddingHorizontal: 20, paddingTop: 10 },
  editBtn: { height: 38, borderRadius: 19, paddingHorizontal: 18, marginLeft: 6, marginRight: 8, backgroundColor: '#fff', justifyContent: 'center' },
  editText: { color: '#000', fontSize: 15, fontWeight: '700' },
  pics: { flexGrow: 0 },
  picsInner: { gap: 8, paddingHorizontal: 20, paddingVertical: 8 },
  unlinked: { paddingVertical: 14 },
  toolbarInner: { paddingHorizontal: 8, paddingVertical: 4, gap: 4 },
  graphTitle: { color: C.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  graphInfo: { color: C.dim, fontSize: 14 },
  graphTop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 20, paddingRight: 8, paddingTop: 10 },
  settings: { position: 'absolute', top: 66, right: 10, width: 260, backgroundColor: 'rgba(8,8,8,0.95)', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 10, padding: 12 },
  settingsInput: { color: C.text, fontSize: 14, backgroundColor: '#141414', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 6 },
  setting: { flexDirection: 'row', alignItems: 'center', height: 40 },
  settingText: { color: C.text, fontSize: 15 },
  stepBtn: { width: 28, height: 28, borderRadius: 6, backgroundColor: '#1c1c1c', alignItems: 'center', justifyContent: 'center' },
  stepValue: { color: C.dim, fontSize: 13, width: 48, textAlign: 'center' },
  track: { width: 38, height: 22, borderRadius: 11, backgroundColor: '#2a2a2a', padding: 3 },
  trackOn: { backgroundColor: '#e6e6e6' },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#8c8c8c' },
  knobOn: { backgroundColor: '#000', marginLeft: 16 },
});
