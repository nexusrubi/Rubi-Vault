import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';

// Drawn from particles by scripts/make_galaxy.py: the galaxy from a loose cloud to a finished spiral.
const STAGES = [
  require('../assets/galaxy/galaxy0.png'),
  require('../assets/galaxy/galaxy1.png'),
  require('../assets/galaxy/galaxy2.png'),
  require('../assets/galaxy/galaxy3.png'),
  require('../assets/galaxy/galaxy4.png'),
];
const STARS = require('../assets/galaxy/stars.png');

/** How the galaxy's disc leans: turned by TILT radians after its height is squashed. */
export const TILT = (-68 * Math.PI) / 180;
export const SQUASH = 0.5;

type Props = {
  width: number;
  height: number;
  x: number;
  y: number;
  zoom: number;
  radius: number;
  /** Rotation in radians, shared with the notes so both turn together. */
  angle: number;
  /** 0: just forming, 1: finished. */
  formed: number;
};

/** The Milky Way centred on (x, y), in front of a slowly drifting starfield. */
export function Space({ width, height, x, y, zoom, radius, angle, formed }: Props) {
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(drift, { toValue: 1, duration: 300000, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }),
    );
    loop.start();
    return () => loop.stop();
  }, [drift]);
  const D = radius * 2;
  const sky = Math.hypot(width, height); // big enough to cover the corners while it turns
  const at = Math.min(Math.max(formed, 0), 1) * (STAGES.length - 1);
  const stage = Math.floor(at);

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
        <View
          style={{ position: 'absolute', left: -radius, top: -radius, width: D, height: D, transform: [{ rotate: `${TILT}rad` }, { scaleY: SQUASH }] }}
        >
          {/* Fade between the two nearest stages */}
          {[stage, stage + 1].map((i) => {
            const opacity = 1 - Math.abs(at - i);
            return STAGES[i] && opacity > 0 ? (
              <Image
                key={i}
                source={STAGES[i]}
                style={{ position: 'absolute', width: D, height: D, opacity, transform: [{ rotate: `${angle}rad` }] }}
              />
            ) : null;
          })}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({ clip: { overflow: 'hidden' } });
