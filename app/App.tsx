import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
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
  noteExists,
  renameNote,
  saveNote,
  today,
} from './src/vault';

type Panel = 'files' | 'search';
type Place = { kind: 'graph' } | { kind: 'connect' } | { kind: 'note'; path: string; edit?: boolean };
type IconType = typeof I.Search;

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

const visible = (n: Note) => !n.name.startsWith('.');

function Main() {
  const { width } = useWindowDimensions();
  const [vault, setVault] = useState<Vault>(() => loadVault());
  const [panel, setPanel] = useState<Panel>('files');
  const [query, setQuery] = useState('');
  const [sidebar, setSidebar] = useState(false);
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set(['00-Inbox']));
  // Browser-style history, like tabs in a desktop notes app.
  const [hist, setHist] = useState<{ list: Place[]; at: number }>({ list: [{ kind: 'graph' }], at: 0 });
  const place = hist.list[hist.at];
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
    setSidebar(false);
    setHist((h) => {
      const cur = h.list[h.at];
      if (cur.kind === to.kind && (to.kind !== 'note' || (cur.kind === 'note' && cur.path === to.path))) return h;
      return { list: [...h.list.slice(0, h.at + 1), to], at: h.at + 1 };
    });
  };
  const move = (by: number) => {
    reload();
    setHist((h) => ({
      // Reopened notes start in reading view.
      list: h.list.map((x) => (x.kind === 'note' ? { kind: 'note', path: x.path } : x)),
      at: Math.min(Math.max(h.at + by, 0), h.list.length - 1),
    }));
  };
  const show = (which: Panel) => {
    reload();
    setPanel(which);
    setSidebar(true);
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sidebar) {
        setSidebar(false);
        return true;
      }
      if (hist.at > 0) {
        move(-1);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  });

  const openNote = (path: string) => go({ kind: 'note', path });

  // rubivault://connect, from the page an AI app opens to sign in.
  useEffect(() => {
    const visit = (url?: string | null) => {
      if (url?.startsWith('rubivault://connect')) go({ kind: 'connect' });
    };
    void Linking.getInitialURL().then(visit, () => {});
    const sub = Linking.addEventListener('url', (e) => visit(e.url));
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openOrCreate = (name: string, folder = '00-Inbox') => {
    const target = name.split('#')[0].trim();
    const found = findByName(vault, target);
    if (found) return openNote(found.path);
    const clean = target.replace(/[\/\\:*?"<>|]/g, '') || 'Untitled';
    const path = `${folder}/${clean}.md`;
    saveNote(path, fillTemplate(NOTE_TEMPLATE, clean));
    reload();
    go({ kind: 'note', path, edit: true });
  };

  const newNote = (folder = '00-Inbox') => {
    let n = 1;
    while (findByName(vault, `Untitled ${n}`) || noteExists(`${folder}/Untitled ${n}.md`)) n++;
    openOrCreate(`Untitled ${n}`, folder);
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

  const nav = {
    onSidebar: () => show('files'),
    onBack: hist.at > 0 ? () => move(-1) : undefined,
    onForward: hist.at < hist.list.length - 1 ? () => move(1) : undefined,
    onNew: () => newNote(),
    onSearch: () => show('search'),
    onGraph: () => {
      reload();
      go({ kind: 'graph' });
    },
  };

  return (
    <View style={s.flex}>
      {place.kind === 'note' ? (
        <NoteScreen
          key={place.path}
          vault={vault}
          path={place.path}
          startInEdit={!!place.edit}
          nav={nav}
          onLink={(n) => openOrCreate(n)}
          onTag={(t) => {
            setQuery(t);
            show('search');
          }}
          onOpen={openNote}
          onMoved={(to) => {
            reload();
            setHist((h) => ({
              ...h,
              list: h.list.map((x) => (x.kind === 'note' && x.path === place.path ? { kind: 'note', path: to } : x)),
            }));
          }}
          onArchived={() => {
            reload();
            setHist((h) => {
              const list = h.list.filter((x) => x.kind !== 'note' || x.path !== place.path);
              const at = h.list.slice(0, h.at).filter((x) => list.includes(x)).length - 1;
              return list.length ? { list, at: Math.max(at, 0) } : { list: [{ kind: 'graph' }], at: 0 };
            });
          }}
          onSaved={reload}
        />
      ) : place.kind === 'connect' ? (
        <View style={s.flex}>
          <TopBar title="Connect AI" onSidebar={nav.onSidebar} />
          <ConnectScreen />
          <BottomBar {...nav} />
        </View>
      ) : (
        <GraphScreen
          graph={graph}
          folders={vault.folders}
          look={look}
          onLook={changeLook}
          onOpen={openNote}
          nav={nav}
        />
      )}
      <Sidebar open={sidebar} width={Math.min(width * 0.86, 380)} onClose={() => setSidebar(false)}>
        <View style={s.ribbon}>
          <IconBtn icon={I.Files} on={panel === 'files'} onPress={() => setPanel('files')} label="Files" />
          <IconBtn icon={I.Search} on={panel === 'search'} onPress={() => setPanel('search')} label="Search" />
          <IconBtn icon={I.Waypoints} onPress={nav.onGraph} label="Graph view" />
          <IconBtn icon={I.Calendar} onPress={openToday} label="Today's note" />
          <IconBtn icon={I.Bot} onPress={() => go({ kind: 'connect' })} label="Connect AI" />
          <View style={s.flex} />
          <IconBtn icon={I.PanelLeft} onPress={() => setSidebar(false)} label="Close sidebar" />
        </View>
        {panel === 'files' ? (
          <FilesScreen
            vault={vault}
            open={openFolders}
            setOpen={setOpenFolders}
            current={place.kind === 'note' ? place.path : undefined}
            onOpen={openNote}
            onNew={newNote}
            onNewFolder={(name) => {
              createFolder(name);
              reload();
            }}
          />
        ) : (
          <SearchScreen vault={vault} query={query} onQuery={setQuery} onOpen={openNote} />
        )}
      </Sidebar>
      <ApproveSheet />
    </View>
  );
}

/* ---------------- Navigation ---------------- */

type Nav = {
  onSidebar: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onNew: () => void;
  onSearch: () => void;
  onGraph: () => void;
};

function BottomBar(p: Nav & { graphOn?: boolean; floating?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.bar, p.floating && s.barFloating, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <IconBtn icon={I.ChevronLeft} onPress={p.onBack} label="Back" />
      <IconBtn icon={I.ChevronRight} onPress={p.onForward} label="Forward" />
      <IconBtn icon={I.Plus} onPress={p.onNew} label="New note" size={26} bright />
      <IconBtn icon={I.Search} onPress={p.onSearch} label="Search" />
      <IconBtn icon={I.Waypoints} onPress={p.onGraph} label="Graph view" on={p.graphOn} />
    </View>
  );
}

/** Drawer that slides over the page from the left. */
function Sidebar(p: { open: boolean; width: number; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const t = useRef(new Animated.Value(p.open ? 1 : 0)).current;
  const [mounted, setMounted] = useState(p.open);
  useEffect(() => {
    if (p.open) setMounted(true);
    const anim = Animated.timing(t, { toValue: p.open ? 1 : 0, duration: 200, useNativeDriver: Platform.OS !== 'web' });
    anim.start(({ finished }) => {
      if (finished && !p.open) setMounted(false);
    });
    return () => anim.stop();
  }, [p.open, t]);
  if (!mounted && !p.open) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={p.open ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)', opacity: t }]}>
        <Pressable style={s.flex} onPress={p.onClose} accessibilityLabel="Close sidebar" />
      </Animated.View>
      <Animated.View
        style={[
          s.sidebar,
          {
            width: p.width,
            paddingBottom: insets.bottom,
            transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-p.width, 0] }) }],
          },
        ]}
      >
        {p.children}
      </Animated.View>
    </View>
  );
}

function IconBtn(p: { icon: IconType; label: string; onPress?: () => void; on?: boolean; bright?: boolean; size?: number }) {
  const Icon = p.icon;
  return (
    <Pressable
      onPress={p.onPress}
      disabled={!p.onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={p.label}
      style={({ pressed }) => [s.iconBtn, (pressed || p.on) && s.iconBtnOn]}
    >
      <Icon size={p.size ?? 21} strokeWidth={1.75} color={!p.onPress ? '#383838' : p.on || p.bright ? C.text : '#9a9a9a'} />
    </Pressable>
  );
}

/* ---------------- File explorer ---------------- */

function FilesScreen(p: {
  vault: Vault;
  current?: string;
  open: Set<string>;
  setOpen: React.Dispatch<React.SetStateAction<Set<string>>>;
  onOpen: (path: string) => void;
  onNew: (folder?: string) => void;
  onNewFolder: (name: string) => void;
}) {
  const { open, setOpen } = p;
  const [adding, setAdding] = useState(false);
  const [folderName, setFolderName] = useState('');
  const notes = p.vault.notes.filter(visible);
  const toggle = (f: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });

  // Thin vertical lines that show nesting.
  const guides = (depth: number) =>
    Array.from({ length: depth }, (_, i) => <View key={i} style={s.guide} />);

  const renderFolder = (folder: string, depth: number): React.ReactNode[] => {
    const subs = p.vault.folders.filter(
      (f) =>
        (folder ? f.startsWith(folder + '/') : true) &&
        f.split('/').length === (folder ? folder.split('/').length + 1 : 1),
    );
    const files = notes.filter((n) => n.folder === folder);
    const rows: React.ReactNode[] = [];
    for (const f of subs) {
      const isOpen = open.has(f);
      const count = notes.filter((n) => n.folder === f || n.folder.startsWith(f + '/')).length;
      rows.push(
        <Pressable
          key={'d:' + f}
          onPress={() => toggle(f)}
          onLongPress={() => p.onNew(f)}
          style={({ pressed }) => [s.row, pressed && s.pressed]}
        >
          {guides(depth)}
          {isOpen ? <I.ChevronDown size={14} color={C.dim} /> : <I.ChevronRight size={14} color={C.dim} />}
          <Text style={s.folderName} numberOfLines={1}>
            {f.split('/').pop()}
          </Text>
          <Text style={s.count}>{count}</Text>
        </Pressable>,
      );
      if (isOpen) rows.push(...renderFolder(f, depth + 1));
    }
    for (const n of files)
      rows.push(
        <Pressable
          key={'n:' + n.path}
          onPress={() => p.onOpen(n.path)}
          style={({ pressed }) => [s.row, (pressed || n.path === p.current) && s.pressed]}
        >
          {guides(depth)}
          {depth === 0 && <View style={{ width: 14 }} />}
          <Text style={[s.fileName, n.path === p.current && { color: '#fff' }]} numberOfLines={1}>
            {n.name}
          </Text>
        </Pressable>,
      );
    return rows;
  };

  return (
    <View style={s.flex}>
      <View style={s.explorerHead}>
        <IconBtn icon={I.SquarePen} onPress={() => p.onNew()} label="New note" />
        <IconBtn icon={I.FolderPlus} onPress={() => setAdding(true)} label="New folder" />
        <IconBtn icon={I.ChevronsDownUp} onPress={() => setOpen(new Set())} label="Collapse all" />
      </View>
      <ScrollView style={s.flex} contentContainerStyle={{ paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
      {adding && (
        <TextInput
          autoFocus
          value={folderName}
          onChangeText={setFolderName}
          placeholder="New folder name"
          placeholderTextColor={C.faint}
          style={s.inlineInput}
          onBlur={() => setAdding(false)}
          onSubmitEditing={() => {
            const n = folderName.replace(/[\/\\:*?"<>|]/g, '').trim();
            if (n) p.onNewFolder(n);
            setAdding(false);
            setFolderName('');
          }}
        />
      )}
      {renderFolder('', 0)}
      </ScrollView>
      <View style={s.vaultFoot}>
        <Text style={s.vaultName}>Rubi Vault</Text>
        <Text style={s.count}>{notes.length} notes</Text>
      </View>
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
  nav: Nav;
}) {
  const { graph, look } = p;
  const { width } = useWindowDimensions();
  const [h, setH] = useState(0);
  const [panel, setPanel] = useState<'settings' | 'designer' | null>(null);
  const [covered, setCovered] = useState(0);
  const [bare, setBare] = useState(false); // controls hidden: nothing but the graph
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
          inset={62}
          formed={formation(graph.nodes.length)}
          covered={panel === 'designer' ? covered : 0}
          onTapEmpty={() => (panel ? setPanel(null) : setBare(!bare))}
        />
      )}
      {!bare && (
        <>
          <View style={s.graphTop} pointerEvents="box-none">
            <View style={s.pill}>
              <IconBtn icon={I.PanelLeft} onPress={p.nav.onSidebar} label="Open sidebar" />
            </View>
            <View style={[s.flex, s.graphInfo]} pointerEvents="none">
              <Text style={s.count}>
                {graph.nodes.length} {graph.nodes.length === 1 ? 'note' : 'notes'} · galaxy {Math.round(formation(graph.nodes.length) * 100)}% formed
              </Text>
            </View>
            <View style={s.pill}>
            <IconBtn
              icon={I.Sparkles}
              on={panel === 'designer'}
              bright
              onPress={() => setPanel(panel === 'designer' ? null : 'designer')}
              label="AI graph designer"
            />
            <IconBtn
              icon={I.Sliders}
              on={panel === 'settings'}
              onPress={() => setPanel(panel === 'settings' ? null : 'settings')}
              label="Graph settings"
            />
            </View>
          </View>
          {panel !== 'designer' && <BottomBar {...p.nav} graphOn floating />}
        </>
      )}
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
            <Toggle label="Orphans" value={orphans} onChange={setOrphans} />
            <Toggle label="Labels" value={look.labels} onChange={(labels) => change({ labels })} />
            <View style={s.setting}>
              <Text style={[s.settingText, s.flex]}>Node size</Text>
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
  const body = splitFrontmatter(text).body;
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

function SearchScreen(p: { vault: Vault; query: string; onQuery: (q: string) => void; onOpen: (path: string) => void }) {
  const q = p.query.trim().toLowerCase();
  const tags = useMemo(() => allTags(p.vault).slice(0, 20), [p.vault]);
  const results = q
    ? p.vault.notes.filter((n) => visible(n) && (n.name.toLowerCase().includes(q) || n.text.toLowerCase().includes(q)))
    : [];
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
      <View style={s.searchField}>
        <I.Search size={17} color={C.dim} />
        <TextInput
          autoFocus
          value={p.query}
          onChangeText={p.onQuery}
          placeholder="Search vault"
          placeholderTextColor={C.faint}
          style={s.searchInput}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {!!p.query && (
          <Pressable onPress={() => p.onQuery('')} hitSlop={10}>
            <I.X size={17} color={C.dim} />
          </Pressable>
        )}
      </View>
      {!q && (
        <>
          <Text style={[s.sectionLabel, s.pad]}>TAGS</Text>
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
      {!!q && <Text style={[s.sectionLabel, s.pad]}>{results.length} RESULTS</Text>}
      {results.map((n) => {
        const ex = excerpt(n.text, q);
        return (
          <Pressable key={n.path} onPress={() => p.onOpen(n.path)} style={({ pressed }) => [s.result, pressed && s.pressed]}>
            <Text style={s.resultName}>{n.name}</Text>
            <Text style={s.resultPath}>{n.folder || '/'}</Text>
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

function NoteScreen(p: {
  vault: Vault;
  path: string;
  startInEdit: boolean;
  nav: Nav;
  onLink: (name: string) => void;
  onTag: (tag: string) => void;
  onOpen: (path: string) => void;
  onMoved: (path: string) => void;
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
  const sel = useRef({ start: text.length, end: text.length });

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
  }, [stored]);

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

  if (!note)
    return (
      <View style={s.flex}>
        <TopBar title="" onSidebar={p.nav.onSidebar} />
        <Text style={[s.tip, s.flex]}>This note was moved or archived.</Text>
        <BottomBar {...p.nav} />
      </View>
    );

  const commitTitle = () => {
    flush();
    const next = renameNote(p.path, title);
    if (next !== p.path) p.onMoved(next);
    else setTitle(note.name);
  };

  const more = () =>
    Alert.alert(note.name, undefined, [
      {
        text: 'Share / send to AI',
        onPress: () => Share.share({ title: note.name, message: `# ${note.name}\n\n${latest.current}` }),
      },
      {
        text: 'Move to archive',
        style: 'destructive',
        onPress: () => {
          flush();
          archiveNote(p.path);
          p.onArchived();
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);

  const insert = (ins: string) => {
    const { start, end } = sel.current;
    const cur = latest.current;
    const picked = cur.slice(start, end);
    const wrap = ins === '[[]]' || ins === '****';
    const mid = wrap ? ins.slice(0, ins.length / 2) + picked + ins.slice(ins.length / 2) : ins;
    change(cur.slice(0, start) + mid + cur.slice(end));
  };

  // Save before going anywhere else.
  const leave = (fn: () => void) => () => {
    flush();
    fn();
  };

  const toggleMode = () => {
    flush();
    p.onSaved();
    setEdit(!edit);
  };

  const mentionRow = (n: Note) => {
    const ex = excerpt(n.text, note.name.toLowerCase());
    return (
      <Pressable key={n.path} onPress={() => p.onOpen(n.path)} style={({ pressed }) => [s.mention, pressed && s.pressed]}>
        <Text style={s.resultName}>{n.name}</Text>
        {ex && <Excerpt ex={ex} />}
      </Pressable>
    );
  };

  return (
    <KeyboardAvoidingView style={s.flex} behavior="padding">
      <TopBar title={note.folder ? `${note.folder} / ${note.name}` : note.name} onSidebar={leave(p.nav.onSidebar)}>
        <IconBtn icon={edit ? I.BookOpen : I.Pencil} onPress={toggleMode} label={edit ? 'Reading view' : 'Edit'} />
        <IconBtn icon={I.Ellipsis} onPress={more} label="More options" />
      </TopBar>

      {edit ? (
        <View style={s.flex}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            onBlur={commitTitle}
            style={[s.inlineTitle, s.padX]}
            placeholder="Untitled"
            placeholderTextColor={C.faint}
          />
          <TextInput
            value={text}
            onChangeText={change}
            onSelectionChange={(e) => (sel.current = e.nativeEvent.selection)}
            multiline
            autoFocus={p.startInEdit}
            textAlignVertical="top"
            style={s.editor}
            placeholder="Start writing… use [[ ]] to link notes"
            placeholderTextColor={C.faint}
          />
          <Pressable onPress={toggleMode} accessibilityLabel="Done" style={[s.doneFab, { bottom: 66 + insets.bottom }]}>
            <I.Check size={24} color="#000" />
          </Pressable>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            style={[s.toolbar, { paddingBottom: insets.bottom }]}
            contentContainerStyle={s.toolbarInner}
            showsHorizontalScrollIndicator={false}
          >
            {(
              [
                [I.Brackets, 'Link', '[[]]'],
                [I.ListChecks, 'Task', '\n- [ ] '],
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
          <TextInput
            value={title}
            onChangeText={setTitle}
            onBlur={commitTitle}
            style={s.inlineTitle}
            placeholder="Untitled"
            placeholderTextColor={C.faint}
          />
          <Markdown hideTitle={note.name} text={text} onLink={p.onLink} onTag={p.onTag} onToggle={toggleTask} />

          <View style={s.divider} />
          <Text style={s.sectionLabel}>LOCAL GRAPH</Text>
          {local.nodes.length > 1 ? (
            <View style={s.localGraph}>
              <Galaxy formed={formation(p.vault.notes.length)} graph={local} width={width - 42} height={360} focus={p.path} />
            </View>
          ) : (
            <Text style={s.muted}>No links yet. Type [[ ]] to connect this note.</Text>
          )}

          <Text style={[s.sectionLabel, { marginTop: 24 }]}>LINKED MENTIONS · {ment.linked.length}</Text>
          {ment.linked.length === 0 && <Text style={s.muted}>No backlinks found.</Text>}
          {ment.linked.map(mentionRow)}

          <Pressable onPress={() => setShowUnlinked(!showUnlinked)} style={{ marginTop: 20 }}>
            <Text style={s.sectionLabel}>
              {showUnlinked ? '−' : '+'} UNLINKED MENTIONS · {ment.unlinked.length}
            </Text>
          </Pressable>
          {showUnlinked && ment.unlinked.map(mentionRow)}
        </ScrollView>
      )}
      {!edit && <BottomBar {...p.nav} />}
    </KeyboardAvoidingView>
  );
}

/* ---------------- Bits ---------------- */

function TopBar({ title, onSidebar, children }: { title: string; onSidebar: () => void; children?: React.ReactNode }) {
  return (
    <View style={s.topBar}>
      <IconBtn icon={I.PanelLeft} onPress={onSidebar} label="Open sidebar" />
      <Text style={s.topTitle} numberOfLines={1}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  flex: { flex: 1 },
  pad: { paddingHorizontal: 20 },
  padX: { paddingHorizontal: 20 },
  pressed: { backgroundColor: '#141414' },



  sectionLabel: { color: C.dim, fontSize: 11.5, fontWeight: '700', letterSpacing: 1.2, marginBottom: 8 },
  inlineInput: {
    marginHorizontal: 20,
    marginBottom: 6,
    color: C.text,
    fontSize: 15,
    borderBottomWidth: 1,
    borderBottomColor: C.dim,
    paddingVertical: 8,
  },

  count: { color: C.faint, fontSize: 12 },
  tip: { color: C.faint, fontSize: 12, textAlign: 'center', marginTop: 24, paddingHorizontal: 30 },
  muted: { color: C.faint, fontSize: 13 },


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
  chip: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { color: C.text, fontSize: 13 },
  result: { paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  resultName: { color: C.text, fontSize: 15.5, fontWeight: '600' },
  resultPath: { color: C.faint, fontSize: 12, marginTop: 2 },
  excerpt: { color: C.dim, fontSize: 13.5, lineHeight: 19, marginTop: 6 },
  mark: { color: '#000', backgroundColor: '#e6e6e6', fontWeight: '600' },

  topTitle: { flex: 1, color: C.dim, fontSize: 13, textAlign: 'center' },

  inlineTitle: { color: C.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.5, paddingTop: 8, paddingBottom: 6 },
  editor: { flex: 1, color: C.text, fontSize: 17, lineHeight: 26, paddingHorizontal: 20, paddingTop: 6 },
  divider: { height: 1, backgroundColor: C.line, marginTop: 28, marginBottom: 18 },
  localGraph: { borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: C.line },
  mention: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line },

  doneFab: {
    position: 'absolute',
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbar: { flexGrow: 0, backgroundColor: '#000', borderTopWidth: 1, borderTopColor: C.line },


  iconBtn: { width: 42, height: 42, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  iconBtnOn: { backgroundColor: '#1a1a1a' },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, height: 48, borderBottomWidth: 1, borderBottomColor: C.line },
  bar: { flexDirection: 'row', justifyContent: 'space-around', backgroundColor: '#000', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 5 },
  toolbarInner: { paddingHorizontal: 8, paddingVertical: 4, gap: 4 },

  sidebar: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#050505', borderRightWidth: 1, borderRightColor: C.line },
  ribbon: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 8, height: 48, borderBottomWidth: 1, borderBottomColor: C.line },
  explorerHead: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'center', height: 36, marginHorizontal: 8, paddingHorizontal: 8, borderRadius: 6 },
  guide: { width: 1, height: 36, backgroundColor: '#242424', marginLeft: 6, marginRight: 13 },
  folderName: { flex: 1, color: '#c4c4c4', fontSize: 15, marginLeft: 6 },
  fileName: { flex: 1, color: '#a3a3a3', fontSize: 15, marginLeft: 6 },
  vaultFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, height: 48, borderTopWidth: 1, borderTopColor: C.line },
  vaultName: { color: C.text, fontSize: 15, fontWeight: '600' },

  graphInfo: { alignItems: 'center', justifyContent: 'center' },
  graphTop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', gap: 4, padding: 8 },
  barFloating: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', borderTopWidth: 0 },
  pill: { flexDirection: 'row', gap: 4, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)' },
  settings: { position: 'absolute', top: 56, right: 10, width: 230, backgroundColor: 'rgba(8,8,8,0.95)', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 10, padding: 12 },
  settingsInput: { color: C.text, fontSize: 14, backgroundColor: '#141414', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 6 },
  setting: { flexDirection: 'row', alignItems: 'center', height: 40 },
  settingText: { color: '#c9c9c9', fontSize: 14 },
  stepBtn: { width: 28, height: 28, borderRadius: 6, backgroundColor: '#1c1c1c', alignItems: 'center', justifyContent: 'center' },
  stepValue: { color: C.dim, fontSize: 13, width: 48, textAlign: 'center' },
  track: { width: 38, height: 22, borderRadius: 11, backgroundColor: '#2a2a2a', padding: 3 },
  trackOn: { backgroundColor: '#e6e6e6' },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#8c8c8c' },
  knobOn: { backgroundColor: '#000', marginLeft: 16 },
});
