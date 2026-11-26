// src/audio/trim.ts
// Step 11: cut the silence before and after the speech, BEFORE the speech model reads the recording.
// Why: on the phone (25 Nov), Parakeet needed about as long as the recording itself
// (mic open 9.8 s → words ready 10.3 s). Every recording ends with 2 s of quiet (that is how
// the app knows you finished), plus quiet at the start before you speak. Cutting it = less work.
// Rule: the SAME loudness rule the live listener uses (listening.ts): background = the quietest
// piece; speech = at least 10 dB louder (bar kept between -50 and -30 dB). Only the edges are cut,
// never the middle, and some quiet is kept on both sides so soft word endings ("eight", "Ali-s") stay.
// Pure maths (no phone), unit-tested on the PC: __tests__/trim.test.ts
import { listenRules } from './listening';

export const trimRules = {
  frameMs: 50, // loudness is measured in 50 ms pieces (like the live listener's sound pieces)
  keepBeforeMs: 300, // quiet kept before the first loud piece
  keepAfterMs: 500, // quiet kept after the last loud piece (soft endings)
  minCutMs: 300, // cutting less than this is not worth a new file
} as const;

export type WavInfo = { sampleRate: number; channels: number; bits: number; dataStart: number; dataBytes: number };

const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

// Reads a WAV file's header: where the sound samples start and how they are stored.
export function readWavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: { channels: number; sampleRate: number; bits: number } | null = null;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(bytes, o);
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      fmt = { channels: v.getUint16(o + 10, true), sampleRate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
    } else if (id === 'data') {
      if (!fmt) return null;
      const left = bytes.length - (o + 8);
      // a recorder that never filled in the size writes 0 or a huge number → use what is really there
      const dataBytes = size > 0 && size <= left ? size : left;
      return { ...fmt, dataStart: o + 8, dataBytes };
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

// Where is the speech? Returns the first and last sample to KEEP, or null (no speech found: keep everything).
export function speechRange(samples: Int16Array, sampleRate: number): { start: number; end: number } | null {
  const frame = Math.max(1, Math.round((sampleRate * trimRules.frameMs) / 1000));
  const frames = Math.floor(samples.length / frame);
  if (frames === 0) return null;
  const db: number[] = [];
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) {
      const s = samples[i] / 32768;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / frame);
    db.push(rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100);
  }
  const background = Math.min(...db);
  const bar = Math.min(listenRules.maxSpeechBarDb, Math.max(listenRules.minSpeechDb, background + listenRules.speechMarginDb));
  const first = db.findIndex((d) => d >= bar);
  if (first < 0) return null;
  let last = first;
  for (let f = frames - 1; f >= first; f--) {
    if (db[f] >= bar) {
      last = f;
      break;
    }
  }
  const before = Math.round((sampleRate * trimRules.keepBeforeMs) / 1000);
  const after = Math.round((sampleRate * trimRules.keepAfterMs) / 1000);
  return { start: Math.max(0, first * frame - before), end: Math.min(samples.length, (last + 1) * frame + after) };
}

// A standard 44-byte header for 16-bit PCM sound
function wavHeader(dataBytes: number, sampleRate: number, channels: number): Uint8Array {
  const h = new Uint8Array(44);
  const v = new DataView(h.buffer);
  const put = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) h[o + i] = s.charCodeAt(i);
  };
  put(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt size
  v.setUint16(20, 1, true); // 1 = plain PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true); // bytes per second
  v.setUint16(32, channels * 2, true); // bytes per sample (all channels)
  v.setUint16(34, 16, true); // bits per sample
  put(36, 'data');
  v.setUint32(40, dataBytes, true);
  return h;
}

// The whole job on the bytes of a .wav file. Returns the shorter file and how much was cut,
// or null = keep the original (not our format, no speech found, or too little to cut).
export function trimWav(bytes: Uint8Array): { bytes: Uint8Array; cutMs: number; keptMs: number } | null {
  const info = readWavInfo(bytes);
  if (!info || info.bits !== 16 || info.channels !== 1) return null; // our recorder: 16-bit mono
  const count = Math.floor(info.dataBytes / 2);
  const copy = bytes.slice(info.dataStart, info.dataStart + count * 2); // aligned copy for Int16Array
  const samples = new Int16Array(copy.buffer, copy.byteOffset, count);
  const range = speechRange(samples, info.sampleRate);
  if (!range) return null;
  const keep = range.end - range.start;
  const cutMs = Math.round(((count - keep) * 1000) / info.sampleRate);
  if (cutMs < trimRules.minCutMs) return null;
  const pcm = copy.subarray(range.start * 2, range.end * 2);
  const out = new Uint8Array(44 + pcm.length);
  out.set(wavHeader(pcm.length, info.sampleRate, 1), 0);
  out.set(pcm, 44);
  return { bytes: out, cutMs, keptMs: Math.round((keep * 1000) / info.sampleRate) };
}

// Bytes → base64 text (to write the file with react-native-fs). The opposite of base64ToBytes.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let line = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    line +=
      LETTERS[(n >> 18) & 63] +
      LETTERS[(n >> 12) & 63] +
      (i + 1 < bytes.length ? LETTERS[(n >> 6) & 63] : '=') +
      (i + 2 < bytes.length ? LETTERS[n & 63] : '=');
    if (line.length >= 8192) {
      parts.push(line); // join big pieces once at the end: much faster than one huge string
      line = '';
    }
  }
  parts.push(line);
  return parts.join('');
}
