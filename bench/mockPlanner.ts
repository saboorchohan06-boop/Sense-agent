// bench/mockPlanner.ts
// A FAKE planner made of a few text rules. ONLY for checking that the bench machinery works
// (and for unit tests) when no model is running. Its numbers mean nothing about SenseAgent:
// never report results from it. It answers like llama.rn's context, so runCommand() is still used.
import type { LlamaCtx } from '../src/llm/complete';
import { TURN_GRAMMAR, type TurnState } from '../src/agent/turnPrompt';

function hhmm(text: string): string | null {
  const m = text.toLowerCase().match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].startsWith('p')) h += 12;
  return `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
}

const tidy = (s: string) =>
  s
    .replace(/\b(please|for me|now|instead)\b/gi, ' ')
    .replace(/[.?!,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function mockPlan(text: string): { intent: string; slots: Record<string, string> } {
  const t = text.trim();
  const low = t.toLowerCase();
  if (/\b(what time|the time|time now|time please)\b/.test(low)) return { intent: 'get_time', slots: {} };
  if (/\bremind/.test(low)) {
    const slots: Record<string, string> = {};
    const title = low.match(/remind(?:er)?(?: me)?(?: tomorrow)?(?: to)? (.+?)(?: at | tomorrow|$)/);
    if (title && !/^at\b/.test(title[1])) slots.title = tidy(title[1]);
    const time = hhmm(low);
    if (time) slots.time = time;
    if (/\btomorrow\b/.test(low)) slots.date = 'tomorrow';
    return { intent: 'set_reminder', slots };
  }
  if (/\b(alarm|wake me)\b/.test(low)) {
    const time = hhmm(low);
    return { intent: 'set_alarm', slots: time ? { time } : {} };
  }
  const msg = t.match(/\b(?:send (?:a |an )?(?:whatsapp |sms )?(?:message |text )?(?:to )?|message |text |tell |sms |whatsapp )([A-Z][\w.]*(?: [A-Z][\w.]*)?)(?: (?:saying|that|on whatsapp:?|:))?\s*(.*)$/i);
  if (msg && /\b(message|text|tell|sms|whatsapp)\b/i.test(t)) {
    const slots: Record<string, string> = {};
    const who = tidy(msg[1]);
    if (who && !/^(a|an|the|message)$/i.test(who)) slots.contact = who;
    const body = tidy(msg[2] ?? '');
    if (body) slots.message = body;
    if (/\bsms\b/i.test(t)) slots.app = 'sms';
    else if (/\bwhatsapp\b/i.test(t)) slots.app = 'whatsapp';
    return { intent: 'send_message', slots };
  }
  const call = t.match(/\b(?:call|phone|ring)\b\s*(.*)$/i);
  if (call) {
    const who = tidy(call[1]);
    return { intent: 'call_contact', slots: who ? { contact: who } : {} };
  }
  const go = t.match(/\b(?:take me to|directions to|navigate to|go to|way to|get to|route to)\s+(.+)$/i);
  if (go) return { intent: 'navigate_to', slots: { destination: tidy(go[1]) } };
  const open = t.match(/\bopen\s+(?:the\s+)?(.+)$/i);
  if (open) return { intent: 'open_app', slots: { app: tidy(open[1]).toLowerCase() } };
  return { intent: 'unknown', slots: {} };
}

// S9: a fake turn act for the v2 agent (machinery check only; NOT the model's behaviour)
export function mockTurn(state: TurnState, message: string): Record<string, unknown> {
  const reply = (message.match(/^Reply: (.*)$/m)?.[1] ?? '').trim();
  const low = reply.toLowerCase();
  if (state === 'command') {
    if (/\b(hello|hi|salam|good morning|how are you)\b/.test(low)) return { act: 'chat' };
    if (/\b(weather|music|song|torch|flashlight|joke|cricket|volume|pizza|food|capital|cab|taxi|careem|news)\b/.test(low)) return { act: 'out_of_scope' };
    return { act: 'unclear' };
  }
  const plan = mockPlan(reply);
  if (/^(yes|yeah|okay|ok|sure)\b/.test(low) && !/\b(no|not|but)\b/.test(low)) return state === 'confirm' ? { act: 'yes' } : { act: 'unclear' };
  if (plan.intent !== 'unknown' && /^(call|send|set|remind|take|open|directions|navigate|what|message|text)\b/.test(low)) return { act: 'new_task', intent: plan.intent, slots: plan.slots };
  if (state === 'ask') return { act: 'answer', slots: { ...plan.slots, contact: reply.replace(/[.!?]+$/, '') } };
  if (state === 'choose') return { act: 'pick', slots: { contact: reply.replace(/[.!?]+$/, '') } };
  return { act: 'unclear' };
}

const stateOfGrammar = (g?: string): TurnState | null =>
  g ? ((Object.entries(TURN_GRAMMAR).find(([, v]) => v === g)?.[0] as TurnState | undefined) ?? null) : null;

export function mockContext(): LlamaCtx {
  const ctx = {
    async completion(p: { messages: { role: string; content: string }[]; grammar?: string }) {
      const user = p.messages.filter((m) => m.role === 'user').pop()?.content ?? '';
      const state = stateOfGrammar(p.grammar);
      const content = JSON.stringify(state ? mockTurn(state, user) : mockPlan(user));
      return { content, text: content, timings: { prompt_n: 0, cache_n: 0, predicted_n: 0 } };
    },
    async stopCompletion() {},
  };
  return ctx as unknown as LlamaCtx;
}
