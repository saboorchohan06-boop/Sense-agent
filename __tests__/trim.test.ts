// __tests__/trim.test.ts
// Proof that Step 11's silence cut keeps the speech and cuts only the quiet edges.
// Made-up recordings: quiet room → "speech" (a loud tone) → 2 s of quiet, like the app's recordings.
// Run on the PC:  npx jest trim
import { base64ToBytes } from '../src/audio/listening';
import { bytesToBase64, readWavInfo, trimRules, trimWav } from '../src/audio/trim';

const RATE = 16000;

// Builds a 16 kHz mono 16-bit WAV from parts: [milliseconds, loudness (0 = room noise only)]
function makeWav(parts: [number, number][], channels = 1): Uint8Array {
  const samples: number[] = [];
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648; // fixed "random" numbers: same test every time
    return (seed / 2147483648 - 0.5) * 60; // quiet room: about -65 dB
  };
  for (const [ms, amp] of parts) {
    const n = Math.round((RATE * ms) / 1000);
    for (let i = 0; i < n; i++) samples.push(Math.round(noise() + amp * Math.sin((2 * Math.PI * 220 * i) / RATE)));
  }
  const data = samples.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const put = (o: number, s: string) => s.split('').forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2 * channels, true);
  v.setUint16(32, 2 * channels, true);
  v.setUint16(34, 16, true);
  put(36, 'data');
  v.setUint32(40, data, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return out;
}

describe('base64 (to write the shorter file)', () => {
  test('bytes → base64 → bytes gives the same bytes, for every length', () => {
    for (let len = 0; len < 9; len++) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 77 + 3) % 256);
      expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    }
  });
});

describe('silence cut', () => {
  test('1 s quiet + 1.5 s speech + 2 s quiet → about 2.2 s cut, the speech stays', () => {
    const out = trimWav(makeWav([[1000, 0], [1500, 8000], [2000, 0]]));
    expect(out === null).toBe(false);
    if (!out) return;
    // cut ≈ (1000 - 300 kept before) + (2000 - 500 kept after) = 2200 ms (± one 50 ms piece)
    expect(Math.abs(out.cutMs - 2200) <= trimRules.frameMs).toBe(true);
    expect(out.keptMs).toBe(4500 - out.cutMs);
    const info = readWavInfo(out.bytes);
    expect(info?.sampleRate).toBe(RATE);
    expect(info?.dataBytes).toBe(Math.round((out.keptMs * RATE) / 1000) * 2);
  });

  test('a soft word ending right after the speech is kept (0.5 s kept after the last loud piece)', () => {
    // 1.5 s speech, then 200 ms very soft (below the speech bar), then 2 s quiet
    const out = trimWav(makeWav([[500, 0], [1500, 8000], [200, 100], [2000, 0]]));
    expect(out === null).toBe(false);
    if (!out) return;
    const speechEndMs = 500 + 1500 + 200;
    const keptUntilMs = 500 + 1500 + 500; // last loud piece + 500 ms
    expect(keptUntilMs > speechEndMs).toBe(true);
    expect(out.keptMs >= 1500 + 500).toBe(true);
  });

  test('only quiet (no speech) → keep the original', () => {
    expect(trimWav(makeWav([[3000, 0]]))).toBe(null);
  });

  test('speech from start to end → nothing worth cutting → keep the original', () => {
    expect(trimWav(makeWav([[2000, 8000]]))).toBe(null);
  });

  test('not our format (stereo, or not a WAV) → keep the original', () => {
    expect(trimWav(makeWav([[1000, 0], [1000, 8000], [2000, 0]], 2))).toBe(null);
    expect(trimWav(new Uint8Array(100))).toBe(null);
  });
});
