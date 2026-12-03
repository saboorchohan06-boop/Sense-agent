// src/agent/commands.ts
// The answer format of SenseAgent's fine-tuned model (v3.1, trained 1 Dec 2026; Bible v1.3).
// The model writes one command per line, in the order to do them, e.g.
//     cancel
//     call who="Salman Khalid"
// Values are copied from what the user said; the agent's TOOLS turn them into facts later
// (contacts by sound, the time reader). Same rules as schema.py on the training PC.
// This file only reads the format. It never reads the user's words.

export const TASK_VERBS = ['call', 'message', 'alarm', 'reminder', 'navigate', 'open', 'time_now'] as const;
export type TaskVerb = (typeof TASK_VERBS)[number];

// The details each command may carry (schema.py: TASKS + ACTS).
// "about", "app" on message, "unclear" and "wait" come with v3.2; the agent already understands them.
export const SLOTS: Record<string, readonly string[]> = {
  call: ['who'],
  message: ['who', 'app', 'text'],
  alarm: ['time', 'date'],
  reminder: ['title', 'time', 'date'],
  navigate: ['place'],
  open: ['app'],
  time_now: [],
  set: ['task', 'who', 'text', 'time', 'date', 'title', 'place', 'app'],
  cancel: ['task', 'who'],
  pick: ['n', 'who'],
  reject: [],
  more: [],
  yes: [],
  no: [],
  wait: [],
  repeat: [],
  help: [],
  about: ['topic'],
  chat: [],
  not_supported: [],
  unclear: [],
};
export const MAX_COMMANDS = 4;

export type Command = { verb: string; args: Record<string, string> };

export const isTask = (c: Command) => (TASK_VERBS as readonly string[]).includes(c.verb);

const LINE = /^([a-z_]+)((?:\s+[a-z]+="[^"\n]*")*)\s*$/;
const ARG = /([a-z]+)="([^"\n]*)"/g;

// Model text → commands. null = not in the format (the grammar should make this impossible).
export function parseCommands(text: string): Command[] | null {
  const out: Command[] = [];
  for (const raw of text.trim().split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = LINE.exec(line);
    if (!m || !(m[1] in SLOTS)) return null;
    const args: Record<string, string> = {};
    for (const a of m[2].matchAll(ARG)) {
      if (!SLOTS[m[1]].includes(a[1]) || a[1] in args) return null;
      const v = a[2].replace(/\s+/g, ' ').trim();
      if (!v) return null;
      args[a[1]] = v;
    }
    out.push({ verb: m[1], args });
  }
  return out.length >= 1 && out.length <= MAX_COMMANDS ? out : null;
}

// One command as the model writes it (also the "task:" line the model reads). Same as schema.py.
export function commandText(c: Command): string {
  const order = SLOTS[c.verb] ?? [];
  const keys = Object.keys(c.args)
    .filter((k) => c.args[k])
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const clean = (v: string) => v.replace(/"/g, "'").replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  return c.verb + keys.map((k) => ` ${k}="${clean(c.args[k])}"`).join('');
}
