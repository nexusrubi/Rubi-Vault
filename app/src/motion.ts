import { requireOptionalNativeModule } from 'expo';
import { useEffect } from 'react';
import { Animated, AppState, Platform } from 'react-native';

export const NATIVE = Platform.OS !== 'web';

/** How far a Clock's value moves in a millisecond. */
export const PER_MS = 100;
const SLOWING = 1e-9; // as good as none

/**
 * A steady clock that runs on the phone's UI thread, so nothing in JavaScript runs per frame.
 * It is a "decay" that never slows down: unlike Animated.timing, which moves in 60 steps a second
 * on Android, a decay is worked out from the time and moves on every frame of a 90 or 120 Hz screen.
 */
export class Clock {
  readonly value = new Animated.Value(0);
  private from = 0;
  private since: number | null = null;

  /** The value at this moment, worked out without asking the UI thread. */
  now() {
    return this.since === null ? this.from : this.from + (PER_MS / SLOWING) * -Math.expm1(-SLOWING * (Date.now() - this.since));
  }
  start() {
    if (this.since !== null) return;
    this.since = Date.now();
    Animated.decay(this.value, {
      velocity: PER_MS,
      deceleration: 1 - SLOWING,
      useNativeDriver: NATIVE,
      isInteraction: false,
    }).start();
  }
  stop() {
    this.from = this.now();
    this.since = null;
    this.value.stopAnimation((v) => {
      if (this.since === null) this.from = v;
    });
  }
  /** Takes the time from the UI thread again. */
  resync() {
    if (this.since === null) return;
    this.from = this.now();
    this.since = null;
    this.value.stopAnimation((v) => {
      this.from = v;
      this.start();
    });
  }
  /** Goes from 0 to `ms * PER_MS` and around again, every `ms`. */
  every(ms: number) {
    return Animated.modulo(this.value, ms * PER_MS);
  }
}

const maxFps = NATIVE ? requireOptionalNativeModule<{ setActive(on: boolean): void }>('MaxFps') : null;

/** Runs the screen at its top refresh rate (120 on ProMotion iPhones) while the component is on screen. */
export function useMaxFps() {
  useEffect(() => {
    const set = (on: boolean) => {
      try {
        maxFps?.setActive(on);
      } catch {}
    };
    set(true);
    const sub = AppState.addEventListener('change', (st) => set(st === 'active'));
    return () => {
      sub.remove();
      set(false);
    };
  }, []);
}
