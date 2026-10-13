import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, Switch } from 'react-native';
import { initLlama } from 'llama.rn';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { MODELS, MODEL_DIR } from '../llm/models';
import { SYSTEM_PROMPT, PLAN_SCHEMA, parsePlan, type Plan } from '../llm/prompt';
import { errorText } from '../utils/errorText';

type Props = NativeStackScreenProps<RootStackParamList, 'LlmTest'>;

// The type of the object initLlama() gives back (the loaded model)
type LlamaCtx = Awaited<ReturnType<typeof initLlama>>;

const model = MODELS[0];

export default function LlmTestScreen({ navigation }: Props) {
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelLoadMs, setModelLoadMs] = useState<number | null>(null);

  const [input, setInput] = useState('Call my son.');
  const [constrained, setConstrained] = useState(false); // false = mode A (prompt only), true = mode B (JSON schema)
  const [isRunning, setIsRunning] = useState(false);

  const [rawOutput, setRawOutput] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [runMs, setRunMs] = useState<number | null>(null);
  const [tokensPerSec, setTokensPerSec] = useState<number | null>(null);
  // Where the time went: reading the prompt vs writing the answer
  const [timingDetail, setTimingDetail] = useState<string | null>(null);

  const llamaRef = useRef<LlamaCtx | null>(null);

  // Load the LLM once when the screen opens; free its RAM when the screen closes
  useEffect(() => {
    let cancelled = false;

    const loadModel = async () => {
      const t0 = Date.now();
      try {
        const ctx = await initLlama({
          model: MODEL_DIR + model.file,
          n_ctx: 2048,   // room for the system prompt + command + answer
          n_threads: 4,  // phone CPU threads used for inference
        });
        if (cancelled) {
          await ctx.release();
          return;
        }
        llamaRef.current = ctx;
        setModelLoadMs(Date.now() - t0);
        setModelStatus('ready');
      } catch (e) {
        console.warn('LLM load failed:', e);
        if (!cancelled) {
          setModelStatus('error');
          setModelError(errorText(e));
        }
      }
    };

    loadModel();

    return () => {
      cancelled = true;
      llamaRef.current?.release();
      llamaRef.current = null;
    };
  }, []);

  const runCommand = async () => {
    const ctx = llamaRef.current;
    if (!ctx || !input.trim()) return;

    setIsRunning(true);
    setRawOutput(null);
    setPlan(null);
    setRunMs(null);
    setTokensPerSec(null);
    setTimingDetail(null);

    const t0 = Date.now();
    try {
      const result = await ctx.completion({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: input.trim() },
        ],
        n_predict: 128,          // a plan is short; stops runaway output
        temperature: 0,          // always pick the most likely token = repeatable results
        jinja: true,             // use the model's own chat template
        enable_thinking: false,  // Qwen3 "thinking" off: much faster, not needed here
        ...(constrained
          ? { response_format: { type: 'json_schema' as const, json_schema: { schema: PLAN_SCHEMA, strict: true } } }
          : {}),
      });
      const text = (result.content || result.text || '').trim();
      setRawOutput(text);
      setPlan(parsePlan(text));
      setRunMs(Date.now() - t0);
      setTokensPerSec(result.timings?.predicted_per_second ?? null);
      const t = result.timings;
      if (t) {
        setTimingDetail(
          `prompt: ${t.prompt_n} tokens in ${Math.round(t.prompt_ms)} ms (cached ${t.cache_n}) · ` +
            `answer: ${t.predicted_n} tokens in ${Math.round(t.predicted_ms)} ms`,
        );
      }
    } catch (e) {
      console.warn('LLM completion failed:', e);
      setRawOutput(`Error: ${errorText(e)}`);
    } finally {
      setIsRunning(false);
    }
  };

  const canRun = modelStatus === 'ready' && !isRunning;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>LLM Test</Text>
      <Text style={styles.status}>
        {model.label}: <Text style={styles.bold}>{modelStatus}</Text>
        {modelLoadMs !== null ? `  (loaded in ${modelLoadMs} ms)` : ''}
      </Text>
      {modelError && <Text style={styles.error}>{modelError}</Text>}

      <TextInput
        style={styles.input}
        value={input}
        onChangeText={setInput}
        placeholder="Type a command"
        multiline
      />

      <View style={styles.row}>
        <Text style={styles.status}>Constrained JSON (mode B)</Text>
        <Switch value={constrained} onValueChange={setConstrained} />
      </View>

      <Pressable
        style={[styles.button, !canRun ? styles.disabled : null]}
        onPress={runCommand}
        disabled={!canRun}
      >
        <Text style={styles.buttonText}>{isRunning ? 'Thinking...' : 'Run'}</Text>
      </Pressable>

      {rawOutput !== null && (
        <View style={styles.box}>
          <Text style={styles.label}>Raw model output:</Text>
          <Text style={styles.mono}>{rawOutput}</Text>

          <Text style={styles.label}>Parsed plan:</Text>
          <Text style={plan ? styles.mono : styles.error}>
            {plan ? JSON.stringify(plan, null, 2) : 'Invalid JSON'}
          </Text>

          {runMs !== null && (
            <Text style={styles.timing}>
              {runMs} ms total
              {tokensPerSec !== null ? ` · ${tokensPerSec.toFixed(1)} tokens/s` : ''} (debug build)
            </Text>
          )}
          {timingDetail !== null && <Text style={styles.timing}>{timingDetail}</Text>}
        </View>
      )}

      <Pressable style={[styles.button, styles.backButton]} onPress={() => navigation.goBack()}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, alignItems: 'center', padding: 24 },
  title: { fontSize: 20, marginBottom: 16 },
  status: { fontSize: 15, marginBottom: 12, textAlign: 'center' },
  bold: { fontWeight: 'bold' },
  error: { fontSize: 13, color: '#8B2635', marginBottom: 12, textAlign: 'center' },
  input: { width: '100%', borderWidth: 1, borderColor: '#9AA5B8', borderRadius: 8, padding: 12, fontSize: 16, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  button: { backgroundColor: '#1F3864', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 8, marginBottom: 16 },
  disabled: { backgroundColor: '#9AA5B8' },
  backButton: { backgroundColor: '#555' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  box: { width: '100%', backgroundColor: '#F1F3F7', borderRadius: 8, padding: 16, marginBottom: 16 },
  label: { fontSize: 13, color: '#555', marginTop: 8, marginBottom: 4 },
  mono: { fontFamily: 'monospace', fontSize: 13 },
  timing: { fontSize: 12, color: '#555', marginTop: 10 },
});