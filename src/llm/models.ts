// Models live in the app's private storage, copied there with adb + run-as
// (same method as the Whisper model). Not bundled in the APK.
export const MODEL_DIR = 'file:///data/user/0/com.senseagent/files/models/';

export type LlmModel = {
  id: string;
  label: string;
  file: string;
};

// Hands-on candidates for the Module 2 comparison.
// Start with the proposal baseline; others are added as their files are downloaded.
export const MODELS: LlmModel[] = [
  { id: 'qwen3-1.7b', label: 'Qwen3-1.7B (Q4_K_M)', file: 'Qwen3-1.7B-Q4_K_M.gguf' },
];
