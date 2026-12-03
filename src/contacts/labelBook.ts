// src/contacts/labelBook.ts (pure part; the phone file is in labels.ts)
// FACTS the user taught SenseAgent (proposal FE-5.9: relationship labels): the word the user says for a
// person ("Ammi", "Mama G", "doctor sahib") → the contact they confirmed for it. Like Siri, which
// remembers "Mom is <contact>" once the user has said it, SenseAgent remembers a choice the user made
// by voice ("Which one?" → the second one → yes, call), so the next "call Ammi" needs no list.
// Stored ONLY on this phone (a small JSON file in the app's private folder). Never sent anywhere.
// A wrong memory is forgotten as soon as the user says "no" to its read-back.
import { nameTokens } from './matchName';

export type Labels = {
  get: (said: string) => string | undefined; // contact id
  set: (said: string, contactId: string) => void;
  remove: (said: string) => void;
};

// "my Ammi ji" and "Ammi" are the same label (fillers removed, small letters)
export const labelKey = (said: string) => nameTokens(said).join(' ');

// Pure part (tested on the PC): a label book in memory; `save` is called after every change
export function labelBook(initial: Record<string, string>, save: (all: Record<string, string>) => void): Labels {
  const map = { ...initial };
  return {
    get: (said) => map[labelKey(said)],
    set: (said, id) => {
      const k = labelKey(said);
      if (!k || map[k] === id) return;
      map[k] = id;
      save({ ...map });
    },
    remove: (said) => {
      const k = labelKey(said);
      if (!(k in map)) return;
      delete map[k];
      save({ ...map });
    },
  };
}

