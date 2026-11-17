// src/components/PillButton.tsx
// ONE pill-shaped button for the whole app (Design A). Every screen uses it,
// so all buttons look and behave the same: the consistency rule.
import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import { themes, defaultTheme, size, font } from '../theme/theme';

const c = themes[defaultTheme]; // colours of the current theme (dark for now)

type Props = {
  label: string; // the words on the button (TalkBack reads the same words)
  onPress: () => void; // what happens when it is tapped
  variant?: 'primary' | 'outline' | 'danger'; // mint / grey outline / red
  height?: 'main' | 'small'; // 80 dp (Yes, No, Stop) or 64 dp (Settings, Back)
  hint?: string; // optional extra sentence for TalkBack
};

export default function PillButton({
  label,
  onPress,
  variant = 'primary',
  height = 'main',
  hint,
}: Props) {
  const h = height === 'main' ? size.mainButton : size.smallButton;
  const box =
    variant === 'primary' ? styles.primary : variant === 'danger' ? styles.danger : styles.outline;
  const textColor =
    variant === 'primary' ? c.onAccent : variant === 'danger' ? c.onDanger : c.text;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed }: { pressed: boolean }) => [
        styles.base,
        { minHeight: h, borderRadius: h / 2 },
        box,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.label, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // minHeight (not height) so the button grows if the user picks huge text
  base: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  primary: { backgroundColor: c.accent },
  danger: { backgroundColor: c.danger },
  outline: {
    backgroundColor: 'transparent',
    borderWidth: size.borderWidth,
    borderColor: c.border,
  },
  label: { fontFamily: font.bold, fontSize: font.button, textAlign: 'center' },
  pressed: { opacity: 0.85 }, // instant "I was pressed" feedback
});