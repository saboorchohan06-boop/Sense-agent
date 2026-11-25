// src/screens/ReadyScreen.tsx
// The first screen (Design_Rules §13, "splash"): calm and still, says "Getting ready…"
// while the speech model and the planning model load ONCE (src/ai/brain.ts).
// When both are ready it moves to Home by itself. If loading fails, it says what failed and offers Try again.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { themes, defaultTheme, size, font } from '../theme/theme';
import PillButton from '../components/PillButton';
import { loadBrain, type LoadStep } from '../ai/brain';
import { prepareVoice } from '../device/device';

type Props = NativeStackScreenProps<RootStackParamList, 'Ready'>;

const c = themes[defaultTheme];

const STEP_TEXT: Record<LoadStep, string> = {
  speech: 'Loading the listening part (1 of 3)…',
  planner: 'Loading the understanding part (2 of 3)…',
  warmup: 'Almost ready (3 of 3)…',
};

export default function ReadyScreen({ navigation }: Props) {
  const [stepText, setStepText] = useState(STEP_TEXT.speech);
  const [failed, setFailed] = useState('');
  const [devText, setDevText] = useState('');
  const alive = useRef(true);

  const start = () => {
    setFailed('');
    setDevText('');
    prepareVoice(); // Step 10: start the phone's voice now, so the first spoken sentence is quick
    loadBrain((s) => alive.current && setStepText(STEP_TEXT[s])).then(
      (t) => {
        if (!alive.current) return;
        if (__DEV__) console.log(`SenseAgent ready: speech ${t.speechMs} ms, planner ${t.plannerMs} ms, warm-up ${t.warmupMs} ms`);
        navigation.replace('Home'); // replace = Back will not return to this screen
      },
      (e: unknown) => {
        if (!alive.current) return;
        const msg = e instanceof Error ? e.message : String(e);
        console.warn('SenseAgent could not start:', msg);
        setFailed(msg.startsWith('Speech') ? 'listening' : msg.startsWith('Planning') ? 'understanding' : 'starting');
        setDevText(msg);
      },
    );
  };

  useEffect(() => {
    alive.current = true;
    AccessibilityInfo.announceForAccessibility('SenseAgent. Getting ready.');
    start();
    return () => {
      alive.current = false; // loading continues in the background; brain.ts keeps the models
    };
  }, []);

  useEffect(() => {
    if (failed) AccessibilityInfo.announceForAccessibility(`SenseAgent could not start. The ${failed} part did not load.`);
  }, [failed]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.top}>
          <Text style={styles.brand} accessibilityRole="header">
            SenseAgent
          </Text>
          {failed ? (
            <>
              <Text style={styles.title}>SenseAgent could not start</Text>
              <Text style={styles.sub}>The {failed} part did not load. Nothing else was changed.</Text>
              {__DEV__ && devText ? <Text style={styles.dev}>{devText}</Text> : null}
            </>
          ) : (
            <>
              <Text style={styles.title}>Getting ready…</Text>
              <Text style={styles.sub}>{stepText}</Text>
              <Text style={styles.sub}>This happens once, when the app opens.</Text>
            </>
          )}
        </View>
        {failed ? (
          <View style={styles.bottom}>
            <PillButton label="Try again" onPress={start} />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background },
  page: { flexGrow: 1, justifyContent: 'space-between', padding: size.screenPadding, paddingTop: 64, gap: 32 },
  top: { gap: 16 },
  brand: { fontFamily: font.bold, fontSize: font.title, color: c.text }, // mint is kept for "listening" and "Yes" (Design A)
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  sub: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  dev: { fontFamily: font.regular, fontSize: font.minimum, color: c.textSecondary },
  bottom: { gap: size.gap },
});
