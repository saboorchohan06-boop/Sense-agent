// src/components/VoiceRing.tsx
// The Listening picture: a mic inside a circle inside a thin grey ring.
// The circle grows and shrinks with the user's voice (scale 1.0 to 1.18),
// so the user can SEE that their voice is reaching the phone.
// Mint = "SenseAgent is listening". Grey = "not listening yet".
import React from 'react';
import { Animated, View, StyleSheet } from 'react-native';
import { themes, defaultTheme, size } from '../theme/theme';
import MicIcon from './MicIcon';

const c = themes[defaultTheme];
const RING = size.talkButton + 52; // 232 dp: room for the circle to grow 18%

type Props = {
  listening: boolean; // true = mic is open (mint), false = getting ready (grey)
  scale: Animated.Value; // set by the screen from the voice loudness
};

export default function VoiceRing({ listening, scale }: Props) {
  const lineColor = listening ? c.accent : c.border;
  return (
    <View
      style={styles.ring}
      accessible
      accessibilityRole="image"
      accessibilityLabel={listening ? 'Microphone is on' : 'Microphone is getting ready'}
    >
      <Animated.View style={[styles.circle, { borderColor: lineColor, transform: [{ scale }] }]}>
        <MicIcon color={lineColor} size={76} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: size.borderWidth,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    width: size.talkButton,
    height: size.talkButton,
    borderRadius: size.talkButton / 2,
    borderWidth: 6,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
