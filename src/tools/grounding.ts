// src/tools/grounding.ts
// FACT CHECK (Bible v1.3, part D): a value the model wrote must appear in what was heard.
// The model is trained to COPY values (names, times, message words); a value that is not in the
// words was invented, and SenseAgent then asks for it instead of using it. This never changes the
// meaning the model chose; it only refuses a value nobody said.
import { similarity } from '../contacts/matchName';
import { numberWords } from './timeReader';

const norm = (s: string) =>
  numberWords(
    s
      .toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[^a-z0-9: ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .split(' ')
    .filter(Boolean);

// true when most words of the value were heard (spelling mistakes allowed)
export function valueHeard(value: string, heard: string): boolean {
  const v = norm(value);
  if (!v.length) return false;
  const h = norm(heard);
  const joined = h.join('');
  let found = 0;
  for (const w of v) {
    if (h.includes(w) || (w.length >= 4 && joined.includes(w)) || h.some((x) => x.length >= 3 && w.length >= 3 && similarity(w, x) >= 0.8)) found++;
  }
  return found / v.length >= 0.6;
}
