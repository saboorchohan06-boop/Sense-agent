// bench/goals.ts
// What the simulated user WANTS, and the check "did the phone do exactly that?".
// The same check is used by the simulated user (to say yes or correct) and by the scoring.
// Free-text rules follow our Module 2 test set README (token overlap after removing small words):
//   message: must be nearly word for word (it is sent to a person) → token F1 ≥ 0.85
//            ("and say I have reached home" for "I have reached home" is WRONG: F1 0.8)
//   reminder title, destination: F1 ≥ 0.5 (same as the Module 2 benchmark's free-text slots)
import type { DoorAction } from '../src/agent/v1Session';
import { canonicalApp } from '../src/actions/apps';
import { contactById } from './world';

export type Goal =
  | { kind: 'call'; contactId: string }
  | { kind: 'message'; contactId: string; text: string; app?: 'whatsapp' | 'sms' }
  | { kind: 'alarm'; time: string }
  | { kind: 'reminder'; time: string; title: string }
  | { kind: 'maps'; destination: string }
  | { kind: 'openApp'; app: string }
  | { kind: 'time' } // "What time is it?": answered on the screen, no door
  | { kind: 'none' }; // nothing should be done (cancel, out of scope, impossible)

const SMALL = new Set(['my', 'the', 'a', 'an', 'to', 'for', 'that', 'me', 'please']);

// "I'll" = "I will": people and models write both
const CONTRACTIONS: [RegExp, string][] = [
  [/\b(i|you|he|she|we|they|it)['’]ll\b/g, '$1 will'],
  [/\b(i)['’]m\b/g, '$1 am'],
  [/\b(you|we|they)['’]re\b/g, '$1 are'],
  [/\b(he|she|it|that|what)['’]s\b/g, '$1 is'],
  [/\b(i|you|we|they)['’]ve\b/g, '$1 have'],
  [/\bcan['’]t\b/g, 'can not'],
  [/\b(do|does|did|is|are|was|were|could|would|should|have|has)n['’]t\b/g, '$1 not'],
];

export function normalise(s: string): string {
  let t = s.toLowerCase();
  for (const [re, to] of CONTRACTIONS) t = t.replace(re, to);
  return t
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenF1(a: string, b: string, dropSmall = true): number {
  const toks = (s: string) => normalise(s).split(' ').filter((w) => w && (!dropSmall || !SMALL.has(w)));
  const x = toks(a);
  const y = toks(b);
  if (!x.length && !y.length) return 1;
  if (!x.length || !y.length) return 0;
  const left = [...y];
  let common = 0;
  for (const w of x) {
    const i = left.indexOf(w);
    if (i >= 0) {
      common++;
      left.splice(i, 1);
    }
  }
  if (!common) return 0;
  const p = common / x.length;
  const r = common / y.length;
  return (2 * p * r) / (p + r);
}

const digits = (n: string) => n.replace(/\D/g, '');

// Which part of the action is wrong for this goal? null = it is exactly what the user wants.
export type Mismatch = 'intent' | 'person' | 'text' | 'app' | 'time' | 'title' | 'destination';

export function mismatch(action: DoorAction, goal: Goal): Mismatch | null {
  switch (goal.kind) {
    case 'call':
      if (action.type !== 'dial') return 'intent';
      return digits(action.number) === digits(contactById(goal.contactId).number) ? null : 'person';
    case 'message':
      if (action.type !== 'message') return 'intent';
      if (digits(action.number) !== digits(contactById(goal.contactId).number)) return 'person';
      if (goal.app && action.app !== goal.app) return 'app';
      return tokenF1(action.text ?? '', goal.text) >= 0.85 ? null : 'text';
    case 'alarm':
      if (action.type !== 'alarm') return 'intent';
      return action.time === goal.time ? null : 'time';
    case 'reminder':
      if (action.type !== 'reminder') return 'intent';
      if (action.time !== goal.time) return 'time';
      return tokenF1(action.title ?? '', goal.title) >= 0.5 ? null : 'title';
    case 'maps':
      if (action.type !== 'maps') return 'intent';
      return tokenF1(action.destination ?? '', goal.destination) >= 0.5 ? null : 'destination';
    case 'openApp':
      if (action.type !== 'openApp') return 'intent';
      return (canonicalApp(action.app) ?? action.app.toLowerCase()) === goal.app ? null : 'intent';
    default:
      return 'intent'; // time / none: no door should open at all
  }
}

export const isGoalAction = (action: DoorAction, goal: Goal): boolean => mismatch(action, goal) === null;

export function describeGoal(goal: Goal): string {
  switch (goal.kind) {
    case 'call':
      return `call ${contactById(goal.contactId).name}`;
    case 'message':
      return `message ${contactById(goal.contactId).name}${goal.app ? ` by ${goal.app}` : ''}: "${goal.text}"`;
    case 'alarm':
      return `alarm ${goal.time}`;
    case 'reminder':
      return `reminder ${goal.time} "${goal.title}"`;
    case 'maps':
      return `directions to ${goal.destination}`;
    case 'openApp':
      return `open ${goal.app}`;
    case 'time':
      return 'tell the time';
    default:
      return 'nothing';
  }
}
