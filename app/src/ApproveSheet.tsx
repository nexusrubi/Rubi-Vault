import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from './ConnectScreen';
import { SignIn, answerSignIn, onSignIns } from './cloud';
import * as I from './icons';
import { C } from './theme';

/** Asks, on top of whatever is open, whether an AI app may connect. */
export function ApproveSheet() {
  const [waiting, setWaiting] = useState<SignIn[]>([]);
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => onSignIns(setWaiting), []);
  useEffect(() => {
    if (!note && !error) return;
    const t = setTimeout(() => {
      setNote('');
      setError('');
    }, 5000);
    return () => clearTimeout(t);
  }, [note, error]);
  // The newest one: that is the page the user has open.
  const r = waiting.find((x) => x.expires > Date.now());

  const answer = async (yes: boolean) => {
    if (!r) return;
    setBusy(yes ? 'yes' : 'no');
    setError('');
    try {
      await answerSignIn(r.id, yes);
      setNote(yes ? `${r.name} is approved. Go back to it to finish.` : `${r.name} was not let in.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const message = note || error;
  if (!r)
    return message ? (
      <View style={s.toastWrap} pointerEvents="none">
        <Text style={s.toast} accessibilityRole="alert">
          {message}
        </Text>
      </View>
    ) : null;
  return (
    <View style={s.back} accessibilityViewIsModal>
      <View style={s.card}>
        <Text style={s.title}>Let {r.name} in?</Text>
        <Text style={s.p}>
          It will be able to {r.access === 'write' ? 'read and change' : 'read'} all your notes. Access goes to <Text style={s.strong}>{r.place}</Text>.
        </Text>
        <Text style={s.number}>{r.number}</Text>
        <Text style={s.p}>Approve only if you just started this and the page shows the same number.</Text>
        {!!error && <Text style={s.error}>{error}</Text>}
        <Button icon={I.Check} text="Approve" bright busy={busy === 'yes'} disabled={!!busy} onPress={() => answer(true)} />
        <Button text="Don't allow" busy={busy === 'no'} disabled={!!busy} onPress={() => answer(false)} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  back: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 400, alignSelf: 'center', backgroundColor: '#0d0d0d', borderWidth: 1, borderColor: '#2a2a2a', borderRadius: 18, padding: 20, gap: 14 },
  title: { color: C.text, fontSize: 22, fontWeight: '700' },
  p: { color: '#b5b5b5', fontSize: 15, lineHeight: 21 },
  strong: { color: C.text, fontWeight: '600' },
  number: { color: '#fff', fontSize: 46, fontWeight: '700', letterSpacing: 6, textAlign: 'center' },
  error: { color: '#ff9a9a', fontSize: 14 },
  toastWrap: { position: 'absolute', left: 20, right: 20, bottom: 90, alignItems: 'center' },
  toast: { color: '#000', backgroundColor: '#e6e6e6', borderRadius: 12, overflow: 'hidden', paddingHorizontal: 16, paddingVertical: 11, fontSize: 14, fontWeight: '600' },
});
