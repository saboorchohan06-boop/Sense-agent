// The VAD must receive 16-bit PCM (whisper.rn 0.7.4 native: requireAudioBufferArgument → decodePcm16).
// Zip 1 sent float32 numbers; this test pins the format so that mistake cannot come back.
let captured: ArrayBuffer | null = null;
jest.mock(
  'whisper.rn',
  () => ({
    initWhisperVad: jest.fn(async () => ({
      detectSpeechData: jest.fn(async (buf: ArrayBuffer) => {
        captured = buf;
        return [{ t0: 0, t1: 50 }];
      }),
    })),
  }),
  { virtual: true },
);
import { loadVad, SpeechDetector } from '../src/audio/vad';

const toBase64 = (bytes: Uint8Array) => {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0); // eslint-disable-line no-bitwise
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + (i + 1 < bytes.length ? abc[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? abc[n & 63] : '='); // eslint-disable-line no-bitwise
  }
  return out;
};

test('the VAD gets the microphone samples as 16-bit PCM, unchanged', async () => {
  expect(await loadVad('/models/')).toBe(true);
  const samples = new Int16Array([0, 1000, -1000, 32767, -32768, 12]);
  const d = new SpeechDetector(0);
  d.feed(toBase64(new Uint8Array(samples.buffer)), 1000);
  await new Promise<void>((r) => setTimeout(() => r(), 0));
  expect(captured).not.toBeNull();
  expect(captured!.byteLength).toBe(samples.length * 2);
  expect(Array.from(new Int16Array(captured!))).toEqual(Array.from(samples));
  expect(d.speechStarted).toBe(true);
});
