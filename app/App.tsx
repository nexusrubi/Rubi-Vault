import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  KeyboardAvoidingView,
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
import { allTags, buildGraph, localGraph } from './src/graph';
import { Markdown, splitFrontmatter } from './src/Markdown';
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

type Tab = 'files' | 'graph' | 'search';
type Screen = { kind: 'tab' } | { kind: 'note'; path: string; edit?: boolean };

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
  const [vault, setVault] = useState<Vault>(() => loadVault());
  const [tab, setTab] = useState<Tab>('files');
  const [query, setQuery] = useState('');
  const [stack, setStack] = useState<Screen[]>([{ kind: 'tab' }]);
  const screen = stack[stack.length - 1];
  const graph = useMemo(() => buildGraph(vault), [vault]);
  const reload = useCallback(() => setVault(loadVault()), []);

  const push = (sc: Screen) => setStack((st) => [...st, sc]);
  const replace = (sc: Screen) => setStack((st) => [...st.slice(0, -1), sc]);
  const back = useCallback(() => {
    if (stack.length <= 1) {
      if (tab !== 'files') {
        setTab('files');
        return true;
      }
      return false;
    }
    reload();
    setStack((st) => st.slice(0, -1));
    return true;
  }, [stack.length, tab, reload]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);

  const openNote = (path: string) => push({ kind: 'note', path });

  const openOrCreate = (name: string, folder = '00-Inbox') => {
    const target = name.split('#')[0].trim();
    const found = findByName(vault, target);
    if (found) return openNote(found.path);
    const clean = target.replace(/[\/\\:*?"<>|]/g, '') || 'Untitled';
    const path = `${folder ? folder + '/' : ''}${clean}.md`;
    saveNote(path, fillTemplate(NOTE_TEMPLATE, clean));
    reload();
    push({ kind: 'note', path, edit: true });
  };

  const newNote = (folder = '00-Inbox') => {
    let n = 1;
    while (noteExists(`${folder}/Untitled ${n}.md`)) n++;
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

  if (screen.kind === 'note')
    return (
      <NoteScreen
        key={screen.path}
        vault={vault}
        path={screen.path}
        startInEdit={!!screen.edit}
        onBack={back}
        onLink={(n) => openOrCreate(n)}
        onTag={(t) => {
          setQuery(t);
          setTab('search');
          setStack([{ kind: 'tab' }]);
        }}
        onOpen={openNote}
        onMoved={(p) => {
          reload();
          replace({ kind: 'note', path: p });
        }}
        onArchived={() => {
          reload();
          setStack((st) => st.slice(0, -1));
        }}
        onSaved={reload}
      />
    );

  return (
    <View style={s.flex}>
      <View style={s.flex}>
        {tab === 'files' && (
          <FilesScreen
            vault={vault}
            onOpen={openNote}
            onNew={newNote}
            onSearch={() => setTab('search')}
            onNewFolder={(name) => {
              createFolder(name);
              reload();
            }}
          />
        )}
        {tab === 'graph' && <GraphScreen graph={graph} onOpen={openNote} />}
        {tab === 'search' && <SearchScreen vault={vault} query={query} onQuery={setQuery} onOpen={openNote} />}
      </View>
      <BottomBar tab={tab} onTab={setTab} onNew={() => newNote()} onToday={openToday} />
    </View>
  );
}

/* ---------------- Bottom toolbar ---------------- */

function BottomBar(p: { tab: Tab; onTab: (t: Tab) => void; onNew: () => void; onToday: () => void }) {
  const insets = useSafeAreaInsets();
  const btn = (key: string, icon: string, label: string, onPress: () => void, on = false) => (
    <Pressable key={key} style={s.barItem} onPress={onPress} hitSlop={6}>
      <Text style={[s.barIcon, on && s.barOn]}>{icon}</Text>
      <Text style={[s.barLabel, on && s.barOn]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {btn('files', '☰', 'Files', () => p.onTab('files'), p.tab === 'files')}
      {btn('graph', '✦', 'Graph', () => p.onTab('graph'), p.tab === 'graph')}
      <Pressable style={s.barNew} onPress={p.onNew}>
        <Text style={s.barNewText}>＋</Text>
      </Pressable>
      {btn('search', '⌕', 'Search', () => p.onTab('search'), p.tab === 'search')}
      {btn('today', '◷', 'Today', p.onToday)}
    </View>
  );
}

/* ---------------- File explorer ---------------- */

function FilesScreen(p: {
  vault: Vault;
  onOpen: (path: string) => void;
  onNew: (folder?: string) => void;
  onSearch: () => void;
  onNewFolder: (name: string) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(['00-Inbox']));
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
          style={({ pressed }) => [s.row, { paddingLeft: 14 + depth * 18 }, pressed && s.pressed]}
        >
          <Text style={s.caret}>{isOpen ? '▾' : '▸'}</Text>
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
          style={({ pressed }) => [s.row, { paddingLeft: 14 + depth * 18 + 18 }, pressed && s.pressed]}
        >
          <Text style={s.fileName} numberOfLines={1}>
            {n.name}
          </Text>
        </Pressable>,
      );
    return rows;
  };

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
      <View style={s.vaultHead}>
        <Text style={s.vaultName}>Rubi Vault</Text>
        <Text style={s.vaultSub}>
          {notes.length} notes · {p.vault.folders.length} folders
        </Text>
      </View>
      <Pressable onPress={p.onSearch} style={s.searchPill}>
        <Text style={s.searchIcon}>⌕</Text>
        <Text style={s.searchPlaceholder}>Search vault</Text>
      </Pressable>
      <View style={s.explorerHead}>
        <Text style={[s.sectionLabel, { marginBottom: 0 }]}>FILES</Text>
        <View style={s.flex} />
        <Pressable onPress={() => p.onNew()} hitSlop={8}>
          <Text style={s.headIcon}>✎</Text>
        </Pressable>
        <Pressable onPress={() => setAdding(true)} hitSlop={8}>
          <Text style={s.headIcon}>▭⁺</Text>
        </Pressable>
        <Pressable onPress={() => setOpen(new Set())} hitSlop={8}>
          <Text style={s.headIcon}>⇡</Text>
        </Pressable>
      </View>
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
      <Text style={s.tip}>Tap a folder to open it · hold a folder to add a note inside</Text>
    </ScrollView>
  );
}

/* ---------------- Graph ---------------- */

function GraphScreen({ graph, onOpen }: { graph: ReturnType<typeof buildGraph>; onOpen: (p: string) => void }) {
  const { width } = useWindowDimensions();
  const [h, setH] = useState(0);
  return (
    <View style={s.flex} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      {h > 0 && <Galaxy graph={graph} width={width} height={h} interactive onOpen={onOpen} />}
      <View style={s.graphTop} pointerEvents="none">
        <Text style={s.vaultName}>Graph</Text>
        <Text style={s.vaultSub}>
          {graph.nodes.length} notes · {graph.edges.length} links
        </Text>
      </View>
      <Text style={s.graphHint} pointerEvents="none">
        Tap a star to highlight · tap again to open · drag stars · pinch to zoom
      </Text>
    </View>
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
        <Text style={s.searchIcon}>⌕</Text>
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
            <Text style={s.searchIcon}>✕</Text>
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
  onBack: () => void;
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
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (noteExists(p.path)) saveNote(p.path, latest.current);
  }, [p.path]);

  useEffect(() => flush, [flush]);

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
        <TopBar title="" onBack={p.onBack} />
        <Text style={s.tip}>This note was moved or archived.</Text>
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
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <TopBar
        title={note.folder ? `${note.folder} / ${note.name}` : note.name}
        onBack={() => {
          flush();
          p.onBack();
        }}
      >
        <RoundBtn label={edit ? '◉' : '✎'} onPress={toggleMode} />
        <RoundBtn label="⋯" onPress={more} />
      </TopBar>

      {edit ? (
        <View style={s.flex}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            onEndEditing={commitTitle}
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
          <Pressable onPress={toggleMode} style={[s.doneFab, { bottom: 66 + insets.bottom }]}>
            <Text style={s.doneFabText}>✓</Text>
          </Pressable>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            style={[s.toolbar, { paddingBottom: insets.bottom }]}
            contentContainerStyle={s.toolbarInner}
            showsHorizontalScrollIndicator={false}
          >
            {[
              ['[[ ]]', '[[]]'],
              ['☐', '\n- [ ] '],
              ['•', '\n- '],
              ['H', '\n## '],
              ['B', '****'],
              ['#', '#'],
              ['◷', ' ' + today().time + ' '],
            ].map(([label, ins]) => (
              <Pressable key={label} style={s.tool} onPress={() => insert(ins)}>
                <Text style={s.toolText}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : (
        <ScrollView contentContainerStyle={[s.padX, { paddingBottom: 60 + insets.bottom }]}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            onEndEditing={commitTitle}
            style={s.inlineTitle}
            placeholder="Untitled"
            placeholderTextColor={C.faint}
          />
          <Markdown hideTitle={note.name} text={text} onLink={p.onLink} onTag={p.onTag} onToggle={toggleTask} />

          <View style={s.divider} />
          <Text style={s.sectionLabel}>LOCAL GRAPH</Text>
          {local.nodes.length > 1 ? (
            <View style={s.localGraph}>
              <Galaxy graph={local} width={width - 40} height={220} focus={p.path} />
            </View>
          ) : (
            <Text style={s.muted}>No links yet. Type [[ ]] to connect this note.</Text>
          )}

          <Text style={[s.sectionLabel, { marginTop: 24 }]}>LINKED MENTIONS · {ment.linked.length}</Text>
          {ment.linked.length === 0 && <Text style={s.muted}>No backlinks found.</Text>}
          {ment.linked.map(mentionRow)}

          <Pressable onPress={() => setShowUnlinked(!showUnlinked)} style={{ marginTop: 20 }}>
            <Text style={s.sectionLabel}>
              {showUnlinked ? '▾' : '▸'} UNLINKED MENTIONS · {ment.unlinked.length}
            </Text>
          </Pressable>
          {showUnlinked && ment.unlinked.map(mentionRow)}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

/* ---------------- Bits ---------------- */

function TopBar({ title, onBack, children }: { title: string; onBack: () => void; children?: React.ReactNode }) {
  return (
    <View style={s.topBar}>
      <RoundBtn label="‹" onPress={onBack} />
      <Text style={s.topTitle} numberOfLines={1}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function RoundBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} style={({ pressed }) => [s.round, pressed && s.pressed]}>
      <Text style={s.roundText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  flex: { flex: 1 },
  pad: { paddingHorizontal: 20 },
  padX: { paddingHorizontal: 20 },
  pressed: { backgroundColor: '#141414' },

  vaultHead: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 12 },
  vaultName: { color: C.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 },
  vaultSub: { color: C.dim, fontSize: 13, marginTop: 2 },

  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 14,
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 14,
    height: 44,
  },
  searchIcon: { color: C.dim, fontSize: 17 },
  searchPlaceholder: { color: C.faint, fontSize: 15 },

  explorerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.line,
  },
  headIcon: { color: C.dim, fontSize: 16 },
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

  row: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingRight: 16 },
  caret: { color: C.dim, width: 18, fontSize: 12 },
  folderName: { flex: 1, color: C.text, fontSize: 15.5, fontWeight: '600' },
  fileName: { flex: 1, color: '#c9c9c9', fontSize: 15.5 },
  count: { color: C.faint, fontSize: 12 },
  tip: { color: C.faint, fontSize: 12, textAlign: 'center', marginTop: 24, paddingHorizontal: 30 },
  muted: { color: C.faint, fontSize: 13 },

  graphTop: { position: 'absolute', top: 10, left: 20 },
  graphHint: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    color: C.dim,
    fontSize: 11.5,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    overflow: 'hidden',
  },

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

  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  topTitle: { flex: 1, color: C.dim, fontSize: 13, textAlign: 'center' },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
  },
  roundText: { color: C.text, fontSize: 20 },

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
  doneFabText: { color: '#000', fontSize: 24, fontWeight: '700' },
  toolbar: { flexGrow: 0, backgroundColor: '#000', borderTopWidth: 1, borderTopColor: C.line },
  toolbarInner: { paddingHorizontal: 8, paddingVertical: 8, gap: 6 },
  tool: {
    minWidth: 46,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    backgroundColor: C.card,
  },
  toolText: { color: C.text, fontSize: 16, fontWeight: '600' },

  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#000',
    borderTopWidth: 1,
    borderTopColor: C.line,
    paddingTop: 8,
  },
  barItem: { alignItems: 'center', width: 60 },
  barIcon: { color: C.faint, fontSize: 19 },
  barLabel: { color: C.faint, fontSize: 10.5, fontWeight: '600', marginTop: 2 },
  barOn: { color: C.text },
  barNew: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  barNewText: { color: '#000', fontSize: 26, fontWeight: '400', marginTop: -2 },
});
