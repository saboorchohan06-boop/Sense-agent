// src/contacts/labels.ts
// The phone's label book file (see labelBook.ts): a small JSON file in the app's private folder,
// never sent anywhere. Loaded once when the app starts; written after every change.
import { DocumentDirectoryPath, exists, readFile, writeFile } from '@dr.pogodin/react-native-fs';
import { labelBook, type Labels } from './labelBook';

const FILE = `${DocumentDirectoryPath}/labels.json`;
let book: Labels | null = null;

export async function loadPhoneLabels(): Promise<void> {
  if (book) return;
  let initial: Record<string, string> = {};
  try {
    if (await exists(FILE)) initial = JSON.parse(await readFile(FILE, 'utf8'));
  } catch {
    initial = {};
  }
  book = labelBook(initial, (all) => {
    writeFile(FILE, JSON.stringify(all), 'utf8').catch(() => undefined);
  });
}

// What the agent uses: works before loading has finished (then it simply knows no labels yet)
export const phoneLabels: Labels = {
  get: (said) => book?.get(said),
  set: (said, id) => book?.set(said, id),
  remove: (said) => book?.remove(said),
};
