// src/agent/quick.ts
// S9: the small, sure rules of the v2 agent that need NO model call, and the safety checks on the
// model's answers. Like Alexa's built-in Yes / No / Cancel intents: plain answers are handled at once
// (faster on the phone); everything else goes to the model with the task (src/agent/v2Session.ts).
// Pure text work: unit-tested on the PC (__tests__/quick.test.ts).
import { matchContact, nameScore, nameTokens, type MatchResult, type PhoneContact } from '../contacts/matchName';
import { noneOfThem, pickOption } from '../flow/reply';
import { appMentioned } from '../flow/planFlow';
import { canonicalApp } from '../actions/apps';
import type { Plan } from '../llm/prompt';

export const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const wordsOf = (s: string) => plain(s).split(' ').filter(Boolean);

// ---------- 1. Yes, no, cancel, repeat ----------
// Words that say "yes" by themselves (English + Roman Urdu)
const AFFIRM = new Set([
  'yes', 'yeah', 'yea', 'yep', 'yup', 'ya', 'ok', 'okay', 'okey', 'sure', 'correct', 'right', 'alright', 'fine', 'good',
  'great', 'perfect', 'exactly', 'absolutely', 'definitely', 'confirm', 'confirmed',
  'haan', 'han', 'haa', 'ji', 'jee', 'theek', 'thik', 'sahi', 'bilkul',
]);
// Action words that mean yes when said alone at a question ("Call." / "Send it." / "Go ahead.")
const DO_IT = new Set(['send', 'call', 'set', 'open', 'done', 'go', 'proceed']);
// Small words that may come with a yes ("yes please", "that's right", "okay, send it now")
const WITH_YES = new Set([
  'please', 'it', 'that', 'thats', 'this', 'is', 'its', 'do', 'ahead', 'him', 'her', 'them', 'now', 'the', 'message',
  'alarm', 'reminder', 'sir', 'thanks', 'thank', 'you', 'so', 'very', 'much', 'all', 'and', 'just', 'sounds', 'looks',
  'will', 'be', 'hai', 'karo', 'kar', 'kardo', 'den', 'dein', 'g', 'gee', 'madam',
]);
// Any of these makes a reply NOT a plain yes
const NEGATIVE = new Set([
  'no', 'nope', 'nah', 'not', 'dont', 'never', 'wrong', 'cancel', 'stop', 'wait', 'nahi', 'nahin', 'na', 'mat', 'change',
  'but', 'instead', 'actually', 'hold', 'different', 'another', 'other', 'isnt', 'incorrect', 'later', 'maybe',
]);
const NO_WORDS = new Set(['no', 'nope', 'nah', 'nahi', 'nahin', 'na', 'dont']);
const WITH_NO = new Set(['thanks', 'thank', 'you', 'please', 'it', 'do', 'that', 'not', 'sir', 'ji', 'g', 'karo', 'mat']);

// "Yes.", "Yes, that's right.", "Okay, send it.", "Haan ji": every word is a yes-word or a small word
export function quickYes(text: string): boolean {
  const w = wordsOf(text);
  if (!w.length || w.length > 10) return false;
  if (w.some((x) => NEGATIVE.has(x))) return false;
  if (!w.some((x) => AFFIRM.has(x) || DO_IT.has(x))) return false;
  return w.every((x) => AFFIRM.has(x) || DO_IT.has(x) || WITH_YES.has(x));
}

// "No.", "No, thank you.", "No no", "Don't."
export function quickNo(text: string): boolean {
  const w = wordsOf(text);
  if (!w.length || w.length > 6) return false;
  return w.some((x) => NO_WORDS.has(x)) && w.every((x) => NO_WORDS.has(x) || WITH_NO.has(x));
}

// "Cancel.", "Stop it.", "Never mind.", "Forget it." (Alexa's CancelIntent: "cancel, never mind, forget it")
const CANCEL = /^(?:(?:no|ok|okay|oh) )?(?:cancel|stop|quit|exit|abort|nothing|forget it|forget that|forget about it|never ?mind|leave it|leave that|drop it|i dont want (?:it|that|to)|dont do (?:it|that)|none|neither|none of them|neither of them)(?: (?:it|that|this|please|now|then|thanks|thank you))*$/;
export const isCancel = (text: string) => CANCEL.test(plain(text));

// "What?", "Say that again", "Pardon?" → the question again (this is not an error)
const REPEAT = /^(?:(?:sorry|excuse me|pardon|huh|what|come again|again|one more time|say (?:that |it )?again|repeat(?: that| it| the question)?|can you repeat(?: that| it)?|could you repeat(?: that| it)?|what did you say|i didnt (?:hear|catch|get) (?:you|that|it)|what was that)(?: please)?)$/;
export const isRepeat = (text: string) => REPEAT.test(plain(text));

// Safety guard on the MODEL's "yes" (Safety rule 1: only a clear yes acts).
// The reply must contain a yes-word and no "no"-word, and every other word must already be in the
// question ("Yes, call Ali Raza" to "Call Ali Raza?" is fine; "Yes, call Ali Khan" is NOT a yes).
const SMALL = new Set(['a', 'an', 'the', 'to', 'for', 'of', 'at', 'on', 'in', 'my', 'me', 'i', 'and', 'is', 'it', 'that', 'this', 'now', 'please', 'with', 'by']);
export function yesGuard(reply: string, question: string): boolean {
  if (quickYes(reply)) return true;
  const w = wordsOf(reply);
  if (!w.some((x) => AFFIRM.has(x)) || w.some((x) => NEGATIVE.has(x))) return false;
  const asked = new Set(wordsOf(question));
  return w.every((x) => AFFIRM.has(x) || DO_IT.has(x) || WITH_YES.has(x) || SMALL.has(x) || asked.has(x));
}

// "Wait", "hold on", "one minute": keep the task, listen again (not an error)
const WAIT = /^(?:(?:no|ok|okay|oh|please|sorry)\s+)?(?:wait|hold on|hang on|one (?:second|sec|minute|moment)|just a (?:second|sec|minute|moment)|wait a (?:second|sec|minute|moment)|give me a (?:second|sec|minute|moment)|let me think|ruko|ruk jao|ek minute|ek second)(?:\s+(?:please|a bit|a little))?$/;
export const isWait = (text: string) => WAIT.test(plain(text));

// ---------- 1b. Sure changes at "…? Say yes or no." (no model needed) ----------
// The user is the boss: the person, the words or the app can change at the confirm question.
// Only clear patterns are taken here; anything else goes to the model with the task.
// (Phone test 26 Nov: "No, send a message to Qasim Akbar"; S8: "No, change the message to …")
const LEAD_NO = /^\s*(?:(?:no|nope|nahi|not that|wrong person|wrong contact|wrong number|wrong|sorry|actually)\b[\s,.!]*)+/i;
const MESSAGE_CHANGE =
  /^(?:please\s+)?(?:(?:change|edit|correct|make)\s+(?:the\s+|my\s+|this\s+)?(?:message|text|words)\s*(?:to|into|so it says|say|says|:)|the\s+(?:message|text)\s+(?:should|must|will)\s+(?:be|say)|the\s+(?:message|text)\s+is|(?:say|write|tell\s+(?:him|her|them)(?:\s+that)?)\b)\s*[:,]?\s*(.+)$/i;
const PERSON_CHANGE =
  /^(?:(?:send|message|text|whatsapp|sms)\s+)?(?:(?:it|this|that|the message|this message|an? (?:message|sms|text|text message|whatsapp|whatsapp message))\s+)?(?:to|for)\s+(.+?)(?:\s+instead)?$|^(?:it(?:\s+i|)s\s+for|it\s+is\s+for)\s+(.+)$/i;
const CALL_PERSON = /^(?:(?:call|phone|ring|dial)\s+)(.+?)(?:\s+instead)?$|^(?:wrong person|not (?:him|her|them|that person|this person))[\s,.]+(?:i want|i need|call)?\s*(.+)$/i;
const APP_ONLY_WORDS = new Set(
  'no not send it use on by as via in an a the through with using please instead message app rather than normal plain simple but and sms text whatsapp whats do it send'.split(' '),
);

export function quickChange(plan: Plan, text: string, all: PhoneContact[]): Record<string, string> | null {
  if (plan.intent !== 'send_message' && plan.intent !== 'call_contact') return null;
  const body = withoutNotParts(text).replace(LEAD_NO, '').replace(/[.!?]+$/, '').trim();
  const b = plain(body);
  if (!b) return null;
  const savedPerson = (name: string) => {
    const n = nameFromReply(name);
    return n && !looksLikeCommand(n) && matchContact(n, all).kind !== 'none' ? n : null;
  };
  if (plan.intent === 'send_message') {
    // the app only: "use SMS", "SMS, not WhatsApp", "send it on WhatsApp"
    const words = b.split(' ');
    const app = appMentioned(b, true);
    if (app && words.every((w) => APP_ONLY_WORDS.has(w))) return { app };
    const msg = body.match(MESSAGE_CHANGE);
    if (msg && msg[1].trim()) return { message: msg[1].trim() };
    const to = body.match(PERSON_CHANGE);
    const toName = to ? savedPerson(to[1] ?? to[2] ?? '') : null;
    if (toName) return { contact: toName };
  } else {
    const call = body.match(CALL_PERSON);
    const callName = call ? savedPerson(call[1] ?? call[2] ?? '') : null;
    if (callName) return { contact: callName };
  }
  // "No, Qasim Akbar" / "Not Ali Raza, Ali Khan": only a saved name, nothing else
  if (LEAD_NO.test(text) || /\bnot\b/i.test(text)) {
    const name = savedPerson(body);
    if (name && plain(name).split(' ').length <= 4) return { contact: name };
  }
  return null;
}

// ---------- 2. "Forget it, call Abbu": a new task in the middle (Alexa: switch intent during a dialog) ----------
// Clear "drop this" words: the task stops; what follows is a new command.
const DROP_LEAD = /^\s*(?:(?:oh|ok|okay|no)[\s,.!]+)?(?:forget (?:it|that|about it)|never ?mind|leave it|leave that|cancel (?:that|it|this)|scratch that|drop it)\b[\s,.;:!-]*/i;
// Softer words: only a switch if a command follows ("No wait, call Abbu"); else the model decides
const SOFT_LEAD = /^\s*(?:no[\s,.!]+wait|wait|hold on|actually|no[\s,.!]+actually|sorry|oh)\b[\s,.;:!-]*/i;

export function dropLead(text: string): { rest: string } | null {
  const hard = text.match(DROP_LEAD);
  if (hard) return { rest: text.slice(hard[0].length).trim() };
  const soft = text.match(SOFT_LEAD);
  if (soft) {
    const rest = text.slice(soft[0].length).trim();
    if (rest && looksLikeCommand(rest)) return { rest };
  }
  return null;
}

// Does this start like a command? ("could you call Abbu", "please set an alarm", "take me to …")
const POLITE = /^(?:(?:please|kindly|just|can you|could you|would you|will you|can u|i want to|i want you to|i need to|i would like to|id like to|lets|let us|now|and)\s+)+/;
const COMMAND_WORDS = new Set([
  'call', 'phone', 'ring', 'dial', 'send', 'message', 'text', 'whatsapp', 'sms', 'set', 'remind', 'wake', 'open', 'start',
  'launch', 'navigate', 'take', 'show', 'give', 'directions', 'go', 'what', 'whats', 'how', 'put',
]);
export function looksLikeCommand(text: string): boolean {
  const first = plain(text).replace(POLITE, '').split(' ')[0] ?? '';
  return COMMAND_WORDS.has(first);
}

// ---------- 3. Names at "Which one?" and "Who should I call?" ----------
// "Ali Khan, not Ali Raza" / "not Ali Raza, Ali Khan" → "Ali Khan"
function withoutNotParts(text: string): string {
  const parts = text
    .replace(/\binstead(\s+of\b.*)?$/i, '')
    .split(/\s*(?:,|;|\bbut\b)\s*/i)
    .filter(Boolean);
  const kept = parts.filter((p) => !/^not\b/i.test(p.trim()));
  return (kept.length ? kept : parts).join(' ').trim();
}
const NAME_LEAD = /^(?:(?:no|nope|yes|ok|okay|oh|i mean|i meant|i said|actually|sorry|wait|i want|i need|i want to call|call|phone|ring|message|send it to|send to|to|it is|its|the one|please)\b[\s,.:;!-]*)+/i;
export function nameFromReply(text: string): string {
  return withoutNotParts(text)
    .replace(NAME_LEAD, '')
    .replace(/\b(please|instead|ko)\b/gi, ' ')
    .replace(/[.?!,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type Pick =
  | { kind: 'index'; index: number } // one of the offered people
  | { kind: 'person'; name: string; result: MatchResult } // someone else from the contacts (S9, F8)
  | { kind: 'cancel' };

// The answer at "Which one? A, B?": a position, a listed name, or another saved person
export function choosePick(text: string, options: PhoneContact[], all: PhoneContact[]): Pick | null {
  if (!plain(text)) return null;
  // "None of these, Qasim Akbar": never a position; search everybody (phone test 26 Nov)
  const none = noneOfThem(text);
  if (none) {
    if (!none.rest) return { kind: 'cancel' };
    const result = matchContact(none.rest, all);
    return result.kind === 'none' ? null : { kind: 'person', name: none.rest, result };
  }
  if (quickNo(text) || isCancel(text)) return { kind: 'cancel' };
  const name = nameFromReply(text);
  if (!name) return null;
  const i = pickOption(name, options); // ordinals ("the second one", F5) and listed names ("Ammi", F4)
  if (typeof i === 'number') return { kind: 'index', index: i };
  if (looksLikeCommand(name)) return null; // a new command: the model decides
  const result = matchContact(name, all);
  return result.kind === 'none' ? null : { kind: 'person', name, result };
}

// The answer at "Who should I call?": a saved person's name, or null (the model decides)
export function contactAnswer(text: string, all: PhoneContact[]): string | null {
  if (looksLikeCommand(text) && !/^(call|phone|ring|message|send it to|send to|to)\b/.test(plain(text))) return null;
  const name = nameFromReply(text);
  if (!name || looksLikeCommand(name)) return null;
  return matchContact(name, all).kind === 'none' ? null : name;
}

// ---------- 4. What kind of words are these? ----------
// E2: Urdu or other scripts, or Roman Urdu (Parakeet v3 sometimes writes these; scope is English only)
const OTHER_SCRIPT = /[Ѐ-ӿ؀-ۿݐ-ݿऀ-ॿ]/;
const URDU_STRONG = new Set([
  'karo', 'kardo', 'karen', 'karein', 'kijiye', 'kijie', 'hain', 'kitne', 'kitna', 'baje', 'bajay', 'lagao', 'laga', 'lagado',
  'dikhao', 'khol', 'kholo', 'milao', 'bhejo', 'batao', 'chalao', 'bulao', 'sunao', 'mujhe', 'kya', 'kahan', 'kaise',
]);
const URDU_WEAK = new Set(['ko', 'ka', 'ke', 'ki', 'hai', 'se', 'par', 'aur', 'bhi', 'mera', 'meri', 'aap', 'wala', 'wali', 'abhi', 'jaldi', 'nahi', 'main', 'hun', 'hoon']);
export function looksNonEnglish(text: string): boolean {
  if (OTHER_SCRIPT.test(text)) return true;
  const w = wordsOf(text);
  if (w.some((x) => URDU_STRONG.has(x))) return true;
  return w.filter((x) => URDU_WEAK.has(x)).length >= 2;
}

const GREETING = /^(?:hi|hello|hey|hallo|helo|salam|salaam|assalam|asalam|assalamu|assalamualaikum|aoa|good (?:morning|afternoon|evening|night)|how are you|are you there|can you hear me|anyone there)\b/;
export const isGreeting = (text: string) => wordsOf(text).length <= 10 && GREETING.test(plain(text));

const CLOSING = /^(?:(?:ok|okay|alright) )?(?:bye|bye bye|goodbye|good bye|allah hafiz|khuda hafiz|thats all|that is all|nothing else|no thanks|no thank you|thank you|thanks|thank you so much|i am done|im done)(?: (?:bye|thanks|thank you|now|for now|so much))*$/;
export const isClosing = (text: string) => CLOSING.test(plain(text));

// ---------- 5. Checks on the model's details (never act on a detail the user did not say) ----------
const TIME_HINT = /\d|\b(am|pm|oclock|clock|morning|evening|night|tonight|noon|afternoon|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|thirty|forty|fifty|half|quarter)\b/;
const recall = (value: string, said: string) => {
  const v = wordsOf(value).filter((x) => !SMALL.has(x));
  if (!v.length) return 0;
  const s = new Set(wordsOf(said));
  return v.filter((x) => s.has(x)).length / v.length;
};

// Keep only the details the reply really contains (FE-2.6 clean-up idea, now for replies)
export function groundedSlots(slots: Record<string, string>, said: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(slots)) {
    if (!value) continue;
    let ok = false;
    if (key === 'contact') ok = nameLike(value) && nameScore(nameTokens(value), nameTokens(said)) > 0;
    else if (key === 'message' || key === 'title' || key === 'destination') ok = recall(value, said) >= 0.7;
    else if (key === 'time') ok = TIME_HINT.test(plain(said));
    else if (key === 'date') ok = wordsOf(said).includes(value.toLowerCase());
    else if (key === 'app') ok = appMentioned(said, true) === value.toLowerCase() || wordsOf(said).some((w) => canonicalApp(w) === (canonicalApp(value) ?? value));
    else if (key === 'position') ok = true; // checked against the list by the caller
    if (ok) out[key] = value;
  }
  return out;
}

// A person's name, not a sentence: "Qasim Akbar", "my son", "Dr. Rana" — not "I want to use WhatsApp"
const NOT_NAME_WORDS = new Set([
  'i', 'want', 'use', 'open', 'send', 'message', 'it', 'can', 'you', 'could', 'would', 'a', 'for', 'me', 'what', 'how',
  'set', 'alarm', 'remind', 'reminder', 'whatsapp', 'sms', 'app', 'is', 'are', 'and', 'that', 'this', 'not', 'no', 'yes',
]);
export function nameLike(value: string): boolean {
  const t = nameTokens(value);
  return t.length >= 1 && t.length <= 4 && !looksLikeCommand(value) && !t.some((w) => NOT_NAME_WORDS.has(w));
}

// ---------- 6. Extra clean-up of a plan (v2 only; v1's cleanPlan stays as it was) ----------
// S8 bench: "Can you make a call for me?" → contact "you"; "call please" → contact "please".
const NOT_A_NAME = new Set(['you', 'me', 'him', 'her', 'them', 'someone', 'somebody', 'anyone', 'anybody', 'please', 'call', 'a', 'it', 'number', 'contact', 'person']);
// S8 bench: "… Tell them I will call you later." → message "Tell them I will call you later"
const MESSAGE_LEAD = /^(?:(?:and\s+)?(?:tell|say to|inform)\s+(?:him|her|them)(?:\s+that)?|saying(?:\s+that)?|that)\s+/i;
export function tidyPlan(plan: Plan): Plan {
  const slots = { ...plan.slots };
  if (slots.contact && wordsOf(slots.contact).every((w) => NOT_A_NAME.has(w))) delete slots.contact;
  if (slots.message) {
    const m = slots.message.replace(MESSAGE_LEAD, '').trim();
    if (m && m.split(/\s+/).length >= 2) slots.message = m;
  }
  return { intent: plan.intent, slots };
}
