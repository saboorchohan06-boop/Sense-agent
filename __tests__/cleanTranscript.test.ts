// __tests__/cleanTranscript.test.ts
// Proof that the text cleaning is correct.
// Run on the PC:  npx jest cleanTranscript
import { cleanTranscript, toLatinLetters } from '../src/audio/listening';

describe('Russian letters become English letters (Parakeet v3)', () => {
  test('"Калабу" (heard for "Call Abbu") → "Kalabu"', () => {
    expect(toLatinLetters('Калабу.')).toBe('Kalabu.');
  });
  test('"Кал Билал Кан" (heard for "Call Bilal Khan") → "Kal Bilal Kan"', () => {
    expect(toLatinLetters('Кал Билал Кан.')).toBe('Kal Bilal Kan.');
  });
  test('mixed: "seven ам" → "seven am"', () => {
    expect(cleanTranscript('Set an alarm for seven ам.')).toBe('Set an alarm for seven am.');
  });
  test('English text is not changed', () => {
    expect(cleanTranscript('Call my son.')).toBe('Call my son.');
  });
});

describe('sound tags are removed (Whisper)', () => {
  test('[BLANK_AUDIO] and (wind blowing) are not words', () => {
    expect(cleanTranscript('[BLANK_AUDIO] Call Ammi (wind blowing)')).toBe('Call Ammi');
  });
  test('only a tag = nothing heard', () => {
    expect(cleanTranscript('[BLANK_AUDIO]')).toBe('');
  });
});
