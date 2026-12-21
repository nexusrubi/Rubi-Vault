import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';

// Layers rendered from particles by scripts/make_galaxy.py.
const MILKY_WAY = require('../assets/galaxy/milkyway.png');
const STARS = require('../assets/galaxy/stars.png');

type Props = { width: number; height: number; x: number; y: number; zoom: number; radius: number; galaxy: boolean };

/** Starfield, with a slowly turning Milky Way centred on (x, y) if `galaxy` is set. */
export const Space = memo(function Space({ width, height, x, y, zoom, radius, galaxy }: Props) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!galaxy) return;
    // Runs on the GPU rather than through React.
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 260000, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn, galaxy]);
  const D = radius * 2;

  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} pointerEvents="none">
      <Image source={STARS} resizeMode="cover" style={{ position: 'absolute', width, height }} />
      {galaxy && (
        <View style={{ position: 'absolute', left: x, top: y, width: 0, height: 0, transform: [{ scale: zoom }] }}>
          <View style={{ position: 'absolute', left: -radius, top: -radius, width: D, height: D, transform: [{ rotate: '-52deg' }, { scaleY: 0.62 }] }}>
            <Animated.Image
              source={MILKY_WAY}
              style={{
                width: D,
                height: D,
                transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-360deg'] }) }],
              }}
            />
          </View>
        </View>
      )}
    </View>
  );
});

const s = StyleSheet.create({ clip: { overflow: 'hidden' } });
