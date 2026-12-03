// src/screens/ReadyScreen.tsx
// The first screen after Android's splash (Design_Rules §13): calm, says "Getting ready…" while the
// speech model and the planning model (+ the SenseAgent add-on) load ONCE (src/ai/brain.ts).
// 4 Dec 2026 (zip D): a ROUND loader (components/LoadingRing): the mint talk button with the mic, as on
// the animated splash, inside a ring of 3 arcs (one per step). Finished steps fill mint smoothly, the
// step loading now glows softly; everything is still when "Remove animations" is on. The step in
// words, spoken once ("SenseAgent is getting ready…"), and an honest note when a step takes long
// (the understanding part is about 1.1 GB). At the end the ring closes, then Home opens.
// When everything is ready it moves to Home by itself. If loading fails, it says what failed and
// offers Try again.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { themes, defaultTheme, size, font } from '../theme/theme';
import PillButton from '../components/PillButton';
import LoadingRing from '../components/LoadingRing';
import { loadBrain, type LoadStep } from '../ai/brain';
import { prepareVoice, say } from '../device/device';
import useReduceMotion from '../hooks/useReduceMotion';

type Props = NativeStackScreenProps<RootStackParamList, 'Ready'>;

const c = themes[defaultTheme];

const STEPS: LoadStep[] = ['speech', 'planner', 'warmup'];
const STEP_TEXT: Record<LoadStep, string> = {
  speech: 'Loading the listening part',
  planner: 'Loading the understanding part',
  warmup: 'Almost ready',
};
const SLOW_MS = 20000; // after 20 s on one step, say why it takes long

export default function ReadyScreen({ navigation }: Props) {
  const [step, setStep] = useState<LoadStep>('speech');
  const [ready, setReady] = useState(false); // all 3 steps done: the ring closes
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState('');
  const [devText, setDevText] = useState('');
  const still = useReduceMotion(); // Android "Remove animations": the ring stays still
  const alive = useRef(true);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const nextStep = (s: LoadStep) => {
    if (!alive.current) return;
    setStep(s);
    setSlow(false);
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => alive.current && setSlow(true), SLOW_MS);
  };

  const start = () => {
    setFailed('');
    setDevText('');
    setReady(false);
    prepareVoice(); // start the phone's voice now, so the first spoken sentence is quick
    nextStep('speech');
    loadBrain(nextStep).then(
      (t) => {
        clearTimeout(slowTimer.current);
        if (!alive.current) return;
        if (__DEV__) console.log(`SenseAgent ready: speech ${t.speechMs} ms, planner ${t.plannerMs} ms, warm-up ${t.warmupMs} ms`);
        setReady(true); // the ring closes (600 ms), then Home
        setTimeout(() => alive.current && navigation.replace('Home'), still ? 0 : 700); // replace = Back will not return here
      },
      (e: unknown) => {
        clearTimeout(slowTimer.current);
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
    say('SenseAgent is getting ready. Please wait a moment.').then((spoken) => {
      if (!spoken) AccessibilityInfo.announceForAccessibility('SenseAgent. Getting ready.');
    });
    start();
    return () => {
      alive.current = false; // loading continues in the background; brain.ts keeps the models
      clearTimeout(slowTimer.current);
    };
  }, []);

  useEffect(() => {
    if (failed) say(`SenseAgent could not start. The ${failed} part did not load. Tap Try again.`);
  }, [failed]);

  const done = ready ? STEPS.length : STEPS.indexOf(step); // steps before this one are finished
  const shown = Math.min(done + 1, STEPS.length);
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
              <View
                style={styles.ring}
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={ready ? 'Ready' : `Step ${shown} of 3: ${STEP_TEXT[step]}`}
                accessibilityValue={{ min: 0, max: 3, now: done }}
              >
                <LoadingRing done={done} steps={STEPS.length} still={still} />
              </View>
              <Text style={styles.title}>{ready ? 'Ready' : 'Getting ready…'}</Text>
              <Text style={styles.step}>
                {ready ? 'Opening SenseAgent' : `${STEP_TEXT[step]} (${shown} of 3)…`}
              </Text>
              <Text style={styles.sub}>
                {slow
                  ? 'This part is large, so it can take up to a minute. Please keep the app open.'
                  : 'This happens once, when the app opens.'}
              </Text>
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
  top: { gap: 20 },
  brand: { fontFamily: font.bold, fontSize: font.title, color: c.text }, // mint is kept for progress, "listening" and "Yes"
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  ring: { alignSelf: 'center', marginVertical: 16 },
  step: { fontFamily: font.bold, fontSize: font.body, color: c.text },
  sub: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  dev: { fontFamily: font.regular, fontSize: font.minimum, color: c.textSecondary },
  bottom: { gap: size.gap },
});
