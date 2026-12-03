// src/tools/phoneNumber.ts
// TOOL: a phone number said aloud ("call zero three zero zero, one two three, four five six seven",
// "call 0300 1234567") → a checked number. The model copies the number words as the `who` value; this
// tool turns them into digits and checks them with libphonenumber-js (MIT; Google's libphonenumber
// data: the official number plans of every country, here Pakistan). A number that is not a valid
// Pakistani number is never dialled: SenseAgent asks again. The read-back says the digits one by one.
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

const DIGIT: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};
const REPEAT: Record<string, number> = { double: 2, triple: 3 };

// "zero three double zero one two three" → "0300123"; other words are ignored ("call", "number")
export function spokenDigits(value: string): string {
  const toks = value.toLowerCase().replace(/\+/g, ' plus ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  let out = '';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (/^\d+$/.test(t)) out += t;
    else if (t === 'plus' && !out) out = '+';
    else if (t in REPEAT && toks[i + 1] && (toks[i + 1] in DIGIT || /^\d$/.test(toks[i + 1]))) {
      const d = DIGIT[toks[i + 1]] ?? toks[i + 1];
      out += d.repeat(REPEAT[t]);
      i++;
    } else if (t in DIGIT) out += DIGIT[t];
  }
  return out;
}

export type SaidNumber = { number: string; national: string; spoken: string };

// null = the words are not a phone number (a name, or too few digits)
export function readPhoneNumber(value: string): SaidNumber | null {
  const digits = spokenDigits(value);
  if (digits.replace('+', '').length < 7) return null;
  const p = parsePhoneNumberFromString(digits, 'PK');
  if (!p || !p.isValid()) return null;
  const national = p.formatNational(); // "0300 1234567"
  return { number: p.number, national, spoken: national.replace(/\d/g, (d) => `${d} `).replace(/\s+/g, ' ').trim() };
}

// Is this value a number at all? (then it is never searched as a contact name)
// 4 Dec phone test: "call one two three" was searched as a NAME and offered random contacts. Now any
// value made only of digits / digit words ("one two three", "123", "double five") counts as a number,
// however short; the tool then says it is not a full number.
export function looksLikeNumber(value: string | undefined): boolean {
  const toks = (value ?? '').toLowerCase().replace(/\+/g, ' plus ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  const numeric = toks.filter((t) => /^\d+$/.test(t) || t in DIGIT || t in REPEAT || t === 'plus');
  const rest = toks.filter((t) => !numeric.includes(t) && !['number', 'no', 'on', 'at'].includes(t));
  return numeric.length > 0 && rest.length === 0 && spokenDigits(value ?? '').replace('+', '').length >= 1;
}
