// src/components/ThinkingDots.tsx
// Three mint dots that light up in turn (one cycle = 1.2 s): "I'm working".
// Decoration only: TalkBack skips it, because the title already says "Working on it…".
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View, StyleSheet } from 'react-native';
import { themes, defaultTheme, motion } from '../theme/theme';

const c = themes[defaultTheme];
const DIM = 0.25; // opacity of a dot that is "off"

type Props = {
  still: boolean; // true when Android's "Remove animations" is ON
};

export default function ThinkingDots({ still }: Props) {
  // One Animated.Value per dot. useRef keeps the same three values for the whole screen life.
  const dots = useRef([new Animated.Value(DIM), new Animated.Value(DIM), new Animated.Value(DIM)]).current;

  useEffect(() => {
    if (still) {
      dots.forEach((dot) => dot.setValue(1)); // all on, nothing moves
      return;
    }
    const easing = Easing.bezier(...motion.easingStandard);
    const animations = dots.map((dot, i) =>
      Animated.sequence([
        Animated.delay(i * 200), // dot 2 starts 0.2 s after dot 1, dot 3 after 0.4 s
        Animated.loop(
          Animated.sequence([
            Animated.timing(dot, { toValue: 1, duration: motion.loop * 0.4, easing, useNativeDriver: true }),
            Animated.timing(dot, { toValue: DIM, duration: motion.loop * 0.6, easing, useNativeDriver: true }),
          ]),
        ),
      ]),
    );
    animations.forEach((a) => a.start());
    return () => animations.forEach((a) => a.stop()); // stop when the screen changes
  }, [still, dots]);

  return (
    <View style={styles.row} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {dots.map((dot, i) => (
        <Animated.View key={i} style={[styles.dot, { opacity: dot }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 20 },
  dot: { width: 28, height: 28, borderRadius: 14, backgroundColor: c.accent },
});
