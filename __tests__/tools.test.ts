// whisper.rn is native; the pure VAD timing is tested without it
jest.mock('whisper.rn', () => ({ initWhisperVad: jest.fn() }), { virtual: true });
import { valueHeard } from '../src/tools/grounding';
import { decide, lastSpeechEnd } from '../src/audio/vad';
import { firstWordProb } from '../src/agent/understand';

describe('grounding (a value must be in what was heard)', () => {
  test.each([
    ['Salman Khalid', 'forget it, call Salman Khalid not Ali', true],
    ['7', 'set an alarm for seven', true],
    ['I am late', 'tell him I am late please', true],
    ['shahizbu', 'call shahizbuuuu', true], // spelling of the same heard word
    ['Ammi', 'call Abu', false], // invented
    ['today', 'set an alarm at 7', false],
  ])('valueHeard(%s, %s)', (value, heard, ok) => {
    expect(valueHeard(value, heard)).toBe(ok);
  });
});

describe('VAD timing (pure part)', () => {
  test('segment end in centiseconds → time of the last speech', () => {
    // window of 3000 ms ending at t=10000; speech ended at 150 cs = 1500 ms → 1500 ms before the end
    expect(lastSpeechEnd([{ t0: 20, t1: 150 }], 3000, 10000)).toBe(8500);
    expect(lastSpeechEnd([], 3000, 10000)).toBeNull();
  });
  test('stop 2 s after speech; 10 s with no speech', () => {
    expect(decide(true, 8500, 0, 10000)).toBe('none');
    expect(decide(true, 8000, 0, 10000)).toBe('finished');
    expect(decide(false, null, 0, 9000)).toBe('none');
    expect(decide(false, null, 0, 10000)).toBe('nothingHeard');
  });
});

describe('yes-confidence from the model', () => {
  test('probability of "yes" as the first word', () => {
    expect(firstWordProb([{ probs: [{ tok_str: 'yes', prob: 0.93 }, { tok_str: 'no', prob: 0.05 }] }], 'yes')).toBe(0.93);
    expect(firstWordProb([{ probs: [{ tok_str: 'no', prob: 0.9 }] }], 'yes')).toBe(0);
    expect(firstWordProb(undefined, 'yes')).toBeUndefined();
  });
});

import { contactHeardIn } from '../src/contacts/matchName';
describe('contact heard in a sentence (tool for "Did you want to call …?")', () => {
  const C = ['Salman Khalid', 'Ali', 'Ali Raza', 'Mama Ji', 'Bilal Ahmed', 'Bilal Shop', 'Abu'].map((n, i) => ({ id: String(i), name: n, number: String(i) }));
  test.each([
    ['Karl salmankhalit.', 'Salman Khalid'],
    ['Karl Salman Kali.', 'Salman Khalid'],
    ['Kalabu', 'Abu'],
    ['Karl Ali Raza', 'Ali Raza'],
    ['call bilal', null], // two Bilals: no guess
    ['what time is it', null],
  ])('%s → %s', (heard, name) => {
    expect(contactHeardIn(heard, C)?.name ?? null).toBe(name);
  });
});
