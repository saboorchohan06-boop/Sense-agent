// src/audio/speechEngine.ts
// ONE place that lists the speech-to-text models and decides which one the app uses.
// All of them run inside whisper.rn (already installed, v0.7.4), fully on the phone, offline.
// Model files are copied to the phone with adb + run-as (not bundled in the APK).
import { initWhisper, initParakeet } from 'whisper.rn';
import { DocumentDirectoryPath, exists, readFile, writeFile } from '@dr.pogodin/react-native-fs';
import { base64ToBytes } from './listening';
import { bytesToBase64, trimWav } from './trim';

// Whisper's "prompt": words it should expect, so it spells rare names correctly
// (OpenAI's Whisper prompting guide). Kept short: long prompts can make Whisper invent words.
// Parakeet has no prompt option. Later, the user's real contact names go here (Module 5).
export const WHISPER_PROMPT =
  'Call, message, WhatsApp, alarm, reminder, medicine. Ammi, Abbu, Ali, Dr. Rana, Saboor.';

export type EngineId = 'whisper-base' | 'whisper-base-prompt' | 'whisper-small' | 'parakeet' | 'parakeet-cut';

export type EngineInfo = {
  id: EngineId;
  label: string;
  kind: 'whisper' | 'parakeet';
  file: string; // file name inside files/models/ on the phone
  prompt?: string; // Whisper only
  cutSilence?: boolean; // Step 11: cut the quiet before/after the speech first (src/audio/trim.ts)
};

// Every engine the Speech Test screen can compare
export const ENGINES: EngineInfo[] = [
  { id: 'whisper-base', label: 'Whisper base.en', kind: 'whisper', file: 'ggml-base.en-q8_0.bin' }, // 82 MB
  { id: 'whisper-base-prompt', label: 'Whisper base.en + word list', kind: 'whisper', file: 'ggml-base.en-q8_0.bin', prompt: WHISPER_PROMPT },
  { id: 'whisper-small', label: 'Whisper small.en', kind: 'whisper', file: 'ggml-small.en-q8_0.bin' }, // 264 MB
  { id: 'parakeet', label: 'NVIDIA Parakeet v3', kind: 'parakeet', file: 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin' }, // 669 MB
  // Step 11: the SAME model file, but the silence is cut first. On the Speech Test screen it is
  // compared with plain Parakeet on the same 936 recordings: same words, less time?
  { id: 'parakeet-cut', label: 'Parakeet v3 + silence cut', kind: 'parakeet', file: 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin', cutSilence: true },
];

// The Speak screen uses the FIRST engine in this list whose model file is on the phone.
// After the speech test, put the winner first.
// Step 11 (26 Nov): Parakeet + silence cut first. To measure "before" in the release build,
// set CUT_SILENCE = false (then the app uses plain Parakeet).
export const CUT_SILENCE = true;
export const APP_ENGINE_ORDER: EngineId[] = CUT_SILENCE ? ['parakeet-cut', 'whisper-base'] : ['parakeet', 'whisper-base'];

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
export type SpeechResult = { text: string; isAborted: boolean; cutMs?: number }; // cutMs: silence cut (Step 11)
export type SpeechJob = {
  stop: () => Promise<void>; // cancel this transcription
  promise: Promise<SpeechResult>;
};

// Step 11: read the recording, cut the quiet edges (trim.ts), save the shorter copy.
// Anything unexpected → use the original recording (never lose the user's words because of this).
const CUT_FILE = `${DocumentDirectoryPath}/senseagent_cut.wav`;
export async function cutSilence(fileUri: string): Promise<{ uri: string; cutMs: number }> {
  try {
    const path = fileUri.replace(/^file:\/\//, '');
    const out = trimWav(base64ToBytes(await readFile(path, 'base64')));
    if (!out) return { uri: fileUri, cutMs: 0 };
    await writeFile(CUT_FILE, bytesToBase64(out.bytes), 'base64');
    return { uri: `file://${CUT_FILE}`, cutMs: out.cutMs };
  } catch {
    return { uri: fileUri, cutMs: 0 };
  }
}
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
        if (!e.cutSilence) {
          const job = ctx.transcribe(fileUri, { maxThreads: 4 });
          return { stop: job.stop, promise: job.promise.then((r) => ({ text: r.result, isAborted: r.isAborted })) };
        }
        // Cut first, then transcribe. Stop works in both parts (before or during the model's work).
        let stopped = false;
        let job: ReturnType<typeof ctx.transcribe> | null = null;
        const promise = cutSilence(fileUri).then(async ({ uri, cutMs }): Promise<SpeechResult> => {
          if (stopped) return { text: '', isAborted: true, cutMs };
          job = ctx.transcribe(uri, { maxThreads: 4 });
          const r = await job.promise;
          return { text: r.result, isAborted: r.isAborted, cutMs };
        });
        return {
          stop: async () => {
            stopped = true;
            await job?.stop();
          },
          promise,
        };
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
