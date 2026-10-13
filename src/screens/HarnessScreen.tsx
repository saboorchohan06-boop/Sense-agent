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

type Props = NativeStackScreenProps<RootStackParamList, 'Harness'>;
type Mode = 'A' | 'B';

const ITEMS = testset.items as TestItem[];
const WARMUP_TEXT = 'Warm up.'; // not a test item; only fills the KV cache ("notepad")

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

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

// CSV cell: wrap in quotes, double any quotes inside
const csv = (v: string | number | boolean) => `"${String(v).replace(/"/g, '""').replace(/\n/g, ' ')}"`;

export default function HarnessScreen({ navigation }: Props) {
  const [model, setModel] = useState<LlmModel>(MODELS[0]);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'running' | 'saving' | 'done' | 'stopped' | 'error'>('idle');
  const [progress, setProgress] = useState('');
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [coldMs, setColdMs] = useState<number | null>(null);
  const [summaries, setSummaries] = useState<Partial<Record<Mode, Summary>>>({});
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stopRef = useRef(false);
  const busy = phase === 'loading' || phase === 'running' || phase === 'saving';

  const run = async (modes: Mode[]) => {
    stopRef.current = false;
    setError(null);
    setSavedPath(null);
    setSummaries({});
    setLoadMs(null);
    setColdMs(null);

    let ctx: LlamaCtx | null = null;
    const rows: Row[] = [];
    const results: Partial<Record<Mode, Summary>> = {};
    let firstRequestMs: number | null = null;
    let modelLoadMs: number | null = null;

    try {
      // 1. Load the model (same settings for every model)
      setPhase('loading');
      setProgress(`Loading ${model.label}...`);
      const t0 = Date.now();
      ctx = await initLlama({ model: MODEL_DIR + model.file, ...LLM_INIT });
      modelLoadMs = Date.now() - t0;
      setLoadMs(modelLoadMs);

      setPhase('running');
      for (const mode of modes) {
        // 2. Warm-up: the first request reads the whole system prompt (slow).
        //    We time it separately so no test item is unfairly slow.
        setProgress(`Mode ${mode}: warm-up...`);
        const warm = await runCommand(ctx, WARMUP_TEXT, mode === 'B');
        if (firstRequestMs === null) {
          firstRequestMs = warm.ms;
          setColdMs(warm.ms);
        }

        // 3. Run all 50 test commands
        const modeRows: Row[] = [];
        for (let i = 0; i < ITEMS.length; i++) {
          if (stopRef.current) break;
          const item = ITEMS[i];
          setProgress(`Mode ${mode}: ${i + 1}/${ITEMS.length}  "${item.text}"`);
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
        setSummaries({ ...results });
        if (stopRef.current) break;
      }

      // 4. Save everything to the app's private folder
      setPhase('saving');
      setProgress('Saving results...');
      const dir = `${DocumentDirectoryPath}/results`;
      await mkdir(dir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const base = `${dir}/${model.id}_${modes.join('')}_${stamp}`;

      const report = {
        model: model.label,
        file: model.file,
        modes,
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
          model.id, r.mode, r.id, r.category, r.text, r.gold.intent, r.score.predIntent,
          r.score.validJson, r.score.intentCorrect, r.score.exactMatch, r.score.slotTP,
          r.score.slotFP, r.score.slotFN, r.ms, r.promptTokens, r.cachedTokens, r.answerTokens, r.raw,
        ].map(csv).join(','),
      );
      await writeFile(`${base}.csv`, [header, ...lines].join('\n'), 'utf8');

      setSavedPath(`${base}.json (+ .csv)`);
      setPhase(stopRef.current ? 'stopped' : 'done');
      setProgress(stopRef.current ? 'Stopped early (partial results saved).' : 'Finished.');
    } catch (e) {
      console.warn('Benchmark failed:', e);
      setError(errorText(e));
      setPhase('error');
    } finally {
      // Always free the model's RAM
      await ctx?.release();
    }
  };

  const renderSummary = (mode: Mode, s: Summary) => (
    <View key={mode} style={styles.box}>
      <Text style={styles.boxTitle}>Mode {mode} {mode === 'A' ? '(prompt only)' : '(forced JSON)'} · {s.n} commands</Text>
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

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Benchmark</Text>
      <Text style={styles.small}>{ITEMS.length} test commands · {__DEV__ ? 'debug build (times are slower)' : 'release build'}</Text>

      <Text style={styles.label}>Model:</Text>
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
        <Pressable style={[styles.button, busy ? styles.disabled : null]} onPress={() => run(['A'])} disabled={busy}>
          <Text style={styles.buttonText}>Run A</Text>
        </Pressable>
        <Pressable style={[styles.button, busy ? styles.disabled : null]} onPress={() => run(['B'])} disabled={busy}>
          <Text style={styles.buttonText}>Run B</Text>
        </Pressable>
        <Pressable style={[styles.button, busy ? styles.disabled : null]} onPress={() => run(['A', 'B'])} disabled={busy}>
          <Text style={styles.buttonText}>Run A+B</Text>
        </Pressable>
      </View>

      {busy && (
        <Pressable style={[styles.button, styles.stopButton]} onPress={() => { stopRef.current = true; }}>
          <Text style={styles.buttonText}>Stop</Text>
        </Pressable>
      )}

      {progress !== '' && <Text style={styles.status}>{progress}</Text>}
      {loadMs !== null && <Text style={styles.small}>Model load: {loadMs} ms</Text>}
      {coldMs !== null && <Text style={styles.small}>First request (cold, incl. reading the prompt): {coldMs} ms</Text>}
      {error && <Text style={styles.error}>{error}</Text>}

      {(['A', 'B'] as Mode[]).map(mode => (summaries[mode] ? renderSummary(mode, summaries[mode]!) : null))}

      {savedPath && <Text style={styles.small}>Saved: {savedPath}</Text>}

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
  label: { fontSize: 13, color: '#555', marginTop: 10, marginBottom: 4 },
  small: { fontSize: 12, color: '#555', marginBottom: 2, textAlign: 'center' },
  error: { fontSize: 13, color: '#8B2635', marginVertical: 8, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 8, marginTop: 14 },
  choice: { borderWidth: 1, borderColor: '#1F3864', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14, marginBottom: 6 },
  choiceOn: { backgroundColor: '#1F3864' },
  choiceText: { color: '#1F3864' },
  choiceTextOn: { color: '#fff' },
  button: { backgroundColor: '#1F3864', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, marginBottom: 10 },
  disabled: { backgroundColor: '#9AA5B8' },
  stopButton: { backgroundColor: '#8B2635' },
  backButton: { backgroundColor: '#555', marginTop: 10 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  box: { width: '100%', backgroundColor: '#F1F3F7', borderRadius: 8, padding: 14, marginTop: 12 },
  boxTitle: { fontSize: 15, fontWeight: '600', marginBottom: 6 },
  metric: { fontSize: 14, marginBottom: 2 },
});
