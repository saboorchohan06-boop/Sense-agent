// src/tools/timeReader.ts
// TOOL (Bible v1.3: "clock" tool): the model copies the time words exactly as the user said them
// ("quarter past 6 in the evening", "seven thirty", "19:00", "the day after tomorrow"), and this tool
// turns those VALUES into a clock time and a day. It never decides what the user wants; it only reads a
// value the model already chose (like Duckling, the time parser Rasa and Wit.ai use, or Dialogflow's @sys.time).
// Pure maths: unit-tested on the PC (__tests__/timeReader.test.ts).

export type Period = 'am' | 'pm';
export type ReadTime = {
  h: number | null; // 0–23, or 1–12 when period is unknown; null = only a part of the day was said ("in the evening")
  m: number;
  period: Period | null; // am / pm when the words say it
  inMinutes?: number; // "in 10 minutes"
};

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, o: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50 };

// "seven thirty five" → "7 35"; "twenty-five" → "25"; "an hour" → "1 hour"
export function numberWords(text: string): string {
  const toks = text.replace(/-/g, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t in TENS) {
      const next = toks[i + 1];
      if (next && next in UNITS && UNITS[next] > 0 && UNITS[next] < 10) {
        out.push(String(TENS[t] + UNITS[next]));
        i++;
      } else out.push(String(TENS[t]));
    } else if (t in UNITS && !(t === 'o' && toks[i + 1] !== 'clock')) {
      // "oh five" → "05" (a minute), plain "oh" elsewhere stays a word
      if ((t === 'oh' || t === 'o') && toks[i + 1] && toks[i + 1] in UNITS) {
        out.push(`0${UNITS[toks[i + 1]]}`);
        i++;
      } else out.push(String(UNITS[t]));
    } else if ((t === 'an' || t === 'a') && /^(hour|minute)s?$/.test(toks[i + 1] ?? '')) out.push('1');
    else out.push(t);
  }
  return out.join(' ');
}

function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\b([ap])\s*\.?\s*m\b\.?/g, ' $1m ') // a.m. / p m / pm
    .replace(/\bo\s*clock\b|\boclock\b/g, ' ')
    .replace(/[^a-z0-9:. ]/g, ' ')
    .replace(/(\d)\.(\d\d)\b/g, '$1:$2') // 7.30 → 7:30
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function periodOf(t: string, h: number | null): Period | null {
  if (/\bam\b|\bmorning\b/.test(t)) return 'am';
  if (/\bpm\b|\bafternoon\b|\bevening\b|\btonight\b/.test(t)) return 'pm';
  if (/\bnight\b/.test(t)) return h !== null && h >= 1 && h <= 4 ? 'am' : 'pm'; // "2 at night" = 2 AM
  return null;
}

// "quarter to 1" → 12:45 (the hour before 1 on a 12-hour clock is 12)
const before = (h: number) => (h === 1 ? 12 : h === 0 ? 23 : h - 1);

// Read one time value. null = no time in these words.
export function readTime(value: string): ReadTime | null {
  const t = numberWords(plain(value));
  const rel = t.match(/\bin (\d+) (minute|min|hour)s?\b/);
  if (rel) return { h: null, m: 0, period: null, inMinutes: Number(rel[1]) * (rel[2] === 'hour' ? 60 : 1) };
  if (/\b(noon|midday)\b/.test(t)) return { h: 12, m: 0, period: 'pm' };
  if (/\bmidnight\b/.test(t)) return { h: 0, m: 0, period: 'am' };

  let h: number | null = null;
  let m = 0;
  let found: RegExpMatchArray | null;
  if ((found = t.match(/\bhalf past (\d{1,2})\b/))) [h, m] = [Number(found[1]), 30];
  else if ((found = t.match(/\bquarter past (\d{1,2})\b/))) [h, m] = [Number(found[1]), 15];
  else if ((found = t.match(/\bquarter to (\d{1,2})\b/))) [h, m] = [before(Number(found[1])), 45];
  else if ((found = t.match(/\b(\d{1,2}) (?:minutes? )?past (\d{1,2})\b/))) [h, m] = [Number(found[2]), Number(found[1])];
  else if ((found = t.match(/\b(\d{1,2}) (?:minutes? )?to (\d{1,2})\b/))) [h, m] = [before(Number(found[2])), 60 - Number(found[1])];
  else if ((found = t.match(/\b(\d{1,2}):(\d{2})\b/))) [h, m] = [Number(found[1]), Number(found[2])];
  else if ((found = t.match(/\b(\d{1,2}) hundred(?: and)?(?: (\d{1,2}))?\b/))) [h, m] = [Number(found[1]), Number(found[2] ?? 0)];
  else if ((found = t.match(/\b(\d{3,4})\b/)) && Number(found[1]) % 100 < 60) [h, m] = [Math.floor(Number(found[1]) / 100), Number(found[1]) % 100];
  else if ((found = t.match(/\b(\d{1,2}) (\d{1,2})\b/)) && Number(found[2]) < 60) [h, m] = [Number(found[1]), Number(found[2])];
  else if ((found = t.match(/\b(\d{1,2})\b/))) h = Number(found[1]);

  if (h !== null) {
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  }
  const period = periodOf(t, h);
  if (h === null && period === null) return null;
  return { h, m, period };
}

// Which day was said? 0 = today, 1 = tomorrow, …; null = no day said; 'unknown' = a day we can't use yet
export function readDay(value: string | undefined, now: Date): number | null | 'unknown' {
  if (!value) return null;
  const t = plain(value);
  if (/\bday after tomorrow\b/.test(t)) return 2;
  if (/\btomorrow/.test(t)) return 1;
  if (/\btoday\b|\btonight\b|\bthis (morning|afternoon|evening)\b/.test(t)) return 0;
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const i = days.findIndex((d) => t.includes(d));
  if (i >= 0) return (i - now.getDay() + 7) % 7;
  return 'unknown';
}

export type TimeAnswer =
  | { kind: 'ok'; hhmm: string; day: number } // day: 0 today, 1 tomorrow (when the alarm will ring)
  | { kind: 'askPeriod'; h: number; m: number } // "7:30" → morning or evening?
  | { kind: 'unreadable' }
  | { kind: 'tooFar'; hhmm: string; day: number }; // Android's Clock alarm can only ring within 24 h

const two = (n: number) => String(n).padStart(2, '0');

// Time + day words → when the Clock alarm should ring. `earlier` = the hour from the question before
// ("7:30 in the morning or the evening?" → "evening").
export function resolveTime(time: string | undefined, date: string | undefined, now: Date, earlier?: { h: number; m: number }): TimeAnswer {
  const r = time ? readTime(time) : null;
  const dayFromTime = time ? readDay(time, now) : null;
  const dayWords = readDay(date, now) ?? (typeof dayFromTime === 'number' ? dayFromTime : null);
  if (dayWords === 'unknown' && date) return { kind: 'unreadable' };
  if (!r) return { kind: 'unreadable' };
  if (r.inMinutes !== undefined) {
    const at = new Date(now.getTime() + r.inMinutes * 60000);
    const day = at.getDate() === now.getDate() ? 0 : 1;
    return { kind: 'ok', hhmm: `${two(at.getHours())}:${two(at.getMinutes())}`, day };
  }
  let h = r.h;
  let m = r.m;
  if (h === null) {
    if (!earlier) return { kind: 'unreadable' };
    h = earlier.h;
    m = earlier.m;
  }
  let period = r.period;
  if (!period && /\btonight\b/.test(plain(date ?? ''))) period = 'pm';
  if (period === 'pm' && h < 12) h += 12;
  if (period === 'am' && h === 12) h = 0;
  if (!period && h >= 1 && h <= 12) return { kind: 'askPeriod', h, m };
  const hhmm = `${two(h)}:${two(m)}`;
  const ringsTomorrow = h * 60 + m <= now.getHours() * 60 + now.getMinutes();
  const day = ringsTomorrow ? 1 : 0;
  if (typeof dayWords === 'number' && dayWords !== day) return { kind: 'tooFar', hhmm, day: dayWords };
  return { kind: 'ok', hhmm, day };
}
