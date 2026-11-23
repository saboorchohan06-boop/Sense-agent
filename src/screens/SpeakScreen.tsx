// src/screens/SpeakScreen.tsx
// The Speak screen in Design A. ONE screen that moves through "phases" (states):
//   starting → listening → working → heard
//   and, when something is missing: micNeeded, nothingHeard, problem
// The speech model (Parakeet or Whisper) is chosen in src/audio/speechEngine.ts.
// This screen adds: the look, the voice ring, stopping by itself when the user
// goes quiet, and TalkBack announcements.
import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Linking,
  PermissionsAndroid,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { loadSpeechEngine, pickAppEngine, type SpeechEngine, type SpeechJob } from '../audio/speechEngine';
import { setSoundListener, startRecording, stopRecorder, waitForRecorder } from '../audio/recorder';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { themes, defaultTheme, size, font, motion } from '../theme/theme';
import { VoiceTracker, cleanTranscript, levelDbFromBase64, listenRules } from '../audio/listening';
import useReduceMotion from '../hooks/useReduceMotion';
import PillButton from '../components/PillButton';
import MicIcon from '../components/MicIcon';
import VoiceRing from '../components/VoiceRing';
import ThinkingDots from '../components/ThinkingDots';
import { StopIcon, CloseIcon } from '../components/ButtonIcons';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

type Phase = 'starting' | 'micNeeded' | 'listening' | 'working' | 'heard' | 'nothingHeard' | 'problem';
type Problem = 'mic' | 'speech' | 'slow';
type StopWhy = 'button' | 'quiet' | 'limit' | 'nothing'; // why the mic closed (shown in debug builds)

const c = themes[defaultTheme];

const TALKBACK_SETTLE_MS = 1800; // TalkBack users: wait until TalkBack stops talking, then open the mic
const STILL_WORKING_MS = 10000; // after 10 s of work, say "Still working…"
const GIVE_UP_MS = 30000; // after 30 s, stop and say so
const RING_GROW = 0.18; // the voice ring grows at most 18%

const STOP_TEXT: Record<StopWhy, string> = {
  button: 'Stop button',
  quiet: `${listenRules.silenceStopMs / 1000} s of quiet`,
  limit: `${listenRules.maxMs / 1000} s limit`,
  nothing: 'no speech',
};

const PROBLEM_TEXT: Record<Problem, string> = {
  mic: 'The microphone did not work. Nothing was done.',
  speech: 'I could not turn your voice into words. Nothing was done.',
  slow: 'This took too long, so I stopped. Nothing was done.',
};

// The microphone recorder lives in src/audio/recorder.ts (shared with the Speech Test screen).

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Native errors can arrive as Error objects or plain objects.
// String(e) on a plain object gives "[object Object]", so pull out the real message.
const errorText = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    return String((e as { message: unknown }).message);
  }
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
};

export default function SpeakScreen({ navigation }: Props) {
  // ----- What the screen shows (state: changing it redraws the screen) -----
  const [phase, setPhase] = useState<Phase>('starting');
  const [micBlocked, setMicBlocked] = useState(false); // user chose "Don't allow" + "Don't ask again"
  const [nudge, setNudge] = useState(false); // 5 s and no speech yet
  const [stillWorking, setStillWorking] = useState(false); // 10 s of work
  const [heardText, setHeardText] = useState('');
  const [problem, setProblem] = useState<Problem>('mic');
  const [devText, setDevText] = useState(''); // numbers for us, shown in debug builds only

  const reduceMotion = useReduceMotion();
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  // ----- Animation values (they change without redrawing the screen) -----
  const ringScale = useRef(new Animated.Value(1)).current;
  const fade = useRef(new Animated.Value(1)).current;

  // ----- Memory that is NOT shown (ref: changing it does not redraw) -----
  const runRef = useRef(0); // ticket number: only the newest run may change the screen
  const recordingRef = useRef(false);
  const trackerRef = useRef<VoiceTracker | null>(null);
  const modelRef = useRef<Promise<SpeechEngine> | null>(null);
  const taskRef = useRef<SpeechJob | null>(null);
  const micOpenedAtRef = useRef(0); // when the mic opened, to measure how long the user spoke
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const modelMsRef = useRef<number | null>(null);
  const devShownAtRef = useRef(0);

  const isCurrent = (run: number) => run === runRef.current;
  const later = (ms: number, job: () => void) => {
    timersRef.current.push(setTimeout(job, ms));
  };
  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  const showProblem = (kind: Problem, e?: unknown) => {
    if (e) console.warn('SenseAgent problem:', kind, e);
    clearTimers();
    setProblem(kind);
    setDevText(e ? errorText(e) : '');
    setPhase('problem');
  };

  // ----- 1. Open the mic -----
  const beginListening = async () => {
    const run = ++runRef.current; // take a new ticket; older runs stop changing the screen
    clearTimers();
    setPhase('starting');
    setNudge(false);
    setStillWorking(false);
    setHeardText('');
    setDevText('');
    ringScale.setValue(1);
    try {
      await waitForRecorder(); // never start while the last recording is still closing
      // Rule: SenseAgent never talks while the mic is open (it would hear itself).
      // So TalkBack says "Listening" FIRST, and the mic opens after it.
      if (await AccessibilityInfo.isScreenReaderEnabled()) {
        AccessibilityInfo.announceForAccessibility('Listening. Speak now.');
        await wait(TALKBACK_SETTLE_MS);
      }
      if (!isCurrent(run)) return; // the user left or pressed something meanwhile
      trackerRef.current = new VoiceTracker(Date.now());
      startRecording();
      recordingRef.current = true;
      micOpenedAtRef.current = Date.now();
      setPhase('listening');
      // Safety net: if sound pieces stop arriving, still stop at the time limit
      later(listenRules.maxMs + 2000, () => finishListening(run, 'limit'));
    } catch (e) {
      if (isCurrent(run)) showProblem('mic', e);
    }
  };

  // ----- 2. Every small piece of sound (about 10 to 25 per second) -----
  const onSoundPiece = (piece: string) => {
    const tracker = trackerRef.current;
    if (!recordingRef.current || !tracker) return;
    const db = levelDbFromBase64(piece);
    const now = Date.now();
    const { level, event } = tracker.feed(db, now);

    if (!reduceMotionRef.current) {
      Animated.timing(ringScale, {
        toValue: 1 + RING_GROW * level,
        duration: 100, // smooths the ring so it doesn't jitter
        useNativeDriver: true,
      }).start();
    }
    if (__DEV__ && now - devShownAtRef.current > 250) {
      devShownAtRef.current = now; // at most 4 updates per second
      setDevText(
        `Sound ${Math.round(db)} dB · speech above ${Math.round(tracker.speechBarDb)} dB · ` +
          (tracker.speechStarted ? 'speech heard' : 'no speech yet'),
      );
    }

    if (event === 'nudge') setNudge(true);
    else if (event === 'finished') finishListening(runRef.current, 'quiet');
    else if (event === 'timeLimit') finishListening(runRef.current, 'limit');
    else if (event === 'nothingHeard') finishListening(runRef.current, 'nothing');
  };

  // ----- 3. Close the mic -----
  const finishListening = async (run: number, why: StopWhy) => {
    if (!isCurrent(run) || !recordingRef.current) return; // already closed
    recordingRef.current = false;
    const spokeMs = Date.now() - micOpenedAtRef.current;
    clearTimers();
    ringScale.setValue(1);
    setDevText('');
    try {
      const filePath = await stopRecorder(); // after this line the mic is fully closed
      if (!isCurrent(run)) return; // the user left meanwhile
      if (why === 'nothing') {
        setPhase('nothingHeard');
        return;
      }
      setPhase('working'); // only now, so TalkBack's "Working on it" is never recorded
      await transcribe(run, filePath, `mic open ${(spokeMs / 1000).toFixed(1)} s, closed by ${STOP_TEXT[why]}`);
    } catch (e) {
      if (isCurrent(run)) showProblem('mic', e);
    }
  };

  // ----- 4. The speech model turns the recording into words -----
  const transcribe = async (run: number, filePath: string, micInfo: string) => {
    const t0 = Date.now();
    later(STILL_WORKING_MS, () => {
      if (isCurrent(run)) setStillWorking(true);
    });
    later(GIVE_UP_MS, () => {
      if (!isCurrent(run)) return;
      runRef.current++; // this run may no longer change the screen
      taskRef.current?.stop();
      showProblem('slow');
    });
    try {
      const loading = modelRef.current;
      if (!loading) throw new Error('The speech model was never started');
      const engine = await loading; // waits here if the model is still loading
      if (!isCurrent(run)) return;
      // whisper.rn expects a file:// URI
      const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
      const task = engine.transcribe(uri);
      taskRef.current = task;
      const { text, isAborted } = await task.promise;
      taskRef.current = null;
      if (!isCurrent(run) || isAborted) return;
      clearTimers();
      const words = cleanTranscript(text);
      if (__DEV__) {
        const load = modelMsRef.current !== null ? ` · model loaded in ${modelMsRef.current} ms` : '';
        setDevText(`${engine.name} · ${micInfo} · words ready ${Date.now() - t0} ms after the mic closed${load}`);
      }
      if (words) {
        setHeardText(words);
        setPhase('heard');
      } else {
        setPhase('nothingHeard');
      }
    } catch (e) {
      taskRef.current = null;
      if (isCurrent(run)) showProblem('speech', e);
    }
  };

  // ----- Microphone permission -----
  const checkMicThenListen = async () => {
    try {
      const allowed = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (allowed) beginListening();
      else setPhase('micNeeded');
    } catch (e) {
      showProblem('mic', e);
    }
  };

  const askForMic = async () => {
    if (micBlocked) {
      Linking.openSettings(); // Android no longer shows its question, so send the user to Settings
      return;
    }
    const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    if (answer === PermissionsAndroid.RESULTS.GRANTED) beginListening();
    else if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) setMicBlocked(true);
  };

  // Listeners below are set up ONCE, but must always call the NEWEST version of our functions.
  // So we keep the newest version in a ref and update it on every draw.
  const latest = useRef({ onSoundPiece, checkMicThenListen });
  latest.current = { onSoundPiece, checkMicThenListen };

  // ----- When the screen opens / closes -----
  useEffect(() => {
    // Start loading the speech model now; the user talks meanwhile, so the wait is hidden
    const t0 = Date.now();
    // pickAppEngine: the first model in APP_ENGINE_ORDER whose file is on the phone
    const loading = pickAppEngine().then(loadSpeechEngine);
    modelRef.current = loading;
    loading.then(
      () => {
        modelMsRef.current = Date.now() - t0;
      },
      (e) => console.warn('Speech model load failed:', e),
    );
    setSoundListener((piece) => latest.current.onSoundPiece(piece));
    latest.current.checkMicThenListen();

    // Screen closes (Back, Cancel, Home): stop everything and free the memory
    return () => {
      runRef.current++;
      timersRef.current.forEach(clearTimeout);
      if (recordingRef.current) {
        recordingRef.current = false;
        stopRecorder().catch(() => undefined);
      }
      const task = taskRef.current;
      (task ? task.stop() : Promise.resolve())
        .catch(() => undefined)
        .then(() => loading)
        .then((engine) => engine.release())
        .catch(() => undefined);
    };
  }, []);

  // Coming back from Android Settings: check the mic permission again
  useEffect(() => {
    if (phase !== 'micNeeded') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') latest.current.checkMicThenListen();
    });
    return () => subscription.remove();
  }, [phase]);

  // Result screens fade in (300 ms). Off when "Remove animations" is ON.
  useEffect(() => {
    const animate = !reduceMotion && phase !== 'starting' && phase !== 'listening';
    if (!animate) {
      fade.setValue(1);
      return;
    }
    fade.setValue(0);
    Animated.timing(fade, {
      toValue: 1,
      duration: motion.medium,
      easing: Easing.bezier(...motion.easingEmphasized),
      useNativeDriver: true,
    }).start();
  }, [phase, reduceMotion, fade]);

  // ----- What each phase shows -----
  let icon: React.ReactNode = null; // small picture above the title
  let title = '';
  let text = ''; // white sentence
  let sub = ''; // grey sentence
  let middle: React.ReactNode = null; // ring, dots or the heard words
  let buttons: React.ReactNode = null;

  const goBack = () => navigation.goBack();
  const tryAgainButton = (
    <PillButton label="Try again" icon={<MicIcon color={c.onAccent} size={28} />} onPress={beginListening} />
  );
  const cancelButton = (
    <PillButton label="Cancel" variant="danger" icon={<CloseIcon color={c.onDanger} />} onPress={goBack} />
  );

  switch (phase) {
    case 'starting':
      title = 'Getting ready…';
      sub = 'One moment.';
      middle = <VoiceRing listening={false} scale={ringScale} />;
      buttons = cancelButton;
      break;

    case 'micNeeded':
      icon = (
        <View style={styles.badge} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <MicIcon color={c.accent} size={48} />
        </View>
      );
      title = 'Microphone needed';
      text = micBlocked
        ? 'The microphone is turned off for SenseAgent. Tap Open settings, then Permissions, then Microphone, and choose Allow.'
        : 'SenseAgent needs your microphone to hear you.';
      sub = 'Your voice stays on this phone. Nothing is sent to the internet.';
      buttons = (
        <>
          <PillButton label={micBlocked ? 'Open settings' : 'Allow microphone'} onPress={askForMic} />
          <PillButton label="Not now" variant="outline" onPress={goBack} />
        </>
      );
      break;

    case 'listening':
      title = 'Listening…';
      sub = nudge ? 'I’m listening. Please speak.' : 'Speak now. I stop by myself when you finish.';
      middle = <VoiceRing listening scale={ringScale} />;
      buttons = (
        <PillButton
          label="Stop"
          variant="danger"
          icon={<StopIcon color={c.onDanger} />}
          hint="Stops listening and uses what you said"
          onPress={() => finishListening(runRef.current, 'button')}
        />
      );
      break;

    case 'working':
      title = stillWorking ? 'Still working…' : 'Working on it…';
      sub = 'Please wait. This takes a few seconds.';
      middle = <ThinkingDots still={reduceMotion} />;
      buttons = cancelButton;
      break;

    case 'heard':
      title = 'I heard you';
      middle = (
        <View style={styles.heardBox}>
          <Text style={styles.heardLabel}>You said:</Text>
          <Text style={styles.heardText}>“{heardText}”</Text>
        </View>
      );
      buttons = (
        <>
          <PillButton label="Speak again" icon={<MicIcon color={c.onAccent} size={28} />} onPress={beginListening} />
          <PillButton label="Home" variant="outline" onPress={goBack} />
        </>
      );
      break;

    case 'nothingHeard':
      title = 'I didn’t hear any words';
      sub = 'Please try again, and hold the phone close to your mouth.';
      buttons = (
        <>
          {tryAgainButton}
          {cancelButton}
        </>
      );
      break;

    case 'problem':
      title = 'Sorry, something went wrong';
      sub = PROBLEM_TEXT[problem];
      buttons = (
        <>
          {tryAgainButton}
          <PillButton label="Home" variant="outline" onPress={goBack} />
        </>
      );
      break;
  }

  // TalkBack says each new phase out loud, but never while the mic is open
  const spoken =
    phase === 'starting' || phase === 'listening'
      ? ''
      : [title, text, sub, phase === 'heard' ? `You said: ${heardText}` : ''].filter(Boolean).join('. ');
  useEffect(() => {
    if (spoken) AccessibilityInfo.announceForAccessibility(spoken);
  }, [spoken]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <Animated.View style={[styles.fill, { opacity: fade }]}>
        <ScrollView contentContainerStyle={styles.page}>
          {/* 1. Top: the state in words */}
          <View style={styles.top}>
            {icon}
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            {text ? <Text style={styles.text}>{text}</Text> : null}
            {sub ? <Text style={styles.sub}>{sub}</Text> : null}
            {__DEV__ && devText ? <Text style={styles.dev}>{devText}</Text> : null}
          </View>

          {/* 2. Middle: the picture for this state */}
          {middle ? <View style={styles.middle}>{middle}</View> : null}

          {/* 3. Bottom: at most two big buttons */}
          <View style={styles.bottom}>{buttons}</View>
        </ScrollView>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background },
  fill: { flex: 1 },
  // Same frame as Home: words at the top, buttons at the bottom, scrolls with huge text
  page: {
    flexGrow: 1,
    justifyContent: 'space-between',
    padding: size.screenPadding,
    paddingTop: 40,
    gap: 32,
  },
  top: { gap: 16 },
  badge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: c.surface,
    borderWidth: size.borderWidth,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  text: { fontFamily: font.regular, fontSize: font.body, color: c.text },
  sub: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  dev: { fontFamily: font.regular, fontSize: font.minimum, color: c.textSecondary },
  middle: { alignItems: 'center' },
  heardBox: { alignSelf: 'stretch', gap: 8 },
  heardLabel: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  heardText: { fontFamily: font.bold, fontSize: font.heard, color: c.accent },
  bottom: { gap: size.gap },
});
