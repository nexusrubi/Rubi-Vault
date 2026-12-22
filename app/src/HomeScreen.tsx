import React, { useEffect, useMemo, useState } from 'react';
import { AppState, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as I from './icons';
import { imagesIn, IMAGE } from './images';
import { formation } from './look';
import { splitFrontmatter } from './Markdown';
import { Clock, PER_MS } from './motion';
import { MilkyWay, Sky } from './Space';
import { Thumb } from './NoteImage';
import { C } from './theme';
import { niceName, Pill } from './ui';
import type { Note, Vault } from './vault';

const TURN = 240000; // ms for the galaxy on the card to go around once
const CARD = 176;

export const shownNote = (n: Note) => !n.name.startsWith('.');
const inside = (folder: string, n: Note) => n.folder === folder || n.folder.startsWith(folder + '/');

export function ago(at: number) {
  if (at < 1e12) return ''; // no real date
  const m = Math.floor((Date.now() - at) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  if (m < 2880) return 'Yesterday';
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The first words of a note, without Markdown signs. */
function preview(n: Note) {
  for (const line of splitFrontmatter(n.text).body.slice(0, 1500).split('\n')) {
    if (/^#{1,6}\s/.test(line) || /^(```|<!--|---)/.test(line)) continue;
    const t = line
      .replace(IMAGE, '')
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/^\s*(?:[-*>]|\d+\.)\s+(?:\[.\]\s*)?/, '')
      .replace(/[*`]/g, '')
      .trim();
    if (t) return t;
  }
  return '';
}

export function NoteRow({ note, onPress, folder }: { note: Note; onPress: () => void; folder?: boolean }) {
  const text = preview(note);
  const picture = imagesIn(note.text)[0];
  const about = [folder && note.folder ? niceName(note.folder) : '', ago(note.mtime)].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={note.name} style={({ pressed }) => [s.note, pressed && s.pressed]}>
      <View style={s.flex}>
        <Text style={s.name} numberOfLines={1}>
          {note.name}
        </Text>
        {!!text && (
          <Text style={s.preview} numberOfLines={1}>
            {text}
          </Text>
        )}
        {!!about && <Text style={s.about}>{about}</Text>}
      </View>
      {picture && <Thumb name={picture} size={52} />}
    </Pressable>
  );
}

function FolderRow({ path, count, onPress }: { path: string; count: number; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Folder ${niceName(path)}`} style={({ pressed }) => [s.folder, pressed && s.pressed]}>
      <I.Folder size={21} strokeWidth={1.75} color={C.text} />
      <Text style={[s.folderName, s.flex]} numberOfLines={1}>
        {niceName(path)}
      </Text>
      <Text style={s.count}>{count}</Text>
      <I.ChevronRight size={18} color={C.dim} />
    </Pressable>
  );
}

function GalaxyCard({ count, onPress }: { count: number; onPress: () => void }) {
  const [width, setWidth] = useState(0);
  const clock = useMemo(() => new Clock(), []);
  useEffect(() => {
    clock.start();
    const sub = AppState.addEventListener('change', (st) => (st === 'active' ? clock.start() : clock.stop()));
    return () => {
      sub.remove();
      clock.stop();
    };
  }, [clock]);
  const rotate = useMemo(() => clock.every(TURN).interpolate({ inputRange: [0, TURN * PER_MS], outputRange: ['0deg', '-360deg'] }), [clock]);
  const formed = formation(count);
  return (
    <Pressable onPress={onPress} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityRole="button" accessibilityLabel="Open your galaxy" style={s.card}>
      {width > 0 && (
        <>
          <Sky width={width} height={CARD} clock={clock} />
          <View style={{ position: 'absolute', left: width * 0.66, top: CARD / 2, transform: [{ rotate: '50deg' }] }}>
            <MilkyWay radius={width * 0.36} rotate={rotate} formed={formed} />
          </View>
        </>
      )}
      <View style={s.cardText}>
        <Text style={s.cardTitle}>Your galaxy</Text>
        <Text style={s.cardInfo}>
          {count} {count === 1 ? 'note' : 'notes'}
          {'\n'}
          {Math.round(formed * 100)}% formed
        </Text>
      </View>
    </Pressable>
  );
}

const childFolders = (v: Vault, of: string) => {
  const depth = of ? of.split('/').length + 1 : 1;
  return v.folders.filter((f) => f !== 'Attachments' && (!of || f.startsWith(of + '/')) && f.split('/').length === depth);
};

type Open = { onOpen: (path: string) => void; onFolder: (path: string) => void };

export function HomeScreen(p: Open & { vault: Vault; count: number; onGalaxy: () => void; onToday: () => void }) {
  const notes = useMemo(() => p.vault.notes.filter(shownNote), [p.vault]);
  const recent = useMemo(
    () =>
      notes
        .filter((n) => !n.folder.startsWith('Templates') && !n.folder.startsWith('05-Archive'))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 5),
    [notes],
  );
  const loose = notes.filter((n) => !n.folder);
  return (
    <ScrollView contentContainerStyle={s.page}>
      <View style={s.head}>
        <Text style={[s.title, s.flex]} accessibilityRole="header">
          Notes
        </Text>
        <Pill icon={I.Calendar} text="Today" onPress={p.onToday} />
      </View>
      <GalaxyCard count={p.count} onPress={p.onGalaxy} />
      <Text style={s.section}>Recent</Text>
      {recent.map((n) => (
        <NoteRow key={n.path} note={n} folder onPress={() => p.onOpen(n.path)} />
      ))}
      <Text style={s.section}>Folders</Text>
      {childFolders(p.vault, '').map((f) => (
        <FolderRow key={f} path={f} count={notes.filter((n) => inside(f, n)).length} onPress={() => p.onFolder(f)} />
      ))}
      {loose.map((n) => (
        <NoteRow key={n.path} note={n} onPress={() => p.onOpen(n.path)} />
      ))}
    </ScrollView>
  );
}

export function FolderScreen(p: Open & { vault: Vault; path: string; backTo: string; onBack: () => void; onNew: () => void }) {
  const notes = useMemo(() => p.vault.notes.filter((n) => shownNote(n) && n.folder === p.path), [p.vault, p.path]);
  // Daily notes read best with the newest first.
  const sorted = useMemo(() => (/^\d{4}-\d\d-\d\d$/.test(notes[0]?.name ?? '') ? [...notes].reverse() : notes), [notes]);
  const subs = childFolders(p.vault, p.path);
  return (
    <View style={s.flex}>
      <BackBar text={p.backTo} onBack={p.onBack} />
      <FlatList
        data={sorted}
        keyExtractor={(n) => n.path}
        contentContainerStyle={s.page}
        renderItem={({ item }) => <NoteRow note={item} onPress={() => p.onOpen(item.path)} />}
        ListHeaderComponent={
          <>
            <Text style={[s.title, s.gap]} accessibilityRole="header">
              {niceName(p.path)}
            </Text>
            {subs.map((f) => (
              <FolderRow key={f} path={f} count={p.vault.notes.filter((n) => shownNote(n) && inside(f, n)).length} onPress={() => p.onFolder(f)} />
            ))}
          </>
        }
        ListEmptyComponent={
          subs.length ? undefined : (
            <View style={s.empty}>
              <Text style={s.preview}>Nothing in here yet.</Text>
              <Pill icon={I.Plus} text="New note here" onPress={p.onNew} />
            </View>
          )
        }
      />
    </View>
  );
}

/** Says where the arrow goes, so nobody has to guess. */
export function BackBar({ text, onBack, children }: { text: string; onBack: () => void; children?: React.ReactNode }) {
  return (
    <View style={s.bar}>
      <Pressable onPress={onBack} hitSlop={6} accessibilityRole="button" accessibilityLabel={text === 'Done' ? text : `Back to ${text}`} style={({ pressed }) => [s.back, pressed && s.pressed]}>
        <I.ChevronLeft size={24} color={C.text} />
        <Text style={s.backText} numberOfLines={1}>
          {text}
        </Text>
      </Pressable>
      <View style={s.flex} />
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  page: { paddingHorizontal: 12, paddingBottom: 32 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingTop: 10, paddingBottom: 14 },
  title: { color: C.text, fontSize: 34, fontWeight: '800', letterSpacing: -0.8 },
  gap: { paddingHorizontal: 8, paddingBottom: 12 },
  section: { color: C.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.3, marginTop: 28, marginBottom: 6, paddingHorizontal: 8 },
  card: { height: CARD, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000', borderWidth: 1, borderColor: '#242424' },
  cardText: { flex: 1, justifyContent: 'flex-end', padding: 16 },
  cardTitle: { color: '#fff', fontSize: 19, fontWeight: '700' },
  cardInfo: { color: '#c4c4c4', fontSize: 14, lineHeight: 20, marginTop: 2 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 8, paddingVertical: 11, borderRadius: 12 },
  name: { color: C.text, fontSize: 17, fontWeight: '600' },
  preview: { color: C.dim, fontSize: 15, marginTop: 2 },
  about: { color: C.faint, fontSize: 13, marginTop: 3 },
  folder: { flexDirection: 'row', alignItems: 'center', gap: 14, height: 52, paddingHorizontal: 8, borderRadius: 12 },
  folderName: { color: C.text, fontSize: 17 },
  count: { color: C.dim, fontSize: 15 },
  pressed: { backgroundColor: '#161616' },
  empty: { alignItems: 'flex-start', gap: 14, paddingHorizontal: 8, paddingTop: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', height: 52, paddingHorizontal: 6 },
  back: { flexDirection: 'row', alignItems: 'center', height: 44, paddingRight: 12, borderRadius: 12, maxWidth: '55%' },
  backText: { color: C.text, fontSize: 16, flexShrink: 1 },
});
