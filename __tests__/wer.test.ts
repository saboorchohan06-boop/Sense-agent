// __tests__/wer.test.ts
// Proof that our WER calculator counts mistakes correctly.
// Run on the PC:  npx jest wer
import { normalizeForWer, totalWer, werCounts, werOf } from '../src/eval/wer';

const w = (said: string, heard: string) => werOf(werCounts(said, heard));

describe('normalising (what counts as "the same word")', () => {
  test('punctuation and capital letters are ignored', () => {
    expect(w('Call my son.', 'call MY son')).toBe(0);
  });
  test('Dr. = doctor', () => {
    expect(w('Call Dr. Rana', 'Call doctor Rana')).toBe(0);
  });
  test('7 a.m. = seven AM', () => {
    expect(normalizeForWer('Set an alarm for 7 a.m.')).toEqual(normalizeForWer('Set an alarm for seven AM.'));
  });
  test('7am = 7 a.m. (written together or apart)', () => {
    expect(w('Set an alarm for seven a.m.', 'Set an alarm for 7am.')).toBe(0);
    expect(w('at nine p.m.', 'at 9PM')).toBe(0);
  });
  test('9:00 p.m. = nine p.m.', () => {
    expect(w('Remind me at 9:00 p.m.', 'Remind me at nine p.m.')).toBe(0);
  });
  test('7:30 = seven thirty', () => {
    expect(w('at 7:30', 'at seven thirty')).toBe(0);
  });
  test('ten minutes = 10 minutes', () => {
    expect(w('I will be ten minutes late', 'I will be 10 minutes late')).toBe(0);
  });
  test('S.M.S. = SMS', () => {
    expect(w('Send an SMS to Ayesha', 'Send an S.M.S. to Ayesha')).toBe(0);
  });
  test("I'm = I am, I'll = I will", () => {
    expect(w('Tell Ahmed I am waiting outside the school.', "Tell Ahmed I'm waiting outside the school")).toBe(0);
    expect(w('I will be ten minutes late', "I'll be 10 minutes late")).toBe(0);
  });
  test("WhatsApp = what's app", () => {
    expect(w('Open WhatsApp', "Open what's app")).toBe(0);
  });
});

describe('counting mistakes', () => {
  test('same sentence = 0%', () => {
    expect(w('Call my son.', 'Call my son.')).toBe(0);
  });
  test('"call" heard as "Karl" = 1 wrong word of 4 = 25%', () => {
    expect(w('Okay, call Dr. Rana.', 'Okay, Karl Dr. Rana.')).toBeCloseTo(0.25);
  });
  test('2 wrong words of 5 = 40% (substitutions)', () => {
    const c = werCounts('Set an alarm for seven', 'Set a lamp for seven');
    expect(c).toEqual({ sub: 2, del: 0, ins: 0, refWords: 5 });
    expect(werOf(c)).toBeCloseTo(0.4);
  });
  test('missing words are deletions', () => {
    const c = werCounts('Call my son now', 'Call son');
    expect(c.del).toBe(2);
    expect(c.sub).toBe(0);
  });
  test('extra words are insertions (WER can pass 100%)', () => {
    const c = werCounts('Call my son', 'Call my son please now');
    expect(c.ins).toBe(2);
    expect(werOf(c)).toBeCloseTo(2 / 3);
  });
  test('nothing heard = 100%', () => {
    expect(w('Call my son', '')).toBe(1);
  });
  test('both empty = 0%', () => {
    expect(w('', '')).toBe(0);
  });
});

describe('test-set WER (all recordings together)', () => {
  test('total WER = all mistakes / all words (not an average of percentages)', () => {
    expect(totalWer([werCounts('a b c d', 'a b c x'), werCounts('e f', 'e f')])).toBeCloseTo(1 / 6);
  });
  test('our real October Whisper test: about 5 wrong words of 42 (≈12%)', () => {
    const pairs = [
      ['What is the time?', 'What is the time?'],
      ['Call Dr. Rana.', 'Call Dr. Rana.'],
      ['Okay, call Dr. Rana.', 'Okay, called Dr. Rana.'],
      ['Okay, call Dr. Rana.', 'Okay, Karl Dr. Rana.'],
      ["Send a WhatsApp message to Ali saying, 'I will be 10 minutes late.'", "Send a WhatsApp message to Ali saying, 'I will be 10 minutes late.'"],
      ['Send a WhatsApp message to Ali saying I will be ten minutes late.', "Send a WhatsApp message to Ali saying I will be timing it's let's."],
      ['Call my son.', 'Call my son.'],
    ].map(([said, heard]) => werCounts(said, heard));
    expect(Math.abs(totalWer(pairs) - 5 / 42)).toBeLessThan(0.02);
  });
});
