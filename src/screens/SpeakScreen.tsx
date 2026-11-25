// src/screens/SpeakScreen.tsx
// The Speak screen in Design A. ONE screen that moves through "phases" (states):
//   starting → listening → understanding (Module 1: voice → words)
//            → planning (Module 2: words → plan) → the right next screen:
//     time            "What is the time?" → answered at once (no Yes/No, Design §9)
//     ask             a needed detail is missing → "Who should I call?" → the user answers by voice
//     contactsNeeded  first call: explain, then Android's contacts question
//     choose          two contacts sound alike → "Which one?"
//     notFound        the name is not in the contacts
//     confirm         "Call Muhammad Umar?" Yes / No (Design §6 rule 5: always confirm before acting)
//     done            Yes on a call → the phone app opens with the number (Module 4's first "direct door");
//                     other commands → shows what was understood (doing them comes in Module 4)
//     notUnderstood   Qwen said "unknown"
//   and, when something is missing: micNeeded, nothingHeard, problem
// The two AI models are loaded once at app start (src/ai/brain.ts, Getting ready screen).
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
import type { SpeechJob } from '../audio/speechEngine';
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
import { brainTimes, getPlanner, getSpeech } from '../ai/brain';
import { runCommand } from '../llm/complete';
import type { Plan } from '../llm/prompt';
import { cleanPlan, decideNext, fillContact, looksLikeNewCommand, repairCallWord } from '../flow/planFlow';
import { callFromHeardText, matchContact, type MatchResult, type PhoneContact } from '../contacts/matchName';
import { askContactsAccess, hasContactsAccess, readPhoneContacts } from '../contacts/phoneContacts';
import { openDialer } from '../actions/dial';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

type Phase =
  | 'starting'
  | 'micNeeded'
  | 'listening'
  | 'understanding'
  | 'planning'
  | 'time'
  | 'ask'
  | 'contactsNeeded'
  | 'choose'
  | 'confirm'
  | 'notFound'
  | 'notUnderstood'
  | 'done'
  | 'nothingHeard'
  | 'problem';
type Problem = 'mic' | 'speech' | 'slow' | 'planner' | 'contacts' | 'dial';
type StopWhy = 'button' | 'quiet' | 'limit' | 'nothing'; // why the mic closed (shown in debug builds)

// What "Yes" on the Confirm screen will do
type Action = { type: 'dial'; name: string; number: string } | { type: 'show'; summary: string };
type ConfirmInfo = { question: string; detail: string; action: Action };
type DoneInfo = { title: string; text: string; sub: string };

const c = themes[defaultTheme];

const TALKBACK_SETTLE_MS = 1800; // TalkBack users: wait until TalkBack stops talking, then open the mic
const STILL_WORKING_MS = 10000; // after 10 s of work, say "Still working…"
const GIVE_UP_MS = 30000; // after 30 s, stop and say so
const RING_GROW = 0.18; // the voice ring grows at most 18%
// A tap this soon after Yes/No appears is the second half of a double tap on the screen before
// ("Which one?" option 1 sits where Yes appears), so it is ignored. Guards against tremor taps.
const QUICK_TAP_MS = 700;

const STOP_TEXT: Record<StopWhy, string> = {
  button: 'Stop button',
  quiet: `${listenRules.silenceStopMs / 1000} s of quiet`,
  limit: `${listenRules.maxMs / 1000} s limit`,
  nothing: 'no speech',
};

// Every problem says what was NOT done (Design §9, guideline G11)
const PROBLEM_TEXT: Record<Problem, string> = {
  mic: 'The microphone did not work. Nothing was done.',
  speech: 'I could not turn your voice into words. Nothing was done.',
  slow: 'This took too long, so I stopped. Nothing was done.',
  planner: 'I could not work out what to do. Nothing was done.',
  contacts: 'I could not read your contacts. Nothing was done.',
  dial: 'I could not open the phone app. Nothing was done.',
};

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

// "+923001234567" → "+92 300 1234567": easier to read and check
const showNumber = (n: string) => n.replace(/^(\+92)(\d{3})(\d+)$/, '$1 $2 $3').replace(/^(03\d{2})(\d+)$/, '$1 $2');

export default function SpeakScreen({ navigation }: Props) {
  // ----- What the screen shows (state: changing it redraws the screen) -----
  const [phase, setPhase] = useState<Phase>('starting');
  const [micBlocked, setMicBlocked] = useState(false); // user chose "Don't allow" + "Don't ask again"
  const [contactsBlocked, setContactsBlocked] = useState(false); // same, for contacts
  const [nudge, setNudge] = useState(false); // 5 s and no speech yet
  const [stillWorking, setStillWorking] = useState(false); // 10 s of work
  const [heardText, setHeardText] = useState('');
  const [problem, setProblem] = useState<Problem>('mic');
  const [timeSentence, setTimeSentence] = useState('');
  const [question, setQuestion] = useState(''); // "Who should I call?"
  const [sayName, setSayName] = useState(''); // the name we looked for (choose / notFound)
  const [options, setOptions] = useState<PhoneContact[]>([]); // "Which one?" choices
  const [confirmInfo, setConfirmInfo] = useState<ConfirmInfo | null>(null);
  const [doneInfo, setDoneInfo] = useState<DoneInfo | null>(null);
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
  const taskRef = useRef<SpeechJob | null>(null);
  const planningRef = useRef(false); // Qwen is busy (so Cancel / Back can stop it)
  const micOpenedAtRef = useRef(0); // when the mic opened, to measure how long the user spoke
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const devShownAtRef = useRef(0);
  // A question is waiting for a spoken answer ("Who should I call?")
  const pendingRef = useRef<{ plan: Plan; heard: string; slot: string } | null>(null);
  // A call is waiting for the contacts permission, or for "Which one?"
  const waitingCallRef = useRef<{ plan: Plan; name: string } | null>(null);
  // Shaky hands can tap twice: the second tap on Yes / Allow must do nothing (Design §11, tremor)
  const busyRef = useRef(false);
  const confirmShownAtRef = useRef(0);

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
    busyRef.current = false;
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

  // A brand-new command (forgets any waiting question)
  const startFresh = () => {
    pendingRef.current = null;
    waitingCallRef.current = null;
    beginListening();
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
      setPhase('understanding'); // only now, so TalkBack's words are never recorded
      await transcribe(run, filePath, `mic open ${(spokeMs / 1000).toFixed(1)} s, closed by ${STOP_TEXT[why]}`);
    } catch (e) {
      if (isCurrent(run)) showProblem('mic', e);
    }
  };

  // Timers for slow work: "Still working…" at 10 s, give up at 30 s
  const watchSlowWork = (run: number, onGiveUp: () => void) => {
    setStillWorking(false);
    later(STILL_WORKING_MS, () => {
      if (isCurrent(run)) setStillWorking(true);
    });
    later(GIVE_UP_MS, () => {
      if (!isCurrent(run)) return;
      runRef.current++; // this run may no longer change the screen
      onGiveUp();
      showProblem('slow');
    });
  };

  // ----- 4. Module 1: the speech model turns the recording into words -----
  const transcribe = async (run: number, filePath: string, micInfo: string) => {
    const t0 = Date.now();
    watchSlowWork(run, () => taskRef.current?.stop());
    try {
      const engine = getSpeech(); // loaded once at app start (Getting ready screen)
      const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`; // whisper.rn wants file://
      const task = engine.transcribe(uri);
      taskRef.current = task;
      const { text, isAborted } = await task.promise;
      taskRef.current = null;
      if (!isCurrent(run) || isAborted) return;
      clearTimers();
      const words = cleanTranscript(text);
      if (__DEV__) {
        const load = brainTimes();
        setDevText(
          `${engine.name} · ${micInfo} · words ready ${Date.now() - t0} ms after the mic closed` +
            (load ? ` · loaded at start: speech ${load.speechMs} ms, planner ${load.plannerMs} ms` : ''),
        );
      }
      if (!words) {
        setPhase('nothingHeard');
        return;
      }
      setHeardText(words);
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending && pending.slot === 'contact' && !looksLikeNewCommand(words)) {
        // Answer to "Who should I call?": the words ARE the name
        await handlePlan(run, fillContact(pending.plan, words), `${pending.heard} ${words}`);
      } else if (pending && pending.slot !== 'contact') {
        // Answer to "What time…?" etc.: Qwen reads both sentences together
        await planWords(run, `${pending.heard} ${words}`);
      } else {
        // A new command (also when the user answered a question with a new command, "Open contacts")
        await planWords(run, words);
      }
    } catch (e) {
      taskRef.current = null;
      if (isCurrent(run)) showProblem('speech', e);
    }
  };

  // ----- 5. Module 2: Qwen3 + grammar turns the words into a plan -----
  const planWords = async (run: number, text: string) => {
    setPhase('planning');
    clearTimers();
    watchSlowWork(run, () => {
      try {
        getPlanner().stopCompletion().catch(() => undefined);
      } catch {
        // planner not loaded: nothing to stop
      }
    });
    try {
      planningRef.current = true;
      // The SAME function and settings as the benchmark (mode B3 = grammar on).
      // "Kal Ali" → "Call Ali" first (phone test 23 Nov); the screen keeps showing what was heard.
      const result = await runCommand(getPlanner(), repairCallWord(text), true);
      planningRef.current = false;
      if (!isCurrent(run)) return;
      clearTimers();
      if (__DEV__) {
        const answer = result.raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim(); // hide Qwen's empty "thinking" block
        setDevText((d) => `${d}${d ? ' · ' : ''}plan ${result.ms} ms: ${answer}`);
      }
      const plan = result.plan ? cleanPlan(result.plan, text) : null; // FE-2.6 clean-up check
      if (!plan) {
        setPhase('notUnderstood');
        return;
      }
      await handlePlan(run, plan, text);
    } catch (e) {
      planningRef.current = false;
      if (isCurrent(run)) showProblem('planner', e);
    }
  };

  // ----- 6. Choose the next screen for this plan -----
  const handlePlan = async (run: number, plan: Plan, heard: string) => {
    if (plan.intent === 'unknown') {
      // "Kalabu", "Kal Bilal Kan": "call" + a name heard as strange words. Check the contacts
      // (only if we already may read them: never ask for contacts because of an unknown command)
      try {
        if (await hasContactsAccess()) {
          const rescue = callFromHeardText(heard, await readPhoneContacts());
          if (!isCurrent(run)) return;
          if (rescue.kind !== 'none') {
            showMatch({ intent: 'call_contact', slots: {} }, '', rescue); // '' = no clean name to show
            return;
          }
        }
      } catch {
        // reading contacts failed: just say we didn't understand
      }
      if (isCurrent(run)) setPhase('notUnderstood');
      return;
    }

    const next = decideNext(plan, new Date());
    switch (next.kind) {
      case 'time':
        setTimeSentence(next.sentence);
        setPhase('time');
        break;
      case 'notUnderstood':
        setPhase('notUnderstood');
        break;
      case 'ask':
        pendingRef.current = { plan, heard, slot: next.slot };
        setQuestion(next.question);
        setPhase('ask');
        break;
      case 'findContact':
        await findContact(run, plan, next.name);
        break;
      case 'confirm':
        busyRef.current = false;
        confirmShownAtRef.current = Date.now();
        setConfirmInfo({ question: next.question, detail: '', action: { type: 'show', summary: next.summary } });
        setPhase('confirm');
        break;
    }
  };

  // ----- 7. Find the person in the phone's contacts (D1, like Google Assistant) -----
  const findContact = async (run: number, plan: Plan, name: string) => {
    if (!(await hasContactsAccess())) {
      waitingCallRef.current = { plan, name };
      if (isCurrent(run)) setPhase('contactsNeeded'); // explain first, then Android asks
      return;
    }
    try {
      const contacts = await readPhoneContacts();
      if (!isCurrent(run)) return;
      showMatch(plan, name, matchContact(name, contacts));
    } catch (e) {
      if (isCurrent(run)) showProblem('contacts', e);
    }
  };

  const showMatch = (plan: Plan, name: string, result: MatchResult) => {
    setSayName(name);
    if (result.kind === 'one') {
      confirmCall(result.contact);
    } else if (result.kind === 'several') {
      waitingCallRef.current = { plan, name };
      setOptions(result.options);
      setPhase('choose');
    } else {
      setPhase('notFound');
    }
  };

  const confirmCall = (contact: PhoneContact) => {
    busyRef.current = false;
    confirmShownAtRef.current = Date.now();
    setConfirmInfo({
      question: `Call ${contact.name}?`,
      detail: showNumber(contact.number), // the number helps the user check it is the right person
      action: { type: 'dial', name: contact.name, number: contact.number },
    });
    setPhase('confirm');
  };

  // Our explanation screen → Android's question
  const askForContacts = async () => {
    if (contactsBlocked) {
      Linking.openSettings(); // Android no longer shows its question, so send the user to Settings
      return;
    }
    if (busyRef.current) return; // Android's question is already open
    busyRef.current = true;
    try {
      const answer = await askContactsAccess();
      if (answer === 'granted') resumeCall();
      else if (answer === 'blocked') setContactsBlocked(true);
      // 'denied': stay here. The user can tap Allow again or Not now; other commands keep working.
    } catch (e) {
      showProblem('contacts', e);
    } finally {
      busyRef.current = false;
    }
  };

  const resumeCall = () => {
    const waiting = waitingCallRef.current;
    waitingCallRef.current = null;
    if (waiting) findContact(runRef.current, waiting.plan, waiting.name);
  };

  // ----- 8. Yes / No -----
  const sayYes = async () => {
    const action = confirmInfo?.action;
    if (!action || busyRef.current) return; // second tap: ignore
    if (Date.now() - confirmShownAtRef.current < QUICK_TAP_MS) return; // tap meant for the screen before
    busyRef.current = true;
    if (action.type === 'dial') {
      try {
        await openDialer(action.number); // the phone app opens with the number; the user presses Call
        setDoneInfo({
          title: `Calling ${action.name}`,
          text: 'I opened your phone app with the number.',
          sub: 'Press the green call button to start the call.',
        });
        setPhase('done');
      } catch (e) {
        showProblem('dial', e);
      }
    } else {
      // Doing these for the user is Module 4. Say clearly what was understood and that nothing was done.
      setDoneInfo({
        title: 'I understood',
        text: action.summary,
        sub: 'Doing this for you comes in the next version of SenseAgent. Nothing was changed on your phone.',
      });
      setPhase('done');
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
  const latest = useRef({ onSoundPiece, checkMicThenListen, resumeCall });
  latest.current = { onSoundPiece, checkMicThenListen, resumeCall };

  // ----- When the screen opens / closes -----
  useEffect(() => {
    setSoundListener((piece) => latest.current.onSoundPiece(piece));
    latest.current.checkMicThenListen();

    // Screen closes (Back, Cancel, Home): stop everything. The models stay loaded (src/ai/brain.ts).
    return () => {
      runRef.current++;
      timersRef.current.forEach(clearTimeout);
      if (recordingRef.current) {
        recordingRef.current = false;
        stopRecorder().catch(() => undefined);
      }
      taskRef.current?.stop().catch(() => undefined);
      if (planningRef.current) {
        planningRef.current = false;
        try {
          getPlanner().stopCompletion().catch(() => undefined);
        } catch {
          // planner not loaded: nothing to stop
        }
      }
    };
  }, []);

  // Coming back from Android Settings: check the permission again.
  // Only after "Open settings" (blocked). Android's own Allow question also makes the app
  // "come back", and then the answer is handled by askForMic / askForContacts — reacting here
  // too would open the mic twice.
  const watchSettings = (phase === 'micNeeded' && micBlocked) || (phase === 'contactsNeeded' && contactsBlocked);
  useEffect(() => {
    if (!watchSettings) return;
    const subscription = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return;
      if (phase === 'micNeeded') latest.current.checkMicThenListen();
      else if (await hasContactsAccess()) latest.current.resumeCall();
    });
    return () => subscription.remove();
  }, [watchSettings, phase]);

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
  let wideGap = false; // Yes/No: 24 dp apart against tremor taps (Design §11)

  const goBack = () => navigation.goBack();
  const heardBox = heardText ? (
    <View style={styles.heardBox}>
      <Text style={styles.heardLabel}>You said:</Text>
      <Text style={styles.heardText}>“{heardText}”</Text>
    </View>
  ) : null;
  const speakAgainButton = (
    <PillButton label="Speak again" icon={<MicIcon color={c.onAccent} size={28} />} onPress={startFresh} />
  );
  const tryAgainButton = (
    <PillButton label="Try again" icon={<MicIcon color={c.onAccent} size={28} />} onPress={startFresh} />
  );
  const cancelButton = (
    <PillButton label="Cancel" variant="danger" icon={<CloseIcon color={c.onDanger} />} onPress={goBack} />
  );
  const homeButton = <PillButton label="Home" variant="outline" onPress={goBack} />;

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

    case 'understanding': // Design §11 fix 2: Working is split in two parts
      title = stillWorking ? 'Still working…' : 'Understanding your words…';
      sub = 'Please wait. This takes a few seconds.';
      middle = <ThinkingDots still={reduceMotion} />;
      buttons = cancelButton;
      break;

    case 'planning':
      title = stillWorking ? 'Still working…' : 'Planning…';
      sub = 'Working out what to do.';
      middle = (
        <View style={styles.stack}>
          {heardBox}
          <ThinkingDots still={reduceMotion} />
        </View>
      );
      buttons = cancelButton;
      break;

    case 'time':
      title = timeSentence;
      sub = 'From your phone’s clock.';
      middle = heardBox;
      buttons = (
        <>
          {speakAgainButton}
          {homeButton}
        </>
      );
      break;

    case 'ask':
      title = question;
      sub = 'Tap Answer and say it.';
      middle = heardBox;
      buttons = (
        <>
          <PillButton label="Answer" icon={<MicIcon color={c.onAccent} size={28} />} onPress={beginListening} />
          {cancelButton}
        </>
      );
      break;

    case 'contactsNeeded':
      title = 'Contacts needed';
      text = contactsBlocked
        ? 'Contacts are turned off for SenseAgent. Tap Open settings, then Permissions, then Contacts, and choose Allow.'
        : 'To call people by name, SenseAgent needs to read the contacts on this phone.';
      sub = 'Your contacts stay on this phone. Nothing is sent to the internet.';
      buttons = (
        <>
          <PillButton label={contactsBlocked ? 'Open settings' : 'Allow contacts'} onPress={askForContacts} />
          <PillButton label="Not now" variant="outline" onPress={goBack} />
        </>
      );
      break;

    case 'choose':
      title = 'Which one?';
      text = sayName ? `I found more than one “${sayName}”.` : 'I found more than one match.';
      middle = heardBox;
      buttons = (
        <>
          {options.map((o) => (
            <PillButton
              key={o.id}
              // two contacts with the same name: add the number so the user can tell them apart
              label={options.filter((x) => x.name === o.name).length > 1 ? `${o.name}, ${showNumber(o.number)}` : o.name}
              variant="outline"
              onPress={() => confirmCall(o)}
            />
          ))}
          {cancelButton}
        </>
      );
      break;

    case 'confirm':
      title = confirmInfo?.question ?? '';
      sub = confirmInfo?.detail ?? '';
      middle = heardBox;
      wideGap = true;
      buttons = (
        <>
          <PillButton label="Yes" onPress={sayYes} />
          <PillButton label="No" variant="outline" onPress={goBack} />
        </>
      );
      break;

    case 'notFound':
      title = `I couldn’t find “${sayName}”`;
      sub = 'Please try again and say the name the way it is saved in your contacts.';
      middle = heardBox;
      buttons = (
        <>
          {tryAgainButton}
          {homeButton}
        </>
      );
      break;

    case 'notUnderstood':
      title = 'Sorry, please say it again';
      sub = 'I didn’t understand what to do. Nothing was done.';
      middle = heardBox;
      buttons = (
        <>
          {tryAgainButton}
          {cancelButton}
        </>
      );
      break;

    case 'done':
      title = doneInfo?.title ?? '';
      text = doneInfo?.text ?? '';
      sub = doneInfo?.sub ?? '';
      buttons = <PillButton label="OK" onPress={goBack} />;
      break;

    case 'nothingHeard':
      title = 'I didn’t hear any words';
      sub = 'Please try again, and hold the phone close to your mouth.';
      buttons = (
        <>
          {/* if a question was waiting ("Who should I call?"), Try again keeps it */}
          <PillButton label="Try again" icon={<MicIcon color={c.onAccent} size={28} />} onPress={beginListening} />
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
          {homeButton}
        </>
      );
      break;
  }

  // TalkBack says each new phase out loud, but never while the mic is open
  const showsHeard = ['planning', 'time', 'ask', 'choose', 'confirm', 'notFound', 'notUnderstood'].includes(phase);
  const spoken =
    phase === 'starting' || phase === 'listening'
      ? ''
      : [title, text, sub, showsHeard && heardText ? `You said: ${heardText}` : ''].filter(Boolean).join('. ');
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

          {/* 3. Bottom: the buttons (at most 4) */}
          <View style={[styles.bottom, wideGap && styles.bottomWide]}>{buttons}</View>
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
  stack: { alignSelf: 'stretch', alignItems: 'center', gap: 24 },
  heardBox: { alignSelf: 'stretch', gap: 8 },
  heardLabel: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  heardText: { fontFamily: font.bold, fontSize: font.heard, color: c.accent },
  bottom: { gap: size.gap },
  bottomWide: { gap: 24 },
});
