import React, { memo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Clock, PER_MS } from './motion';

// Drawn from particles by scripts/make_galaxy.py: the galaxy from a loose cloud to a finished spiral.
const STAGES = [
  require('../assets/galaxy/galaxy0.png'),
  require('../assets/galaxy/galaxy1.png'),
  require('../assets/galaxy/galaxy2.png'),
  require('../assets/galaxy/galaxy3.png'),
  require('../assets/galaxy/galaxy4.png'),
];
const STARS = require('../assets/galaxy/stars.png');
const DRIFT = 300000; // ms for the stars behind the galaxy to go around once

/** How the galaxy's disc leans: turned by TILT radians after its height is squashed. */
export const TILT = (-68 * Math.PI) / 180;
export const SQUASH = 0.5;

/** A slowly drifting starfield that fills the screen. */
export const Sky = memo(function Sky({ width, height, clock }: { width: number; height: number; clock: Clock }) {
  const size = Math.hypot(width, height); // big enough to cover the corners while it turns
  const rotate = clock.every(DRIFT).interpolate({ inputRange: [0, DRIFT * PER_MS], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.Image
      source={STARS}
      resizeMode="cover"
      style={{ position: 'absolute', left: (width - size) / 2, top: (height - size) / 2, width: size, height: size, transform: [{ rotate }] }}
    />
  );
});

type Rotation = Animated.AnimatedInterpolation<string>;

/** The galaxy's tilted, turning disc, centred on its parent's top left corner. Children are drawn on the disc. */
export function Disc({ radius, rotate, children }: { radius: number; rotate: Rotation; children: React.ReactNode }) {
  const size = radius * 2;
  return (
    <View
      style={{
        position: 'absolute',
        left: -radius,
        top: -radius,
        width: size,
        height: size,
        transform: [{ rotate: `${TILT}rad` }, { scaleY: SQUASH }],
      }}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>{children}</Animated.View>
    </View>
  );
}

/** The Milky Way. `formed`: 0 is just forming, 1 is finished. */
export const MilkyWay = memo(function MilkyWay({ radius, rotate, formed }: { radius: number; rotate: Rotation; formed: number }) {
  const at = Math.min(Math.max(formed, 0), 1) * (STAGES.length - 1);
  const stage = Math.floor(at);
  return (
    <Disc radius={radius} rotate={rotate}>
      {/* Fade between the two nearest stages */}
      {[stage, stage + 1].map((i) => {
        const opacity = 1 - Math.abs(at - i);
        return STAGES[i] && opacity > 0 ? (
          <Animated.Image key={i} source={STAGES[i]} style={{ position: 'absolute', width: radius * 2, height: radius * 2, opacity }} />
        ) : null;
      })}
    </Disc>
  );
});
