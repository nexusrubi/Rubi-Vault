import React, { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as I from './icons';
import { C } from './theme';

export type IconType = typeof I.Search;

/** "00-Inbox" is shown as "Inbox". The number only keeps the folders in order. */
export const niceName = (folder: string) => folder.split('/').pop()!.replace(/^\d+[-_. ]+/, '') || folder;

export function IconBtn(p: { icon: IconType; label: string; onPress?: () => void; on?: boolean }) {
  const Icon = p.icon;
  return (
    <Pressable
      onPress={p.onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={p.label}
      style={({ pressed }) => [s.iconBtn, (pressed || p.on) && s.on]}
    >
      <Icon size={22} strokeWidth={1.75} color={p.on ? '#fff' : C.text} />
    </Pressable>
  );
}

/** A button with an icon and a word. */
export function Pill(p: { icon: IconType; text: string; onPress: () => void; on?: boolean }) {
  const Icon = p.icon;
  return (
    <Pressable onPress={p.onPress} accessibilityRole="button" accessibilityLabel={p.text} style={({ pressed }) => [s.pill, (pressed || p.on) && s.on]}>
      <Icon size={18} strokeWidth={1.75} color={C.text} />
      <Text style={s.pillText}>{p.text}</Text>
    </Pressable>
  );
}

/* ---------- Sheet: a list of choices, or one question, over the bottom of the screen ---------- */

export type Choice = { icon: IconType; text: string; hint?: string; onPress: () => void };
type SheetInfo = { title?: string; choices?: Choice[]; ask?: { placeholder: string; button: string; onDone: (value: string) => void } };
let show: (s: SheetInfo | null) => void = () => {};
let isOpen = false;

export function openSheet(info: SheetInfo) {
  Keyboard.dismiss();
  show(info);
}
/** True when there was a sheet to close. */
export function closeSheet() {
  const was = isOpen;
  show(null);
  return was;
}

export function SheetHost() {
  const insets = useSafeAreaInsets();
  const [info, setInfo] = useState<SheetInfo | null>(null);
  const [value, setValue] = useState('');
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    show = (next) => {
      isOpen = !!next;
      setValue('');
      setInfo(next);
    };
    return () => {
      show = () => {};
      isOpen = false;
    };
  }, []);
  useEffect(() => {
    if (!info) return;
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: 180, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [info, t]);
  if (!info) return null;
  const { ask } = info;
  const done = () => {
    if (!value.trim()) return;
    closeSheet();
    ask!.onDone(value.trim());
  };
  return (
    <KeyboardAvoidingView style={s.cover} behavior="padding">
      <Animated.View style={[StyleSheet.absoluteFill, s.shade, { opacity: t }]}>
        <Pressable style={s.flex} onPress={closeSheet} accessibilityLabel="Close menu" />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[
          s.sheet,
          { paddingBottom: Math.max(insets.bottom, 14), transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }], opacity: t },
        ]}
      >
        {!!info.title && (
          <Text style={s.title} numberOfLines={1}>
            {info.title}
          </Text>
        )}
        <ScrollView keyboardShouldPersistTaps="always" style={s.scroll} bounces={false}>
          {info.choices?.map((c) => (
            <Pressable
              key={c.text}
              accessibilityRole="button"
              accessibilityLabel={c.text}
              style={({ pressed }) => [s.choice, pressed && s.on]}
              onPress={() => {
                closeSheet();
                c.onPress();
              }}
            >
              <c.icon size={22} strokeWidth={1.75} color={C.text} />
              <View style={s.flex}>
                <Text style={s.choiceText}>{c.text}</Text>
                {!!c.hint && <Text style={s.hint}>{c.hint}</Text>}
              </View>
            </Pressable>
          ))}
          {ask && (
            <View style={s.ask}>
              <TextInput
                autoFocus
                value={value}
                onChangeText={setValue}
                placeholder={ask.placeholder}
                placeholderTextColor={C.faint}
                onSubmitEditing={done}
                returnKeyType="done"
                style={s.input}
              />
              <Pressable onPress={done} style={[s.askBtn, !value.trim() && s.off]} accessibilityRole="button">
                <Text style={s.askText}>{ask.button}</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  iconBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: '#1f1f1f' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: 'rgba(16,16,16,0.9)', borderWidth: 1, borderColor: '#2a2a2a' },
  pillText: { color: C.text, fontSize: 15, fontWeight: '600' },
  cover: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  shade: { backgroundColor: 'rgba(0,0,0,0.7)' },
  sheet: { maxHeight: '80%', backgroundColor: '#0e0e0e', borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, borderColor: '#2a2a2a', paddingHorizontal: 10, paddingTop: 14 },
  scroll: { flexGrow: 0 },
  title: { color: C.dim, fontSize: 14, fontWeight: '600', paddingHorizontal: 14, paddingBottom: 6 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14 },
  choiceText: { color: C.text, fontSize: 17, fontWeight: '500' },
  hint: { color: C.dim, fontSize: 13, marginTop: 1 },
  ask: { gap: 12, padding: 8 },
  input: { color: C.text, fontSize: 17, backgroundColor: '#1a1a1a', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 13 },
  askBtn: { backgroundColor: '#fff', borderRadius: 12, height: 48, alignItems: 'center', justifyContent: 'center' },
  askText: { color: '#000', fontSize: 16, fontWeight: '700' },
  off: { opacity: 0.35 },
});
