import React, { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { initLlama } from 'llama.rn';
import { DocumentDirectoryPath, mkdir, writeFile } from '@dr.pogodin/react-native-fs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { MODELS, MODEL_DIR, LLM_INIT, type LlmModel } from '../llm/models';
import { runCommand, type LlamaCtx } from '../llm/complete';
import { scoreItem, summarize, type Summary, type TestItem, type ItemScore } from '../eval/scoring';
import { errorText } from '../utils/errorText';
import testset from '../eval/testset.json';
import { enableEngineLogs } from '../llm/nativeLog';

type Props = NativeStackScreenProps<RootStackParamList, 'Harness'>;
type Mode = 'A' | 'B';

const ITEMS = testset.items as TestItem[];
const WARMUP_TEXT = 'Warm up.'; // not a test item; only fills the KV cache ("notepad")

// Mode B version 3 = grammar passed directly (prompt identical to mode A) AND slot keys
// allowed in any order. Files get "B3" in their name so they never mix with B (v1) or B2.
const MODE_B_VERSION = 'v3-grammar-same-prompt-any-order';
const B_TAG = 'B3';
const fileTag = (modes: Mode[]) => modes.map(m => (m === 'B' ? B_TAG : m)).join('');

type Row = {
  mode: Mode;
  id: string;
  category: string;
  text: string;
  gold: TestItem['expected'];
  raw: string;
  score: ItemScore;
  ms: number;
  promptTokens: number;
  cachedTokens: number;
  answerTokens: number;
};

type Outcome = {
  model: LlmModel;
  summaries: Partial<Record<Mode, Summary>>;
  modelLoadMs: number | null;
  firstRequestMs: number | null;
  savedPath: string | null;
  error: string | null;
  stopped: boolean;
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

// CSV cell: wrap in quotes, double any quotes inside
const csv = (v: string | number | boolean) => `"${String(v).replace(/"/g, '""').replace(/\n/g, ' ')}"`;

export default function HarnessScreen({ navigation }: Props) {
  const [model, setModel] = useState<LlmModel>(MODELS[0]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [batchLog, setBatchLog] = useState<string[]>([]);

  const stopRef = useRef(false);

  // Runs ONE model on the given modes, saves its files, and always frees its RAM.
  // Never throws: a model that fails to load is reported, so a batch can continue.
  const runModel = async (m: LlmModel, modes: Mode[]): Promise<Outcome> => {
    let ctx: LlamaCtx | null = null;
    const rows: Row[] = [];
    const results: Partial<Record<Mode, Summary>> = {};
    let firstRequestMs: number | null = null;
    let modelLoadMs: number | null = null;

    try {
      // 1. Load the model (same settings for every model)
      setProgress(`${m.label}: loading...`);
      const t0 = Date.now();

      // Diagnostic cable OFF for benchmarks (engine messages can slow it slightly).
      // Remove the two slashes below to turn it back on when debugging a model.
      // await enableEngineLogs();

      ctx = await initLlama({ model: MODEL_DIR + m.file, ...LLM_INIT });
      modelLoadMs = Date.now() - t0;

      for (const mode of modes) {
        // 2. Warm-up: the first request reads the whole system prompt (slow).
        setProgress(`${m.label} · mode ${mode}: warm-up...`);
        const warm = await runCommand(ctx, WARMUP_TEXT, mode === 'B');
        if (firstRequestMs === null) firstRequestMs = warm.ms;

        // 3. Run all 50 test commands
        const modeRows: Row[] = [];
        for (let i = 0; i < ITEMS.length; i++) {
          if (stopRef.current) break;
          const item = ITEMS[i];
          setProgress(`${m.label} · mode ${mode}: ${i + 1}/${ITEMS.length}  "${item.text}"`);
          const r = await runCommand(ctx, item.text, mode === 'B');
          const row: Row = {
            mode,
            id: item.id,
            category: item.category,
            text: item.text,
            gold: item.expected,
            raw: r.raw,
            score: scoreItem(item.expected, r.plan),
            ms: r.ms,
            promptTokens: r.promptTokens,
            cachedTokens: r.cachedTokens,
            answerTokens: r.answerTokens,
          };
          modeRows.push(row);
          rows.push(row);
        }
        results[mode] = summarize(
          modeRows.map(r => ({ gold: r.gold, category: r.category, score: r.score, ms: r.ms })),
        );
        if (stopRef.current) break;
      }

      // 4. Save everything to the app's private folder
      setProgress(`${m.label}: saving...`);
      const dir = `${DocumentDirectoryPath}/results`;
      await mkdir(dir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const base = `${dir}/${m.id}_${fileTag(modes)}_${stamp}`;

      const report = {
        model: m.label,
        file: m.file,
        modes,
        modeBVersion: modes.includes('B') ? MODE_B_VERSION : undefined,
        buildType: __DEV__ ? 'debug' : 'release',
        date: new Date().toISOString(),
        settings: { ...LLM_INIT, temperature: 0, n_predict: 128, enable_thinking: false },
        modelLoadMs,
        firstRequestMs,
        stoppedEarly: stopRef.current,
        summaries: results,
        items: rows,
      };
      await writeFile(`${base}.json`, JSON.stringify(report, null, 2), 'utf8');

      const header = [
        'model', 'mode', 'id', 'category', 'text', 'gold_intent', 'pred_intent', 'valid_json',
        'intent_correct', 'exact_match', 'slot_tp', 'slot_fp', 'slot_fn', 'ms',
        'prompt_tokens', 'cached_tokens', 'answer_tokens', 'raw',
      ].join(',');
      const lines = rows.map(r =>
        [
          m.id, r.mode === 'B' ? B_TAG : r.mode, r.id, r.category, r.text, r.gold.intent, r.score.predIntent,
          r.score.validJson, r.score.intentCorrect, r.score.exactMatch, r.score.slotTP,
          r.score.slotFP, r.score.slotFN, r.ms, r.promptTokens, r.cachedTokens, r.answerTokens, r.raw,
        ].map(csv).join(','),
      );
      await writeFile(`${base}.csv`, [header, ...lines].join('\n'), 'utf8');

      return {
        model: m, summaries: results, modelLoadMs, firstRequestMs,
        savedPath: `${base}.json (+ .csv)`, error: null, stopped: stopRef.current,
      };
    } catch (e) {
      console.warn(`Benchmark failed for ${m.label}:`, e);
      return {
        model: m, summaries: results, modelLoadMs, firstRequestMs,
        savedPath: null, error: errorText(e), stopped: stopRef.current,
      };
    } finally {
      // Always free the model's RAM before the next model loads
      try { await ctx?.release(); } catch { /* already gone */ }
    }
  };

  // One model (the selected one)
  const runOne = async (modes: Mode[]) => {
    stopRef.current = false;
    setBusy(true);
    setBatchLog([]);
    setOutcome(null);
    const o = await runModel(model, modes);
    setOutcome(o);
    setProgress(o.error ? 'Failed.' : o.stopped ? 'Stopped early (partial results saved).' : 'Finished.');
    setBusy(false);
  };

  // ALL models, one after another, with one press. A model that fails is logged and skipped.
  const runAll = async (modes: Mode[]) => {
    stopRef.current = false;
    setBusy(true);
    setOutcome(null);
    const log: string[] = [];
    setBatchLog([]);
    for (const m of MODELS) {
      if (stopRef.current) break;
      const o = await runModel(m, modes);
      setOutcome(o);
      if (o.error) {
        log.push(`✗ ${m.label}: ${o.error}`);
      } else {
        const parts = modes
          .filter(md => o.summaries[md])
          .map(md => {
            const s = o.summaries[md]!;
            return `${md === 'B' ? B_TAG : md}: exact ${pct(s.exactMatch)} · intent ${pct(s.intentAccuracy)} · ${Math.round(s.meanMs)} ms`;
          });
        log.push(`✓ ${m.label} — ${parts.join(' | ')}`);
      }
      setBatchLog([...log]);
    }
    setProgress(stopRef.current ? 'Batch stopped early.' : `Batch finished (${log.length} models).`);
    setBusy(false);
  };

  const renderSummary = (mode: Mode, s: Summary) => (
    <View key={mode} style={styles.box}>
      <Text style={styles.boxTitle}>
        Mode {mode === 'B' ? B_TAG : 'A'} {mode === 'A' ? '(prompt only)' : '(forced JSON, same prompt)'} · {s.n} commands
      </Text>
      <Text style={styles.metric}>Valid JSON: {pct(s.validJsonRate)}</Text>
      <Text style={styles.metric}>Intent accuracy: {pct(s.intentAccuracy)}</Text>
      <Text style={styles.metric}>Intent macro-F1: {pct(s.intentMacroF1)}</Text>
      <Text style={styles.metric}>Slot F1: {pct(s.slotF1)} (P {pct(s.slotPrecision)} · R {pct(s.slotRecall)})</Text>
      <Text style={styles.metric}>Exact match: {pct(s.exactMatch)}</Text>
      <Text style={styles.metric}>Time per command: mean {Math.round(s.meanMs)} ms · median {Math.round(s.medianMs)} ms</Text>
      <Text style={styles.label}>By category (intent acc · exact):</Text>
      {Object.entries(s.byCategory).map(([cat, c]) => (
        <Text key={cat} style={styles.small}>
          {cat} ({c.n}): {pct(c.intentAccuracy)} · {pct(c.exactMatch)}
        </Text>
      ))}
    </View>
  );

  const Btn = ({ label, onPress, wide }: { label: string; onPress: () => void; wide?: boolean }) => (
    <Pressable
      style={[styles.button, wide ? styles.wide : null, busy ? styles.disabled : null]}
      onPress={onPress}
      disabled={busy}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Benchmark</Text>
      <Text style={styles.small}>{ITEMS.length} test commands · {__DEV__ ? 'debug build (times are slower)' : 'release build'}</Text>

      <Text style={styles.label}>All models, one press (keep the phone unlocked and plugged in):</Text>
      <Btn label={`Run B on ALL ${MODELS.length} models`} onPress={() => runAll(['B'])} wide />
      <Btn label={`Run A+B on ALL ${MODELS.length} models`} onPress={() => runAll(['A', 'B'])} wide />

      <Text style={styles.label}>Or one model:</Text>
      {MODELS.map(m => (
        <Pressable
          key={m.id}
          style={[styles.choice, m.id === model.id ? styles.choiceOn : null]}
          onPress={() => setModel(m)}
          disabled={busy}
        >
          <Text style={m.id === model.id ? styles.choiceTextOn : styles.choiceText}>{m.label}</Text>
        </Pressable>
      ))}

      <View style={styles.row}>
        <Btn label="Run A" onPress={() => runOne(['A'])} />
        <Btn label="Run B" onPress={() => runOne(['B'])} />
        <Btn label="Run A+B" onPress={() => runOne(['A', 'B'])} />
      </View>

      {busy && (
        <Pressable style={[styles.button, styles.stopButton]} onPress={() => { stopRef.current = true; }}>
          <Text style={styles.buttonText}>Stop</Text>
        </Pressable>
      )}

      {progress !== '' && <Text style={styles.status}>{progress}</Text>}

      {batchLog.length > 0 && (
        <View style={styles.box}>
          <Text style={styles.boxTitle}>Batch results</Text>
          {batchLog.map((line, i) => (
            <Text key={i} style={line.startsWith('✗') ? styles.errorLeft : styles.metric}>{line}</Text>
          ))}
        </View>
      )}

      {outcome && (
        <>
          <Text style={styles.label}>Last model: {outcome.model.label}</Text>
          {outcome.modelLoadMs !== null && <Text style={styles.small}>Model load: {outcome.modelLoadMs} ms</Text>}
          {outcome.firstRequestMs !== null && (
            <Text style={styles.small}>First request (cold, incl. reading the prompt): {outcome.firstRequestMs} ms</Text>
          )}
          {outcome.error && <Text style={styles.error}>{outcome.error}</Text>}
          {(['A', 'B'] as Mode[]).map(md => (outcome.summaries[md] ? renderSummary(md, outcome.summaries[md]!) : null))}
          {outcome.savedPath && <Text style={styles.small}>Saved: {outcome.savedPath}</Text>}
        </>
      )}

      <Pressable style={[styles.button, styles.backButton]} onPress={() => navigation.goBack()} disabled={busy}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, alignItems: 'center', padding: 20 },
  title: { fontSize: 20, marginBottom: 6 },
  status: { fontSize: 14, marginVertical: 10, textAlign: 'center' },
  label: { fontSize: 13, color: '#555', marginTop: 10, marginBottom: 4, textAlign: 'center' },
  small: { fontSize: 12, color: '#555', marginBottom: 2, textAlign: 'center' },
  error: { fontSize: 13, color: '#8B2635', marginVertical: 8, textAlign: 'center' },
  errorLeft: { fontSize: 13, color: '#8B2635', marginBottom: 4 },
  row: { flexDirection: 'row', gap: 8, marginTop: 14 },
  choice: { borderWidth: 1, borderColor: '#1F3864', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14, marginBottom: 6 },
  choiceOn: { backgroundColor: '#1F3864' },
  choiceText: { color: '#1F3864' },
  choiceTextOn: { color: '#fff' },
  button: { backgroundColor: '#1F3864', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, marginBottom: 10 },
  wide: { alignSelf: 'stretch', alignItems: 'center' },
  disabled: { backgroundColor: '#9AA5B8' },
  stopButton: { backgroundColor: '#8B2635' },
  backButton: { backgroundColor: '#555', marginTop: 10 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  box: { width: '100%', backgroundColor: '#F1F3F7', borderRadius: 8, padding: 14, marginTop: 12 },
  boxTitle: { fontSize: 15, fontWeight: '600', marginBottom: 6 },
  metric: { fontSize: 14, marginBottom: 2 },
});