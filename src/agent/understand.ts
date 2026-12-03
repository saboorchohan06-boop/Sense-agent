// src/agent/understand.ts
// One call to the fine-tuned model (Qwen3-1.7B + the SenseAgent v3.1 LoRA add-on) on the phone.
// The prompt is built by commandPrompt.ts (byte-identical to training), the grammar (commandGrammar.ts,
// generated from the training data) lets ONLY valid command lines out, and temperature 0 makes the
// answer repeatable. n_probs gives the model's own probability for its first word, which the agent
// uses as the yes-confidence (safety: an unsure "yes" is asked again).
import type { LlamaCtx } from '../llm/complete';
import { COMMAND_GRAMMAR } from './commandGrammar';
import { parseCommands } from './commands';
import { chatText, type PromptState } from './commandPrompt';
import type { ModelAnswer } from './agentSession';

export const N_PREDICT = 160; // 4 commands with long messages fit (Audit §9.4)

export async function understand(ctx: LlamaCtx, state: PromptState, heard: string): Promise<ModelAnswer> {
  const t0 = Date.now();
  const result = await ctx.completion({
    prompt: chatText(state, heard),
    n_predict: N_PREDICT,
    temperature: 0,
    grammar: COMMAND_GRAMMAR,
    stop: ['<|im_end|>'],
    n_probs: 3,
  });
  const raw = (result.text || result.content || '').trim();
  return { commands: parseCommands(raw), raw, ms: Date.now() - t0, yesProb: firstWordProb(result.completion_probabilities, 'yes') };
}

// Probability that the answer starts with `word` (null-safe; undefined when the runtime gives none)
export function firstWordProb(probs: { probs: { tok_str: string; prob: number }[] }[] | undefined, word: string): number | undefined {
  const first = probs?.[0]?.probs;
  if (!first?.length) return undefined;
  const hit = first.find((p) => p.tok_str.trim().toLowerCase() === word);
  return hit ? hit.prob : 0;
}
