// src/flow/planFlow.ts
// What SenseAgent does with a plan from Qwen (Module 2), in plain rules:
//   1. cleanPlan  = the clean-up check after the AI (FE-2.6): remove what the user never said
//   2. decideNext = which screen comes next (answer, ask, find contact, confirm, didn't understand)
//   3. the sentences: questions, confirmations, summaries (spoken in Step 10)
//   4. small repairs from the phone test (23 Nov): "Kal Ali" → "Call Ali" before planning;
//      an answer that is really a new command
//   5. Step 10c: messages find the contact first (like calls); WhatsApp when no app was said;
//      a reminder is (for now) a Clock alarm with the reminder's name
// Pure logic: no phone, no screen, so it is unit-tested on the PC (__tests__/planFlow.test.ts).
import { INTENTS, type Intent, type Plan } from '../llm/prompt';
import { CALL_WORD } from '../contacts/matchName';
import { canonicalApp } from '../actions/apps';

// Which details each command may have (same list as the system prompt in prompt.ts)
const ALLOWED: Record<Intent, string[]> = {
  call_contact: ['contact'],
  send_message: ['contact', 'app', 'message'],
  set_reminder: ['title', 'time', 'date'],
  set_alarm: ['time'],
  navigate_to: ['destination'],
  open_app: ['app'],
  get_time: [],
  unknown: [],
};

// Details we cannot do without, and the question to ask when one is missing (test-set rule 9)
const REQUIRED: Record<Intent, { slot: string; question: string }[]> = {
  call_contact: [{ slot: 'contact', question: 'Who should I call?' }],
  send_message: [
    { slot: 'contact', question: 'Who should I send the message to?' },
    { slot: 'message', question: 'What should the message say?' },
  ],
  set_reminder: [
    { slot: 'title', question: 'What should I remind you about?' },
    { slot: 'time', question: 'What time should I remind you?' },
  ],
  set_alarm: [{ slot: 'time', question: 'What time should the alarm ring?' }],
  navigate_to: [{ slot: 'destination', question: 'Where do you want to go?' }],
  open_app: [{ slot: 'app', question: 'Which app should I open?' }],
  get_time: [],
  unknown: [],
};

const TIME_24H = /^([01]?\d|2[0-3]):[0-5]\d$/;

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ')} `;
const plainText = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

// The message is just the command again ("send a message to Umar"), or the whole sentence
function isCommandEcho(message: string, heard: string): boolean {
  const m = plainText(message);
  return !m || m === plainText(heard) || /\b(send (a |the )?message|message to)\b/.test(m);
}

// ---------- 1. Clean-up check (FE-2.6) ----------
// Our Module 2 benchmark showed Qwen3 sometimes ADDS things nobody said (e.g. "date": "today").
// These rules remove them, so the user is never asked to confirm something they didn't say.
export function cleanPlan(plan: Plan, heard: string): Plan {
  const intent: Intent = (INTENTS as readonly string[]).includes(plan.intent) ? plan.intent : 'unknown';
  const said = words(heard);
  const slots: Record<string, string> = {};
  for (const key of ALLOWED[intent]) {
    const raw = plan.slots?.[key];
    if (typeof raw !== 'string') continue;
    let v = raw.trim();
    if (!v) continue;
    if (key === 'date') {
      v = v.toLowerCase();
      // keep "today"/"tomorrow" only if the user really said that word
      if ((v !== 'today' && v !== 'tomorrow') || !said.includes(` ${v} `)) continue;
    }
    if (key === 'time') {
      if (!TIME_24H.test(v)) continue; // not a clock time → treat as missing, so we ask
      const [h, m] = v.split(':');
      v = `${h.padStart(2, '0')}:${m}`;
    }
    if (key === 'app') {
      v = v.toLowerCase();
      if (intent === 'send_message' && v !== 'whatsapp' && v !== 'sms') continue;
      // Step 10e: "votsap" → "whatsapp" (closed list of apps the phone code can open; test-set rule 7)
      if (intent === 'open_app') v = canonicalApp(v) ?? v;
    }
    if (key === 'contact') v = v.replace(/^my\s+/i, '').trim();
    // Phone test 23 Nov: "Send a message to Umar." gave message = "send a message to Umar".
    // A message that only repeats the command is not a message → treat as missing, so we ask.
    if (key === 'message' && isCommandEcho(v, heard)) continue;
    if (v) slots[key] = v;
  }
  // Step 10d (phone test 26 Nov): "Send an SMS to Salman Khalid…" → Qwen left out app: "sms"
  // (2 of 2 times), so WhatsApp was used. The words the user SAID decide the app: if the command
  // (not the message itself) names SMS or WhatsApp, that app is used. Like the "today" rule above.
  if (intent === 'send_message') {
    const said = appMentioned(commandPart(heard, slots.message));
    if (said) slots.app = said;
  }
  return { intent, slots };
}

// Step 10d: a message plan written as a plain command, e.g. "Send a message to Mama G by SMS".
// Used as "what was heard" after a spoken correction, so a follow-up answer is planned cleanly.
export function messageCommand(plan: Plan): string {
  const s = plan.slots;
  const app = s.app === 'sms' ? ' by SMS' : s.app === 'whatsapp' ? ' on WhatsApp' : '';
  return `Send a message${s.contact ? ` to ${s.contact}` : ''}${app}`;
}

// ---------- Step 10d: which messaging app did the user name? ----------
// "sms" / "whatsapp" / "whats app" in the words; "not WhatsApp" means the other one.
// ("Text Ali…" alone does NOT choose SMS: test-set labelling rule 6.)
export function appMentioned(text: string, textMeansSms = false): 'whatsapp' | 'sms' | null {
  const t = ` ${text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const sms = textMeansSms ? /\b(sms|text message|text)\b/ : /\bsms\b/;
  const wa = /\bwhats ?app\b/;
  const notSms = textMeansSms ? /\bnot (an? )?(sms|text message|text)\b/ : /\bnot (an? )?sms\b/;
  const notWa = /\bnot (on |by |in |a )?whats ?app\b/;
  const smsChosen = sms.test(t.replace(notSms, ' ')); // named, and not in "not SMS"
  const waChosen = wa.test(t.replace(notWa, ' '));
  if (smsChosen && !waChosen) return 'sms';
  if (waChosen && !smsChosen) return 'whatsapp';
  if (!smsChosen && !waChosen) {
    if (notWa.test(t)) return 'sms'; // "not on WhatsApp" → the other app
    if (notSms.test(t)) return 'whatsapp';
  }
  return null; // none named, or both: keep what we have
}

// The words of the command WITHOUT the message ("Send an SMS to Ali: check your WhatsApp" → "Send an SMS to Ali:")
function commandPart(heard: string, message?: string): string {
  if (!message) return heard;
  const i = heard.toLowerCase().indexOf(message.toLowerCase());
  if (i >= 0) return `${heard.slice(0, i)} ${heard.slice(i + message.length)}`;
  // The message isn't found word for word: only trust the app words if the message has none
  return appMentioned(message) ? '' : heard;
}

// ---------- 2. What comes next ----------
export type Next =
  | { kind: 'time'; sentence: string } // "What is the time?" → answer at once, no confirm (Design §9)
  | { kind: 'notUnderstood' }
  | { kind: 'ask'; slot: string; question: string } // a needed detail is missing
  | { kind: 'findContact'; name: string } // call / message: find the person in the phone's contacts first
  | { kind: 'confirm'; question: string; summary: string }; // everything else: Yes / No first

export function decideNext(plan: Plan, now: Date): Next {
  if (plan.intent === 'unknown') return { kind: 'notUnderstood' };
  if (plan.intent === 'get_time') return { kind: 'time', sentence: `It is ${clock(now)}.` };
  for (const need of REQUIRED[plan.intent]) {
    if (!plan.slots[need.slot]) return { kind: 'ask', slot: need.slot, question: need.question };
  }
  // Calls AND messages (Step 10c) need a real person with a number from the phone's contacts
  if (plan.intent === 'call_contact' || plan.intent === 'send_message') return { kind: 'findContact', name: plan.slots.contact };
  return { kind: 'confirm', question: confirmQuestion(plan), summary: summary(plan) };
}

// ---------- 3. Sentences ----------
// "19:30" → "7:30 PM": spoken times must be easy to check (our benchmark once saw 19:30 become 21:00)
export function speakTime(hhmm: string): string {
  const [hs, ms] = hhmm.split(':');
  const h = Number(hs);
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${ms} ${suffix}`;
}

export function clock(now: Date): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return speakTime(`${hh}:${mm}`);
}

const APP_NAMES: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', youtube: 'YouTube' };
// Step 10c (Abdul's choice, 25 Nov): "Send a message to Ammi" with no app named → WhatsApp,
// the app most families here use. Saying "SMS" (or "No, SMS" at the question) uses the Messages app.
export const DEFAULT_MESSAGE_APP = 'whatsapp';
export const messageApp = (plan: Plan): 'whatsapp' | 'sms' => (plan.slots.app === 'sms' ? 'sms' : DEFAULT_MESSAGE_APP);
// "umer" → "Umer": names written by the AI in small letters look careless on the screen
export const nameCase = (n: string) => (n === n.toLowerCase() ? n.replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) : n);
export const appName = (a: string) => APP_NAMES[a] ?? a.charAt(0).toUpperCase() + a.slice(1);
// Phone test 25 Nov: the contact "Mama. Ji" was spoken "Call Mama… Ji?" (the dot made a pause).
// Names in questions lose dots, dashes and underscores: "Mama. Ji" → "Mama Ji", "Ali_Office" → "Ali Office".
export const spokenName = (n: string) => n.replace(/[._\-,;:]+/g, ' ').replace(/\s+/g, ' ').trim() || n;

export function confirmQuestion(plan: Plan, contactName?: string): string {
  const s = plan.slots;
  switch (plan.intent) {
    case 'call_contact':
      return `Call ${contactName ?? nameCase(s.contact)}?`;
    case 'send_message': {
      const who = contactName ?? nameCase(s.contact);
      return messageApp(plan) === 'sms'
        ? `Send an SMS to ${who}: “${s.message}”?`
        : `Send a WhatsApp message to ${who}: “${s.message}”?`;
    }
    case 'set_reminder':
      // Honest: for now the reminder IS an alarm in the Clock app (talking reminders = Module 6)
      return `Set an alarm ${s.date === 'tomorrow' ? 'for tomorrow ' : ''}at ${speakTime(s.time)} to remind you: “${s.title}”?`;
    case 'set_alarm':
      return `Set an alarm for ${speakTime(s.time)}?`;
    case 'navigate_to':
      return `Get directions to ${s.destination}?`;
    case 'open_app':
      return `Open ${appName(s.app)}?`;
    default:
      return '';
  }
}

// Short description for the Done screen
export function summary(plan: Plan): string {
  const s = plan.slots;
  switch (plan.intent) {
    case 'send_message':
      return `Message to ${nameCase(s.contact)}${s.app ? ` on ${appName(s.app)}` : ''}: “${s.message}”`;
    case 'set_reminder':
      return `Reminder ${s.date === 'tomorrow' ? 'tomorrow ' : ''}at ${speakTime(s.time)}: “${s.title}”`;
    case 'set_alarm':
      return `Alarm at ${speakTime(s.time)}`;
    case 'navigate_to':
      return `Directions to ${s.destination}`;
    case 'open_app':
      return `Open ${appName(s.app)}`;
    case 'call_contact':
      return `Call ${nameCase(s.contact)}`;
    default:
      return '';
  }
}

// ---------- Step 10c: when will a Clock alarm ring? ----------
// Android's Clock app rings at the NEXT time the clock shows that time (no date can be given).
// So a time still to come today rings today; a time already past (or now) rings tomorrow.
export function nextRingDay(hhmm: string, now: Date): 'today' | 'tomorrow' {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m <= now.getHours() * 60 + now.getMinutes() ? 'tomorrow' : 'today';
}

// "Remind me TOMORROW at 9 PM", said at 8 AM: the Clock app would ring TODAY at 9 PM, which is wrong.
// Then we must not set it (and say so) instead of setting the wrong day.
export function reminderFitsClock(hhmm: string, date: string | undefined, now: Date): boolean {
  return date !== 'tomorrow' || nextRingDay(hhmm, now) === 'tomorrow';
}

// The user answered a "Who should I call?" question: put the answer into the plan.
// For a contact we use the words directly (then the name matching finds the person).
// For other details (a time, a message) the caller asks Qwen again with both sentences.
export function fillContact(plan: Plan, answer: string): Plan {
  const name = answer.replace(/[.?!,]+$/g, '').replace(/^(call|to|my)\s+/i, '').trim();
  return { intent: plan.intent, slots: { ...plan.slots, contact: name } };
}

// ---------- 4. Repairs found in the phone test (23 Nov 2026) ----------
// In the pilot phone test (1 speaker) Parakeet wrote "call" as "Kal" or "Karl" ("Karl Shahid"),
// and then Qwen answered "unknown". The 916 dataset clips heard "call" right 6 out of 6, so this is
// NOT a proven common mistake, just a small safe rule (the user still confirms with Yes).
// If the FIRST word sounds like "call", it becomes "Call" before planning.
// The screen still shows what was really heard.
export function repairCallWord(text: string): string {
  const m = text.match(/^(\s*)([A-Za-z]+)(.*)$/s);
  if (!m) return text;
  const first = m[2].toLowerCase();
  if (first === 'call' || !CALL_WORD.test(first)) return text; // CALL_WORD: kal, kaal, karl, kahl, kol, col
  return `${m[1]}Call${m[3]}`;
}

// The app asked "Who should I call?" but the user said a NEW command ("Open contacts").
// Then we plan it as a new command instead of searching for a person called "Open contacts".
const COMMAND_START = new Set([
  'call', 'send', 'set', 'remind', 'open', 'navigate', 'take', 'what', 'whats', 'tell', 'message', 'text', 'wake', 'show', 'directions',
]);
export function looksLikeNewCommand(answer: string): boolean {
  const first = plainText(repairCallWord(answer)).split(' ')[0] ?? '';
  return COMMAND_START.has(first);
}
