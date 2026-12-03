// bench/mockModel.ts
// A FAKE model made of a few text rules. ONLY for checking the bench machinery and the agent's
// state handling on a PC without llama-server. Its numbers mean nothing about SenseAgent: never
// report results from it (the real run uses llama-server + the v3.1 add-on).
import type { ModelAnswer } from '../src/agent/agentSession';
import { parseCommands } from '../src/agent/commands';
import type { PromptState } from '../src/agent/commandPrompt';

const tidy = (s: string) =>
  s
    .replace(/\b(please|for me|now|instead)\b/gi, ' ')
    .replace(/[.?!,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const q = (k: string, v: string) => (v ? ` ${k}="${v.replace(/"/g, "'")}"` : '');
const TIME = /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|noon|midnight)(?!\w)/i;

function task(t: string): string | null {
  const low = t.toLowerCase();
  if (/\b(what time|the time|time now)\b/.test(low)) return 'time_now';
  const time = t.match(TIME)?.[1] ?? '';
  const date = low.match(/\b(tomorrow|today|tonight)\b/)?.[1] ?? '';
  if (/\bremind/.test(low)) {
    const title = low.match(/remind(?:er)?(?: me)?(?: tomorrow)?(?: to)? (.+?)(?: at | tomorrow|$)/)?.[1];
    return `reminder${q('title', title && !/^at\b/.test(title) ? tidy(title) : '')}${q('time', time)}${q('date', date)}`;
  }
  if (/\b(alarm|wake me)\b/.test(low)) return `alarm${q('time', time)}${q('date', date)}`;
  const msg = t.match(/\b(?:send (?:a |an )?(?:whatsapp |sms )?(?:message |text )?(?:to )?|message |text |tell |sms |whatsapp )([A-Z][\w.]*(?: [A-Z][\w.]*)?)(?: (?:saying|that|on whatsapp:?|:))?\s*(.*)$/i);
  if (msg && /\b(message|text|tell|sms|whatsapp)\b/i.test(t)) {
    const who = tidy(msg[1]);
    return `message${q('who', /^(a|an|the|message)$/i.test(who) ? '' : who)}${q('text', tidy(msg[2] ?? ''))}`;
  }
  const call = t.match(/\b(?:call|phone|ring)\b\s*(.*)$/i);
  if (call) return `call${q('who', tidy(call[1]))}`;
  const go = t.match(/\b(?:take me to|directions to|navigate to|go to|way to|get to|route to)\s+(.+)$/i);
  if (go) return `navigate${q('place', tidy(go[1]))}`;
  const open = t.match(/\bopen\s+(?:the\s+)?(.+)$/i);
  if (open) return `open${q('app', tidy(open[1]))}`;
  return null;
}

export function mockAnswer(state: PromptState, heard: string): string {
  const low = heard.toLowerCase().trim();
  const yes = /^(yes|yeah|yep|okay|ok|sure|correct|right|go ahead|do it|send it|call)\b/.test(low) && !/\b(no|not|but|wrong)\b/.test(low);
  const no = /^(no|nope|nah|not)\b/.test(low);
  const t = task(heard.replace(/^(no|nope|forget it|never ?mind|cancel that|actually)[,.!\s]*/i, ''));
  if (state.asked === 'none' || state.asked === 'anything_else') {
    if (no || /\b(that's all|thanks|thank you|bye)\b/.test(low)) return 'no';
    if (t) return t;
    if (/\b(hello|hi|salam|good morning|how are you)\b/.test(low)) return 'chat';
    if (/\bwhat can you do|help\b/.test(low)) return 'help';
    if (/\b(weather|music|song|torch|flashlight|joke|cricket|volume|pizza|food|capital|cab|taxi|news)\b/.test(low)) return 'not_supported';
    return 'unclear';
  }
  if (/^(cancel|stop|forget it|never ?mind)\W*$/.test(low)) return 'cancel';
  if (/^(what|pardon|say (that|it) again|repeat)/.test(low)) return 'repeat';
  if (state.asked === 'confirm') {
    if (yes) return 'yes';
    if (t && /^(forget|never|cancel|actually|no,? (call|send|message|set|remind|take|open))/i.test(low)) return `cancel\n${t}`;
    if (no && /\bsms\b/.test(low)) return 'no\nset app="SMS"';
    const change = heard.match(/(?:change (?:the message|it) to|say)\s+(.+)$/i);
    if (change) return `no\nset text="${tidy(change[1])}"`;
    if (no) return 'no';
    return 'unclear';
  }
  if (state.asked === 'which') {
    const ord = ['first', 'second', 'third'].findIndex((o) => low.includes(o));
    if (ord >= 0 && !/\bnone\b/.test(low)) return `pick n="${ord + 1}"`;
    if (/\bnone\b/.test(low)) return 'cancel';
    return `pick who="${tidy(heard.replace(/^(the one|it is|its|i mean)\s+/i, ''))}"`;
  }
  const slot = state.asked.replace(/^ask /, '');
  if (t && /^(call|send|set|remind|take|open|message)\b/i.test(low)) return `cancel\n${t}`;
  if (slot === 'time') return `set time="${tidy(heard)}"`;
  return `set ${slot}="${tidy(heard)}"`;
}

export async function mockUnderstand(state: PromptState, heard: string): Promise<ModelAnswer> {
  const raw = mockAnswer(state, heard);
  return { commands: parseCommands(raw), raw, ms: 0 };
}
