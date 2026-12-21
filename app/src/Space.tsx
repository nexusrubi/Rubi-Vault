import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';

// Layers rendered from ~600,000 particles by scripts/make_galaxy.py.
const MILKY_WAY = require('../assets/galaxy/milkyway.png');
const DISK = require('../assets/galaxy/disk.png');
const BEAM = require('../assets/galaxy/beam.png');
const LENS = require('../assets/galaxy/lens.png');
const STARS = require('../assets/galaxy/stars.png');

const SPAN = 6; // the black hole pictures reach 6 shadow radii from the centre
const DISK_TILT = 0.23;
const native = Platform.OS !== 'web';

/** Endless counter-clockwise turn, run by the GPU rather than React. */
function useSpin(seconds: number) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(v, { toValue: 1, duration: seconds * 1000, easing: Easing.linear, useNativeDriver: native }),
    );
    loop.start();
    return () => loop.stop();
  }, [v, seconds]);
  return v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-360deg'] });
}

type Props = { width: number; height: number; x: number; y: number; zoom: number; radius: number; shadow: number };

/** Milky Way with a black hole at (x, y). `radius` is the galaxy's, `shadow` the black hole's, at zoom 1. */
export const Space = memo(function Space({ width, height, x, y, zoom, radius, shadow }: Props) {
  const slow = useSpin(260);
  const fast = useSpin(26);
  const D = radius * 2;
  const H = shadow * SPAN * 2;
  const centred = (size: number) => ({ position: 'absolute' as const, width: size, height: size, left: -size / 2, top: -size / 2 });

  // The disk is drawn twice, each clipped to one half, so its near side passes in front of the hole.
  const half = (front: boolean) => (
    <View style={{ position: 'absolute', left: -H / 2, top: front ? 0 : -H / 2, width: H, height: H / 2, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', top: front ? -H / 2 : 0, width: H, height: H, transform: [{ scaleY: DISK_TILT }] }}>
        <Animated.Image source={DISK} style={{ position: 'absolute', width: H, height: H, transform: [{ rotate: fast }] }} />
        <Image source={BEAM} style={{ position: 'absolute', width: H, height: H }} />
      </View>
    </View>
  );

  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} pointerEvents="none">
      <Image source={STARS} resizeMode="cover" style={{ position: 'absolute', width, height }} />
      <View style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, transform: [{ scale: zoom }] }}>
        <View style={[centred(D), { transform: [{ rotate: '-24deg' }, { scaleY: 0.56 }] }]}>
          <Animated.Image source={MILKY_WAY} style={{ width: D, height: D, transform: [{ rotate: slow }] }} />
        </View>
        <View style={{ position: 'absolute', width: 0, height: 0, transform: [{ rotate: '-12deg' }] }}>
          {half(false)}
          <View style={[centred(shadow * 2.1), { borderRadius: shadow * 1.05, backgroundColor: '#000' }]} />
          <Image source={LENS} style={centred(H)} />
          {half(true)}
        </View>
      </View>
    </View>
  );
});

const s = StyleSheet.create({ clip: { overflow: 'hidden' } });
