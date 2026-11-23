// __tests__/contactMatch.test.ts
// Proof that SenseAgent finds the right contact even when the speech model spells the name wrong.
// Run on the PC:  npx jest contactMatch
import { callFromHeardText, matchContact, soundKey, type PhoneContact } from '../src/contacts/matchName';

// A pretend phone book (made-up numbers)
const book: PhoneContact[] = [
  { id: '1', name: 'Ammi ❤️', number: '+920000000001' },
  { id: '2', name: 'Abbu Jan', number: '+920000000002' },
  { id: '3', name: 'Muhammad Umar', number: '+920000000003' },
  { id: '4', name: 'Umar Farooq', number: '+920000000004' },
  { id: '5', name: 'Bilal Khan', number: '+920000000005' },
  { id: '6', name: 'Fatima', number: '+920000000006' },
  { id: '7', name: 'Dr. Rana', number: '+920000000007' },
  { id: '8', name: 'Ahmed Ali', number: '+920000000008' },
  { id: '9', name: 'Ayesha Siddiqui', number: '+920000000009' },
  { id: '10', name: 'Amy Watson', number: '+920000000010' },
];

const one = (heard: string) => {
  const r = matchContact(heard, book);
  return r.kind === 'one' ? r.contact.name : r.kind;
};

describe('sound keys (different spellings, same sound)', () => {
  test('Muhammad = Mohammed = Mamad', () => {
    expect(soundKey('Muhammad')).toBe(soundKey('Mohammed'));
    expect(soundKey('Muhammad')).toBe(soundKey('Mamad'));
  });
  test('Umar = Omar, Khan = Kan, Saleem = Salim', () => {
    expect(soundKey('Umar')).toBe(soundKey('Omar'));
    expect(soundKey('Khan')).toBe(soundKey('Kan'));
    expect(soundKey('Saleem')).toBe(soundKey('Salim'));
  });
});

describe('finding the contact', () => {
  test('exact name', () => {
    expect(one('Bilal Khan')).toBe('Bilal Khan');
  });
  test('real Parakeet mistake: "Mamad Umar" → Muhammad Umar', () => {
    expect(one('Mamad Umar')).toBe('Muhammad Umar');
  });
  test('"Bilal Kan" → Bilal Khan', () => {
    expect(one('Bilal Kan')).toBe('Bilal Khan');
  });
  test('"Ahmad" → Ahmed Ali; "Aisha" → Ayesha Siddiqui', () => {
    expect(one('Ahmad')).toBe('Ahmed Ali');
    expect(one('Aisha')).toBe('Ayesha Siddiqui');
  });
  test('"Dr. Rana" and "doctor Rana" → Dr. Rana', () => {
    expect(one('Dr. Rana')).toBe('Dr. Rana');
    expect(one('doctor Rana')).toBe('Dr. Rana');
  });
  test('only "Umar" with two Umars saved → ask "Which one?"', () => {
    const r = matchContact('Umar', book);
    expect(r.kind).toBe('several');
    if (r.kind === 'several') expect(r.options.map((c) => c.name).sort()).toEqual(['Muhammad Umar', 'Umar Farooq']);
  });
  test('a name that is not saved → none', () => {
    expect(one('Zubair')).toBe('none');
    expect(one('me')).toBe('none');
  });
});

describe('family words (Urdu and English)', () => {
  test('"Ammi", "my mother", "mom" → the contact saved as "Ammi ❤️"', () => {
    expect(one('Ammi')).toBe('Ammi ❤️');
    expect(one('my mother')).toBe('Ammi ❤️');
    expect(one('mom')).toBe('Ammi ❤️');
  });
  test('"Abbu", "dad", "father" → "Abbu Jan"', () => {
    expect(one('Abbu')).toBe('Abbu Jan');
    expect(one('dad')).toBe('Abbu Jan');
    expect(one('father')).toBe('Abbu Jan');
  });
  test('"Amy" is NOT taken as mother (short sounds are not trusted)', () => {
    expect(one('Amy')).toBe('Amy Watson');
  });
});

describe('"call" and the name heard as one strange word', () => {
  const rescue = (text: string) => {
    const r = callFromHeardText(text, book);
    return r.kind === 'one' ? r.contact.name : r.kind;
  };
  test('real mistakes from our test: "Kalabu." → Abbu, "Kal Bilal Kan." → Bilal Khan', () => {
    expect(rescue('Kalabu.')).toBe('Abbu Jan');
    expect(rescue('Kal Bilal Kan.')).toBe('Bilal Khan');
  });
  test('Module 2 test item T06: "Okay, Karl Dr. Rana." is handled after "okay" is dropped', () => {
    expect(rescue('Karl Dr. Rana.')).toBe('Dr. Rana');
  });
  test('normal sentences are not mistaken for calls', () => {
    expect(rescue('What is the weather today?')).toBe('none');
    expect(rescue('Calculator')).toBe('none');
  });
});
