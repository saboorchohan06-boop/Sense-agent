// src/components/MicIcon.tsx
// A microphone drawn with plain Views, so we need no icon library (no rebuild).
// Decoration only: TalkBack skips it; the button around it carries the words.
import React from 'react';
import { View } from 'react-native';

type Props = {
  color: string; // colour of the lines
  size?: number; // icon width and height in dp (default 72)
};

export default function MicIcon({ color, size = 72 }: Props) {
  const u = size / 24; // 1 unit = 1/24 of the icon (same grid as the design drawing)
  return (
    <View
      style={{ width: size, height: size }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {/* head of the mic: a rounded capsule */}
      <View
        style={{
          position: 'absolute',
          left: 8 * u,
          top: 1 * u,
          width: 8 * u,
          height: 14 * u,
          borderRadius: 4 * u,
          borderWidth: 2 * u,
          borderColor: color,
        }}
      />
      {/* U-shaped holder under the head */}
      <View
        style={{
          position: 'absolute',
          left: 4 * u,
          top: 11 * u,
          width: 16 * u,
          height: 8 * u,
          borderWidth: 2 * u,
          borderTopWidth: 0,
          borderColor: color,
          borderBottomLeftRadius: 8 * u,
          borderBottomRightRadius: 8 * u,
        }}
      />
      {/* stem */}
      <View
        style={{
          position: 'absolute',
          left: 11 * u,
          top: 18 * u,
          width: 2 * u,
          height: 4 * u,
          backgroundColor: color,
        }}
      />
      {/* base */}
      <View
        style={{
          position: 'absolute',
          left: 7 * u,
          top: 21 * u,
          width: 10 * u,
          height: 2 * u,
          borderRadius: 1 * u,
          backgroundColor: color,
        }}
      />
    </View>
  );
}