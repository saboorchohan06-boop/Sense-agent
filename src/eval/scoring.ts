// Scoring rules for the Module 2 benchmark. Written to match src/eval/README.md.
import type { Plan } from '../llm/prompt';
import { INTENTS } from '../llm/prompt';

export type Gold = { intent: string; slots: Record<string, string> };

export type TestItem = {
  id: string;
  text: string;
  category: string;
  source: string;
  expected: Gold;
};

export type ItemScore = {
  validJson: boolean;
  predIntent: string;      // 'invalid' if no valid JSON
  intentCorrect: boolean;
  slotTP: number;          // gold slots the model got right
  slotFP: number;          // slots the model added or got wrong
  slotFN: number;          // gold slots the model missed or got wrong
  exactMatch: boolean;     // intent right AND every slot right AND nothing extra
};

// Free-text slots are compared by word overlap, not exact spelling.
const FREE_TEXT_SLOTS = new Set(['message', 'title', 'destination']);
const FILLER_WORDS = new Set(['my', 'the', 'a', 'an', 'to', 'for', 'that', 'me']);

// lowercase, remove punctuation (keep ":" for times and "'" for "doctor's"), collapse spaces
export function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s:']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// "9:00" -> "09:00" so tiny formatting differences don't count as wrong
function normalizeTime(value: string): string {
  const v = normalize(value);
  return /^\d:\d\d$/.test(v) ? `0${v}` : v;
}

function words(value: string): string[] {
  return normalize(value)
    .split(' ')
    .filter(w => w.length > 0 && !FILLER_WORDS.has(w));
}

// Word-overlap F1 between two phrases (1 = identical words, 0 = nothing shared)
export function tokenF1(gold: string, pred: string): number {
  const g = words(gold);
  const p = words(pred);
  if (g.length === 0 && p.length === 0) return 1;
  if (g.length === 0 || p.length === 0) return 0;
  const counts = new Map<string, number>();
  g.forEach(w => counts.set(w, (counts.get(w) ?? 0) + 1));
  let overlap = 0;
  p.forEach(w => {
    const c = counts.get(w) ?? 0;
    if (c > 0) {
      overlap += 1;
      counts.set(w, c - 1);
    }
  });
  if (overlap === 0) return 0;
  const precision = overlap / p.length;
  const recall = overlap / g.length;
  return (2 * precision * recall) / (precision + recall);
}

function slotMatches(name: string, gold: string, pred: string): boolean {
  if (FREE_TEXT_SLOTS.has(name)) return tokenF1(gold, pred) >= 0.5;
  if (name === 'time') return normalizeTime(gold) === normalizeTime(pred);
  return normalize(gold) === normalize(pred);
}

// Keep only real, non-empty slot values (models sometimes write "contact": "")
function cleanSlots(slots: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof slots !== 'object' || slots === null) return out;
  Object.entries(slots as Record<string, unknown>).forEach(([k, v]) => {
    if (v === null || v === undefined) return;
    const s = String(v).trim();
    if (s.length > 0) out[k] = s;
  });
  return out;
}

export function scoreItem(gold: Gold, plan: Plan | null): ItemScore {
  if (!plan) {
    return {
      validJson: false,
      predIntent: 'invalid',
      intentCorrect: false,
      slotTP: 0,
      slotFP: 0,
      slotFN: Object.keys(gold.slots).length,
      exactMatch: false,
    };
  }
  const predSlots = cleanSlots(plan.slots);
  let tp = 0;
  let fp = 0;
  let fn = 0;
  Object.entries(gold.slots).forEach(([name, goldValue]) => {
    const predValue = predSlots[name];
    if (predValue === undefined) {
      fn += 1;                       // missed
    } else if (slotMatches(name, goldValue, predValue)) {
      tp += 1;                       // right
    } else {
      fn += 1;                       // wrong value counts as a miss...
      fp += 1;                       // ...and as a wrong answer
    }
  });
  Object.keys(predSlots).forEach(name => {
    if (!(name in gold.slots)) fp += 1; // invented a slot that wasn't said
  });
  const intentCorrect = plan.intent === gold.intent;
  return {
    validJson: true,
    predIntent: String(plan.intent),
    intentCorrect,
    slotTP: tp,
    slotFP: fp,
    slotFN: fn,
    exactMatch: intentCorrect && fp === 0 && fn === 0,
  };
}

export type Summary = {
  n: number;
  validJsonRate: number;
  intentAccuracy: number;
  intentMacroF1: number;
  slotPrecision: number;
  slotRecall: number;
  slotF1: number;
  exactMatch: number;
  meanMs: number;
  medianMs: number;
  byCategory: Record<string, { n: number; intentAccuracy: number; exactMatch: number }>;
};

const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);
const f1 = (p: number, r: number) => (p + r === 0 ? 0 : (2 * p * r) / (p + r));

export function summarize(
  rows: { gold: Gold; category: string; score: ItemScore; ms: number }[],
): Summary {
  const n = rows.length;

  // Macro intent F1: F1 for each of the 8 intents, then the plain average
  const perIntentF1 = INTENTS.map(intent => {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    rows.forEach(r => {
      const isGold = r.gold.intent === intent;
      const isPred = r.score.predIntent === intent;
      if (isGold && isPred) tp += 1;
      else if (isPred) fp += 1;
      else if (isGold) fn += 1;
    });
    return f1(ratio(tp, tp + fp), ratio(tp, tp + fn));
  });

  const tp = rows.reduce((s, r) => s + r.score.slotTP, 0);
  const fp = rows.reduce((s, r) => s + r.score.slotFP, 0);
  const fn = rows.reduce((s, r) => s + r.score.slotFN, 0);
  const slotPrecision = ratio(tp, tp + fp);
  const slotRecall = ratio(tp, tp + fn);

  const times = rows.map(r => r.ms).sort((a, b) => a - b);
  const medianMs =
    n === 0 ? 0 : n % 2 === 1 ? times[(n - 1) / 2] : (times[n / 2 - 1] + times[n / 2]) / 2;

  const byCategory: Summary['byCategory'] = {};
  rows.forEach(r => {
    if (!byCategory[r.category]) {
      byCategory[r.category] = { n: 0, intentAccuracy: 0, exactMatch: 0 };
    }
    const c = byCategory[r.category];
    c.n += 1;
    c.intentAccuracy += r.score.intentCorrect ? 1 : 0;
    c.exactMatch += r.score.exactMatch ? 1 : 0;
  });
  Object.values(byCategory).forEach(c => {
    c.intentAccuracy = ratio(c.intentAccuracy, c.n);
    c.exactMatch = ratio(c.exactMatch, c.n);
  });

  return {
    n,
    validJsonRate: ratio(rows.filter(r => r.score.validJson).length, n),
    intentAccuracy: ratio(rows.filter(r => r.score.intentCorrect).length, n),
    intentMacroF1: perIntentF1.reduce((s, v) => s + v, 0) / perIntentF1.length,
    slotPrecision,
    slotRecall,
    slotF1: f1(slotPrecision, slotRecall),
    exactMatch: ratio(rows.filter(r => r.score.exactMatch).length, n),
    meanMs: n === 0 ? 0 : times.reduce((s, v) => s + v, 0) / n,
    medianMs,
    byCategory,
  };
}
