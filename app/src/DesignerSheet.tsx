import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { askClaude, getKey, setKey, simpleDesign } from './designer';
import * as I from './icons';
import { DEFAULT_LOOK, Look } from './look';
import { C } from './theme';

const IDEAS = ['Glowing gold heart', 'Colorful spiral with curved links', 'Blue rings on a starry sky', 'Big white dots, no galaxy'];

type Props = { look: Look; folders: string[]; onLook: (l: Look) => void; onHeight: (h: number) => void; onClose: () => void };

/** Chat box: describe the graph you want and it gets redrawn. */
export function Designer({ look, folders, onLook, onHeight, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [key, setKeyState] = useState<string | null>(null);
  const [askKey, setAskKey] = useState(false);
  const [draftKey, setDraftKey] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [undo, setUndo] = useState<Look[]>([]);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    getKey().then(setKeyState, () => {});
    return () => abort.current?.abort();
  }, []);

  const apply = (next: Look, reply: string) => {
    setUndo((u) => [...u.slice(-19), look]);
    onLook(next);
    setNote(reply);
  };

  const run = async (want: string) => {
    want = want.trim();
    if (!want || busy) return;
    if (!key) {
      const d = simpleDesign(want, look, folders);
      if (!d) return setNote('I only know simple words like colours, "heart", "spiral" or "bigger notes" without an AI key. Tap Turn on AI to ask for anything.');
      setText('');
      return apply(d.look, d.reply);
    }
    const ctl = new AbortController();
    abort.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 120000);
    setBusy(true);
    setNote('Designing your graph…');
    try {
      const d = await askClaude(key, want, look, folders, ctl.signal);
      if (abort.current !== ctl) return;
      setText('');
      apply(d.look, d.reply);
    } catch (e) {
      if (abort.current !== ctl) return;
      const err = e as Error;
      setNote(
        ctl.signal.aborted ? 'Stopped.' : err instanceof TypeError ? "Couldn't reach Claude. Check your internet." : err.message,
      );
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  };

  const saveKey = async () => {
    const k = draftKey.trim() || null;
    try {
      await setKey(k);
      setKeyState(k);
      setAskKey(false);
      setDraftKey('');
      setNote(k ? 'AI is on. Ask for anything.' : 'Key removed.');
    } catch {
      setNote("Couldn't save the key on this phone.");
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={s.wrap} pointerEvents="box-none">
      <View
        style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 10) }]}
        onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      >
        <View style={s.head}>
          <Text style={s.title}>Graph designer</Text>
          <Pressable hitSlop={8} onPress={() => setAskKey(!askKey)} accessibilityRole="button">
            <Text style={s.link}>{key ? 'AI key' : 'Turn on AI'}</Text>
          </Pressable>
          <Pressable
            hitSlop={8}
            disabled={!undo.length || busy}
            accessibilityLabel="Undo"
            onPress={() => {
              onLook(undo[undo.length - 1]);
              setUndo(undo.slice(0, -1));
              setNote('Undone.');
            }}
          >
            <I.RotateCcw size={18} color={undo.length && !busy ? C.text : '#383838'} />
          </Pressable>
          <Pressable hitSlop={8} onPress={onClose} accessibilityLabel="Close designer">
            <I.X size={20} color={C.dim} />
          </Pressable>
        </View>

        {askKey ? (
          <>
            <Text style={s.note}>
              Paste a Claude API key from platform.claude.com. It stays in this phone's secure storage. Each design is billed to your
              own account. Claude gets your request, the current look and your folder names, never your notes.
            </Text>
            <View style={s.inputRow}>
              <TextInput
                value={draftKey}
                onChangeText={setDraftKey}
                placeholder={key ? 'New key, or leave empty to remove' : 'sk-ant-…'}
                placeholderTextColor={C.faint}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                style={s.input}
              />
              <Pressable onPress={saveKey} style={s.send} accessibilityLabel="Save key">
                <I.Check size={20} color="#000" />
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {!!note && <Text style={s.note}>{note}</Text>}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={s.ideas}>
              {IDEAS.map((t) => (
                <Pressable key={t} style={s.idea} disabled={busy} onPress={() => run(t)}>
                  <Text style={s.ideaText}>{t}</Text>
                </Pressable>
              ))}
              <Pressable style={s.idea} disabled={busy} onPress={() => apply(DEFAULT_LOOK, 'Back to the original look.')}>
                <Text style={s.ideaText}>Reset</Text>
              </Pressable>
            </ScrollView>
            <View style={s.inputRow}>
              <TextInput
                value={text}
                onChangeText={setText}
                onSubmitEditing={() => run(text)}
                editable={!busy}
                placeholder={key ? 'Make it look like a cat, neon pink…' : 'Red links, blue notes, heart shape…'}
                placeholderTextColor={C.faint}
                returnKeyType="send"
                style={s.input}
              />
              <Pressable
                onPress={() => (busy ? abort.current?.abort() : run(text))}
                style={s.send}
                accessibilityLabel={busy ? 'Stop' : 'Design'}
              >
                {busy ? <ActivityIndicator color="#000" /> : <I.ArrowUp size={20} color="#000" />}
              </Pressable>
            </View>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  sheet: { backgroundColor: 'rgba(5,5,5,0.94)', borderTopWidth: 1, borderColor: '#2a2a2a', borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 14, paddingTop: 12, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  title: { flex: 1, color: C.text, fontSize: 15, fontWeight: '600' },
  link: { color: C.text, fontSize: 13, textDecorationLine: 'underline' },
  note: { color: '#b5b5b5', fontSize: 13, lineHeight: 19 },
  ideas: { gap: 8 },
  idea: { borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  ideaText: { color: '#c9c9c9', fontSize: 13 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, color: C.text, fontSize: 15, backgroundColor: '#141414', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
});
