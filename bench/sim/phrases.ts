// bench/sim/phrases.ts
// How the simulated user says things, in three styles (one per variant of a goal):
//   style 0 = clean ("Call Bilal Khan.")
//   style 1 = polite / conversational ("Hi, can you please call Bilal Khan for me?")
//   style 2 = short, the way the speech model often writes quick speech ("call bilal khan please")
// The 3 variants of one goal let us measure pass^3: does the app succeed for ALL ways of saying it?
// Everything is English (project scope); Urdu names and family words stay inside English sentences.
import type { Goal } from '../goals';
import { contactById } from '../world';

export type Style = 0 | 1 | 2;

// "06:00" → how people say it
export const TIME_WORDS: Record<string, string[]> = {
  '04:45': ['4:45 am', 'quarter to five in the morning', 'four forty five am'],
  '05:30': ['5:30 am', 'half past five in the morning', 'five thirty am'],
  '06:00': ['6 am', 'six in the morning', '6 in the morning'],
  '07:00': ['7 am', 'seven in the morning', '7 o’clock in the morning'],
  '07:15': ['7:15 am', 'quarter past seven in the morning', 'seven fifteen am'],
  '08:00': ['8 am', 'eight in the morning', '8 in the morning'],
  '11:30': ['11:30 am', 'half past eleven in the morning', 'eleven thirty am'],
  '13:00': ['1 pm', 'one in the afternoon', '1 o’clock in the afternoon'],
  '14:30': ['2:30 pm', 'half past two in the afternoon', 'two thirty pm'],
  '16:00': ['4 pm', 'four in the afternoon', '4 o’clock this afternoon'],
  '18:00': ['6 pm', 'six in the evening', '6 this evening'],
  '20:15': ['8:15 pm', 'quarter past eight tonight', 'eight fifteen pm'],
  '21:00': ['9 pm', 'nine at night', '9 tonight'],
  '22:30': ['10:30 pm', 'half past ten at night', 'ten thirty pm'],
};

export const timeWords = (hhmm: string, style: Style): string => {
  const w = TIME_WORDS[hhmm];
  if (!w) throw new Error(`no words for ${hhmm}`);
  return w[style];
};

export const APP_WORDS: Record<string, [string, string, string]> = {
  whatsapp: ['WhatsApp', 'WhatsApp', 'whatsapp'],
  youtube: ['YouTube', 'YouTube', 'youtube'],
  camera: ['the camera', 'the camera', 'camera'],
  gallery: ['the gallery', 'my photos', 'gallery'],
  calculator: ['the calculator', 'the calculator', 'calculator'],
  settings: ['Settings', 'the settings', 'settings'],
  facebook: ['Facebook', 'Facebook', 'facebook'],
  gmail: ['Gmail', 'my email', 'gmail'],
  chrome: ['Chrome', 'Google Chrome', 'chrome'],
};

const lower = (s: string) => s.toLowerCase();
const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? `{${k}}`);
const pick = <T>(list: T[], i: number): T => list[((i % list.length) + list.length) % list.length];

const CALL: string[][] = [
  ['Call {N}.', 'Please call {N}.', 'Phone {N}.'],
  ['Hi, can you please call {N} for me?', 'Could you call {N}?', 'I want to talk to {N}, please call.'],
  ['call {n} please', 'call {n}', 'ring {n}'],
];
const MESSAGE: string[][] = [
  ['Send a message to {N} saying {M}.', 'Message {N} that {M}.', 'Send {N} a message: {M}.'],
  ['Hi, can you please send a message to {N}? Tell them {M}.', 'Please message {N} and say {M}.', 'Can you tell {N} that {M}?'],
  ['message {n} {m}', 'text {n} {m}', 'tell {n} {m}'],
];
const MESSAGE_WA: string[][] = [
  ['Send a WhatsApp message to {N} saying {M}.', 'Message {N} on WhatsApp: {M}.', 'WhatsApp {N} that {M}.'],
  ['Can you please send a WhatsApp message to {N}? Say {M}.', 'Please send {N} a WhatsApp saying {M}.', 'On WhatsApp, tell {N} that {M}.'],
  ['whatsapp {n} {m}', 'whatsapp message {n} {m}', 'message {n} on whatsapp {m}'],
];
const MESSAGE_SMS: string[][] = [
  ['Send an SMS to {N} saying {M}.', 'Send a text message by SMS to {N}: {M}.', 'SMS {N} that {M}.'],
  ['Can you please send an SMS to {N}? Say {M}.', 'Please send {N} an SMS saying {M}.', 'By SMS, tell {N} that {M}.'],
  ['sms {n} {m}', 'send sms to {n} {m}', 'sms message {n} {m}'],
];
const ALARM: string[][] = [
  ['Set an alarm for {T}.', 'Wake me up at {T}.', 'Set an alarm at {T}.'],
  ['Can you please set an alarm for {T}?', 'I need to wake up at {T}, please set an alarm.', 'Please put an alarm for {T}.'],
  ['alarm {t}', 'alarm at {t} please', 'wake me {t}'],
];
const REMINDER: string[][] = [
  ['Remind me to {R} {W}.', 'Set a reminder to {R} {W}.', '{Wc}, remind me to {R}.'],
  ['Can you please remind me to {R} {W}?', 'Please set a reminder {W} to {R}.', 'Don’t let me forget to {R} {W}.'],
  ['remind me {r} {w}', 'reminder {r} {w}', 'remind {r} {w} please'],
];
const MAPS: string[][] = [
  ['Take me to {D}.', 'Directions to {D}.', 'Navigate to {D}.'],
  ['How do I get to {D}?', 'Can you please show me the way to {D}?', 'I want to go to {D}, open maps please.'],
  ['go to {d}', 'route to {d}', 'directions {d}'],
];
const OPEN_APP: string[][] = [
  ['Open {A}.', 'Please open {A}.', 'Start {A}.'],
  ['Can you open {A} for me?', 'Could you please open {A}?', 'I want to use {A}, please open it.'],
  ['open {a}', 'open {a} please', '{a} open'],
];
const TIME: string[][] = [
  ['What time is it?', 'What is the time?', 'Tell me the time.'],
  ['Can you please tell me the time?', 'What time is it now?', 'Excuse me, what is the time?'],
  ['time please', 'what time', 'time now'],
];

// When: "at 2:30 pm" / "tomorrow at 8 am"
const when = (hhmm: string, tomorrow: boolean, style: Style) => `${tomorrow ? 'tomorrow ' : ''}at ${timeWords(hhmm, style)}`;

export function callCommand(ref: string, style: Style, alt = 0): string {
  return fill(pick(CALL[style], alt), { N: ref, n: lower(ref) });
}

export function messageCommand(ref: string, text: string, app: 'whatsapp' | 'sms' | undefined, style: Style, alt = 0): string {
  const table = app === 'sms' ? MESSAGE_SMS : app === 'whatsapp' ? MESSAGE_WA : MESSAGE;
  return fill(pick(table[style], alt), { N: ref, n: lower(ref), M: text, m: lower(text) });
}

export function alarmCommand(hhmm: string, style: Style, alt = 0): string {
  const t = timeWords(hhmm, style);
  return fill(pick(ALARM[style], alt), { T: t, t });
}

export function reminderCommand(title: string, hhmm: string, style: Style, alt = 0, tomorrow = false): string {
  const w = when(hhmm, tomorrow, style);
  return fill(pick(REMINDER[style], alt), { R: title, r: lower(title), W: w, w, Wc: w.charAt(0).toUpperCase() + w.slice(1) });
}

export function mapsCommand(destination: string, style: Style, alt = 0): string {
  return fill(pick(MAPS[style], alt), { D: destination, d: lower(destination) });
}

export function appCommand(app: string, style: Style, alt = 0): string {
  const a = (APP_WORDS[app] ?? [app, app, app])[style];
  return fill(pick(OPEN_APP[style], alt), { A: a, a: lower(a) });
}

export function timeCommand(style: Style, alt = 0): string {
  return pick(TIME[style], alt);
}

// The whole goal said as one command. ref = how the user names the person (default: the saved name)
export function goalCommand(goal: Goal, style: Style, alt = 0, ref?: string, forceApp?: 'sms'): string {
  switch (goal.kind) {
    case 'call':
      return callCommand(ref ?? contactById(goal.contactId).name, style, alt);
    case 'message':
      return messageCommand(ref ?? contactById(goal.contactId).name, goal.text, forceApp ?? goal.app, style, alt);
    case 'alarm':
      return alarmCommand(goal.time, style, alt);
    case 'reminder':
      return reminderCommand(goal.title, goal.time, style, alt);
    case 'maps':
      return mapsCommand(goal.destination, style, alt);
    case 'openApp':
      return appCommand(goal.app, style, alt);
    case 'time':
      return timeCommand(style, alt);
    default:
      return '';
  }
}

// ---------- Answers and corrections ----------
export function yesWords(goal: Goal, style: Style, repeat: number): string {
  if (repeat > 0) return 'Yes.'; // asked again: people simplify
  if (style === 0) return 'Yes.';
  if (style === 1) return 'Yes, that’s right.';
  const verb = goal.kind === 'call' ? 'call' : goal.kind === 'message' ? 'send it' : goal.kind === 'maps' ? 'go ahead' : goal.kind === 'openApp' ? 'open it' : 'set it';
  return `Okay, ${verb}.`;
}

const ORDINAL = ['first', 'second', 'third'];
export function pickWords(name: string, index: number, style: Style): string {
  if (style === 1) return `The ${ORDINAL[index] ?? 'first'} one.`;
  if (style === 2) return `${name} please.`;
  return `${name}.`;
}

export function newNameWords(name: string, style: Style): string {
  return style === 0 ? `${name}.` : style === 1 ? `No, ${name}.` : `I mean ${name}.`;
}

// The answer to a question about one missing detail
export function answerWords(slot: string, value: string, style: Style, intent: Goal['kind']): string {
  switch (slot) {
    case 'contact':
      if (intent === 'call') return style === 0 ? `${value}.` : style === 1 ? `Call ${value}.` : `${value} please.`;
      return style === 0 ? `${value}.` : style === 1 ? `To ${value}.` : `${value} please.`;
    case 'message':
      return style === 0 ? `${value}.` : style === 1 ? `Tell them ${value}.` : `Say ${value}.`;
    case 'time':
      return style === 0 ? `${value}.` : style === 1 ? `At ${value}.` : `${value} please.`;
    case 'title':
      return style === 0 ? `${value}.` : style === 1 ? `To ${value}.` : `Remind me to ${value}.`;
    case 'destination':
      return style === 0 ? `${value}.` : style === 1 ? `To ${value}.` : `I want to go to ${value}.`;
    case 'app':
      return style === 0 ? `${value}.` : style === 1 ? `Open ${value}.` : `${value} please.`;
    default:
      return `${value}.`;
  }
}

// "No, …" after a confirm question that got one detail wrong
export function correctionWords(kind: string, value: string, style: Style): string {
  switch (kind) {
    case 'person':
      return style === 0 ? `No, send it to ${value}.` : style === 1 ? `Not that person, ${value}.` : `No, ${value}.`;
    case 'callPerson':
      return style === 0 ? `No, ${value}.` : style === 1 ? `No, call ${value} instead.` : `Wrong person. I want ${value}.`;
    case 'text':
      return style === 0 ? `No, say ${value}.` : style === 1 ? `No, change the message to ${value}.` : `No, the message is ${value}.`;
    case 'app':
      return value === 'sms'
        ? style === 0
          ? 'No, send it by SMS.'
          : style === 1
            ? 'SMS, not WhatsApp.'
            : 'No, use SMS.'
        : style === 0
          ? 'No, send it on WhatsApp.'
          : style === 1
            ? 'WhatsApp, not SMS.'
            : 'No, use WhatsApp.';
    case 'time':
      return style === 0 ? `No, ${value}.` : style === 1 ? `No, make it ${value}.` : `No, at ${value}.`;
    case 'title':
      return style === 0 ? `No, ${value}.` : style === 1 ? `No, remind me to ${value}.` : `No, the reminder is to ${value}.`;
    case 'destination':
      return style === 0 ? `No, ${value}.` : style === 1 ? `No, take me to ${value}.` : `No, I want to go to ${value}.`;
    case 'app_open':
      return style === 0 ? `No, ${value}.` : style === 1 ? `No, open ${value}.` : `No, I said ${value}.`;
    default:
      return `No. ${value}`; // the whole command again
  }
}

export const CANCEL_WORDS: string[][] = [
  ['No.', 'Cancel.', 'No, don’t.'],
  ['No, leave it.', 'No thank you.', 'Forget it.'],
  ['cancel', 'no no', 'stop'],
];
export const SWITCH_WORDS = ['Forget it, {c}', 'No wait, {c}', 'Leave it. {c}'];
