// src/audio/vad.ts
// Module 1 noise fix (Code review 3 Dec 2026, flaw 4): Silero VAD decides SPEECH vs NOISE, so a fan,
// traffic or a TV no longer keeps the mic open until the 20 s limit. The old rule only compared
// loudness ("10 dB above the quietest moment"), and steady noise louder than that counted as speech.
// Silero VAD (silero-vad, used in many open-source speech systems) runs inside whisper.rn, which the
// app already has (0.7.4: initWhisperVad + detectSpeechData), so no native rebuild is needed.
// Model file: ggml-silero-v6.2.0.bin (885 kB), from huggingface.co/ggml-org/whisper-vad, copied into
// the app's models folder like the other models. Without the file, the old loudness rule is used.
//
// 4 Dec 2026 fix (checked in whisper.rn 0.7.4's native code, cpp/jsi/RNWhisperJSI.cpp):
// detectSpeechData(ArrayBuffer) → requireAudioBufferArgument → decodePcm16(), i.e. the buffer must hold
// 16-bit PCM samples (the microphone's own format), NOT float32 numbers as zip 1 sent. Segment times
// are whisper_vad_segments_get_segment_t0/t1 = centiseconds (whisper.rn's own RingBufferVad: "t0/t1 is
// 10ms unit"). Rule from the 3 Dec lesson: the VAD first runs in SHADOW mode (it only logs SA-VAD lines
// next to the loudness rule's decision); it decides only after the phone log shows it is right.
import { initWhisperVad, type WhisperVadContext } from 'whisper.rn';
import { base64ToBytes, listenRules } from './listening';

export const VAD_FILE = 'ggml-silero-v6.2.0.bin';
const RATE = 16000;
const WINDOW_S = 3; // the last 3 s of sound are checked each time
const CHECK_EVERY_MS = 300;

export type VadEvent = 'none' | 'finished' | 'nothingHeard';

let vad: WhisperVadContext | null = null;

export async function loadVad(modelDir: string): Promise<boolean> {
  if (vad) return true;
  try {
    vad = await initWhisperVad({ filePath: modelDir + VAD_FILE, useGpu: false, nThreads: 2 });
    return true;
  } catch (e) {
    console.warn('SenseAgent: VAD model not loaded, using the loudness rule:', e instanceof Error ? e.message : String(e));
    vad = null;
    return false;
  }
}

export const hasVad = () => vad !== null;

// Pure part (tested on the PC): from the segments of the last window, when did speech last happen?
// Segment times from whisper.cpp are in centiseconds (1/100 s) from the window start.
export function lastSpeechEnd(segments: { t0: number; t1: number }[], windowMs: number, windowEndAt: number): number | null {
  if (!segments.length) return null;
  const end = Math.max(...segments.map((s) => s.t1)) * 10; // ms from window start
  return windowEndAt - Math.max(0, windowMs - end);
}

// One listening turn: feed every sound piece; it says when the user has finished speaking.
export class SpeechDetector {
  private samples = new Int16Array(RATE * WINDOW_S); // 16-bit PCM, as decodePcm16() expects
  private filled = 0;
  private busy = false;
  private lastCheck = 0;
  private speechAt: number | null = null; // when speech was last heard
  speechStarted = false;
  event: VadEvent = 'none';
  checks = 0; // how many times Silero ran (for the SA-VAD log)
  decidedAt: number | null = null; // when the VAD decided (finished / nothingHeard)
  error = '';

  // One log line for the phone test: what the VAD decided vs what the loudness rule did
  report(stoppedBy: string, stoppedAt: number): string {
    const vadSaid = this.decidedAt === null ? 'no decision' : `${this.event} at ${this.decidedAt - this.startedAt} ms`;
    return `SA-VAD shadow: loudness rule stopped (${stoppedBy}) at ${stoppedAt - this.startedAt} ms · VAD: ${vadSaid} · speech heard by VAD: ${this.speechStarted} · checks ${this.checks}${this.error ? ` · ERROR ${this.error}` : ''}`;
  }

  constructor(private readonly startedAt: number) {}

  // piece: base64 16-bit PCM from react-native-audio-record
  feed(piece: string, now: number) {
    const bytes = base64ToBytes(piece);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = Math.floor(bytes.length / 2);
    const fresh = new Int16Array(n);
    for (let i = 0; i < n; i++) fresh[i] = view.getInt16(i * 2, true);
    if (n >= this.samples.length) this.samples = fresh.slice(n - this.samples.length);
    else {
      this.samples.copyWithin(0, n);
      this.samples.set(fresh, this.samples.length - n);
    }
    this.filled = Math.min(this.samples.length, this.filled + n);
    if (!vad || this.busy || now - this.lastCheck < CHECK_EVERY_MS) return;
    this.lastCheck = now;
    this.check(now);
  }

  private async check(now: number) {
    if (!vad) return;
    this.busy = true;
    try {
      const part = this.samples.slice(this.samples.length - this.filled); // a copy with its own buffer
      const segments = await vad.detectSpeechData(part.buffer as ArrayBuffer, {
        threshold: 0.5,
        minSpeechDurationMs: 250,
        minSilenceDurationMs: 300,
        speechPadMs: 0,
      });
      const at = lastSpeechEnd(segments, (part.length / RATE) * 1000, now);
      if (at !== null) {
        this.speechStarted = true;
        this.speechAt = Math.max(this.speechAt ?? 0, at);
      }
      const was = this.event;
      this.event = decide(this.speechStarted, this.speechAt, this.startedAt, now);
      this.checks++;
      if (this.event !== 'none' && was === 'none') this.decidedAt = now;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.busy = false;
    }
  }
}

// Pure rule of WHEN to stop (same times as before: 2 s after speech, 10 s with no speech)
export function decide(started: boolean, speechAt: number | null, startedAt: number, now: number): VadEvent {
  if (started && speechAt !== null && now - speechAt >= listenRules.silenceStopMs) return 'finished';
  if (!started && now - startedAt >= listenRules.nothingMs) return 'nothingHeard';
  return 'none';
}
