// src/audio/speechEngine.ts
// ONE place that lists the speech-to-text models and decides which one the app uses.
// All of them run inside whisper.rn (already installed, v0.7.4), fully on the phone, offline.
// Model files are copied to the phone with adb + run-as (not bundled in the APK).
import { initWhisper, initParakeet } from 'whisper.rn';
import { DocumentDirectoryPath, exists } from '@dr.pogodin/react-native-fs';

// Whisper's "prompt": words it should expect, so it spells rare names correctly
// (OpenAI's Whisper prompting guide). Kept short: long prompts can make Whisper invent words.
// Parakeet has no prompt option. Later, the user's real contact names go here (Module 5).
export const WHISPER_PROMPT =
  'Call, message, WhatsApp, alarm, reminder, medicine. Ammi, Abbu, Ali, Dr. Rana, Saboor.';

export type EngineId = 'whisper-base' | 'whisper-base-prompt' | 'whisper-small' | 'parakeet';

export type EngineInfo = {
  id: EngineId;
  label: string;
  kind: 'whisper' | 'parakeet';
  file: string; // file name inside files/models/ on the phone
  prompt?: string; // Whisper only
};

// Every engine the Speech Test screen can compare
export const ENGINES: EngineInfo[] = [
  { id: 'whisper-base', label: 'Whisper base.en', kind: 'whisper', file: 'ggml-base.en-q8_0.bin' }, // 82 MB
  { id: 'whisper-base-prompt', label: 'Whisper base.en + word list', kind: 'whisper', file: 'ggml-base.en-q8_0.bin', prompt: WHISPER_PROMPT },
  { id: 'whisper-small', label: 'Whisper small.en', kind: 'whisper', file: 'ggml-small.en-q8_0.bin' }, // 264 MB
  { id: 'parakeet', label: 'NVIDIA Parakeet v3', kind: 'parakeet', file: 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin' }, // 669 MB
];

// The Speak screen uses the FIRST engine in this list whose model file is on the phone.
// After the speech test, put the winner first.
export const APP_ENGINE_ORDER: EngineId[] = ['parakeet', 'whisper-base'];

const MODEL_DIR = `${DocumentDirectoryPath}/models/`;

export const isInstalled = (e: EngineInfo) => exists(MODEL_DIR + e.file);

export async function pickAppEngine(): Promise<EngineInfo> {
  for (const id of APP_ENGINE_ORDER) {
    const e = ENGINES.find((x) => x.id === id);
    if (e && (await isInstalled(e))) return e;
  }
  // nothing found: try Whisper anyway, so the error message names the missing file
  return ENGINES[0];
}

// The same small "shape" for every engine, so screens don't care which one runs
export type SpeechJob = {
  stop: () => Promise<void>; // cancel this transcription
  promise: Promise<{ text: string; isAborted: boolean }>;
};
export type SpeechEngine = {
  id: EngineId;
  name: string; // label, shown in debug lines and result files
  transcribe: (fileUri: string) => SpeechJob;
  release: () => Promise<void>; // free the model's memory
};

export async function loadSpeechEngine(e: EngineInfo): Promise<SpeechEngine> {
  const filePath = 'file://' + MODEL_DIR + e.file;

  if (e.kind === 'parakeet') {
    const ctx = await initParakeet({ filePath });
    return {
      id: e.id,
      name: e.label,
      transcribe: (fileUri) => {
        const job = ctx.transcribe(fileUri, { maxThreads: 4 });
        return { stop: job.stop, promise: job.promise.then((r) => ({ text: r.result, isAborted: r.isAborted })) };
      },
      release: () => ctx.release(),
    };
  }

  const ctx = await initWhisper({ filePath });
  return {
    id: e.id,
    name: e.label,
    transcribe: (fileUri) => {
      const job = ctx.transcribe(fileUri, { language: 'en', ...(e.prompt ? { prompt: e.prompt } : {}) });
      return { stop: job.stop, promise: job.promise.then((r) => ({ text: r.result, isAborted: r.isAborted })) };
    },
    release: () => ctx.release(),
  };
}
