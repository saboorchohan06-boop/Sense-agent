// __tests__/contactMatch.test.ts
// Proof that SenseAgent finds the right contact even when the speech model spells the name wrong.
// Run on the PC:  npx jest contactMatch
import { callFromHeardText, isSureMatch, matchContact, soundKey, type PhoneContact } from '../src/contacts/matchName';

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

// ---------- Mistakes found in the phone test (23 Nov 2026), with made-up names and numbers ----------
describe('phone test fixes (23 Nov)', () => {
  const book2: PhoneContact[] = [
    { id: '1', name: 'Ammi', number: '+920000000101' },
    { id: '2', name: 'Hina Mother', number: '+920000000102' }, // someone else's mother
    { id: '3', name: 'Meter Reader', number: '+920000000103' },
    { id: '4', name: 'Motorway Helpline', number: '+920000000104' },
    { id: '5', name: 'Muhammad Umar', number: '+920000000105' },
    { id: '6', name: 'Ali Bhai', number: '+920000000106' },
    { id: '7', name: 'Kamran Bhai', number: '+920000000107' },
  ];
  const pick = (heard: string, contacts = book2) => {
    const r = matchContact(heard, contacts);
    return r.kind === 'one' ? r.contact.name : r.kind === 'several' ? r.options.map((c) => c.name) : 'none';
  };

  test('"my mother" → Ammi, never "Meter Reader" or "Motorway Helpline" (they only SOUND like mother)', () => {
    expect(pick('my mother')).toBe('Ammi');
  });
  test('no own-family contact → "Hina Mother" is offered, still never Meter Reader', () => {
    expect(pick('my mother', book2.filter((c) => c.name !== 'Ammi'))).toBe('Hina Mother');
  });
  test('no mother contact at all → none (no sound-alike stranger)', () => {
    expect(pick('mother', book2.filter((c) => !/mother|ammi/i.test(c.name)))).toBe('none');
  });
  test('"Ali bhai" → Ali Bhai (the name counts, not only "brother")', () => {
    expect(pick('Ali bhai')).toBe('Ali Bhai');
  });
  test('Parakeet\'s Russian-style spelling: "Makhammad umar" → Muhammad Umar', () => {
    expect(pick('Makhammad umar')).toBe('Muhammad Umar');
  });
  test('"call" left inside the name: "Kal Makhammad umar" → Muhammad Umar', () => {
    expect(pick('Kal Makhammad umar')).toBe('Muhammad Umar');
  });
  test('joined: "Kalmakhmad umar." → Muhammad Umar', () => {
    const r = callFromHeardText('Kalmakhmad umar.', book2);
    expect(r.kind === 'one' ? r.contact.name : r.kind).toBe('Muhammad Umar');
  });
});

describe('Step 10d: sure match or only "sounds alike" (phone test 26 Nov)', () => {
  const amir: PhoneContact = { id: 'a', name: 'Muhammad Amir Bupc', number: '+920000000009' };
  test('"Muhammad Umar" vs Muhammad Amir: same sound key, but NOT sure → "Did you mean …?"', () => {
    expect(matchContact('Muhammad Umar', [amir]).kind).toBe('one'); // why the question is needed
    expect(isSureMatch('Muhammad Umar', amir)).toBe(false);
  });
  test('every heard word in the name, or the same family word → sure', () => {
    expect(isSureMatch('Mama G', { id: 'm', name: 'Mama. Ji', number: '1' })).toBe(true); // "G" = "ji" (a filler)
    expect(isSureMatch('Salman Khalid', { id: 's', name: 'Salman Khalid', number: '1' })).toBe(true);
    expect(isSureMatch('Umar', { id: 'u', name: 'Muhammad Umar', number: '1' })).toBe(true);
    expect(isSureMatch('my mother', { id: 'x', name: 'Ammi ❤️', number: '1' })).toBe(true);
    expect(isSureMatch('Kal Bilal', { id: 'b', name: 'Bilal Khan', number: '1' })).toBe(true); // "Kal" = call
  });
  test('misspelled but right, and the "Kalabu" rescue (nothing clear heard) → not sure, so it asks', () => {
    expect(isSureMatch('Mamad Umar', { id: 'u', name: 'Muhammad Umar', number: '1' })).toBe(false);
    expect(isSureMatch('', { id: 'a', name: 'Abbu Jan', number: '1' })).toBe(false);
  });
});


// S9 (phone test 26 Nov, made-up names): whole names, joined names, more than 3 matches
describe('S9: whole name, joined name, how many fit', () => {
  const book = [
    { id: 'a', name: 'Ali', number: '1' },
    { id: 'b', name: 'Ali Haider', number: '2' },
    { id: 'c', name: 'Usman Ali', number: '3' },
    { id: 'd', name: 'Mama. Ji', number: '4' },
    { id: 'e', name: 'Nazia Maji', number: '5' },
    { id: 'q1', name: 'Qasim Raza', number: '6' },
    { id: 'q2', name: 'Qasim Butt', number: '7' },
    { id: 'q3', name: 'Qasim Javed', number: '8' },
    { id: 'q4', name: 'Qasim Nawaz', number: '9' },
  ];
  test('"Ali" → the contact saved as just "Ali", not "Which one?"', () => {
    expect(matchContact('Ali', book)).toEqual({ kind: 'one', contact: book[0] });
  });
  test('"Mamaji" (one word) → "Mama. Ji", and it counts as a sure match', () => {
    expect(matchContact('Mamaji', book)).toEqual({ kind: 'one', contact: book[3] });
    expect(isSureMatch('Mamaji', book[3])).toBe(true);
  });
  test('"Qasim" fits 4: 3 are offered, total says 4', () => {
    const r = matchContact('Qasim', book);
    expect(r.kind).toBe('several');
    if (r.kind === 'several') {
      expect(r.options).toHaveLength(3);
      expect(r.total).toBe(4);
    }
  });
});
