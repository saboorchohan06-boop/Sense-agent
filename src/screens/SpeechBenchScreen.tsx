// src/screens/SpeechBenchScreen.tsx
// Speech Test (developer screen, debug builds only). Module 1 proof, like the Module 2 Benchmark.
// 1) RECORD: each speaker reads the 20 test commands once. Files are kept on the phone.
// 2) TEST: every speech model listens to exactly the SAME recordings.
//    We count its mistakes (WER) and time it, then save JSON + CSV in files/results/.
// Same recorder and same auto-stop rules as the Speak screen, so the test matches real use.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, PermissionsAndroid, Platform } from 'react-native';
import { DocumentDirectoryPath, copyFile, mkdir, writeFile } from '@dr.pogodin/react-native-fs';
import { themes, defaultTheme, size, font } from '../theme/theme';
import PillButton from '../components/PillButton';
import { setSoundListener, startRecording, stopRecorder, waitForRecorder, withTimeout } from '../audio/recorder';
import { CLEANUP_VERSION, VoiceTracker, cleanTranscript, levelDbFromBase64, listenRules } from '../audio/listening';
import {
  ENGINES,
  isInstalled,
  loadSpeechEngine,
  type EngineId,
  type EngineInfo,
  type SpeechEngine,
  type SpeechJob,
} from '../audio/speechEngine';
import {
  OWN_COMMANDS,
  SPEAKERS,
  ensureAsrFolders,
  listOwnRecordings,
  listPublicClips,
  ownPath,
  type AsrItem,
} from '../eval/asrTestset';
import { normalizeForWer, totalWer, werCounts, werOf, type WerCounts } from '../eval/wer';

const c = themes[defaultTheme];

const ITEM_TIMEOUT_MS = 60000; // one recording may take at most 60 s to turn into words
const RESULTS_DIR = `${DocumentDirectoryPath}/results`;

type RecState = 'idle' | 'starting' | 'recording' | 'saving';
type StopWhy = 'button' | 'quiet' | 'limit' | 'nothing';

// One line of the result file: one recording, heard by one engine
type Row = {
  key: string;
  group: 'own' | 'public';
  speaker: string;
  id: string;
  said: string; // the correct text
  heard: string; // what the engine wrote (after removing [BLANK_AUDIO] etc.)
  saidWords: string; // after normalising (what WER really compares)
  heardWords: string;
  sub: number;
  del: number;
  ins: number;
  refWords: number;
  wer: number;
  ms: number; // time to turn this recording into words
  audioSec: number;
  error: string;
};

// One engine's final score
type RunSummary = {
  engineId: EngineId;
  label: string;
  items: number;
  wer: number | null; // all recordings together
  ownWer: number | null;
  publicWer: number | null;
  perfect: number; // recordings with zero mistakes
  medianMs: number;
  maxMs: number;
  loadMs: number;
  rtf: number; // real-time factor: seconds of work per second of speech (below 1 = faster than speech)
  file: string; // where the result was saved
};

// ---------- Small helpers ----------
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

const median = (list: number[]) => {
  if (list.length === 0) return 0;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

const pct = (x: number | null) => (x === null ? '–' : `${(x * 100).toFixed(1)}%`);

// File-name safe time: 2026-11-23T10-15-30
const fileStamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// CSV cell: wrap in quotes, double any quotes inside (so commas in sentences are safe)
const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
const toCsv = (header: string[], lines: (string | number)[][]) =>
  [header, ...lines].map((l) => l.map(cell).join(',')).join('\n') + '\n';

const groupWer = (rows: Row[], group?: 'own' | 'public') => {
  const pick = group ? rows.filter((r) => r.group === group) : rows;
  if (pick.length === 0) return null;
  return totalWer(pick.map((r): WerCounts => ({ sub: r.sub, del: r.del, ins: r.ins, refWords: r.refWords })));
};

function summarize(info: EngineInfo, rows: Row[], loadMs: number, file: string): RunSummary {
  const times = rows.map((r) => r.ms);
  const audio = rows.reduce((a, r) => a + r.audioSec, 0);
  const work = times.reduce((a, t) => a + t, 0) / 1000;
  return {
    engineId: info.id,
    label: info.label,
    items: rows.length,
    wer: groupWer(rows),
    ownWer: groupWer(rows, 'own'),
    publicWer: groupWer(rows, 'public'),
    perfect: rows.filter((r) => r.sub + r.del + r.ins === 0).length,
    medianMs: median(times),
    maxMs: times.length ? Math.max(...times) : 0,
    loadMs,
    rtf: audio > 0 ? work / audio : 0,
    file,
  };
}

async function askMicOnce(): Promise<boolean> {
  if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) return true;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

// ---------- The screen ----------
export default function SpeechBenchScreen() {
  // Record part
  const [speaker, setSpeaker] = useState('S1');
  const [index, setIndex] = useState(0); // which of the 20 sentences
  const [recState, setRecState] = useState<RecState>('idle');
  const [recMsg, setRecMsg] = useState('');
  const [liveText, setLiveText] = useState('');
  const [own, setOwn] = useState<AsrItem[]>([]);
  const [publicItems, setPublicItems] = useState<AsrItem[]>([]);
  const [publicNote, setPublicNote] = useState('');

  // Test part
  const [installed, setInstalled] = useState<Partial<Record<EngineId, boolean>>>({});
  const [chosen, setChosen] = useState<EngineId>('parakeet');
  const [testing, setTesting] = useState(false);
  const [progress, setProgress] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [worst, setWorst] = useState<{ label: string; rows: Row[] } | null>(null);

  // Memory that does not redraw the screen
  const runRef = useRef(0); // ticket: only the newest recording may change the screen
  const recordingRef = useRef(false);
  const trackerRef = useRef<VoiceTracker | null>(null);
  const targetRef = useRef({ speaker: 'S1', id: 'R01', index: 0 }); // where this recording will be saved
  const startedAtRef = useRef(0);
  const safetyRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveShownAtRef = useRef(0);
  const stopTestRef = useRef(false);
  const jobRef = useRef<SpeechJob | null>(null);
  const engineRef = useRef<SpeechEngine | null>(null);
  const aliveRef = useRef(true);

  const sentence = OWN_COMMANDS[index];
  const recordedIds = new Set(own.filter((i) => i.speaker === speaker).map((i) => i.id));
  const busy = recState !== 'idle' || testing;

  // ----- Load what is on the phone -----
  const refreshFiles = async () => {
    const ownList = await listOwnRecordings();
    const pub = await listPublicClips();
    if (!aliveRef.current) return;
    setOwn(ownList);
    setPublicItems(pub.items);
    setPublicNote(pub.problem ?? '');
  };

  // ----- RECORD: open the mic -----
  const startRec = async () => {
    if (busy) return;
    setRecMsg('');
    if (!(await askMicOnce())) {
      setRecMsg('The microphone permission is needed to record.');
      return;
    }
    const run = ++runRef.current;
    targetRef.current = { speaker, id: sentence.id, index };
    setRecState('starting');
    try {
      await waitForRecorder(); // the last recording must be fully closed first
      if (run !== runRef.current) return;
      trackerRef.current = new VoiceTracker(Date.now());
      startRecording();
      recordingRef.current = true;
      startedAtRef.current = Date.now();
      setLiveText('Speak now');
      setRecState('recording');
      // Safety net: stop at the time limit even if sound pieces stop arriving
      safetyRef.current = setTimeout(() => finishRec(run, 'limit'), listenRules.maxMs + 2000);
    } catch (e) {
      setRecState('idle');
      setRecMsg(`Microphone problem: ${errorText(e)}`);
    }
  };

  // ----- RECORD: every small piece of sound -----
  const onSoundPiece = (piece: string) => {
    const tracker = trackerRef.current;
    if (!recordingRef.current || !tracker) return;
    const db = levelDbFromBase64(piece);
    const now = Date.now();
    const { event } = tracker.feed(db, now);
    if (now - liveShownAtRef.current > 250) {
      liveShownAtRef.current = now;
      setLiveText(`${Math.round(db)} dB · ${tracker.speechStarted ? 'speech heard' : 'speak now'}`);
    }
    if (event === 'finished') finishRec(runRef.current, 'quiet');
    else if (event === 'timeLimit') finishRec(runRef.current, 'limit');
    else if (event === 'nothingHeard') finishRec(runRef.current, 'nothing');
  };

  // ----- RECORD: close the mic and keep the file -----
  const finishRec = async (run: number, why: StopWhy) => {
    if (run !== runRef.current || !recordingRef.current) return; // already closed
    recordingRef.current = false;
    if (safetyRef.current) clearTimeout(safetyRef.current);
    const seconds = ((Date.now() - startedAtRef.current) / 1000).toFixed(1);
    const target = targetRef.current;
    setRecState('saving');
    setLiveText('');
    try {
      const wavPath = await stopRecorder(); // after this line the mic is fully closed
      if (!aliveRef.current) return;
      if (why === 'nothing') {
        setRecMsg('No speech was heard, so nothing was saved. Try again.');
        return;
      }
      await ensureAsrFolders();
      await copyFile(wavPath, ownPath(target.speaker, target.id)); // replaces an older take
      setRecMsg(`Saved ${target.speaker}_${target.id} · ${seconds} s · stopped by ${why}`);
      await refreshFiles();
      // move to the next sentence, so the speaker can just keep going
      if (target.index < OWN_COMMANDS.length - 1) setIndex(target.index + 1);
    } catch (e) {
      setRecMsg(`Could not save: ${errorText(e)}`);
    } finally {
      if (aliveRef.current) setRecState('idle');
    }
  };

  // ----- TEST: one engine on every recording -----
  const testOneEngine = async (info: EngineInfo, items: AsrItem[], stamp: string): Promise<RunSummary | null> => {
    setProgress(`${info.label}: loading the model…`);
    const t0 = Date.now();
    let engine: SpeechEngine;
    try {
      engine = await loadSpeechEngine(info);
    } catch (e) {
      setTestMsg(`${info.label} could not load: ${errorText(e)}`);
      return null;
    }
    engineRef.current = engine;
    const loadMs = Date.now() - t0;
    const rows: Row[] = [];
    try {
      for (let i = 0; i < items.length; i++) {
        if (stopTestRef.current) break;
        const item = items[i];
        setProgress(`${info.label}: ${i + 1} of ${items.length} · ${item.key}`);
        const started = Date.now();
        let heard = '';
        let error = '';
        const job = engine.transcribe(`file://${item.path}`);
        jobRef.current = job;
        try {
          const result = await withTimeout(job.promise, ITEM_TIMEOUT_MS, 'took longer than 60 s');
          if (result.isAborted) break; // the Stop button was pressed
          heard = cleanTranscript(result.text);
        } catch (e) {
          error = errorText(e);
          // make sure the engine is free before the next recording
          await withTimeout(job.stop(), 5000, 'stop').catch(() => undefined);
          await withTimeout(job.promise, 5000, 'stop').catch(() => undefined);
        }
        jobRef.current = null;
        const ms = Date.now() - started;
        const counts = werCounts(item.text, heard);
        rows.push({
          key: item.key,
          group: item.group,
          speaker: item.speaker,
          id: item.id,
          said: item.text,
          heard,
          saidWords: normalizeForWer(item.text).join(' '),
          heardWords: normalizeForWer(heard).join(' '),
          ...counts,
          wer: werOf(counts),
          ms,
          audioSec: Math.round(item.audioSec * 100) / 100,
          error,
        });
      }
    } finally {
      jobRef.current = null;
      engineRef.current = null;
      await engine.release().catch(() => undefined); // free the RAM before the next engine
    }
    if (rows.length < items.length) return null; // stopped half-way: a partial score would mislead

    const base = `asr_${info.id}_${stamp}`;
    const summary = summarize(info, rows, loadMs, `results/${base}.json`);
    await mkdir(RESULTS_DIR);
    const header = Object.keys(rows[0]) as (keyof Row)[];
    await writeFile(
      `${RESULTS_DIR}/${base}.json`,
      JSON.stringify(
        {
          test: 'Module 1 speech-to-text (WER)',
          date: new Date().toISOString(),
          androidApi: Platform.Version,
          engine: info,
          textCleanup: CLEANUP_VERSION, // which cleaning rules were used (see listening.ts)
          itemTimeoutMs: ITEM_TIMEOUT_MS,
          summary,
          rows,
        },
        null,
        2,
      ),
      'utf8',
    );
    await writeFile(`${RESULTS_DIR}/${base}.csv`, toCsv(header, rows.map((r) => header.map((h) => r[h]))), 'utf8');
    if (!aliveRef.current) return summary;
    setRuns((old) => [...old.filter((r) => r.engineId !== info.id), summary]); // newest result per engine
    setWorst({ label: info.label, rows: [...rows].sort((a, b) => b.wer - a.wer).slice(0, 5) });
    return summary;
  };

  // ----- TEST: one or several engines, one after another (never two in RAM together) -----
  const runTests = async (list: EngineInfo[]) => {
    if (busy) return;
    const items = [...own, ...publicItems];
    if (items.length === 0) {
      setTestMsg('There is nothing to test yet. Record some sentences first.');
      return;
    }
    if (list.length === 0) {
      setTestMsg('No model file is on the phone yet.');
      return;
    }
    stopTestRef.current = false;
    setTesting(true);
    setTestMsg('');
    const stamp = fileStamp();
    const done: RunSummary[] = [];
    try {
      for (const info of list) {
        if (stopTestRef.current) break;
        const s = await testOneEngine(info, items, stamp);
        if (s) done.push(s);
      }
      // One small table comparing all engines of this run (for the report)
      if (done.length > 0) {
        const header = ['engine', 'items', 'wer', 'ownWer', 'publicWer', 'perfect', 'medianMs', 'maxMs', 'loadMs', 'rtf', 'file'];
        const lines = done.map((s) => [
          s.label,
          s.items,
          s.wer ?? '',
          s.ownWer ?? '',
          s.publicWer ?? '',
          s.perfect,
          s.medianMs,
          s.maxMs,
          s.loadMs,
          s.rtf.toFixed(3),
          s.file,
        ]);
        await writeFile(`${RESULTS_DIR}/asr_summary_${stamp}.csv`, toCsv(header, lines), 'utf8');
      }
      if (!aliveRef.current) return;
      setTestMsg(
        stopTestRef.current
          ? 'Stopped. Engines that did not finish were not saved.'
          : `Done. Saved in files/results/ (asr_summary_${stamp}.csv)`,
      );
    } catch (e) {
      if (aliveRef.current) setTestMsg(`Test problem: ${errorText(e)}`);
    } finally {
      if (aliveRef.current) {
        setTesting(false);
        setProgress('');
      }
    }
  };

  const stopTests = () => {
    stopTestRef.current = true;
    jobRef.current?.stop().catch(() => undefined);
    setProgress('Stopping…');
  };

  // Listeners are set up once, but must call the NEWEST version of our functions
  const latest = useRef({ onSoundPiece });
  latest.current = { onSoundPiece };

  // ----- When the screen opens / closes -----
  useEffect(() => {
    aliveRef.current = true;
    setSoundListener((piece) => latest.current.onSoundPiece(piece));
    ensureAsrFolders()
      .then(refreshFiles)
      .catch((e) => setRecMsg(`Could not read the test folder: ${errorText(e)}`));
    Promise.all(ENGINES.map(async (e) => [e.id, await isInstalled(e)] as const)).then((pairs) => {
      if (!aliveRef.current) return;
      const map = Object.fromEntries(pairs) as Partial<Record<EngineId, boolean>>;
      setInstalled(map);
      const first = ENGINES.find((e) => map[e.id]);
      if (first && !map.parakeet) setChosen(first.id);
    });

    return () => {
      aliveRef.current = false;
      runRef.current++;
      stopTestRef.current = true;
      if (safetyRef.current) clearTimeout(safetyRef.current);
      if (recordingRef.current) {
        recordingRef.current = false;
        stopRecorder().catch(() => undefined);
      }
      jobRef.current?.stop().catch(() => undefined);
      // the running test loop releases its own engine when it ends
    };
  }, []); // [] = run once when the screen opens

  // ---------- Drawing ----------
  const installedEngines = ENGINES.filter((e) => installed[e.id]);
  const speakerCount = (s: string) => own.filter((i) => i.speaker === s).length;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.page}>
      {/* ===== 1. RECORD ===== */}
      <Text style={styles.h1} accessibilityRole="header">
        1. Record the test sentences
      </Text>
      <Text style={styles.small}>Who is speaking? (S1 = you, S2–S5 = family)</Text>
      <View style={styles.wrap}>
        {SPEAKERS.map((s) => (
          <Chip
            key={s}
            label={`${s} · ${speakerCount(s)}/20`}
            selected={s === speaker}
            disabled={busy}
            onPress={() => {
              setSpeaker(s);
              setIndex(0);
              setRecMsg('');
            }}
          />
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.small}>
          {sentence.id} of R20 · {recordedIds.has(sentence.id) ? 'already recorded (recording again replaces it)' : 'not recorded yet'}
        </Text>
        <Text style={styles.sentence}>“{sentence.text}”</Text>
        <Text style={styles.small}>Read it in your normal voice. The mic stops by itself 2 s after you finish.</Text>
      </View>

      {recState === 'recording' ? (
        <PillButton label="Stop" variant="danger" onPress={() => finishRec(runRef.current, 'button')} />
      ) : (
        <PillButton
          label={recState === 'idle' ? `Record ${sentence.id}` : 'Please wait…'}
          onPress={startRec}
          hint="Opens the microphone and records this sentence"
        />
      )}
      {liveText ? <Text style={styles.live}>{liveText}</Text> : null}
      {recMsg ? <Text style={styles.msg}>{recMsg}</Text> : null}

      <View style={styles.row}>
        <View style={styles.half}>
          <PillButton label="Back" variant="outline" height="small" onPress={() => !busy && setIndex((i) => Math.max(0, i - 1))} />
        </View>
        <View style={styles.half}>
          <PillButton
            label="Next"
            variant="outline"
            height="small"
            onPress={() => !busy && setIndex((i) => Math.min(OWN_COMMANDS.length - 1, i + 1))}
          />
        </View>
      </View>
      <View style={styles.wrap}>
        {OWN_COMMANDS.map((cmd, i) => (
          <Chip
            key={cmd.id}
            label={cmd.id}
            selected={i === index}
            done={recordedIds.has(cmd.id)}
            disabled={busy}
            onPress={() => setIndex(i)}
          />
        ))}
      </View>
      <Text style={styles.small}>Mint = recorded for {speaker}. Outline = still to record.</Text>

      {/* ===== 2. TEST ===== */}
      <Text style={[styles.h1, styles.gapTop]} accessibilityRole="header">
        2. Test the speech models
      </Text>
      <Text style={styles.body}>
        Test set: {own.length} own recordings + {publicItems.length} public clips
      </Text>
      {publicNote ? <Text style={styles.msg}>Public clips: {publicNote}</Text> : null}

      <View style={styles.wrap}>
        {ENGINES.map((e) => (
          <Chip
            key={e.id}
            label={installed[e.id] ? e.label : `${e.label} (not on phone)`}
            selected={e.id === chosen}
            disabled={busy || !installed[e.id]}
            onPress={() => setChosen(e.id)}
          />
        ))}
      </View>

      {testing ? (
        <PillButton label="Stop the test" variant="danger" onPress={stopTests} />
      ) : (
        <>
          <PillButton
            label="Test the chosen model"
            onPress={() => runTests(ENGINES.filter((e) => e.id === chosen && installed[e.id]))}
          />
          <PillButton
            label={`Test all ${installedEngines.length} on the phone`}
            variant="outline"
            onPress={() => runTests(installedEngines)}
          />
        </>
      )}
      {progress ? <Text style={styles.live}>{progress}</Text> : null}
      {testMsg ? <Text style={styles.msg}>{testMsg}</Text> : null}

      {/* ===== 3. RESULTS ===== */}
      {runs.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.h2}>Results (lower WER = better)</Text>
          {runs.map((r) => (
            <View key={r.engineId} style={styles.result}>
              <Text style={styles.body}>{r.label}</Text>
              <Text style={styles.small}>
                WER {pct(r.wer)} (own {pct(r.ownWer)} · public {pct(r.publicWer)}) · perfect {r.perfect}/{r.items}
              </Text>
              <Text style={styles.small}>
                Speed: median {r.medianMs} ms · slowest {r.maxMs} ms · RTF {r.rtf.toFixed(2)} · model load {r.loadMs} ms
              </Text>
              <Text style={styles.small}>Saved: {r.file}</Text>
            </View>
          ))}
        </View>
      )}

      {worst && (
        <View style={styles.card}>
          <Text style={styles.h2}>Hardest 5 for {worst.label}</Text>
          {worst.rows.map((r) => (
            <View key={r.key} style={styles.result}>
              <Text style={styles.small}>
                {r.key} · WER {pct(r.wer)} · {r.ms} ms{r.error ? ` · ${r.error}` : ''}
              </Text>
              <Text style={styles.small}>Said: {r.said}</Text>
              <Text style={styles.heard}>Heard: {r.heard || '(nothing)'}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

// A small selectable box (speaker, sentence, engine)
function Chip({
  label,
  selected,
  done,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  done?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}${done ? ', recorded' : ''}`}
      accessibilityState={{ selected, disabled: !!disabled }}
      style={[styles.chip, done && styles.chipDone, selected && styles.chipSelected, disabled && styles.chipDisabled]}
    >
      <Text style={[styles.chipText, done && styles.chipTextDone]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  page: { padding: size.gap, gap: 12, paddingBottom: 48 },
  h1: { fontFamily: font.bold, fontSize: font.body, color: c.text },
  h2: { fontFamily: font.bold, fontSize: font.minimum, color: c.text },
  body: { fontFamily: font.regular, fontSize: font.minimum, color: c.text },
  small: { fontFamily: font.regular, fontSize: font.minimum, color: c.textSecondary },
  sentence: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  heard: { fontFamily: font.regular, fontSize: font.minimum, color: c.accent },
  live: { fontFamily: font.regular, fontSize: font.minimum, color: c.accent },
  msg: { fontFamily: font.regular, fontSize: font.minimum, color: c.text },
  gapTop: { marginTop: 24 },
  card: {
    backgroundColor: c.surface,
    borderRadius: size.radiusCard,
    padding: size.gap,
    gap: 8,
  },
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: size.minTouch,
    minWidth: size.minTouch,
    paddingHorizontal: 14,
    borderRadius: size.minTouch / 2,
    borderWidth: size.borderWidth,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipDone: { backgroundColor: c.accent, borderColor: c.accent },
  chipSelected: { borderColor: c.text, borderWidth: 4 },
  chipDisabled: { opacity: 0.45 },
  chipText: { fontFamily: font.bold, fontSize: font.minimum, color: c.text },
  chipTextDone: { color: c.onAccent },
  result: { gap: 2, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.border },
});
