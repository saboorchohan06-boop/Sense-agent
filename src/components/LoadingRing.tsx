// src/components/LoadingRing.tsx
// The round "Getting ready" indicator (4 Dec 2026), drawn with plain Views (no SVG library, no rebuild).
//
//  - Middle: the mint talk button with the charcoal mic, the same picture as the animated splash icon,
//    so splash -> this screen looks like one continuous movement.
//  - Around it: a ring cut into 3 arcs, one per loading step (listening part, understanding part,
//    warm-up). A finished step is solid mint. The ring fills smoothly when a step finishes
//    (Material 3 "determinate" indicator: we really know which step we are on).
//  - The step that is loading now glows softly (slow fade, 1.6 s; no flashing, WCAG 2.3.1),
//    and the button "breathes" very slightly, so the screen never looks frozen.
//  - Android "Remove animations" ON: nothing moves; the ring jumps to the right step.
//
// How an arc is drawn without SVG: a mint ring is cut in half (overflow hidden) and the half is
// turned (rotate) behind a second half-window. Two such halves cover 0-360 degrees.
// Decoration + one progress value for TalkBack; the words on the screen say the same thing.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { themes, defaultTheme, size, motion } from '../theme/theme';
import MicIcon from './MicIcon';

const c = themes[defaultTheme];
const D = size.talkButton + 52; // 232 dp, the same size as the Listening ring (VoiceRing)
const R = D / 2;
const W = 10; // ring thickness in dp
const BUTTON = size.talkButton - 20; // 160 dp mint button inside the ring
const GAP_DEG = 4; // small cut between the 3 arcs, like the gaps of the old 3-part bar

type Num = Animated.Value | Animated.AnimatedInterpolation<number>;

// A mint arc from 12 o'clock, clockwise, covering `part` of the circle (0..1).
function Arc({ part, color, opacity }: { part: Animated.Value; color: string; opacity?: Num }) {
  const right = part.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['0deg', '180deg', '180deg'] });
  const left = part.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['0deg', '0deg', '180deg'] });
  const show = part.interpolate({ inputRange: [0, 0.002, 1], outputRange: [0, 1, 1] }); // no hairline at 0
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: opacity ?? show }]} pointerEvents="none">
      {/* right half of the screen shows 0..180 degrees: a LEFT half-ring turned by `right` */}
      <View style={[styles.window, { left: R }]}>
        <Animated.View style={[styles.turn, { left: -R, transform: [{ rotate: right }] }]}>
          <View style={styles.half}>
            <View style={[styles.ring, { borderColor: color }]} />
          </View>
        </Animated.View>
      </View>
      {/* left half of the screen shows 180..360 degrees: a RIGHT half-ring turned by `left` */}
      <View style={[styles.window, { left: 0 }]}>
        <Animated.View style={[styles.turn, { left: 0, transform: [{ rotate: left }] }]}>
          <View style={[styles.half, { left: R }]}>
            <View style={[styles.ring, { left: -R, borderColor: color }]} />
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

type Props = {
  done: number; // finished steps (0..steps)
  steps: number; // 3
  still: boolean; // Android "Remove animations" is ON
};

export default function LoadingRing({ done, steps, still }: Props) {
  const filled = useRef(new Animated.Value(0)).current; // 0..1 of the ring that is solid mint
  const glow = useRef(new Animated.Value(0.35)).current; // the step loading now
  const breathe = useRef(new Animated.Value(1)).current; // the mint button
  const oneStep = useRef(new Animated.Value(1 / steps)).current; // size of one arc
  const quiet = useRef(new Animated.Value(0.35)).current; // grey track strength

  // fill the ring smoothly up to the finished steps
  useEffect(() => {
    const to = Math.min(done, steps) / steps;
    if (still) {
      filled.setValue(to);
      return;
    }
    Animated.timing(filled, {
      toValue: to,
      duration: motion.slow + 100, // 600 ms
      easing: Easing.bezier(...motion.easingEmphasized),
      useNativeDriver: true,
    }).start();
  }, [done, steps, still, filled]);

  // the step loading now glows slowly; the button breathes (1.00 -> 1.03)
  useEffect(() => {
    if (still) {
      glow.setValue(0.45);
      breathe.setValue(1);
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(glow, { toValue: 0.75, duration: 800, easing: ease, useNativeDriver: true }),
          Animated.timing(glow, { toValue: 0.3, duration: 800, easing: ease, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.timing(breathe, { toValue: 1.03, duration: 800, easing: ease, useNativeDriver: true }),
          Animated.timing(breathe, { toValue: 1, duration: 800, easing: ease, useNativeDriver: true }),
        ]),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, glow, breathe]);

  const segment = 1 / steps;
  const current = done < steps ? done : -1; // index of the step loading now
  return (
    <View style={styles.box} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {/* track: the steps still to do, as quiet grey arcs */}
      {Array.from({ length: steps }, (_, i) => (
        <View key={`t${i}`} style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${i * segment * 360}deg` }] }]}>
          <Arc part={oneStep} color={c.border} opacity={quiet} />
        </View>
      ))}
      {/* the step loading now: soft mint glow */}
      {current >= 0 ? (
        <View style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${current * segment * 360}deg` }] }]}>
          <Arc part={oneStep} color={c.accent} opacity={glow} />
        </View>
      ) : null}
      {/* finished steps: solid mint, filling smoothly */}
      <Arc part={filled} color={c.accent} />
      {/* the 3 small cuts between the arcs (background colour) */}
      {Array.from({ length: steps }, (_, i) => (
        <View key={`g${i}`} style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${i * segment * 360}deg` }] }]}>
          <View style={styles.cut} />
        </View>
      ))}
      {/* the mint talk button with the mic, as on the splash */}
      <Animated.View style={[styles.button, { transform: [{ scale: breathe }] }]}>
        <MicIcon color={c.onAccent} size={76} />
      </Animated.View>
    </View>
  );
}

const CUT_W = Math.round((GAP_DEG / 360) * Math.PI * D); // ~8 dp at 232 dp
const styles = StyleSheet.create({
  box: { width: D, height: D, alignItems: 'center', justifyContent: 'center' },
  window: { position: 'absolute', top: 0, width: R, height: D, overflow: 'hidden' },
  turn: { position: 'absolute', top: 0, width: D, height: D },
  half: { position: 'absolute', top: 0, left: 0, width: R, height: D, overflow: 'hidden' },
  ring: { position: 'absolute', top: 0, left: 0, width: D, height: D, borderRadius: R, borderWidth: W },
  cut: { position: 'absolute', top: -1, left: R - CUT_W / 2, width: CUT_W, height: W + 2, backgroundColor: c.background },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    backgroundColor: c.accent, // flat: no shadow, no glow, no gradient
    alignItems: 'center',
    justifyContent: 'center',
  },
});
