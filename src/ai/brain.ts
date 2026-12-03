// src/ai/brain.ts
// SenseAgent's two AI models, loaded ONCE when the app starts and kept for the whole session:
//   - speech model (Module 1): Parakeet, or Whisper if Parakeet's file is missing (src/audio/speechEngine.ts)
//   - planning model (Module 2): Qwen3-1.7B, the winner of our benchmark (claude/Module2_Final_Results.md)
// Before this step the Speak screen loaded the speech model every time it opened.
// Loading once means the user never waits for loading after tapping "Tap and speak".
// Memory: both together use about 3+ GB on the phone (to be measured: dumpsys meminfo).
import { initLlama } from 'llama.rn';
import { LLM_INIT, MODEL_DIR } from '../llm/models';
import type { LlamaCtx } from '../llm/complete';
import { runPlanV2 } from '../agent/turnModel';
import { loadSpeechEngine, pickAppEngine, type SpeechEngine } from '../audio/speechEngine';

export const PLANNER_FILE = 'Qwen3-1.7B-Q4_K_M.gguf'; // Module 2 winner, with the B3 grammar

export type LoadStep = 'speech' | 'planner' | 'warmup';
export type BrainTimes = { speechMs: number; plannerMs: number; warmupMs: number };

let speech: SpeechEngine | null = null;
let planner: LlamaCtx | null = null;
let loading: Promise<BrainTimes> | null = null;
let times: BrainTimes | null = null;

// Says which step failed, so the screen can tell the user (and us) what went wrong
const step = async <T>(name: string, job: () => Promise<T>): Promise<T> => {
  try {
    return await job();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e);
    throw new Error(`${name}: ${msg}`);
  }
};

// Safe to call many times: while loading, everyone gets the same promise; after success it returns at once.
export function loadBrain(onStep?: (s: LoadStep) => void): Promise<BrainTimes> {
  if (times && speech && planner) return Promise.resolve(times);
  if (loading) return loading;
  loading = (async () => {
    const t: BrainTimes = { speechMs: 0, plannerMs: 0, warmupMs: 0 };
    let t0 = Date.now();
    if (!speech) {
      onStep?.('speech');
      speech = await step('Speech model', async () => loadSpeechEngine(await pickAppEngine()));
    }
    t.speechMs = Date.now() - t0;
    t0 = Date.now();
    if (!planner) {
      onStep?.('planner');
      planner = await step('Planning model', () => initLlama({ model: MODEL_DIR + PLANNER_FILE, ...LLM_INIT }));
    }
    t.plannerMs = Date.now() - t0;
    t0 = Date.now();
    // Warm-up (same as the benchmark): Qwen reads its long instructions once now and keeps them
    // in its "notepad" (KV cache), so the user's first real command is fast.
    // S9: the v2 agent uses ONE prompt for every turn (src/agent/turnPrompt.ts), so that prompt is warmed up.
    onStep?.('warmup');
    const ready = planner;
    await step('Warm-up', () => runPlanV2(ready, 'Warm up.'));
    t.warmupMs = Date.now() - t0;
    times = t;
    return t;
  })();
  // If loading fails, forget this attempt, so "Try again" really tries again
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

export function getSpeech(): SpeechEngine {
  if (!speech) throw new Error('The speech model is not loaded yet');
  return speech;
}

export function getPlanner(): LlamaCtx {
  if (!planner) throw new Error('The planning model is not loaded yet');
  return planner;
}

export function brainTimes(): BrainTimes | null {
  return times;
}
