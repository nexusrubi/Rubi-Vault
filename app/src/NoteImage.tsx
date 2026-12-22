import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as I from './icons';
import { imageRatio, imageUri } from './images';
import { C } from './theme';

/** A picture in a note. Tap it to see it full screen. */
export function NoteImage({ name, onRemove }: { name: string; onRemove?: () => void }) {
  const uri = imageUri(name);
  const [ratio, setRatio] = useState(4 / 3);
  const [open, setOpen] = useState(false);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    let live = true;
    if (uri) imageRatio(uri).then((r) => live && setRatio(r), () => {});
    return () => void (live = false);
  }, [uri]);
  if (!uri)
    return (
      <View style={s.missing}>
        <I.Image size={20} color={C.dim} />
        <Text style={s.missingText}>This picture is not on this phone.</Text>
      </View>
    );
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel="Picture, tap to enlarge">
        <Image source={{ uri }} resizeMode="cover" resizeMethod="resize" style={[s.image, { aspectRatio: Math.max(ratio, 0.7) }]} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setOpen(false)}>
        <View style={s.viewer}>
          <ScrollView
            maximumZoomScale={5}
            centerContent
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={s.center}
          >
            <Image source={{ uri }} resizeMode="contain" style={{ width, height }} />
          </ScrollView>
          <View style={[s.viewerBar, { top: insets.top + 8 }]}>
            <Pressable style={s.round} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close picture">
              <I.X size={22} color={C.text} />
            </Pressable>
            {onRemove && (
              <Pressable
                style={[s.round, s.wide]}
                accessibilityRole="button"
                onPress={() => {
                  setOpen(false);
                  onRemove();
                }}
              >
                <Text style={s.remove}>Remove from note</Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

export function Thumb({ name, size }: { name: string; size: number }) {
  const uri = imageUri(name);
  return uri ? <Image source={{ uri }} resizeMethod="resize" style={{ width: size, height: size, borderRadius: 10, backgroundColor: C.cardHi }} /> : null;
}

const s = StyleSheet.create({
  image: { width: '100%', borderRadius: 14, marginVertical: 8, backgroundColor: C.cardHi },
  missing: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 16, marginVertical: 8 },
  missingText: { color: C.dim, fontSize: 14, flex: 1 },
  viewer: { flex: 1, backgroundColor: '#000' },
  center: { flexGrow: 1, justifyContent: 'center' },
  viewerBar: { position: 'absolute', left: 14, right: 14, flexDirection: 'row', justifyContent: 'space-between' },
  round: { height: 44, minWidth: 44, borderRadius: 22, backgroundColor: 'rgba(24,24,24,0.9)', alignItems: 'center', justifyContent: 'center' },
  wide: { paddingHorizontal: 18 },
  remove: { color: C.text, fontSize: 15, fontWeight: '600' },
});
