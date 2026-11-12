// The ONE prompt every model receives (same prompt = fair comparison).
// The JSON format matches src/eval/README.md.

export const INTENTS = [
  'call_contact',
  'send_message',
  'set_reminder',
  'set_alarm',
  'navigate_to',
  'open_app',
  'get_time',
  'unknown',
] as const;

export type Intent = (typeof INTENTS)[number];

export type Plan = {
  intent: Intent;
  slots: Record<string, string>;
};

export const SYSTEM_PROMPT = `You turn a spoken phone command into JSON for a voice assistant.
Reply with ONE JSON object and nothing else, in this form:
{"intent": "<intent>", "slots": {<slot>: <value>}}

Intents and their slots:
- call_contact: contact
- send_message: contact, app ("whatsapp" or "sms"), message
- set_reminder: title, time, date ("today" or "tomorrow")
- set_alarm: time
- navigate_to: destination
- open_app: app (lowercase name, e.g. "whatsapp", "camera")
- get_time: no slots
- unknown: no slots (anything else, e.g. weather, music, flashlight)

Rules:
- time is 24-hour "HH:MM" (9 p.m. -> "21:00").
- contact is the name as said, without "my" ("my son" -> "son").
- Only include slots the user actually said. Never invent values.
- message is only the words to send.
- The text comes from speech recognition and may contain mistakes; pick the most likely intent.`;

// Used in mode B (constrained decoding): llama.rn turns this schema into a grammar,
// so the model can ONLY produce JSON of this shape.
export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: [...INTENTS] },
    slots: {
      type: 'object',
      properties: {
        contact: { type: 'string' },
        app: { type: 'string' },
        message: { type: 'string' },
        title: { type: 'string' },
        time: { type: 'string' },
        date: { type: 'string' },
        destination: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  required: ['intent', 'slots'],
  additionalProperties: false,
};

// ---------------------------------------------------------------------------
// Mode B (v2 and v3): a hand-built grammar (GBNF) that matches PLAN_SCHEMA.
//
// Why: with `response_format`, llama.rn changed the chat formatting AND only
// started forcing at the first "{" ("lazy" grammar). The models then wrote
// "<|im_start|>assistant" etc. themselves, so mode B did not get exactly the
// same prompt as mode A. Passing the grammar directly keeps the prompt
// IDENTICAL to mode A and forces the shape from the very first token.
//
// Same rules as the schema: intent must be one of INTENTS; slots may contain
// any of SLOT_KEYS, IN ANY ORDER (v3), values are strings.
// v2 forced a fixed key order (contact, app, message, title, time, date,
// destination). Models that naturally write "time" before "title" were then
// pushed into the wrong box ("destination"). v3 removes that order rule.
// ---------------------------------------------------------------------------
export const SLOT_KEYS = ['contact', 'app', 'message', 'title', 'time', 'date', 'destination'] as const;

function buildPlanGrammar(): string {
  const lit = (s: string) => `"\\"${s}\\""`; // GBNF literal for a JSON string, e.g. "\"call_contact\""
  return [
    `root ::= "{" space ${lit('intent')} space ":" space intent "," space ${lit('slots')} space ":" space slots "}"`,
    `intent ::= (${INTENTS.map(lit).join(' | ')}) space`,
    // zero or more "key": "value" pairs, separated by commas, keys in any order
    `slots ::= "{" space (kv ("," space kv)*)? "}" space`,
    `kv ::= (${SLOT_KEYS.map(lit).join(' | ')}) space ":" space string`,
    String.raw`string ::= "\"" char* "\"" space`,
    String.raw`char ::= [^"\\\x7F\x00-\x1F] | [\\] (["\\/bfnrt] | "u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F])`,
    `space ::= (" " | "\\n" " "? " "? " "? " "?)?`,
  ].join('\n');
}

export const PLAN_GRAMMAR = buildPlanGrammar();

// Try to read a Plan out of the model's raw text.
// Lenient: takes the text between the first "{" and the last "}" (models sometimes add words around it).
export function parsePlan(raw: string): Plan | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(raw.slice(start, end + 1));
    if (typeof obj?.intent !== 'string' || typeof obj?.slots !== 'object' || obj.slots === null) {
      return null;
    }
    return obj as Plan;
  } catch {
    return null;
  }
}