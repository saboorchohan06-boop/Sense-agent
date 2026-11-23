// src/audio/listening.ts
// The "listening brain": pure maths, no screen code.
// 1) levelDbFromBase64: how loud is one small piece of microphone sound?
// 2) VoiceTracker: has the user started talking? Have they finished?
// 3) cleanTranscript: remove Whisper's sound tags like [BLANK_AUDIO].
// No React here, so it can be tested on a computer without a phone.

// ---------- Rules (all times in milliseconds, loudness in dB) ----------
// dB = decibels. 0 dB is the loudest sound the mic can record;
// quieter sounds are negative: a quiet room is about -60, speech about -35 to -15.
export const listenRules = {
  speechMarginDb: 10, // speech must be at least 10 dB louder than the room's background noise
  minSpeechDb: -50, // ...and never counts as speech if quieter than this
  maxSpeechBarDb: -30, // a noisy room can't push the "speech" bar higher than this
  speechNeededMs: 250, // loud sound must add up to 0.25 s before we believe it is speech (not a click)
  silenceStopMs: 2000, // after speech, 2 s of quiet = the user has finished → stop by itself
  nudgeMs: 5000, // no speech after 5 s → show "I'm listening. Please speak."
  nothingMs: 10000, // still nothing after 10 s → stop: "I didn't hear any words"
  maxMs: 20000, // never record more than 20 s (was 15 s: too short for a slow, long message)
} as const;

// ---------- 1) Loudness of one piece of sound ----------
// react-native-audio-record sends sound as base64 text (letters standing for bytes).
// Each 2 bytes = one sound sample, a whole number from -32768 to 32767 (16-bit PCM).
const B64_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VALUE = new Uint8Array(128);
for (let i = 0; i < B64_LETTERS.length; i++) {
  B64_VALUE[B64_LETTERS.charCodeAt(i)] = i;
}

// Turns base64 text back into bytes. 4 letters = 24 bits = 3 bytes.
export function base64ToBytes(text: string): Uint8Array {
  let end = text.length;
  while (end > 0 && text[end - 1] === '=') end--; // '=' at the end is only padding
  const bytes = new Uint8Array(Math.floor((end * 3) / 4));
  const letter = (i: number) => (i < end ? B64_VALUE[text.charCodeAt(i)] : 0); // 0 to 63
  let out = 0;
  for (let i = 0; i < end; i += 4) {
    const n = (letter(i) << 18) | (letter(i + 1) << 12) | (letter(i + 2) << 6) | letter(i + 3);
    if (out < bytes.length) bytes[out++] = (n >> 16) & 255;
    if (out < bytes.length) bytes[out++] = (n >> 8) & 255;
    if (out < bytes.length) bytes[out++] = n & 255;
  }
  return bytes;
}

// Loudness of one piece of sound, in dB (from -100 = silent to 0 = loudest).
// RMS = "root mean square": the average strength of the sound wave.
export function levelDbFromBase64(text: string): number {
  const bytes = base64ToBytes(text);
  const samples = Math.floor(bytes.length / 2);
  if (samples === 0) return -100;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const s = view.getInt16(i * 2, true) / 32768; // true = little-endian (Android's byte order)
    sum += s * s;
  }
  const rms = Math.sqrt(sum / samples);
  if (rms <= 0) return -100;
  return Math.max(-100, 20 * Math.log10(rms));
}

// ---------- 2) Is the user talking? ----------
export type ListenEvent = 'none' | 'nudge' | 'finished' | 'nothingHeard' | 'timeLimit';

export class VoiceTracker {
  private readonly startedAt: number;
  private lastAt: number;
  private backgroundDb = 0; // quietest sound so far = the room's background noise
  private loudMs = 0; // how long the sound has been loud (before speech is confirmed)
  private lastLoudAt: number;
  private nudged = false;
  speechStarted = false;

  constructor(now: number) {
    this.startedAt = now;
    this.lastAt = now;
    this.lastLoudAt = now;
  }

  // The loudness bar: anything above it counts as speech.
  get speechBarDb(): number {
    const bar = this.backgroundDb + listenRules.speechMarginDb;
    return Math.min(listenRules.maxSpeechBarDb, Math.max(listenRules.minSpeechDb, bar));
  }

  // Call this for every piece of sound. Returns:
  //  level: 0 to 1, how much the mint ring should grow
  //  event: what the screen should do now
  feed(db: number, now: number): { level: number; event: ListenEvent } {
    const elapsed = now - this.startedAt;
    const step = now - this.lastAt; // time since the last piece
    this.lastAt = now;

    this.backgroundDb = Math.min(this.backgroundDb, db); // background can only go down
    const bar = this.speechBarDb;
    const loud = db >= bar;

    if (loud) {
      this.loudMs += step;
      this.lastLoudAt = now;
      if (this.loudMs >= listenRules.speechNeededMs) this.speechStarted = true;
    } else if (!this.speechStarted && now - this.lastLoudAt > 300) {
      this.loudMs = 0; // a short click long ago doesn't add up to speech
    }

    // Ring size: 0 just below the bar, 1 when 18 dB above it
    const level = Math.min(1, Math.max(0, (db - bar + 6) / 24));

    let event: ListenEvent = 'none';
    if (elapsed >= listenRules.maxMs) {
      event = 'timeLimit';
    } else if (this.speechStarted && now - this.lastLoudAt >= listenRules.silenceStopMs) {
      event = 'finished';
    } else if (!this.speechStarted && elapsed >= listenRules.nothingMs) {
      event = 'nothingHeard';
    } else if (!this.speechStarted && !this.nudged && elapsed >= listenRules.nudgeMs) {
      this.nudged = true;
      event = 'nudge';
    }
    return { level, event };
  }
}

// ---------- 3) Clean the model's text ----------
// Version number of these cleaning rules. Saved in every Speech Test result file,
// so we always know which rules produced which numbers.
// v1 (22 Nov): remove sound tags. v2 (22 Nov): also Russian letters → English letters.
export const CLEANUP_VERSION = 2;

// Parakeet v3 also knows Russian, Ukrainian and Bulgarian. For a word it doesn't know
// (like "Abbu") it sometimes writes Russian letters: "Калабу". SenseAgent is English-only,
// so we turn those letters back into English letters: "Калабу" → "Kalabu".
const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'yo', є: 'ye', ж: 'zh', з: 'z',
  и: 'i', і: 'i', ї: 'yi', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '',
  ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function toLatinLetters(text: string): string {
  return text.replace(/[\u0400-\u04FF]/g, (ch) => {
    const lower = ch.toLowerCase();
    const latin = CYRILLIC_TO_LATIN[lower];
    if (latin === undefined) return ''; // a rare letter we don't know: drop it
    return ch === lower || latin === '' ? latin : latin[0].toUpperCase() + latin.slice(1);
  });
}

// Whisper writes sounds it hears as tags: [BLANK_AUDIO], (wind blowing), *music*.
// These are not the user's words, so we remove them.
export function cleanTranscript(raw: string): string {
  return toLatinLetters(raw)
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
