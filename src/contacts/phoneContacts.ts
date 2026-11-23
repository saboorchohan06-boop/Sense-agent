// src/contacts/phoneContacts.ts
// Reads the contacts saved on THIS phone (names + one phone number each).
// - Needs Android's READ_CONTACTS permission. We ask only when it is first needed (the first "call …"),
//   right after our own plain explanation screen (Google Play rule: explain first, then ask).
// - The list stays in the app's memory on the phone. It is never saved to a file and never sent anywhere.
// - Library: react-native-contacts 8.0.10 (MIT, has a New Architecture module).
import { PermissionsAndroid } from 'react-native';
import Contacts from 'react-native-contacts';
import type { PhoneContact } from './matchName';

export type ContactsAccess = 'granted' | 'denied' | 'blocked';

const PERMISSION = PermissionsAndroid.PERMISSIONS.READ_CONTACTS;

export function hasContactsAccess(): Promise<boolean> {
  return PermissionsAndroid.check(PERMISSION);
}

// Shows Android's Allow / Don't allow question
export async function askContactsAccess(): Promise<ContactsAccess> {
  const answer = await PermissionsAndroid.request(PERMISSION);
  if (answer === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
  if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'blocked'; // only Settings can turn it on now
  return 'denied';
}

// Reading a big phone book takes a moment, so we keep the list for 1 minute
const KEEP_MS = 60000;
let kept: { at: number; list: PhoneContact[] } | null = null;

export async function readPhoneContacts(): Promise<PhoneContact[]> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.list;
  const all = await Contacts.getAllWithoutPhotos(); // photos are not needed and would be slow
  const list: PhoneContact[] = [];
  const seen = new Set<string>();
  for (const c of all) {
    const name = (c.displayName || [c.givenName, c.middleName, c.familyName].filter(Boolean).join(' ')).trim();
    const phones = c.phoneNumbers ?? [];
    // prefer the mobile number (the label is in the phone's language; if it is not English, the first number is used)
    const best = phones.find((p) => /mobile|cell/i.test(p.label ?? '')) ?? phones[0];
    const number = best ? best.number.replace(/[^\d+]/g, '') : ''; // keep only digits and +
    if (!name || !number) continue;
    // The same person saved twice (SIM + Google account) would make "Which one?" show two equal names
    const key = `${name.toLowerCase()}|${number.slice(-10)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ id: c.recordID, name, number });
  }
  kept = { at: Date.now(), list };
  return list;
}
