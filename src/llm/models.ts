// Models live in the app's private storage, copied there with adb + run-as
// (same method as the Whisper model). Not bundled in the APK.
export const MODEL_DIR = 'file:///data/user/0/com.senseagent/files/models/';

// Same settings for EVERY model = fair comparison.
// n_ctx = the model's "notepad" size in tokens. Our task needs ~400
// (instructions ~255 + command ~20 + answer up to 128), so 1024 is plenty
// and uses less RAM than 2048.
export const LLM_INIT = {
  n_ctx: 1024,
  n_threads: 4,
};

export type LlmModel = {
  id: string;
  label: string;
  file: string;
};

// Hands-on candidates for the Module 2 comparison.
// More are added here as their files are downloaded to the phone.
export const MODELS: LlmModel[] = [
  { id: 'qwen3-1.7b', label: 'Qwen3-1.7B (Q4_K_M)', file: 'Qwen3-1.7B-Q4_K_M.gguf' },
  { id: 'qwen3.5-2b', label: 'Qwen3.5-2B (Q4_K_M)', file: 'Qwen_Qwen3.5-2B-Q4_K_M.gguf' },
  { id: 'lfm2.5-1.2b', label: 'LFM2.5-1.2B (Q4_K_M)', file: 'LFM2.5-1.2B-Instruct-Q4_K_M.gguf' },
  { id: 'llama3.2-1b', label: 'Llama-3.2-1B (Q4_K_M)', file: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf' },
  { id: 'smollm2-1.7b', label: 'SmolLM2-1.7B (Q4_K_M)', file: 'smollm2-1.7b-instruct-q4_k_m.gguf' },
  // Deliberately above the ~1.5 GB budget: measures the RAM ceiling on the phone
  { id: 'gemma4-e2b', label: 'Gemma 4 E2B (Q4_0)', file: 'gemma-4-E2B-it-Q4_0.gguf' },
];