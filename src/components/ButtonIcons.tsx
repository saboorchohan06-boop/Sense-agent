// src/components/ButtonIcons.tsx
// Small shapes shown next to button words: a square for Stop, an X for Cancel.
// The words stay; the shape is an extra clue for people who see colours or text poorly.
// Drawn with plain Views (no icon library, no rebuild). TalkBack skips them.
import React from 'react';
import { View } from 'react-native';

type Props = { color: string; size?: number };

// ■ Stop: a rounded square
export function StopIcon({ color, size = 26 }: Props) {
  const box = (size * 16) / 24;
  return (
    <View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <View style={{ width: box, height: box, borderRadius: size / 8, backgroundColor: color }} />
    </View>
  );
}

// ✕ Cancel: two bars crossed at 45 degrees
export function CloseIcon({ color, size = 28 }: Props) {
  const bar = {
    position: 'absolute' as const,
    width: size * 0.8,
    height: size / 9,
    borderRadius: size / 18,
    backgroundColor: color,
  };
  return (
    <View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <View style={[bar, { transform: [{ rotate: '45deg' }] }]} />
      <View style={[bar, { transform: [{ rotate: '-45deg' }] }]} />
    </View>
  );
}
