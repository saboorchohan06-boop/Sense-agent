// src/eval/wer.ts
// Word error rate (WER) for the Module 1 speech test.
// WER = (swapped + missing + extra words) ÷ number of words that were really said.
// Lower is better. 0 = perfect. Our target BO-2: WER ≤ 30%.
//
// Both texts are "normalised" first, so differences in writing style are not
// counted as mistakes: "7 a.m." = "seven AM", "Dr. Rana" = "doctor rana", "10" = "ten".
// (The Open ASR Leaderboard also normalises text before scoring.)

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13',
  fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50',
};

export function normalizeForWer(text: string): string[] {
  let t = ` ${text.toLowerCase()} `;
  t = t.replace(/([ap])\.\s?m\b\.?/g, '$1m'); // a.m. / a. m. → am
  t = t.replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, '')); // S.M.S. → sms, U.K. → uk
  t = t.replace(/\bdr\b\.?/g, 'doctor');
  t = t.replace(/\bmr\b\.?/g, 'mister');
  t = t.replace(/(\d+):00\b/g, '$1'); // 9:00 → 9 (people say "nine")
  t = t.replace(/(\d)(am|pm)\b/g, '$1 $2'); // 7am → 7 am (written together or apart: same words)
  // Short forms count the same as long forms: I'm = I am (models write either)
  t = t.replace(/\bwhat['’]s\s+app\b/g, 'whatsapp');
  const shortForms: [RegExp, string][] = [
    [/\bi['’]m\b/g, 'i am'],
    [/\bi['’]ll\b/g, 'i will'],
    [/\bi['’]ve\b/g, 'i have'],
    [/\b(it|what|that)['’]s\b/g, '$1 is'],
    [/\bdon['’]t\b/g, 'do not'],
    [/\bcan['’]t\b/g, 'can not'],
    [/\bcannot\b/g, 'can not'],
    [/\bwon['’]t\b/g, 'will not'],
  ];
  for (const [from, to] of shortForms) t = t.replace(from, to);
  t = t.replace(/['’]/g, ''); // any other apostrophe: removed on both sides, so it still matches
  t = t.replace(/[^a-z0-9\s]/g, ' '); // drop all other punctuation (7:30 → 7 30)
  t = t.replace(/\bwhats\s+app\b/g, 'whatsapp');
  t = t.replace(/\bokay\b/g, 'ok');
  return t
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => NUMBER_WORDS[w] ?? w);
}

export type WerCounts = {
  sub: number; // swapped words (said "call", heard "Karl")
  del: number; // missing words (said, but not written)
  ins: number; // extra words (written, but never said)
  refWords: number; // words really said
};

// Classic edit-distance table, then walk back to count each kind of mistake
export function werCounts(reference: string, heard: string): WerCounts {
  const r = normalizeForWer(reference);
  const h = normalizeForWer(heard);
  const n = r.length;
  const m = h.length;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const same = r[i - 1] === h[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j - 1] + same, d[i - 1][j] + 1, d[i][j - 1] + 1);
    }
  }
  let i = n;
  let j = m;
  let sub = 0;
  let del = 0;
  let ins = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1)) {
      if (r[i - 1] !== h[j - 1]) sub++;
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      del++;
      i--;
    } else {
      ins++;
      j--;
    }
  }
  return { sub, del, ins, refWords: n };
}

export function werOf(c: WerCounts): number {
  const errors = c.sub + c.del + c.ins;
  if (c.refWords === 0) return errors > 0 ? 1 : 0;
  return errors / c.refWords;
}

// Corpus WER: add up all mistakes, divide by all words (the standard way, not an average of %)
export function totalWer(list: WerCounts[]): number {
  const errors = list.reduce((s, c) => s + c.sub + c.del + c.ins, 0);
  const words = list.reduce((s, c) => s + c.refWords, 0);
  return words === 0 ? 0 : errors / words;
}
