// src/agent/turnPrompt.ts
// S9: the ONE prompt of the v2 agent, and the grammars that force its answers.
//
// Why one prompt for everything (Agentic Redesign §5):
//   The phone keeps the system prompt in llama.rn's KV cache ("notepad"). Reading ~250 prompt tokens
//   took about 14 s on the Infinix (debug build, 13 Oct), so switching between two system prompts on
//   every turn would make each reply slow. So every call starts with the SAME system prompt:
//     1. a new command  → the user message is just the words (exactly like Module 2, mode B3), and the
//        B3 plan grammar forces {"intent", "slots"}. The first part of the prompt IS the B3 prompt.
//     2. a reply in a conversation → the user message has three lines (Task / Asked / Reply), and a
//        turn-act grammar forces {"act", ...}. Each question gets its own grammar, so only the acts
//        that make sense there can come out (a validity constraint, like the intent list in B3).
// Honesty rule (S9 plan §4): no sentence of the S8 test set and no Module 2 test command is copied
// into this prompt. The examples use names and values that are in neither test.
import { INTENTS, SLOT_KEYS, SYSTEM_PROMPT, type Intent, type Plan } from '../llm/prompt';

export const ACTS = [
  'yes',
  'no',
  'change',
  'answer',
  'pick',
  'new_task',
  'cancel',
  'repeat',
  'chat',
  'out_of_scope',
  'close',
  'unclear',
] as const;
export type Act = (typeof ACTS)[number];

// What SenseAgent is waiting for when the user speaks
export type TurnState = 'command' | 'confirm' | 'ask' | 'choose';

// Which acts each question allows (the grammar lets nothing else out)
export const ACTS_FOR: Record<TurnState, Act[]> = {
  // A new command that the planner could not turn into an action (intent "unknown")
  command: ['chat', 'out_of_scope', 'close', 'unclear'],
  confirm: ['yes', 'no', 'change', 'new_task', 'cancel', 'repeat', 'unclear'],
  ask: ['answer', 'change', 'new_task', 'cancel', 'repeat', 'unclear'],
  choose: ['pick', 'change', 'new_task', 'cancel', 'repeat', 'unclear'],
};

const WITH_SLOTS = new Set<Act>(['change', 'answer', 'pick']);
// A new task can never be "unknown": that is what out_of_scope / unclear are for
const TASK_INTENTS = INTENTS.filter((i) => i !== 'unknown');
export const TURN_SLOT_KEYS = [...SLOT_KEYS, 'position'] as const;

export type TurnAct = { act: Act; intent?: Intent; slots: Record<string, string> };

// Size matters on the phone: the B3 prompt is ~255 tokens (measured 13 Oct); this one is ~640, so with
// a long reply (~100) and the answer (≤128) it stays inside n_ctx 1024 (src/llm/models.ts).
export const V2_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

Replies in a conversation:
If the text has the lines "Task:", "Asked:" and "Reply:", SenseAgent asked the user something and "Reply" is the answer. Then write {"act": "<act>", "slots": {<slot>: <value>}} where act is:
- yes: clearly agrees, do it now
- no: only says no
- change: same task, new details (slots = only the new details)
- answer: gives the detail that was asked (slots = that detail)
- pick: chooses a person from the list: {"position": "1"} (1, 2, 3 or last) or {"contact": "<name said>"}
- new_task: a different action instead; put "intent" before "slots"
- cancel: wants to stop
- repeat: wants to hear the question again
- chat: greeting or small talk
- out_of_scope: a request SenseAgent cannot do
- close: goodbye or thanks
- unclear: anything else, e.g. noise or not English
Example: Task: set_reminder (title: water the plants, time: 17:00) / Reply: the time should be quarter to six -> {"act": "change", "slots": {"time": "17:45"}}
Example: Task: send_message (contact: Junaid) / Asked: What should the message say? / Reply: tell him the shop is closed today -> {"act": "answer", "slots": {"message": "the shop is closed today"}}`;

// ---------- The three lines the model reads for a reply ----------
export function taskLine(plan: Plan | null): string {
  if (!plan) return 'Task: none';
  const details = Object.entries(plan.slots)
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return `Task: ${plan.intent} (${details || 'no details yet'})`;
}

export function turnMessage(plan: Plan | null, asked: string, reply: string): string {
  return [taskLine(plan), `Asked: ${asked || 'nothing yet (SenseAgent is waiting for a command)'}`, `Reply: ${reply}`].join('\n');
}

// ---------- Grammar (GBNF), same style as PLAN_GRAMMAR in src/llm/prompt.ts ----------
const lit = (s: string) => `"\\"${s}\\""`; // GBNF literal for a JSON string, e.g. "\"yes\""

export function turnGrammar(state: TurnState): string {
  const acts = ACTS_FOR[state];
  const bare = acts.filter((a) => a !== 'new_task' && !WITH_SLOTS.has(a));
  const slotted = acts.filter((a) => WITH_SLOTS.has(a));
  const bodies: string[] = [];
  if (acts.includes('new_task')) bodies.push('task');
  if (slotted.length) bodies.push('slotted');
  if (bare.length) bodies.push('bare');
  const rules = [
    `root ::= "{" space ${lit('act')} space ":" space (${bodies.join(' | ')}) "}" space`,
    acts.includes('new_task')
      ? `task ::= ${lit('new_task')} space "," space ${lit('intent')} space ":" space intent "," space ${lit('slots')} space ":" space slots`
      : '',
    slotted.length ? `slotted ::= (${slotted.map(lit).join(' | ')}) space "," space ${lit('slots')} space ":" space slots` : '',
    bare.length ? `bare ::= (${bare.map(lit).join(' | ')}) space` : '',
    `intent ::= (${TASK_INTENTS.map(lit).join(' | ')}) space`,
    `slots ::= "{" space (kv ("," space kv)*)? "}" space`,
    `kv ::= (${TURN_SLOT_KEYS.map(lit).join(' | ')}) space ":" space string`,
    String.raw`string ::= "\"" char* "\"" space`,
    String.raw`char ::= [^"\\\x7F\x00-\x1F] | [\\] (["\\/bfnrt] | "u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F])`,
    `space ::= (" " | "\\n" " "? " "? " "? " "?)?`,
  ];
  return rules.filter(Boolean).join('\n');
}

export const TURN_GRAMMAR: Record<TurnState, string> = {
  command: turnGrammar('command'),
  confirm: turnGrammar('confirm'),
  ask: turnGrammar('ask'),
  choose: turnGrammar('choose'),
};

// Read the act out of the model's text (lenient like parsePlan; strict about what is allowed)
export function parseTurn(raw: string, state: TurnState): TurnAct | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(raw.slice(start, end + 1));
    const act = obj?.act;
    if (typeof act !== 'string' || !ACTS_FOR[state].includes(act as Act)) return null;
    const slots: Record<string, string> = {};
    if (obj.slots && typeof obj.slots === 'object') {
      for (const [k, v] of Object.entries(obj.slots)) {
        if ((TURN_SLOT_KEYS as readonly string[]).includes(k) && typeof v === 'string' && v.trim()) slots[k] = v.trim();
      }
    }
    const out: TurnAct = { act: act as Act, slots };
    if (act === 'new_task') {
      if (!(TASK_INTENTS as readonly string[]).includes(obj.intent)) return null;
      out.intent = obj.intent as Intent;
    }
    return out;
  } catch {
    return null;
  }
}
