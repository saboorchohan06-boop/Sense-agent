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
import { appMentioned, looksLikeNewCommand, speakTime } from './planFlow';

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
// Step 10c/10d: the answer only names a messaging app: "SMS", "on WhatsApp", "through SMS",
// "send it as a text message", "SMS, not WhatsApp", "not WhatsApp"
const APP_ANSWER_WORDS = new Set(
  'no not send it use on by as via in an a the through with using please instead message app rather than normal plain simple but and sms text whatsapp whats'.split(' '),
);
const isAppAnswer = (t: string) => !!t && t.split(' ').every((w) => APP_ANSWER_WORDS.has(w)) && appMentioned(t, true) !== null;

// Step 10d: "change the message" / "change it" (Siri: "Change it"; Google: "Change message")
const CHANGE_MESSAGE = /^(?:(?:i want to|please|can you)\s+)?(?:change|edit|correct|fix|redo)(?:\s+(?:the|my|this))?(?:\s+(?:message|text|words|it))?$|^(?:a\s+)?(?:new|different)\s+message$/;
// "change the person" / "wrong person" / "different contact"
const CHANGE_PERSON = /^(?:(?:change|wrong)(?:\s+(?:the|this))?|(?:a\s+)?(?:different|another|other))\s+(?:person|name|contact|recipient|number)$/;

export type Reply =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'correction'; text: string } // what came after "no", or a new command
  | { kind: 'unclear' };

export function classifyReply(heard: string): Reply {
  const t = plain(heard);
  if (!t) return { kind: 'unclear' };
  const words = t.split(' ');

  // "Wrong person" / "change the message" (checked first: "wrong" is also a no-word) (Step 10d)
  if (CHANGE_MESSAGE.test(t) || CHANGE_PERSON.test(t)) return { kind: 'correction', text: heard.trim().replace(/[.!?]+$/, '') };
  // "Not Mama Ji, Muhammad Umar": the wrong part first, then the right one
  if (words[0] === 'not' && /[,;]|\bbut\b/i.test(heard)) return { kind: 'correction', text: heard.trim().replace(/[.!?]+$/, '') };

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
  if (isAppAnswer(t)) return { kind: 'correction', text: heard.trim().replace(/[.!?]+$/, '') };

  // A whole new command ("Call Ali instead") is a correction; it will be confirmed again
  if (looksLikeNewCommand(heard)) return { kind: 'correction', text: heard.trim() };

  // Anything else (noise, TV, half words): unclear, never a yes
  return { kind: 'unclear' };
}

// "Which one?" answered by voice → index of the chosen contact, 'cancel', or null (unclear)
// S9 fix F5 (S8 bench: 7 dialogues): "the second one" contains "one", and "first|one" was checked
// first, so the FIRST person was picked. Now third and second are checked before first.
const ORDINALS: [RegExp, number][] = [
  [/\b(third|three|3|3rd|teesra|tisra|teesri|tisri)\b/, 2],
  [/\b(second|two|2|2nd|doosra|dusra|doosri|dusri)\b/, 1],
  [/\b(first|one|1|1st|pehla|pehle|pahla|pehli)\b/, 0],
];
// S9, phone test 26 Nov: "None of the three, Qasim Akbar" → the word "three" was read as "the third
// one", and the third Qasim was picked. "None / neither / not these" means: NOT one of the list.
const NONE_OF_THEM = /^(?:no[\s,]+)?(?:none|neither|not (?:any|one) of|not these|not them|nobody)(?:\s+of)?(?:\s+(?:them|these|those|this|the (?:two|three|above|list)|two|three))?\b[\s,.:;!-]*/i;
export function noneOfThem(heard: string): { rest: string } | null {
  const m = heard.trim().match(NONE_OF_THEM);
  return m ? { rest: heard.trim().slice(m[0].length).replace(/^(?:i want|i mean|i said|it is|its|call|message|send it to|to)\b[\s,]*/i, '').replace(/[.!?]+$/, '').trim() } : null;
}

export function pickOption(heard: string, options: PhoneContact[]): number | 'cancel' | null {
  const t = plain(heard);
  if (!t) return null;
  const none = noneOfThem(heard);
  if (none) return none.rest ? null : 'cancel'; // a person who is not in the list: never a position
  if (NO.has(t.split(' ')[0])) return 'cancel';
  for (const [re, index] of ORDINALS) if (re.test(t) && index < options.length) return index;
  if (/\blast\b/.test(t)) return options.length - 1;
  const m = matchContact(heard, options);
  if (m.kind === 'one') return options.findIndex((o) => o.id === m.contact.id);
  return null; // (matchContact already prefers a contact whose WHOLE name was said: "Ali" → "Ali")
}

// A correction after a Confirm question. Either a fixed plan (confirm again), or text for Qwen to plan.
export type Fix = { kind: 'plan'; plan: Plan } | { kind: 'replan'; text: string };

const TIME_WORDS =
  /\d|\b(am|pm|oclock|morning|evening|night|noon|afternoon|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|thirty|forty|half|quarter)\b/;

const STRONG_COMMAND = new Set(['call', 'open', 'send', 'set', 'remind', 'navigate', 'what', 'whats']);

// ---------- Step 10d: what part of a MESSAGE does the user want to change? ----------
// Phone test 26 Nov: "No, Muhammad Umar" (and "No, message Muhammad Umar, not Mama Ji") became the
// MESSAGE, so it still went to Mama Ji. Google's conversation design: work out WHAT the user wants
// to correct and don't start over. Order: app → "change the message / person" → "say …" →
// a person ("to Ali", "Ali, not Mama Ji", or a name from the contacts) → otherwise the new message.
// Returns null for a whole new command ("Call Ali instead") → it is planned again.
const OTHER_COMMAND = new Set(['call', 'open', 'set', 'remind', 'navigate', 'what', 'whats']);

// "Ali, not Mama Ji" / "not Mama Ji, Ali" / "send it to Ali" / "message Ali" / "Ali instead"
function personFrom(text: string): { name: string; sure: boolean; afterVerb: string } {
  let rest = text.replace(/\binstead(\s+of\b.*)?$/i, '').trim();
  const parts = rest.split(/\s*(?:,|;|\bbut\b)\s*/i).filter(Boolean);
  const said = parts.filter((p) => !/^not\b/i.test(p));
  let sure = said.length < parts.length; // "not Mama Ji" was said → the person is being changed
  rest = said.join(' ').trim();
  let afterVerb = rest;
  // S9, phone test 26 Nov: "No, send a message to Qasim Akbar" became the MESSAGE (and went to the
  // wrong Qasim): "a message" / "an SMS" / "a WhatsApp" were not known here.
  const to = rest.match(/^(?:(?:send|message|text|write|whatsapp|sms)\s+)?(?:(?:it|this|that|the message|this message|an? (?:message|sms|text|text message|whatsapp|whatsapp message))\s+)?(?:to|for)\s+(.+)$/i);
  if (to) {
    rest = to[1];
    sure = true;
  } else {
    const verb = rest.match(/^(?:message|text|send)\s+(.+)$/i);
    if (verb) rest = afterVerb = verb[1];
  }
  return { name: rest.replace(/^my\s+/i, '').trim(), sure, afterVerb };
}

function messageFix(plan: Plan, text: string, isContact?: (name: string) => boolean): Fix | null {
  const t = plain(text);
  const withSlots = (changes: Record<string, string | undefined>): Fix => {
    const slots: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...plan.slots, ...changes })) if (v) slots[k] = v;
    return { kind: 'plan', plan: { intent: 'send_message', slots } };
  };
  if (isAppAnswer(t)) return withSlots({ app: appMentioned(t, true) ?? undefined }); // "No, SMS"
  // S9 fix F6 (S8 bench): the whole message command said again ("Send a message to Bilal Khan
  // saying I am on my way") became the MESSAGE. A full command is planned again instead.
  if (/^(send|message|text|whatsapp|sms)\b/.test(t) && /\b(saying|say|says|that|tell)\b|:/i.test(text) && t.split(' ').length >= 4) return null;
  // S9 fix F6: "change the message to X" lost X (the pattern below only knew "change the message").
  const changeTo = text.match(/^(?:please\s+)?(?:change|edit|correct|fix|make)\s+(?:(?:the|my|this)\s+)?(message|text|it|that)\s*(?:to|into|as|say|:)\s*[:,]?\s*(.+)$/i);
  if (changeTo) {
    const value = changeTo[2].replace(/^(?:say|saying)\s+/i, '').trim();
    if (isAppAnswer(plain(value))) return withSlots({ app: appMentioned(plain(value), true) ?? undefined }); // "change it to SMS"
    if (/^(it|that)$/i.test(changeTo[1]) && isContact?.(value)) return withSlots({ contact: value }); // "change it to Ali"
    if (value) return withSlots({ message: value });
  }
  if (CHANGE_MESSAGE.test(t)) return withSlots({ message: undefined }); // → "What should the message say?"
  if (CHANGE_PERSON.test(t)) return withSlots({ contact: undefined }); // → "Who should I send the message to?"
  const msg = text.match(/^(?:say|saying|write|tell (?:him|her|them)|it should say|the message is|the message should (?:say|be)|make it say)\s+(.+)$/i);
  if (msg) return withSlots({ message: msg[1].trim() }); // "No, say hello"
  const person = personFrom(text);
  if (person.sure && person.name) return withSlots({ contact: person.name }); // "to Ali", "Ali, not Mama Ji"
  if (OTHER_COMMAND.has(t.split(' ')[0])) return null; // "Call Ali instead" → a new command
  if (person.name && isContact?.(person.name)) return withSlots({ contact: person.name }); // "No, Muhammad Umar"
  return withSlots({ message: person.afterVerb || text }); // "No, I will come at 5" → the new message
}

// isContact (Step 10d): "is this a name in the phone's contacts?" The screen passes it in, so this
// stays pure and testable. Without it, bare words after "no" are a new message (as before).
export function applyCorrection(plan: Plan, correction: string, isContact?: (name: string) => boolean): Fix {
  const text = correction.replace(/^[,.\s]+/, '').replace(/[.?!]+$/, '').trim();
  const t = plain(text);
  const s = plan.slots;
  // Messages first (Step 10d): "No, Muhammad Umar" changed the MESSAGE to "Muhammad Umar" (phone test 26 Nov)
  if (plan.intent === 'send_message') {
    const fix = messageFix(plan, text, isContact);
    if (fix) return fix;
  }
  // "No, call Ali instead": a whole new command → plan it again (it will be confirmed again).
  // Only clear command words count: "take eye drops" or "call the doctor" can be a reminder's title.
  const first = t.split(' ')[0];
  const appSwitch = isAppAnswer(t); // "send it as SMS" changes the app, it is not a new command
  const newCommand = STRONG_COMMAND.has(first) && !(plan.intent === 'set_reminder' && first === 'call') && !appSwitch;
  if (newCommand) return { kind: 'replan', text };
  // An app name only matters for messages; for anything else the same question is asked again
  if (appSwitch && plan.intent !== 'send_message') return { kind: 'plan', plan };
  // "Wrong person" at "Call Ali?" → "Who should I call?"; other "change" words → the same question again
  if (plan.intent === 'call_contact' && CHANGE_PERSON.test(t)) return { kind: 'plan', plan: { intent: 'call_contact', slots: {} } };
  if (CHANGE_PERSON.test(t) || CHANGE_MESSAGE.test(t)) return { kind: 'plan', plan };

  switch (plan.intent) {
    case 'call_contact':
      // "no, Umar Hayat" → the new name
      // ("Ali ko" = Urdu "to Ali")
      return {
        kind: 'plan',
        plan: { intent: 'call_contact', slots: { contact: text.replace(/^(to|call|my)\s+/i, '').replace(/\s+ko$/i, '').trim() } },
      };
    case 'send_message':
      // only reached for a new command ("Call Ali instead"): messageFix handled everything else
      return { kind: 'replan', text };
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
