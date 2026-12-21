import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Markdown, splitFrontmatter } from './src/Markdown';
import { C } from './src/theme';
import {
  NOTE_TEMPLATE,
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

type Screen =
  | { kind: 'folder'; folder: string }
  | { kind: 'note'; path: string; edit?: boolean }
  | { kind: 'search'; query: string };

export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        <Main />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Main() {
  const [vault, setVault] = useState<Vault>(() => loadVault());
  const [stack, setStack] = useState<Screen[]>([{ kind: 'folder', folder: '' }]);
  const screen = stack[stack.length - 1];
  const reload = useCallback(() => setVault(loadVault()), []);

  const push = (sc: Screen) => setStack((st) => [...st, sc]);
  const replace = (sc: Screen) => setStack((st) => [...st.slice(0, -1), sc]);
  const back = useCallback(() => {
    if (stack.length <= 1) return false;
    reload();
    setStack((st) => st.slice(0, -1));
    return true;
  }, [stack.length, reload]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);

  const openOrCreate = (name: string, folder = '00-Inbox') => {
    const target = name.split('#')[0].trim();
    const found = findByName(vault, target);
    if (found) return push({ kind: 'note', path: found.path });
    const clean = target.replace(/[\/\\:*?"<>|]/g, '') || 'Untitled';
    const path = `${folder ? folder + '/' : ''}${clean}.md`;
    saveNote(path, fillTemplate(NOTE_TEMPLATE, clean));
    reload();
    push({ kind: 'note', path, edit: true });
  };

  const newNote = (folder: string) => {
    let n = 1;
    const dir = folder || '00-Inbox';
    while (noteExists(`${dir}/Untitled ${n}.md`)) n++;
    openOrCreate(`Untitled ${n}`, dir);
  };

  const openToday = () => {
    const { date } = today();
    const path = `01-Daily/${date}.md`;
    if (!noteExists(path)) {
      const tpl = vault.notes.find((x) => x.path === 'Templates/Daily.md')?.text ?? `# {{date}}\n`;
      saveNote(path, fillTemplate(tpl, date));
      reload();
    }
    push({ kind: 'note', path });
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
        onTag={(t) => push({ kind: 'search', query: t })}
        onOpen={(p) => push({ kind: 'note', path: p })}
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

  if (screen.kind === 'search')
    return (
      <SearchScreen
        vault={vault}
        query={screen.query}
        onQuery={(q) => replace({ kind: 'search', query: q })}
        onBack={back}
        onOpen={(p) => push({ kind: 'note', path: p })}
      />
    );

  return (
    <FolderScreen
      vault={vault}
      folder={screen.folder}
      onBack={stack.length > 1 ? back : undefined}
      onFolder={(f) => push({ kind: 'folder', folder: f })}
      onOpen={(p) => push({ kind: 'note', path: p })}
      onNew={() => newNote(screen.folder)}
      onToday={openToday}
      onSearch={() => push({ kind: 'search', query: '' })}
      onNewFolder={(name) => {
        createFolder(screen.folder ? `${screen.folder}/${name}` : name);
        reload();
      }}
    />
  );
}

/* ---------------- Folder browser ---------------- */

function FolderScreen(p: {
  vault: Vault;
  folder: string;
  onBack?: () => void;
  onFolder: (f: string) => void;
  onOpen: (path: string) => void;
  onNew: () => void;
  onToday: () => void;
  onSearch: () => void;
  onNewFolder: (name: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [folderName, setFolderName] = useState('');
  const depth = p.folder ? p.folder.split('/').length : 0;
  const subfolders = p.vault.folders.filter(
    (f) => (p.folder ? f.startsWith(p.folder + '/') : true) && f.split('/').length === depth + 1,
  );
  const notes = p.vault.notes.filter((n) => n.folder === p.folder && !n.name.startsWith('.'));
  const title = p.folder ? p.folder.split('/').pop()! : 'Rubi Vault';

  const items = [
    ...subfolders.map((f) => ({ key: 'd:' + f, folder: f, label: f.split('/').pop()! })),
    ...notes.map((n) => ({ key: 'n:' + n.path, path: n.path, label: n.name, summary: summaryOf(n.text) })),
  ];

  return (
    <View style={s.flex}>
      <Header title={title} onBack={p.onBack}>
        <IconBtn label="⌕" onPress={p.onSearch} />
      </Header>
      {!p.folder && (
        <View style={s.quickRow}>
          <Pressable style={[s.quick, s.quickMain]} onPress={p.onToday}>
            <Text style={s.quickText}>Today</Text>
          </Pressable>
          <Pressable style={s.quick} onPress={p.onSearch}>
            <Text style={s.quickTextDim}>Search notes…</Text>
          </Pressable>
        </View>
      )}
      <FlatList
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingBottom: 100 }}
        ListEmptyComponent={<Text style={s.empty}>No notes here yet. Tap ＋ to add one.</Text>}
        ListFooterComponent={
          adding ? (
            <View style={s.addFolder}>
              <TextInput
                autoFocus
                value={folderName}
                onChangeText={setFolderName}
                placeholder="Folder name"
                placeholderTextColor={C.dim}
                style={s.input}
                onSubmitEditing={() => {
                  const n = folderName.replace(/[\/\\:*?"<>|]/g, '').trim();
                  if (n) p.onNewFolder(n);
                  setAdding(false);
                  setFolderName('');
                }}
              />
            </View>
          ) : (
            <Pressable onPress={() => setAdding(true)}>
              <Text style={s.addFolderText}>＋ New folder</Text>
            </Pressable>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            style={({ pressed }) => [s.item, pressed && s.pressed]}
            onPress={() => ('folder' in item ? p.onFolder(item.folder!) : p.onOpen(item.path!))}
          >
            <Text style={s.itemIcon}>{'folder' in item ? '▸' : '◆'}</Text>
            <View style={s.flex}>
              <Text style={'folder' in item ? s.folderLabel : s.itemLabel} numberOfLines={1}>
                {item.label}
              </Text>
              {'summary' in item && !!item.summary && (
                <Text style={s.itemSub} numberOfLines={1}>
                  {item.summary}
                </Text>
              )}
            </View>
          </Pressable>
        )}
      />
      <Pressable style={s.fab} onPress={p.onNew}>
        <Text style={s.fabText}>＋</Text>
      </Pressable>
    </View>
  );
}

function summaryOf(text: string) {
  const { props, body } = splitFrontmatter(text);
  const sum = props.find(([k]) => k === 'summary')?.[1];
  if (sum) return sum;
  return body
    .split('\n')
    .find((l) => l.trim() && !l.startsWith('#'))
    ?.trim();
}

/* ---------------- Note ---------------- */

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
  const note = p.vault.notes.find((n) => n.path === p.path);
  const [text, setText] = useState(note?.text ?? '');
  const [edit, setEdit] = useState(p.startInEdit);
  const [title, setTitle] = useState(note?.name ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(text);
  const sel = useRef({ start: text.length, end: text.length });

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (noteExists(p.path)) saveNote(p.path, latest.current);
  }, [p.path]);

  useEffect(() => flush, [flush]); // save when leaving the screen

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

  const links = useMemo(() => (note ? backlinks(p.vault, note) : []), [p.vault, note]);

  if (!note)
    return (
      <View style={s.flex}>
        <Header title="Missing note" onBack={p.onBack} />
        <Text style={s.empty}>This note was moved or archived.</Text>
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

  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header onBack={() => { flush(); p.onBack(); }}>
        <Pressable
          style={[s.modeBtn, edit && s.modeBtnOn]}
          onPress={() => {
            flush();
            p.onSaved();
            setEdit(!edit);
          }}
        >
          <Text style={s.modeText}>{edit ? 'Read' : 'Edit'}</Text>
        </Pressable>
        <IconBtn label="⋯" onPress={more} />
      </Header>
      <TextInput
        value={title}
        onChangeText={setTitle}
        onEndEditing={commitTitle}
        style={s.title}
        placeholder="Title"
        placeholderTextColor={C.dim}
      />
      <Text style={s.crumb}>{note.folder || 'Vault root'}</Text>
      {edit ? (
        <TextInput
          value={text}
          onChangeText={change}
          onSelectionChange={(e) => (sel.current = e.nativeEvent.selection)}
          multiline
          autoFocus={p.startInEdit}
          textAlignVertical="top"
          style={s.editor}
          autoCapitalize="sentences"
          placeholder="Start writing… use [[ ]] to link notes"
          placeholderTextColor={C.dim}
        />
      ) : (
        <ScrollView style={s.flex} contentContainerStyle={s.readBody}>
          <Markdown text={text} onLink={p.onLink} onTag={p.onTag} onToggle={toggleTask} />
          <View style={s.backlinks}>
            <Text style={s.backTitle}>Linked from ({links.length})</Text>
            {links.length === 0 && <Text style={s.itemSub}>No other notes link here yet.</Text>}
            {links.map((l) => (
              <Pressable key={l.path} onPress={() => p.onOpen(l.path)} style={s.backItem}>
                <Text style={s.link}>{l.name}</Text>
                <Text style={s.itemSub}>{l.folder}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      )}
      {edit && (
        <ScrollView horizontal keyboardShouldPersistTaps="always" style={s.toolbar} contentContainerStyle={s.toolbarInner}>
          {[
            ['[[ ]]', '[[]]'],
            ['☐', '\n- [ ] '],
            ['•', '\n- '],
            ['H', '\n## '],
            ['B', '****'],
            ['#', '#'],
            ['⏱', ' ' + today().time + ' '],
          ].map(([label, ins]) => (
            <Pressable key={label} style={s.tool} onPress={() => {
                const { start, end } = sel.current;
                const cur = latest.current;
                const picked = cur.slice(start, end);
                const mid = ins === '[[]]' || ins === '****' ? ins.slice(0, ins.length / 2) + picked + ins.slice(ins.length / 2) : ins;
                change(cur.slice(0, start) + mid + cur.slice(end));
              }}>
              <Text style={s.toolText}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

/* ---------------- Search ---------------- */

function SearchScreen(p: {
  vault: Vault;
  query: string;
  onQuery: (q: string) => void;
  onBack: () => void;
  onOpen: (path: string) => void;
}) {
  const q = p.query.trim().toLowerCase();
  const results = q
    ? p.vault.notes
        .filter((n) => n.name.toLowerCase().includes(q) || n.text.toLowerCase().includes(q))
        .map((n) => {
          const i = n.text.toLowerCase().indexOf(q);
          const snip = i < 0 ? '' : n.text.slice(Math.max(0, i - 30), i + 60).replace(/\n/g, ' ');
          return { ...n, snip };
        })
    : [];
  return (
    <View style={s.flex}>
      <Header onBack={p.onBack}>
        <TextInput
          autoFocus
          value={p.query}
          onChangeText={p.onQuery}
          placeholder="Search names, text, #tags"
          placeholderTextColor={C.dim}
          style={[s.input, s.flex]}
          autoCapitalize="none"
        />
      </Header>
      <FlatList
        data={results}
        keyExtractor={(n) => n.path}
        ListEmptyComponent={q ? <Text style={s.empty}>Nothing found.</Text> : undefined}
        renderItem={({ item }) => (
          <Pressable style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => p.onOpen(item.path)}>
            <Text style={s.itemIcon}>◆</Text>
            <View style={s.flex}>
              <Text style={s.itemLabel}>{item.name}</Text>
              <Text style={s.itemSub} numberOfLines={2}>
                {item.folder ? item.folder + ' · ' : ''}
                {item.snip}
              </Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

/* ---------------- Bits ---------------- */

function Header(p: { title?: string; onBack?: () => void; children?: React.ReactNode }) {
  return (
    <View style={s.header}>
      {p.onBack ? <IconBtn label="‹" onPress={p.onBack} /> : <View style={s.logo}><Text style={s.logoText}>◆</Text></View>}
      {p.title !== undefined && (
        <Text style={s.headerTitle} numberOfLines={1}>
          {p.title}
        </Text>
      )}
      {p.title === undefined && !p.children && <View style={s.flex} />}
      {p.title === undefined && p.children ? <View style={[s.flex, s.headerRight]}>{p.children}</View> : p.children}
    </View>
  );
}

function IconBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}>
      <Text style={s.iconText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  headerRight: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
  headerTitle: { flex: 1, color: C.text, fontSize: 20, fontWeight: '700' },
  logo: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  logoText: { color: C.ruby, fontSize: 22 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  iconText: { color: C.text, fontSize: 26 },
  pressed: { backgroundColor: C.panel },
  quickRow: { flexDirection: 'row', gap: 10, padding: 12 },
  quick: { flex: 1, backgroundColor: C.panel, borderRadius: 12, padding: 14 },
  quickMain: { flex: 0, backgroundColor: C.ruby, paddingHorizontal: 20 },
  quickText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  quickTextDim: { color: C.dim, fontSize: 16 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.line },
  itemIcon: { color: C.ruby, fontSize: 14, width: 16, textAlign: 'center' },
  itemLabel: { color: C.text, fontSize: 16 },
  folderLabel: { color: C.text, fontSize: 16, fontWeight: '600' },
  itemSub: { color: C.dim, fontSize: 13, marginTop: 2 },
  empty: { color: C.dim, textAlign: 'center', marginTop: 40, paddingHorizontal: 20 },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 60, height: 60, borderRadius: 30, backgroundColor: C.ruby, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  fabText: { color: '#fff', fontSize: 30, marginTop: -2 },
  addFolder: { padding: 12 },
  addFolderText: { color: C.dim, padding: 16 },
  input: { backgroundColor: C.panel, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  title: { color: C.text, fontSize: 26, fontWeight: '700', paddingHorizontal: 16, paddingTop: 12 },
  crumb: { color: C.dim, fontSize: 12, paddingHorizontal: 16, paddingBottom: 6 },
  editor: { flex: 1, color: C.text, fontSize: 16, lineHeight: 24, paddingHorizontal: 16, paddingTop: 8, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  readBody: { paddingHorizontal: 16, paddingBottom: 60 },
  modeBtn: { borderRadius: 16, borderWidth: 1, borderColor: C.ruby, paddingHorizontal: 14, paddingVertical: 6 },
  modeBtnOn: { backgroundColor: C.ruby },
  modeText: { color: C.text, fontWeight: '600' },
  backlinks: { marginTop: 30, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 12 },
  backTitle: { color: C.dim, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  backItem: { paddingVertical: 8 },
  link: { color: C.link, fontSize: 16 },
  toolbar: { flexGrow: 0, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.panel },
  toolbarInner: { paddingHorizontal: 6, paddingVertical: 6, gap: 4 },
  tool: { minWidth: 44, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  toolText: { color: C.text, fontSize: 17, fontWeight: '600' },
});
