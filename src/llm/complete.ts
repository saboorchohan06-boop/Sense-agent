import type { initLlama } from 'llama.rn';
import { SYSTEM_PROMPT, PLAN_GRAMMAR, parsePlan, type Plan } from './prompt';

export type LlamaCtx = Awaited<ReturnType<typeof initLlama>>;

export type CommandResult = {
  raw: string;            // exactly what the model wrote
  plan: Plan | null;      // parsed plan, or null if no valid JSON
  ms: number;             // wall-clock time for this command
  promptTokens: number;   // new prompt tokens the model had to read
  cachedTokens: number;   // prompt tokens reused from the KV cache ("notepad")
  answerTokens: number;   // tokens the model wrote
};

// Runs ONE command through the model. Used by the benchmark harness so every
// model gets identical settings.
// constrained = false → mode A (we ASK for JSON in the prompt)
// constrained = true  → mode B (a grammar FORCES the JSON shape from the first token)
// IMPORTANT: both modes send exactly the same messages and settings; mode B only adds
// the grammar. (Version 1 used response_format, which changed the prompt — see prompt.ts.)
export async function runCommand(
  ctx: LlamaCtx,
  text: string,
  constrained: boolean,
): Promise<CommandResult> {
  const t0 = Date.now();
  const result = await ctx.completion({
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: text },
    ],
    n_predict: 128,          // a plan is short; stops runaway output
    temperature: 0,          // always pick the most likely token = repeatable
    jinja: true,             // use the model's own chat template
    enable_thinking: false,  // no "thinking out loud" (Qwen); ignored by others
    ...(constrained ? { grammar: PLAN_GRAMMAR } : {}),
  });
  const raw = (result.content || result.text || '').trim();
  const t = result.timings;
  return {
    raw,
    plan: parsePlan(raw),
    ms: Date.now() - t0,
    promptTokens: t?.prompt_n ?? 0,
    cachedTokens: t?.cache_n ?? 0,
    answerTokens: t?.predicted_n ?? 0,
  };
}