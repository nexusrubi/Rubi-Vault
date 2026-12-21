import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';

// Layers rendered from particles by scripts/make_galaxy.py.
const MILKY_WAY = require('../assets/galaxy/milkyway.png');
const STARS = require('../assets/galaxy/stars.png');

/** 0 to 1 forever, run by the GPU rather than React. `swing` goes back and forth instead of jumping to 0. */
function useLoop(seconds: number, swing = false) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const to = (toValue: number) =>
      Animated.timing(v, {
        toValue,
        duration: seconds * 1000,
        easing: swing ? Easing.inOut(Easing.sin) : Easing.linear,
        useNativeDriver: Platform.OS !== 'web',
      });
    const loop = Animated.loop(swing ? Animated.sequence([to(1), to(0)]) : to(1));
    loop.start();
    return () => loop.stop();
  }, [v, seconds, swing]);
  return v;
}

type Props = { width: number; height: number; x: number; y: number; zoom: number; radius: number };

/** A turning Milky Way centred on (x, y), in front of a slowly drifting starfield. */
export const Space = memo(function Space({ width, height, x, y, zoom, radius }: Props) {
  const turn = useLoop(60);
  const drift = useLoop(300);
  const breathe = useLoop(9, true);
  const D = radius * 2;
  const sky = Math.hypot(width, height); // big enough to cover the corners while it turns

  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} pointerEvents="none">
      <Animated.Image
        source={STARS}
        resizeMode="cover"
        style={{
          position: 'absolute',
          left: (width - sky) / 2,
          top: (height - sky) / 2,
          width: sky,
          height: sky,
          transform: [{ rotate: drift.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
        }}
      />
      <View style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, transform: [{ scale: zoom }] }}>
        <View style={{ position: 'absolute', left: -radius, top: -radius, width: D, height: D, transform: [{ rotate: '-52deg' }, { scaleY: 0.62 }] }}>
          <Animated.Image
            source={MILKY_WAY}
            style={{
              width: D,
              height: D,
              transform: [
                { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-360deg'] }) },
                { scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }) },
              ],
            }}
          />
        </View>
      </View>
    </View>
  );
});

const s = StyleSheet.create({ clip: { overflow: 'hidden' } });
