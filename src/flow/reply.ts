// src/flow/reply.ts
// Talking back (Step 10b): what did the user mean when they ANSWERED SenseAgent by voice?
//   Confirm  "Send a message to Mama: 'hi'? Say yes or no."
//            → "yes / haan / ji / send it"         = yes
//            → "no / nahi / cancel"                = no (nothing is done)
//            → "no, say hello" / "no, 7 am"        = correction (Google's "one-step correction")
//            → anything else                       = unclear (ask again; only a CLEAR yes acts)
//   Which one? "Omar, Umar Hayat or Hafiz Omar?" → "the second one" / "Umar Hayat"
// Research: Google Assistant (send / change / cancel), Siri ("send it, or change?"),
// Alexa (questions answered with yes / no), Google conversation design (corrections like "No, 7 AM").
// Pure logic: no phone, no screen, so it is unit-tested on the PC (__tests__/reply.test.ts).
import type { Plan } from '../llm/prompt';
import { matchContact, type PhoneContact } from '../contacts/matchName';
import { looksLikeNewCommand, speakTime } from './planFlow';

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// English + Urdu (Roman) words for yes and no
const YES = new Set([
  'yes', 'yeah', 'yea', 'yep', 'yup', 'ya', 'ok', 'okay', 'sure', 'correct', 'right', 'confirm', 'done',
  'send', 'call', 'set', 'open', 'go',
  'haan', 'han', 'haa', 'ji', 'jee', 'g', 'gee', 'theek', 'thik', 'sahi', 'bilkul',
]);
const NO = new Set(['no', 'nope', 'nah', 'nahi', 'nahin', 'na', 'cancel', 'stop', 'dont', 'wrong', 'mat', 'never']);
// Small words that may come with a yes ("yes please", "do it", "theek hai", "call him")
const FILLER = new Set([
  'please', 'it', 'that', 'this', 'him', 'her', 'them', 'do', 'ahead', 'is', 'hai', 'sir', 'thanks', 'thank', 'you',
  'the', 'message', 'alarm', 'now', 'karo', 'kar', 'kardo', 'den', 'dein',
]);
// The "no" words at the start of a correction: "No, no, say hello" → "say hello"
const LEADING_NO = /^\s*((no|nope|nah|nahi|nahin|na|cancel|wrong|don'?t|do not)\b[\s,.!]*)+/i;
// Step 10c: the answer only names a messaging app: "SMS", "on WhatsApp", "send it as a text message"
const APP_SWITCH = /^(?:(?:no|send|it|use|on|by|as|via|in|an|a|the)\s+)*(sms|text message|text|whatsapp|whats app)(?:\s+(?:message|app|instead|please))*$/;

export type Reply =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'correction'; text: string } // what came after "no", or a new command
  | { kind: 'unclear' };

export function classifyReply(heard: string): Reply {
  const t = plain(heard);
  if (!t) return { kind: 'unclear' };
  const words = t.split(' ');

  // Starts with "no" (or "do not") → plain no, or a correction ("no, say hello")
  if (NO.has(words[0]) || t.startsWith('do not')) {
    const rest = heard
      .replace(LEADING_NO, '')
      .replace(/^\s*(i said|actually|instead)\b[\s,]*/i, '')
      .replace(/[.!?]+$/, '')
      .trim();
    const restWords = plain(rest).split(' ').filter(Boolean);
    // "no please", "no thanks", "no no" → just no
    if (!restWords.length || restWords.every((w) => FILLER.has(w) || NO.has(w))) return { kind: 'no' };
    return { kind: 'correction', text: rest };
  }

  // A clear yes: every word is a yes-word or a small filler word, and at least one yes-word
  if (words.some((w) => YES.has(w)) && words.every((w) => YES.has(w) || FILLER.has(w))) return { kind: 'yes' };

  // Only an app name ("SMS", "on WhatsApp"): a correction of the app (Step 10c)
  if (APP_SWITCH.test(t)) return { kind: 'correction', text: heard.trim().replace(/[.!?]+$/, '') };

  // A whole new command ("Call Ali instead") is a correction; it will be confirmed again
  if (looksLikeNewCommand(heard)) return { kind: 'correction', text: heard.trim() };

  // Anything else (noise, TV, half words): unclear, never a yes
  return { kind: 'unclear' };
}

// "Which one?" answered by voice → index of the chosen contact, 'cancel', or null (unclear)
const ORDINALS: [RegExp, number][] = [
  [/\b(first|one|1|1st|pehla|pehle|pahla|pehli)\b/, 0],
  [/\b(second|two|2|2nd|doosra|dusra|doosri|dusri)\b/, 1],
  [/\b(third|three|3|3rd|teesra|tisra|teesri|tisri)\b/, 2],
];
export function pickOption(heard: string, options: PhoneContact[]): number | 'cancel' | null {
  const t = plain(heard);
  if (!t) return null;
  if (NO.has(t.split(' ')[0])) return 'cancel';
  for (const [re, index] of ORDINALS) if (re.test(t) && index < options.length) return index;
  if (/\blast\b/.test(t)) return options.length - 1;
  const m = matchContact(heard, options);
  if (m.kind === 'one') return options.findIndex((o) => o.id === m.contact.id);
  return null;
}

// A correction after a Confirm question. Either a fixed plan (confirm again), or text for Qwen to plan.
export type Fix = { kind: 'plan'; plan: Plan } | { kind: 'replan'; text: string };

const TIME_WORDS =
  /\d|\b(am|pm|oclock|morning|evening|night|noon|afternoon|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|thirty|forty|half|quarter)\b/;

const STRONG_COMMAND = new Set(['call', 'open', 'send', 'set', 'remind', 'navigate', 'what', 'whats']);

export function applyCorrection(plan: Plan, correction: string): Fix {
  const text = correction.replace(/^[,.\s]+/, '').replace(/[.?!]+$/, '').trim();
  const t = plain(text);
  const s = plan.slots;
  // "No, call Ali instead": a whole new command → plan it again (it will be confirmed again).
  // Only clear command words count: "take eye drops" or "call the doctor" can be a reminder's title.
  const first = t.split(' ')[0];
  const appSwitch = APP_SWITCH.test(t); // "send it as SMS" changes the app, it is not a new command
  const newCommand = STRONG_COMMAND.has(first) && !(plan.intent === 'set_reminder' && first === 'call') && !appSwitch;
  if (newCommand) return { kind: 'replan', text };
  // An app name only matters for messages; for anything else the same question is asked again
  if (appSwitch && plan.intent !== 'send_message') return { kind: 'plan', plan };

  switch (plan.intent) {
    case 'call_contact':
      // "no, Umar Hayat" → the new name
      // ("Ali ko" = Urdu "to Ali")
      return {
        kind: 'plan',
        plan: { intent: 'call_contact', slots: { contact: text.replace(/^(to|call|my)\s+/i, '').replace(/\s+ko$/i, '').trim() } },
      };
    case 'send_message': {
      // Step 10c: "no, SMS" / "on WhatsApp" / "send it as a text" → only the app changes
      const app = t.match(APP_SWITCH);
      if (app) {
        const chosen = /whats/.test(app[1]) ? 'whatsapp' : 'sms';
        return { kind: 'plan', plan: { intent: 'send_message', slots: { ...s, app: chosen } } };
      }
      // "no, say hello" / "tell her I'm late" → new message; "no, to Ali" → new person
      const msg = text.match(/^(?:say|saying|write|tell (?:him|her|them)|it should say|the message is|message)\s+(.+)$/i);
      if (msg) return { kind: 'plan', plan: { intent: 'send_message', slots: { ...s, message: msg[1].trim() } } };
      const to = text.match(/^to\s+(.+)$/i);
      if (to) return { kind: 'plan', plan: { intent: 'send_message', slots: { ...s, contact: to[1].trim() } } };
      return { kind: 'plan', plan: { intent: 'send_message', slots: { ...s, message: text } } };
    }
    case 'set_alarm':
      // "no, 7 am" → Qwen turns the time words into 07:00 (as in the benchmark)
      return { kind: 'replan', text: `Set an alarm for ${text.replace(/^(at|for)\s+/i, '')}` };
    case 'set_reminder': {
      const when = s.date === 'tomorrow' ? ' tomorrow' : '';
      if (TIME_WORDS.test(t)) {
        return { kind: 'replan', text: `Remind me${when} to ${s.title ?? ''} at ${text.replace(/^(at|for)\s+/i, '')}` };
      }
      return { kind: 'replan', text: `Remind me${when} to ${text} at ${s.time ? speakTime(s.time) : ''}`.trim() };
    }
    case 'navigate_to':
      return { kind: 'plan', plan: { intent: 'navigate_to', slots: { destination: text.replace(/^to\s+/i, '') } } };
    case 'open_app':
      return {
        kind: 'plan',
        plan: { intent: 'open_app', slots: { app: plain(text).replace(/^(open )?(the )?/, '').replace(/ app$/, '') } },
      };
    default:
      return { kind: 'replan', text };
  }
}
