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
  | { kind: 'several'; options: PhoneContact[]; total?: number } // at most 3 offered, best first; total = how many fit (S9)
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
// Other words people use for "call" (S9, F7): "phone Abbu", "ring Ammi", "dial Bilal Khan"
const CALL_VERBS = new Set(['phone', 'ring', 'dial', 'telephone']);

export function matchContact(heardName: string, contacts: PhoneContact[]): MatchResult {
  const heard = nameTokens(heardName);
  // "Kal Makhammad Umar": the speech model heard "call" as "Kal"/"Karl" and it stayed in the name
  if (heard.length >= 2 && CALL_WORD.test(heard[0])) heard.shift();
  if (!heard.length) return { kind: 'none' };

  // S9, phone test 26 Nov: the speech model wrote "Mama Ji" as ONE word, "Mamaji", and three contacts
  // looked alike ("Mama. Ji", "…Maji", "Maj …"). The name saved without spaces and dots ("mamaji")
  // is compared first: if exactly one contact is written the same way, it is that person.
  const joined = joinedName(heardName);
  if (joined.length >= 3) {
    const same = contacts.filter((c) => joinedName(c.name) === joined);
    if (same.length === 1) return { kind: 'one', contact: same[0] };
  }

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
    const pool = own.length ? own : withWord;
    // S9 fix F4 (S8 bench: 12 dialogues stuck): "Mama" is in the mother group (English "mama"), so
    // "Ammi" matched both "Ammi" and "Mama Ji" and the answer "Ammi" at "Which one?" was never taken.
    // In Urdu "Mama" is also the mother's brother, so the group stays as it is, but a contact saved
    // with EXACTLY the heard word wins ("Ammi" → Ammi, "Mama" → Mama Ji). "My mother" still asks.
    const exact = pool.filter((x) => heard.every((h) => x.words.includes(h)));
    const family = (exact.length ? exact : pool).map((x) => x.c);
    if (family.length === 1) return { kind: 'one', contact: family[0] };
    if (family.length > 1) return { kind: 'several', options: family.slice(0, MAX_OPTIONS), total: family.length };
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
  // S9, phone test 26 Nov: contacts "Ali", "Ali …" and "… Ali"; the user said "Ali" again and again
  // and was asked "Which one?" again and again. A contact whose WHOLE name was said ("Ali", or
  // "Alice" for "Ali") wins over names that only contain it. The user still confirms ("Call Ali?").
  if (close.length > 1) {
    const whole = close.filter((x) => wholeNameSaid(heard, nameTokens(x.c.name)));
    if (whole.length === 1) close = whole;
    else if (whole.length > 1) close = [...whole, ...close.filter((x) => !whole.includes(x))];
  }
  if (close.length === 1) return { kind: 'one', contact: close[0].c };
  return { kind: 'several', options: close.slice(0, MAX_OPTIONS).map((x) => x.c), total: close.length };
}

// How many people "Which one?" offers (said aloud and shown as buttons). Anyone else can be named.
export const MAX_OPTIONS = 3;

// Every saved word was said, and every said word is in the saved name (spelled or sounding alike)
export function wholeNameSaid(heard: string[], saved: string[]): boolean {
  if (!heard.length || !saved.length) return false;
  const fits = (a: string, b: string) => wordScore(a, b) >= MATCH_MIN;
  return saved.every((s) => heard.some((h) => fits(h, s))) && heard.every((h) => saved.some((s) => fits(h, s)));
}

// "Mama. Ji" → "mamaji", "my Mamaji" → "mamaji" (letters only; leading "call"/"my"/"the" dropped)
function joinedName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w, i, all) => w && !(i < all.length - 1 && ['call', 'phone', 'ring', 'my', 'the', 'to'].includes(w)))
    .join('');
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
  if (joinedName(heardName) === joinedName(contact.name)) return true; // S9: "Mamaji" = "Mama. Ji"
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
  // S9 fix F7 (S8 bench): the planner answered "unknown" for "Phone Abbu" and "ring abbu".
  // Other words for "call" + a SAVED name → that contact (always confirmed with Yes / No).
  if (CALL_VERBS.has(words[0]) && words.length >= 2) {
    const rest = words.slice(1).filter((w, i) => !(i === 0 && (w === 'up' || w === 'to')));
    return rest.length ? matchContact(rest.join(' '), contacts) : { kind: 'none' };
  }
  const give = words.join(' ').match(/^give (.+) a (call|ring)$/); // "give Abbu a call"
  if (give) return matchContact(give[1], contacts);
  const first = words[0].replace(/^kahl$/, 'kal').replace(/^karl$/, 'kal');
  const m = first.match(CALL_SOUND);
  if (!m) return { kind: 'none' };
  const glued = first.slice(m[0].length); // "kalabu" → "abu"
  const restWords = [glued, ...words.slice(1)].filter(Boolean);
  if (!restWords.length) return { kind: 'none' };
  return matchContact(restWords.join(' '), contacts);
}

// ---------- 6. Which saved contact was HEARD in a sentence? (3 Dec 2026, Bible v1.3 part D) ----------
// A TOOL that finds a saved name inside the heard words, also when the speech model glued or misspelled
// it ("salmankhalit", "Salman Kali"). It does not look for any verb or decide what the user wants: the
// agent only uses it when the model did not understand, and then ASKS "Did you want to call …?"
// (Bible v1.3 D: "A garbled name → the agent asks"). Nothing happens without a clear yes.
export function contactHeardIn(text: string, contacts: PhoneContact[]): PhoneContact | null {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 12) return null;
  const scored = contacts
    .map((c) => {
      const tokens = nameTokens(c.name);
      const name = tokens.join('');
      if (name.length < 3) return { c, score: 0 };
      let best = 0;
      // windows of the same number of words as the name (spelling mistakes allowed), or ONE glued word
      for (let i = 0; i < words.length; i++) {
        const same = words.slice(i, i + tokens.length);
        if (same.length === tokens.length) {
          // every word of the name must be close on its own (stops "ka rasta" ≈ "Kamran Shah")
          const each = same.every((w, k) => similarity(w, tokens[k]) >= 0.8 || soundKey(w) === soundKey(tokens[k]));
          if (each) best = Math.max(best, similarity(same.join(''), name));
        }
        const glued = words[i];
        if (tokens.length > 1 && glued.length >= name.length - 1) best = Math.max(best, similarity(glued, name)); // "salmankhalit"
        // a name glued to the end of another word ("kalabu" → "abu") counts a little less
        if (glued.length > name.length && name.length >= 3 && glued.length - name.length <= 4) {
          best = Math.max(best, 0.88 * similarity(glued.slice(-name.length), name));
        }
      }
      return { c, score: best };
    })
    .filter((x) => x.score >= 0.88)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const close = scored.filter((x) => scored[0].score - x.score < 0.04);
  if (close.length > 1) {
    // "Ali Raza" heard: both "Ali" and "Ali Raza" fit fully; the longer saved name that was heard whole wins
    const longest = [...close].sort((a, b) => nameTokens(b.c.name).length - nameTokens(a.c.name).length);
    const n0 = nameTokens(longest[0].c.name).length;
    if (n0 > nameTokens(longest[1].c.name).length && longest[0].score >= 0.95) return longest[0].c;
    return null; // two names fit: don't guess
  }
  return scored[0].c;
}
