// src/screens/SpeakScreen.tsx — S9 Part 1: the Speak screen driven by the v2 agent.
// Split of work (Agentic Redesign §5, "the LLM proposes, code disposes"):
//   - src/agent/v2Session.ts decides EVERYTHING in the conversation (pure code, tested on the PC with
//     hundreds of conversations): what to ask, what the reply means, when to act, the recovery ladder.
//   - THIS screen only does the phone work: microphone, speech model (Module 1), the phone's voice,
//     the buttons, and drawing Design A. It shows the session's "view" and passes on what was heard or tapped.
// New for the user (S9 plan, Part 1):
//   - change anything at any question, any saved person (not only the 3 shown), "forget it, call Abbu",
//     "wait", "Anything else?" after a task, "Who made you?" answers;
//   - tap anywhere while SenseAgent is talking to answer at once (barge-in by tap; by voice in Part 3).
// The v1 screen is kept unchanged in SpeakScreen.v1.tsx (rollback / comparison).
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Linking, PermissionsAndroid, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import type { SpeechJob } from '../audio/speechEngine';
import { setSoundListener, startRecording, stopRecorder, waitForRecorder } from '../audio/recorder';
import { VoiceTracker, cleanTranscript, levelDbFromBase64, listenRules } from '../audio/listening';
import { SpeechDetector, hasVad } from '../audio/vad';
import { themes, defaultTheme, size, font, motion } from '../theme/theme';
import useReduceMotion from '../hooks/useReduceMotion';
import PillButton from '../components/PillButton';
import MicIcon from '../components/MicIcon';
import VoiceRing from '../components/VoiceRing';
import ThinkingDots from '../components/ThinkingDots';
import { StopIcon, CloseIcon } from '../components/ButtonIcons';
import { brainTimes, getPlanner, getSpeech, VAD_MODE } from '../ai/brain';
import { AgentSession, type AgentEvent, type ModelAnswer } from '../agent/agentSession';
import { understand } from '../agent/understand';
import type { AgentView, DoorAction, DoorResult, ScreenButton } from '../agent/types';
import { spokenName } from '../tools/words';
import { loadPhoneLabels, phoneLabels } from '../contacts/labels';
import { askContactsAccess, hasContactsAccess, readPhoneContacts } from '../contacts/phoneContacts';
import { openDialer } from '../actions/dial';
import { openDirections, openSmsDraft, openWhatsAppChat } from '../actions/doors';
import { TIMINGS } from '../config/devTools';
import { buzz, hasVoice, openAppNamed, say, setAlarmAt, stopSaying, tone } from '../device/device';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

// What the SCREEN is doing (the conversation's state lives in the session)
type Work =
  | 'starting' // the mic is about to open (tone, TalkBack settling)
  | 'micNeeded' // Android's microphone permission is missing
  | 'recording' // the mic is open
  | 'understanding' // Module 1: voice → words
  | 'thinking' // Module 2: the session asks Qwen3
  | 'view'; // showing the session's screen
type StopWhy = 'button' | 'quiet' | 'limit' | 'nothing';

const c = themes[defaultTheme];
const TALKBACK_SETTLE_MS = 1800; // TalkBack users: wait until TalkBack stops talking, then open the mic
const STILL_WORKING_MS = 10000; // "Still working…" after 10 s
const GIVE_UP_MS = 30000; // E14: stop a model call after 30 s
const RING_GROW = 0.18;
const QUICK_TAP_MS = 700; // a tap this soon after Yes appears was meant for the screen before (tremor guard)
const COULD_NOT_FINISH = new Set(['dial', 'alarm', 'app', 'whatsapp', 'whatsappNumber', 'sms', 'maps', 'reminderDay']);
const STOP_TEXT: Record<StopWhy, string> = {
  button: 'Stop button',
  quiet: `${listenRules.silenceStopMs / 1000} s of quiet`,
  limit: `${listenRules.maxMs / 1000} s limit`,
  nothing: 'no speech',
};
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e));
const showNumber = (n: string) => n.replace(/^(\+92)(\d{3})(\d+)$/, '$1 $2 $3').replace(/^(03\d{2})(\d+)$/, '$1 $2');

// A model call that takes too long is stopped (E14); the session then says so
async function watched<T>(job: Promise<T>, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      try {
        getPlanner().stopCompletion().catch(() => undefined);
      } catch {
        // planner not loaded
      }
      resolve(onTimeout());
    }, GIVE_UP_MS);
  });
  try {
    return await Promise.race([job, late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// The direct doors (Module 4) behind one function, in the session's words
async function openDoor(action: DoorAction): Promise<DoorResult> {
  try {
    switch (action.type) {
      case 'dial':
        await openDialer(action.number);
        return 'ok';
      case 'alarm':
        return (await setAlarmAt(action.time, '')) ? 'ok' : 'failed';
      case 'reminder':
        return (await setAlarmAt(action.time, action.title.charAt(0).toUpperCase() + action.title.slice(1))) ? 'ok' : 'failed';
      case 'message':
        if (action.app === 'sms') return (await openSmsDraft(action.number, action.text)) ? 'ok' : 'failed';
        {
          const r = await openWhatsAppChat(action.number, action.text);
          return r === 'opened' ? 'ok' : r;
        }
      case 'maps':
        return (await openDirections(action.destination)) ? 'ok' : 'failed';
      case 'openApp': {
        const opened = await openAppNamed(action.app);
        console.log(`SA-APP name="${action.app}" opened=${opened}`);
        return opened ? 'ok' : 'failed';
      }
      default:
        return 'ok';
    }
  } catch (e) {
    console.warn('SenseAgent door failed:', action.type, errorText(e));
    return 'failed';
  }
}

export default function SpeakScreen({ navigation }: Props) {
  const [work, setWork] = useState<Work>('starting');
  const [view, setView] = useState<AgentView | null>(null);
  const [heardText, setHeardText] = useState('');
  const [nudge, setNudge] = useState(false);
  const [stillWorking, setStillWorking] = useState(false);
  const [speaking, setSpeaking] = useState(false); // SenseAgent is talking (tap anywhere = answer now)
  const [micBlocked, setMicBlocked] = useState(false);
  const [devText, setDevText] = useState('');
  const reduceMotion = useReduceMotion();
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const ringScale = useRef(new Animated.Value(1)).current;
  const fade = useRef(new Animated.Value(1)).current;

  const runRef = useRef(0); // ticket: only the newest run may change the screen
  const recordingRef = useRef(false);
  const trackerRef = useRef<VoiceTracker | null>(null);
  const detectorRef = useRef<SpeechDetector | null>(null); // Silero VAD: speech vs noise (null = loudness rule)
  const jobRef = useRef<SpeechJob | null>(null);
  const micOpenedAtRef = useRef(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const devShownAtRef = useRef(0);
  const busyRef = useRef(false);
  const shownAtRef = useRef(0);
  const seenEventsRef = useRef(0);
  const timingRef = useRef<{ closedAt: number; micMs: number; speechMs: number } | null>(null);

  // ----- The conversation (pure logic, same code as the PC bench) -----
  const sessionRef = useRef<AgentSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new AgentSession({
      understand: (state, heard) =>
        watched<ModelAnswer>(understand(getPlanner(), state, heard), () => ({ commands: null, raw: '', ms: GIVE_UP_MS, timedOut: true })),
      contacts: { hasAccess: hasContactsAccess, read: readPhoneContacts, ask: askContactsAccess },
      door: openDoor,
      now: () => new Date(),
      labels: phoneLabels,
    });
  }
  const session = sessionRef.current;

  const isCurrent = (run: number) => run === runRef.current;
  const later = (ms: number, job: () => void) => {
    timersRef.current.push(setTimeout(job, ms));
  };
  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  // Evidence in logcat (Reliability plan: "SA-ERROR code=…"): every rule, model answer and error code
  const logEvents = () => {
    const events: AgentEvent[] = session.events;
    for (; seenEventsRef.current < events.length; seenEventsRef.current++) {
      const e = events[seenEventsRef.current];
      if (e.kind === 'code') console.log(`SA-${e.code === 'REREAD' ? 'REREAD' : 'ERROR'} code=${e.code} ${e.note}`);
      else if (e.kind === 'model') console.log(`SA-MODEL read=${e.read} asked=${e.asked} ms=${e.ms}${e.yesProb !== undefined ? ` yes=${e.yesProb.toFixed(2)}` : ''} ${e.raw.replace(/\n/g, ' | ')}`);
      else if (e.kind === 'door') console.log(`SA-DOOR ${e.action.type} result=${e.result}`);
    }
  };

  // ----- 1. Show what the session decided, say it, and open the mic if it waits for an answer -----
  const present = async (v: AgentView) => {
    const run = ++runRef.current;
    clearTimers();
    logEvents();
    busyRef.current = false;
    setView(v);
    setWork('view');
    setStillWorking(false);
    shownAtRef.current = Date.now();
    const t = timingRef.current;
    if (t) {
      timingRef.current = null;
      const total = Date.now() - t.closedAt;
      console.log(`SA-TIMING mic=${t.micMs} speech=${t.speechMs} total=${total} answer=${v.phase}`);
      if (TIMINGS) setDevText((d) => `${d}${d ? ' · ' : ''}total ${(total / 1000).toFixed(1)} s from mic closed to answer`);
    }
    if (v.phase === 'done') buzz('confirm');
    else if (['notUnderstood', 'nothingHeard', 'problem', 'cancelled'].includes(v.phase)) buzz('reject');
    let finished = true;
    if (v.say) {
      if (hasVoice()) {
        setSpeaking(true);
        finished = await say(v.say); // false = stopped by a tap (barge-in)
        setSpeaking(false);
      } else AccessibilityInfo.announceForAccessibility(v.say);
    }
    if (!isCurrent(run)) return;
    if (v.phase === 'closed') {
      navigation.goBack();
      return;
    }
    if (v.micOpen && finished && AppState.currentState === 'active') beginListening(run);
  };

  // ----- 2. Open the mic -----
  const beginListening = async (run: number) => {
    stopSaying(); // SenseAgent never talks while the mic is open
    setWork('starting');
    setNudge(false);
    ringScale.setValue(1);
    try {
      await waitForRecorder();
      if (await AccessibilityInfo.isScreenReaderEnabled()) {
        AccessibilityInfo.announceForAccessibility('Listening. Speak now.');
        await wait(TALKBACK_SETTLE_MS);
      }
      if (!isCurrent(run)) return;
      await tone('micOn');
      if (!isCurrent(run)) return;
      buzz('confirm');
      trackerRef.current = new VoiceTracker(Date.now());
      detectorRef.current = hasVad() ? new SpeechDetector(Date.now()) : null;
      startRecording();
      recordingRef.current = true;
      micOpenedAtRef.current = Date.now();
      setWork('recording');
      later(listenRules.maxMs + 2000, () => finishListening(run, 'limit'));
    } catch (e) {
      if (isCurrent(run)) {
        console.warn('SenseAgent mic problem:', errorText(e));
        setWork('micNeeded');
      }
    }
  };

  const onSoundPiece = (piece: string) => {
    const tracker = trackerRef.current;
    if (!recordingRef.current || !tracker) return;
    const db = levelDbFromBase64(piece);
    const now = Date.now();
    const { level, event } = tracker.feed(db, now);
    if (!reduceMotionRef.current) {
      Animated.timing(ringScale, { toValue: 1 + RING_GROW * level, duration: 100, useNativeDriver: true }).start();
    }
    if (TIMINGS && now - devShownAtRef.current > 250) {
      devShownAtRef.current = now;
      setDevText(`Sound ${Math.round(db)} dB · speech above ${Math.round(tracker.speechBarDb)} dB · ${tracker.speechStarted ? 'speech heard' : 'no speech yet'}`);
    }
    // With the VAD, SPEECH vs NOISE decides when the user has finished; the loudness rule only moves the
    // ring, shows the nudge and keeps the 20 s limit. Without the VAD file, the loudness rule decides.
    const detector = detectorRef.current;
    if (detector) detector.feed(piece, now);
    if (detector && VAD_MODE === 'on') {
      if (event === 'nudge' && !detector.speechStarted) setNudge(true);
      else if (event === 'timeLimit') finishListening(runRef.current, 'limit');
      else if (detector.event === 'finished') finishListening(runRef.current, 'quiet');
      else if (detector.event === 'nothingHeard') finishListening(runRef.current, 'nothing');
      return;
    }
    if (event === 'nudge') setNudge(true);
    else if (event === 'finished') finishListening(runRef.current, 'quiet');
    else if (event === 'timeLimit') finishListening(runRef.current, 'limit');
    else if (event === 'nothingHeard') finishListening(runRef.current, 'nothing');
  };

  // ----- 3. Close the mic → words (Module 1) → the session -----
  const finishListening = async (run: number, why: StopWhy) => {
    if (!isCurrent(run) || !recordingRef.current) return;
    recordingRef.current = false;
    if (detectorRef.current) console.log(detectorRef.current.report(why, Date.now()));
    const spokeMs = Date.now() - micOpenedAtRef.current;
    clearTimers();
    ringScale.setValue(1);
    setDevText('');
    try {
      const filePath = await stopRecorder();
      if (!isCurrent(run)) return;
      tone('micOff');
      if (why === 'nothing') {
        await hearAndShow(run, null);
        return;
      }
      timingRef.current = { closedAt: Date.now(), micMs: spokeMs, speechMs: 0 };
      setWork('understanding');
      const words = await transcribe(run, filePath, `mic open ${(spokeMs / 1000).toFixed(1)} s, closed by ${STOP_TEXT[why]}`);
      if (words === undefined || !isCurrent(run)) return;
      await hearAndShow(run, words);
    } catch (e) {
      if (isCurrent(run)) {
        console.warn('SenseAgent mic problem:', errorText(e));
        await hearAndShow(run, null);
      }
    }
  };

  const transcribe = async (run: number, filePath: string, micInfo: string): Promise<string | undefined> => {
    const t0 = Date.now();
    later(STILL_WORKING_MS, () => isCurrent(run) && setStillWorking(true));
    later(GIVE_UP_MS, () => jobRef.current?.stop());
    try {
      const engine = getSpeech();
      const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
      const job = engine.transcribe(uri);
      jobRef.current = job;
      const { text, isAborted, cutMs } = await job.promise;
      jobRef.current = null;
      clearTimers();
      if (!isCurrent(run)) return undefined;
      if (isAborted) return ''; // too slow: treated like nothing heard (the ladder asks again)
      const speechMs = Date.now() - t0;
      if (timingRef.current) timingRef.current.speechMs = speechMs;
      if (TIMINGS) {
        const load = brainTimes();
        setDevText(
          `${engine.name} · ${micInfo}${cutMs ? ` · ${(cutMs / 1000).toFixed(1)} s of silence cut` : ''} · words ready ${speechMs} ms after the mic closed` +
            (load ? ` · loaded at start: speech ${load.speechMs} ms, planner ${load.plannerMs} ms` : ''),
        );
      }
      return cleanTranscript(text);
    } catch (e) {
      jobRef.current = null;
      console.warn('SenseAgent speech problem:', errorText(e));
      return '';
    }
  };

  const hearAndShow = async (run: number, words: string | null) => {
    if (words) setHeardText(words);
    setWork('thinking');
    later(STILL_WORKING_MS, () => isCurrent(run) && setStillWorking(true));
    let v: AgentView;
    try {
      v = await session.hear(words);
    } catch (e) {
      console.warn('SenseAgent session problem:', errorText(e)); // never leave the user on "Thinking…"
      v = session.view();
    }
    if (isCurrent(run)) await present(v);
  };

  // ----- 4. Buttons (every tap stops the voice and closes an open mic first) -----
  const press = async (button: ScreenButton, option?: number) => {
    if (busyRef.current) return; // shaky hands: the second tap does nothing
    if (button === 'yes' && Date.now() - shownAtRef.current < QUICK_TAP_MS) return;
    busyRef.current = true;
    const run = ++runRef.current;
    clearTimers();
    stopSaying();
    if (recordingRef.current) {
      recordingRef.current = false;
      await stopRecorder().catch(() => undefined);
      tone('micOff');
    }
    try {
      if (button === 'allowContacts' && session.contactsAreBlocked) {
        busyRef.current = false;
        Linking.openSettings(); // Android no longer asks: send the user to Settings (resumed in the AppState effect)
        return;
      }
      const v = await session.tap(button, option);
      if (isCurrent(run)) await present(v);
    } catch (e) {
      busyRef.current = false;
      console.warn('SenseAgent tap problem:', errorText(e));
    }
  };

  // Barge-in by tap: SenseAgent is still talking, the user already knows the answer
  const answerNow = () => {
    stopSaying();
    if (view?.micOpen && work === 'view') beginListening(++runRef.current);
  };

  const startFresh = () => {
    stopSaying();
    setHeardText('');
    seenEventsRef.current = session.events.length;
    present(session.start());
  };

  // ----- Microphone permission -----
  const checkMicThenStart = async () => {
    try {
      if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) startFresh();
      else setWork('micNeeded');
    } catch {
      setWork('micNeeded');
    }
  };
  const askForMic = async () => {
    stopSaying();
    if (micBlocked) {
      Linking.openSettings();
      return;
    }
    const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    if (answer === PermissionsAndroid.RESULTS.GRANTED) startFresh();
    else if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) setMicBlocked(true);
  };

  const latest = useRef({ onSoundPiece, checkMicThenStart, present });
  latest.current = { onSoundPiece, checkMicThenStart, present };

  useEffect(() => {
    setSoundListener((piece) => latest.current.onSoundPiece(piece));
    latest.current.checkMicThenStart();
    return () => {
      runRef.current++;
      stopSaying();
      timersRef.current.forEach(clearTimeout);
      if (recordingRef.current) {
        recordingRef.current = false;
        stopRecorder().catch(() => undefined);
      }
      jobRef.current?.stop().catch(() => undefined);
      try {
        getPlanner().stopCompletion().catch(() => undefined);
      } catch {
        // planner not loaded
      }
    };
  }, []);

  // Back from Android Settings (blocked microphone or contacts): check again and go on
  const watchSettings = (work === 'micNeeded' && micBlocked) || (work === 'view' && view?.phase === 'contactsNeeded' && session.contactsAreBlocked);
  useEffect(() => {
    if (!watchSettings) return;
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active') return;
      if (work === 'micNeeded') latest.current.checkMicThenStart();
      else latest.current.present(await session.contactsAllowed());
    });
    return () => sub.remove();
  }, [watchSettings, work]);

  // Back from another app (Maps, the dialer, WhatsApp) with tasks still waiting: ask about the next one
  // (Bible v1.4 §2). Only when SenseAgent is showing a finished screen, never in the middle of listening.
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (state) => {
      if (state !== 'active' || work !== 'view' || view?.phase !== 'done') return;
      const next = await session.resume();
      if (next) latest.current.present(next);
    });
    return () => sub.remove();
  }, [work, view, session]);

  // Screens fade in (300 ms); off with "Remove animations"
  const fadeKey = work === 'view' ? `view-${view?.phase}` : work;
  useEffect(() => {
    if (reduceMotion || work === 'recording' || work === 'starting') {
      fade.setValue(1);
      return;
    }
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: motion.medium, easing: Easing.bezier(...motion.easingEmphasized), useNativeDriver: true }).start();
  }, [fadeKey, reduceMotion, fade]);

  // ----- What the screen shows -----
  let title = '';
  let text = '';
  let sub = '';
  let middle: React.ReactNode = null;
  let buttons: React.ReactNode = null;
  let wideGap = false;
  const v = view;
  const goBack = () => navigation.goBack();
  const heardBox = heardText ? (
    <View style={styles.heardBox}>
      <Text style={styles.heardLabel}>You said:</Text>
      <Text style={styles.heardText}>“{heardText}”</Text>
    </View>
  ) : null;
  const micButton = (label: string, act: () => void) => <PillButton label={label} icon={<MicIcon color={c.onAccent} size={28} />} onPress={act} />;
  const cancelButton = (act: () => void) => <PillButton label="Cancel" variant="danger" icon={<CloseIcon color={c.onDanger} />} onPress={act} />;
  const optionButtons = (options: AgentView['options']) =>
    (options ?? []).map((o, i) => (
      <PillButton
        key={o.id}
        label={(options ?? []).filter((x) => x.name === o.name).length > 1 ? `${o.name}, ${showNumber(o.number)}` : o.name}
        variant="outline"
        onPress={() => press('option', i)}
      />
    ));
  // What the open mic is answering, shown above the listening ring
  const context = (): [string, string] => {
    if (!v) return ['', ''];
    if (v.listeningFor === 'confirm') return [v.confirm?.question ?? '', 'Say yes, no, or what to change.'];
    if (v.listeningFor === 'choose') return ['Which one?', 'Say the name, first, second or third, or another full name.'];
    if (v.listeningFor === 'ask') return [v.question ?? '', 'Say your answer.'];
    if (v.phase === 'done' || v.phase === 'time' || v.phase === 'answer') return ['Anything else?', 'Say what you need, or say no thanks.'];
    return ['', ''];
  };

  if (work === 'starting') {
    title = 'Getting ready…';
    sub = 'One moment.';
    middle = <VoiceRing listening={false} scale={ringScale} />;
    buttons = cancelButton(goBack);
  } else if (work === 'micNeeded') {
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
  } else if (work === 'recording') {
    const [q, hint] = context();
    title = 'Listening…';
    text = q;
    sub = nudge ? 'I’m listening. Please speak.' : hint || 'Speak now. I stop by myself when you finish.';
    middle = <VoiceRing listening scale={ringScale} />;
    if (v?.listeningFor === 'confirm') {
      wideGap = true;
      buttons = (
        <>
          <PillButton label="Yes" onPress={() => press('yes')} />
          <PillButton label="No" variant="outline" onPress={() => press('no')} />
        </>
      );
    } else if (v?.listeningFor === 'choose') {
      buttons = (
        <>
          {optionButtons(v.options)}
          {cancelButton(() => press('cancel'))}
        </>
      );
    } else {
      buttons = (
        <PillButton
          label="Stop"
          variant="danger"
          icon={<StopIcon color={c.onDanger} />}
          hint="Stops listening and uses what you said"
          onPress={() => finishListening(runRef.current, 'button')}
        />
      );
    }
  } else if (work === 'understanding' || work === 'thinking') {
    title = stillWorking ? 'Still working…' : work === 'understanding' ? 'Understanding your words…' : 'Thinking…';
    sub = work === 'understanding' ? 'Please wait. This takes a few seconds.' : 'Working out what to do.';
    middle = (
      <View style={styles.stack}>
        {work === 'thinking' ? heardBox : null}
        <ThinkingDots still={reduceMotion} />
      </View>
    );
    buttons = cancelButton(goBack);
  } else if (v) {
    switch (v.phase) {
      case 'confirm':
        title = v.confirm?.question ?? '';
        sub = v.confirm?.detail ? showNumber(v.confirm.detail) : '';
        middle = heardBox;
        wideGap = true;
        buttons = (
          <>
            <PillButton label="Yes" onPress={() => press('yes')} />
            <PillButton label="No" variant="outline" onPress={() => press('no')} />
            {v.buttons.includes('answer') && !v.micOpen ? micButton('Speak', () => press('answer')) : null}
          </>
        );
        break;
      case 'choose':
        title = 'Which one?';
        text = v.say || (v.options ?? []).map((o) => spokenName(o.name)).join(', ');
        buttons = (
          <>
            {optionButtons(v.options)}
            {/* After 3 failed tries the mic stops opening by itself: a mic button keeps voice-only users going
                (the only screen that can show 5 controls; Design Rules §5 exception, S9) */}
            {v.buttons.includes('answer') && !v.micOpen ? micButton('Speak', () => press('answer')) : null}
            {cancelButton(() => press('cancel'))}
          </>
        );
        break;
      case 'ask':
        title = v.question ?? '';
        text = v.say && v.say !== v.question ? v.say : '';
        middle = heardBox;
        buttons = (
          <>
            {micButton('Answer', () => press('answer'))}
            {cancelButton(() => press('cancel'))}
          </>
        );
        break;
      case 'time':
      case 'answer':
        title = v.timeSentence ?? '';
        sub = v.phase === 'time' ? 'From your phone’s clock.' : '';
        middle = heardBox;
        buttons = (
          <>
            {micButton('Speak again', () => press('speakAgain'))}
            <PillButton label="Home" variant="outline" onPress={() => press('home')} />
          </>
        );
        break;
      case 'done':
        title = v.done?.title ?? '';
        text = v.done?.text ?? '';
        sub = v.done?.sub ?? '';
        buttons = (
          <>
            {micButton('Speak again', startFresh)}
            <PillButton label="OK" variant="outline" onPress={() => press('ok')} />
          </>
        );
        break;
      case 'cancelled':
        title = 'Okay, nothing was done.';
        buttons = (
          <>
            {micButton('Speak again', () => press('speakAgain'))}
            <PillButton label="Home" variant="outline" onPress={() => press('home')} />
          </>
        );
        break;
      case 'contactsNeeded':
        title = 'Contacts needed';
        text = session.contactsAreBlocked
          ? 'Contacts are turned off for SenseAgent. Tap Open settings, then Permissions, then Contacts, and choose Allow.'
          : 'To call or message people by name, SenseAgent needs to read the contacts on this phone.';
        sub = 'Your contacts stay on this phone. Nothing is sent to the internet.';
        buttons = (
          <>
            <PillButton label={session.contactsAreBlocked ? 'Open settings' : 'Allow contacts'} onPress={() => press('allowContacts')} />
            <PillButton label="Not now" variant="outline" onPress={() => press('notNow')} />
          </>
        );
        break;
      case 'problem':
        title = v.problem && COULD_NOT_FINISH.has(v.problem) ? 'I couldn’t finish' : 'Sorry, something went wrong';
        text = v.say;
        buttons = (
          <>
            {micButton('Try again', () => press('tryAgain'))}
            <PillButton label="Home" variant="outline" onPress={() => press('home')} />
          </>
        );
        break;
      case 'notUnderstood':
      case 'nothingHeard':
      case 'notFound':
        title = v.phase === 'nothingHeard' ? 'I didn’t hear anything' : 'Sorry, I didn’t catch that';
        text = v.say;
        middle = v.phase === 'nothingHeard' ? null : heardBox;
        buttons = (
          <>
            {micButton('Try again', () => press('tryAgain'))}
            {cancelButton(() => press(v.phase === 'notFound' ? 'home' : 'cancel'))}
          </>
        );
        break;
      default: // 'listening' with a short reply ("Hello! What can I do for you?"), or closing
        title = v.say || 'Listening…';
        middle = <VoiceRing listening={false} scale={ringScale} />;
        buttons = cancelButton(goBack);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <Animated.View style={[styles.fill, { opacity: fade }]}>
        <ScrollView contentContainerStyle={styles.page}>
          <View style={styles.top} accessibilityLiveRegion="polite">
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            {text ? <Text style={styles.text}>{text}</Text> : null}
            {sub ? <Text style={styles.sub}>{sub}</Text> : null}
            {TIMINGS && devText ? <Text style={styles.dev}>{devText}</Text> : null}
          </View>
          {middle ? <View style={styles.middle}>{middle}</View> : null}
          {/* Barge-in by tap (Design §12): while SenseAgent asks a question, one tap answers at once */}
          {speaking && v?.micOpen && work === 'view' ? (
            <Pressable onPress={answerNow} style={styles.tapToTalk} accessibilityRole="button" accessibilityLabel="Answer now">
              <Text style={styles.tapToTalkText}>Tap here to answer now</Text>
            </Pressable>
          ) : null}
          <View style={[styles.bottom, wideGap && styles.bottomWide]}>{buttons}</View>
        </ScrollView>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background },
  fill: { flex: 1 },
  page: { flexGrow: 1, justifyContent: 'space-between', padding: size.screenPadding, paddingTop: 40, gap: 32 },
  top: { gap: 16 },
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  text: { fontFamily: font.regular, fontSize: font.body, color: c.text },
  sub: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  dev: { fontFamily: font.regular, fontSize: font.minimum, color: c.textSecondary },
  middle: { alignItems: 'center' },
  stack: { alignSelf: 'stretch', alignItems: 'center', gap: 24 },
  heardBox: { alignSelf: 'stretch', gap: 8 },
  heardLabel: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
  heardText: { fontFamily: font.bold, fontSize: font.heard, color: c.accent },
  tapToTalk: {
    alignSelf: 'stretch',
    minHeight: 74,
    borderRadius: 37,
    borderWidth: size.borderWidth,
    borderColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  tapToTalkText: { fontFamily: font.bold, fontSize: font.button, color: c.accent },
  bottom: { gap: size.gap },
  bottomWide: { gap: 24 },
});
