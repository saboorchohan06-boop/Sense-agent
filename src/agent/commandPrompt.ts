// src/agent/commandPrompt.ts
// The exact text the fine-tuned model reads, byte for byte the same as prompt_format.py on the
// training PC (checked by __tests__/commandPrompt.test.ts against golden_prompts.jsonl).
// No system prompt: the model learned the job in training (v3.1), so the prompt is short and fast.
//   task:  what SenseAgent is doing now      (e.g. message who="Qasim" text="I am outside")
//   asked: what SenseAgent just asked        (none | confirm | which | 1 name … | ask <slot> | anything_else)
//   heard: what the speech model wrote
export type PromptState = {
  task: string; // 'none' or one command line
  asked: string; // none | confirm | which | ask who | ask text | ask time | ask date | ask place | ask app | ask title | anything_else
  options: string[]; // names read aloud at "which"
  more: boolean; // more names than were read aloud
};

export const NO_STATE: PromptState = { task: 'none', asked: 'none', options: [], more: false };

export function userContent(state: PromptState, heard: string): string {
  let asked = state.asked;
  if (asked === 'which') {
    const opts = state.options.map((o, i) => `${i + 1} ${o}`).join(' | ');
    asked = `which | ${opts}${state.more ? ' | more names' : ''}`;
  }
  return `task: ${state.task}\nasked: ${asked}\nheard: ${heard.trim()}`;
}

// Qwen3 chat template, non-thinking mode (empty think block), no system prompt.
export function chatText(state: PromptState, heard: string): string {
  return `<|im_start|>user\n${userContent(state, heard)}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n`;
}
