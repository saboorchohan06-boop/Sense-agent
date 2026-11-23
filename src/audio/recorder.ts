// src/audio/recorder.ts
// ONE shared microphone recorder for the whole app (Speak screen + Speech Test screen).
// Moved here from SpeakScreen.tsx so two screens never fight over the recorder.
// Facts from react-native-audio-record's Android source code:
//  - init() makes a NEW recorder every time and never frees the old one → call it once.
//  - stop() when not recording waits forever → only stop if we started, and use a timeout.
import AudioRecord from 'react-native-audio-record';

const audioOptions = {
  sampleRate: 16000, // both speech models expect 16 kHz
  channels: 1, // mono
  bitsPerSample: 16,
  audioSource: 6, // VOICE_RECOGNITION source on Android
  wavFile: 'senseagent_recording.wav',
};

const STOP_TIMEOUT_MS = 4000; // the recorder must close within 4 s

let recorderReady = false;
let pendingStop: Promise<unknown> = Promise.resolve(); // the last stop that may still be finishing

export function ensureRecorder() {
  if (!recorderReady) {
    AudioRecord.init(audioOptions);
    recorderReady = true;
  }
}

// Wait until the previous recording has fully closed (never start two at once)
export function waitForRecorder(): Promise<unknown> {
  return pendingStop;
}

export function startRecording() {
  ensureRecorder();
  AudioRecord.start();
}

// Stop and get the .wav path. Call ONLY after startRecording().
export function stopRecorder(): Promise<string> {
  const stopping = withTimeout(AudioRecord.stop(), STOP_TIMEOUT_MS, 'The recorder did not stop');
  pendingStop = stopping.catch(() => undefined);
  return stopping;
}

// Small pieces of sound (base64) while recording. Only ONE listener exists at a time:
// the library's on() removes the old listener first (checked in its index.js),
// so the screen that calls this LAST receives the pieces.
export function setSoundListener(listener: (piece: string) => void) {
  AudioRecord.on('data', listener);
}

// Give up on a promise that takes too long, instead of waiting forever
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
