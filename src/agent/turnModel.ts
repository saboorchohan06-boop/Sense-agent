// src/agent/turnModel.ts
// S9: the two kinds of model call of the v2 agent. Same settings as runCommand() in
// src/llm/complete.ts (n_predict 128, temperature 0, the model's chat template, no thinking);
// only the system prompt (V2_SYSTEM_PROMPT) and the grammar differ.
//   runPlanV2: a new command  → {"intent", "slots"} (B3 plan grammar)
//   runTurn:   a reply        → {"act", ...}        (the turn grammar of that question)
import type { LlamaCtx } from '../llm/complete';
import { PLAN_GRAMMAR, parsePlan, type Plan } from '../llm/prompt';
import { TURN_GRAMMAR, V2_SYSTEM_PROMPT, parseTurn, type TurnAct, type TurnState } from './turnPrompt';

export type ModelTimes = { ms: number; promptTokens: number; cachedTokens: number; answerTokens: number };

async function ask(ctx: LlamaCtx, user: string, grammar: string): Promise<{ raw: string } & ModelTimes> {
  const t0 = Date.now();
  const result = await ctx.completion({
    messages: [
      { role: 'system', content: V2_SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
    n_predict: 128,
    temperature: 0,
    jinja: true,
    enable_thinking: false,
    grammar,
  });
  const t = result.timings;
  return {
    raw: (result.content || result.text || '').trim(),
    ms: Date.now() - t0,
    promptTokens: t?.prompt_n ?? 0,
    cachedTokens: t?.cache_n ?? 0,
    answerTokens: t?.predicted_n ?? 0,
  };
}

export async function runPlanV2(ctx: LlamaCtx, text: string): Promise<{ raw: string; plan: Plan | null } & ModelTimes> {
  const r = await ask(ctx, text, PLAN_GRAMMAR);
  return { ...r, plan: parsePlan(r.raw) };
}

export async function runTurn(ctx: LlamaCtx, state: TurnState, message: string): Promise<{ raw: string; act: TurnAct | null } & ModelTimes> {
  const r = await ask(ctx, message, TURN_GRAMMAR[state]);
  return { ...r, act: parseTurn(r.raw, state) };
}
