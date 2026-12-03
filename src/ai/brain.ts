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
import { loadSpeechEngine, pickAppEngine, type SpeechEngine } from '../audio/speechEngine';
import { loadVad } from '../audio/vad';
import { understand } from '../agent/understand';
import { NO_STATE } from '../agent/commandPrompt';

export const PLANNER_FILE = 'Qwen3-1.7B-Q4_K_M.gguf'; // Module 2 winner (the base model)
// 3 Dec 2026: the SenseAgent fine-tune (v3.1, LoRA, 34.9 MB), trained on the FYP lab PC on 1 Dec.
// Base + add-on together = the fine-tuned model (96.1% on the locked test). Copied with adb + run-as.
export const ADAPTER_FILE = 'senseagent-v31-lora.gguf';
const USE_VAD = false;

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
      planner = await step('Planning model', () =>
        initLlama({ model: MODEL_DIR + PLANNER_FILE, ...LLM_INIT, lora_list: [{ path: MODEL_DIR + ADAPTER_FILE, scaled: 1.0 }] }),
      );
      // The Silero noise detector stays OFF until its sound format is checked on the phone (3 Dec fix):
      // whisper.rn 0.7.4's native VAD expects a different input than vad.ts sends, so listening never
      // ended. Without it, the old loudness rule decides when the user has finished (as before zip 1).
      if (USE_VAD) await loadVad(MODEL_DIR);
    }
    t.plannerMs = Date.now() - t0;
    t0 = Date.now();
    // Warm-up: the first call loads the weights into memory, so the user's first command is fast.
    onStep?.('warmup');
    const ready = planner;
    await step('Warm-up', () => understand(ready, NO_STATE, 'what time is it'));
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
