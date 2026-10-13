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
