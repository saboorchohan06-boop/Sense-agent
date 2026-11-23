// src/screens/HomeScreen.tsx
// Home in Design A: one giant talk button, an example of what to say, Settings.
// Every colour, size and font comes from src/theme/theme.ts (the rule book).
import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { themes, defaultTheme, size, font } from '../theme/theme';
import MicIcon from '../components/MicIcon';
import PillButton from '../components/PillButton';
import { DEV_TOOLS } from '../config/devTools';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

const c = themes[defaultTheme]; // colours of the current theme (dark for now)

export default function HomeScreen({ navigation }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.page}>
        {/* 1. Title */}
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            SenseAgent
          </Text>
          <Text style={styles.subtitle}>Your voice helper</Text>
        </View>

        {/* 2. The giant talk button, plus an example of what to say */}
        <View style={styles.middle}>
          <Pressable
            onPress={() => navigation.navigate('Speak')}
            accessibilityRole="button"
            accessibilityLabel="Tap and speak"
            accessibilityHint="Starts listening to your voice"
            style={({ pressed }: { pressed: boolean }) => [styles.talkButton, pressed && styles.pressed]}
          >
            <View style={styles.talkCircle}>
              <MicIcon color={c.onAccent} size={76} />
            </View>
            <Text style={styles.talkLabel}>Tap and speak</Text>
          </Pressable>
          <Text style={styles.hint}>Try saying:{'\n'}“Call my son”</Text>
        </View>

        {/* 3. Bottom buttons. Developer buttons only when the switch in src/config/devTools.ts is on. */}
        <View style={styles.bottom}>
          {DEV_TOOLS && (
            <>
              <PillButton
                label="LLM Test (dev)"
                variant="outline"
                height="small"
                onPress={() => navigation.navigate('LlmTest')}
              />
              <PillButton
                label="Benchmark (dev)"
                variant="outline"
                height="small"
                onPress={() => navigation.navigate('Harness')}
              />
              <PillButton
                label="Speech Test (dev)"
                variant="outline"
                height="small"
                onPress={() => navigation.navigate('SpeechBench')}
              />
            </>
          )}
          <PillButton
            label="Settings"
            variant="outline"
            height="small"
            onPress={() => navigation.navigate('Settings')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background },
  // flexGrow + space-between: title at the top, buttons at the bottom;
  // ScrollView: if the user picks huge text, the page scrolls instead of cutting off
  page: {
    flexGrow: 1,
    justifyContent: 'space-between',
    padding: size.screenPadding,
    paddingTop: 40,
    gap: 32,
  },
  header: { gap: 8 },
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  subtitle: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  middle: { alignItems: 'center', gap: 28 },
  talkButton: { alignItems: 'center', gap: 20 },
  talkCircle: {
    width: size.talkButton,
    height: size.talkButton,
    borderRadius: size.talkButton / 2, // half the width = a perfect circle
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  talkLabel: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  hint: {
    fontFamily: font.regular,
    fontSize: font.body,
    color: c.textSecondary,
    textAlign: 'center',
  },
  bottom: { gap: size.gap },
  pressed: { opacity: 0.85 },
});
