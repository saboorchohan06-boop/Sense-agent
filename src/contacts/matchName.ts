// src/contacts/matchName.ts
// Finds which phone contact the user meant, even when the speech model spelled the name wrong.
//   "Mamad Umar"    → Muhammad Umar   (sounds alike)
//   "Bilal Kan"     → Bilal Khan
//   "my mother"     → the contact saved as "Ammi" (family words)
//   "Kalabu"        → "call Abbu" (the model joined "call" and the name)
//   "Makhammad"     → Muhammad   (Parakeet's Russian-style spelling: kh = h)
// Pure logic: no phone, no screen. So it can be unit-tested on the PC (__tests__/contactMatch.test.ts).
// Like Google Assistant: one clear match → confirm; two close ones → ask "Which one?"; none → say so.

export type PhoneContact = { id: string; name: string; number: string };

export type MatchResult =
  | { kind: 'one'; contact: PhoneContact }
  | { kind: 'several'; options: PhoneContact[] } // at most 3, best first
  | { kind: 'none' };

// A name must score at least this (0 = nothing alike, 1 = identical) to count as a match
export const MATCH_MIN = 0.86;
// Contacts scoring this close to the best one are "too close to tell apart" → ask "Which one?"
export const TIE_GAP = 0.04;

// ---------- 1. Family words (Urdu + English) ----------
// Google Assistant links words like "mom" to a contact once ("Diane is my mom").
// Until Module 5 remembers that, we treat these words as the same family member, so a contact
// saved as "Ammi", "Ammi Jan" or "Mama" is found for "my mother", "mom" or "Ammi".
const FAMILY: Record<string, string[]> = {
  mother: ['ammi', 'amma', 'ammy', 'ami', 'ammijan', 'mama', 'mom', 'mum', 'mummy', 'mommy', 'mother', 'maa', 'ma', 'walida'],
  father: ['abbu', 'abbo', 'abu', 'abba', 'abbujan', 'baba', 'papa', 'dad', 'daddy', 'father', 'walid'],
  brother: ['bhai', 'bhaijan', 'bhaiya', 'brother', 'bro'],
  sister: ['baji', 'api', 'apa', 'appi', 'sister', 'behen', 'bahen', 'sis'],
  grandmother: ['nani', 'dadi', 'nano', 'dado', 'grandmother', 'grandma', 'granny'],
  grandfather: ['nana', 'dada', 'grandfather', 'grandpa'],
  son: ['son', 'beta'],
  daughter: ['daughter', 'beti'],
  wife: ['wife', 'begum', 'biwi'],
  husband: ['husband', 'shohar', 'miyan'],
};
const FAMILY_OF = new Map<string, string>();
for (const [group, words] of Object.entries(FAMILY)) words.forEach((w) => FAMILY_OF.set(w, group));

// ---------- 2. Cleaning a name ----------
// Words people say around a name that are not part of it
const FILLER = new Set(['my', 'the', 'to', 'please', 'call', 'phone', 'ring', 'jan', 'jaan', 'ji', 'g', 'sahab', 'sahib', 'saab']);

export function nameTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/\bdr\b\.?/g, 'doctor')
    .replace(/[^a-z0-9\s]/g, ' ') // emojis, dots, dashes, quotes → space
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w));
}

// "Sounds like" key for one word, so different spellings of the same name become equal.
// Rules (like the old Soundex idea, made for South Asian names):
//   - a word starting with a vowel starts with "A" (Umar = Omar)
//   - after the first letter, vowels and h/w/y are dropped (Muhammad = Mamad = Mohammed → "md")
//   - kh→k, gh→g, ph→f, q→k, c→k, z→s; double letters become one (Abbu = Abu)
export function soundKey(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  w = w.replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/ph/g, 'f').replace(/q/g, 'k').replace(/c/g, 'k').replace(/z/g, 's');
  const first = /[aeiou]/.test(w[0]) ? 'A' : w[0];
  const rest = w.slice(1).replace(/[aeiouhwy]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

// ---------- 3. How alike are two strings? (Jaro-Winkler, a standard measure for names) ----------
export function similarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aHit = new Array<boolean>(a.length).fill(false);
  const bHit = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j <= Math.min(b.length - 1, i + range); j++) {
      if (!bHit[j] && a[i] === b[j]) {
        aHit[i] = bHit[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let k = 0;
  let swaps = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aHit[i]) continue;
    while (!bHit[k]) k++;
    if (a[i] !== b[k]) swaps++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - swaps / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

// One heard word against one contact word: best of "spelled alike" and "sounds alike"
function wordScoreOnce(heard: string, saved: string): number {
  const spelled = similarity(heard, saved);
  const ka = soundKey(heard);
  const kb = soundKey(saved);
  const sounds = ka.length >= 2 && ka === kb ? 0.95 : similarity(ka, kb) * 0.9;
  return Math.max(spelled, sounds);
}

// Parakeet sometimes writes a name in Russian letters; turned into English letters, the Russian "х"
// becomes "kh", but in names it usually stands for an English "h": Мухаммад → "Mukhammad" = Muhammad.
// So a heard word with "kh" is also tried with "h" (a real "Khan" still matches as "Khan").
function wordScore(heard: string, saved: string): number {
  const plain = wordScoreOnce(heard, saved);
  return heard.includes('kh') ? Math.max(plain, wordScoreOnce(heard.replace(/kh/g, 'h'), saved)) : plain;
}

// The whole heard name against one contact.
// Every heard word must find a good partner word in the contact's name
// ("Umar" fits "Muhammad Umar"; "Mamad Umar" fits word by word).
export function nameScore(heard: string[], saved: string[]): number {
  if (!heard.length || !saved.length) return 0;
  let total = 0;
  for (const h of heard) {
    let best = 0;
    for (const s of saved) best = Math.max(best, wordScore(h, s));
    if (best < 0.75) return 0; // one heard word fits nothing → not this contact
    total += best;
  }
  const score = total / heard.length;
  // Saying only part of a long name is a little weaker evidence than the full name
  const coverage = Math.min(1, heard.length / saved.length);
  return score * (0.92 + 0.08 * coverage);
}

// ---------- 4. Find the contact ----------
// How the speech model writes "call": call, kal, kaal, kol, kahl, karl, col
const CALL_SOUND = /^(c|k)(a|aa|o|au|ah|ar)l{1,2}/; // at the start of a word ("Kalabu")
export const CALL_WORD = /^(c|k)(a|aa|o|au|ah|ar)l{1,2}$/; // the whole word ("Kal Bilal")

export function matchContact(heardName: string, contacts: PhoneContact[]): MatchResult {
  const heard = nameTokens(heardName);
  // "Kal Makhammad Umar": the speech model heard "call" as "Kal"/"Karl" and it stayed in the name
  if (heard.length >= 2 && CALL_WORD.test(heard[0])) heard.shift();
  if (!heard.length) return { kind: 'none' };

  // Only family words ("Ammi", "my mother", "dad")? → contacts saved with a word of that family group.
  // Exact family words only: sound keys are NOT used here, because "mother" sounds like
  // "meter" and "motorway" (phone test 23 Nov: "Meter Reader" was offered for "mother").
  const groups = new Set(heard.map((w) => FAMILY_OF.get(w)));
  const group = groups.size === 1 ? [...groups][0] : undefined; // every heard word is in ONE family group
  if (group) {
    const withWord = contacts
      .map((c) => ({ c, words: nameTokens(c.name) }))
      .filter((x) => x.words.some((w) => FAMILY_OF.get(w) === group));
    // "Ammi" or "Ammi Jan" (only family words) is the user's own mother; "Hina Mother" is probably
    // someone else's, so it is offered only when no own-family contact exists
    const own = withWord.filter((x) => x.words.every((w) => FAMILY_OF.has(w)));
    const family = (own.length ? own : withWord).map((x) => x.c);
    if (family.length === 1) return { kind: 'one', contact: family[0] };
    if (family.length > 1) return { kind: 'several', options: family.slice(0, 3) };
    return { kind: 'none' }; // no family contact saved: never guess a sound-alike stranger
  }

  const scored = contacts
    .map((c) => ({ c, score: nameScore(heard, nameTokens(c.name)) }))
    .filter((x) => x.score >= MATCH_MIN)
    .sort((x, y) => y.score - x.score);
  if (!scored.length) return { kind: 'none' };
  let close = scored.filter((x) => x.score >= scored[0].score - TIE_GAP);
  // If some of the close ones contain every heard word EXACTLY as saved, they win over
  // "sounds alike" ones ("Amy" → Amy Watson, not Ammi)
  const exact = close.filter((x) => {
    const saved = nameTokens(x.c.name);
    return heard.every((h) => saved.includes(h));
  });
  if (exact.length) close = exact;
  if (close.length === 1) return { kind: 'one', contact: close[0].c };
  return { kind: 'several', options: close.slice(0, 3).map((x) => x.c) };
}

// ---------- 4b. Step 10d: is this a SURE match, or only "sounds alike"? ----------
// Phone test 26 Nov: "Muhammad Umar" matched "Muhammad Amir Bupc" (a different person: Umar and Amir
// have the same sound key). The confirm question named him, but it is easy to miss.
// Sure = every heard word is in the contact's name (or is the same family word: "Mama G" = "Mama. Ji").
// Not sure → the question starts with "Did you mean …?" (Siri is criticised for sending to a
// similar name without asking: Apple Community, "Hey Siri chooses wrong contact every time").
export function isSureMatch(heardName: string, contact: PhoneContact): boolean {
  const heard = nameTokens(heardName);
  if (heard.length >= 2 && CALL_WORD.test(heard[0])) heard.shift();
  const saved = nameTokens(contact.name);
  if (!heard.length) return false; // e.g. the "Kalabu" rescue: nothing clear was heard
  return heard.every((h) => saved.includes(h) || (FAMILY_OF.has(h) && saved.some((w) => FAMILY_OF.get(w) === FAMILY_OF.get(h))));
}

// ---------- 5. "Kalabu", "Kal Bilal Kan", "Karl Dr Rana": "call" + name heard as one strange word ----------
// Used only when the planner said "unknown". Returns the contact it found (or none).
export function callFromHeardText(text: string, contacts: PhoneContact[]): MatchResult {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 5) return { kind: 'none' };
  const first = words[0].replace(/^kahl$/, 'kal').replace(/^karl$/, 'kal');
  const m = first.match(CALL_SOUND);
  if (!m) return { kind: 'none' };
  const glued = first.slice(m[0].length); // "kalabu" → "abu"
  const restWords = [glued, ...words.slice(1)].filter(Boolean);
  if (!restWords.length) return { kind: 'none' };
  return matchContact(restWords.join(' '), contacts);
}
