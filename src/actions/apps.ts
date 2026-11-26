// src/actions/apps.ts
// Step 10e: which app did the user mean? Phone test 26 Nov (release build): Parakeet wrote WhatsApp
// as "Vatsap" and "Votsap" (Pakistani English often swaps v/w), the planner passed that on as
// app = "votsap", and nothing opened ("I couldn't finish").
// Fix: like contacts, compare the heard name with a CLOSED LIST of app names (the ones the phone code
// in SenseAgentDeviceModule.kt can open) by spelling + sound, and use the list's name.
// Same rule as our Module 2 test set (labelling rule 7: open_app = canonical name from a closed list).
// Pure text work, unit-tested on the PC (__tests__/apps.test.ts).
import { similarity } from '../contacts/matchName';

// Every key here must also be known by openApp() in SenseAgentDeviceModule.kt (standard doors + PACKAGES)
const APPS: Record<string, string[]> = {
  whatsapp: ['whatsapp', 'whats app'],
  youtube: ['youtube', 'you tube'],
  maps: ['maps', 'google maps', 'map'],
  chrome: ['chrome', 'google chrome'],
  gmail: ['gmail', 'g mail', 'email', 'mail'],
  facebook: ['facebook', 'face book', 'fb'],
  messenger: ['messenger', 'facebook messenger'],
  instagram: ['instagram', 'insta'],
  playstore: ['play store', 'playstore', 'google play'],
  camera: ['camera'],
  settings: ['settings', 'setting'],
  phone: ['phone', 'dialer', 'dialler'],
  contacts: ['contacts', 'contact'],
  clock: ['clock', 'alarm', 'alarms'],
  messages: ['messages', 'message', 'sms', 'messaging', 'text messages'],
  calendar: ['calendar'],
  gallery: ['gallery', 'photos', 'pictures'],
  calculator: ['calculator'],
  browser: ['browser', 'internet'],
  music: ['music'],
};

export const APP_MATCH_MIN = 0.85; // spelling/sound closeness needed (1 = the same)
const GAP = 0.04; // two apps this close = not sure → keep what was heard

// Spelling → sound: "Vatsap", "Votsap", "Whats app" all become close to "watsap"
export function appSound(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(the|my|app|application|please|open)\b/g, ' ')
    .replace(/[^a-z]/g, '')
    .replace(/wh/g, 'w')
    .replace(/v/g, 'w') // Pakistani English: v and w are often the same sound
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1'); // double letters → one ("whatsapp" → "watsap")
}

// The list's name for what was heard, or null (no app is close enough, or two are equally close)
export function canonicalApp(heard: string): string | null {
  const h = appSound(heard);
  if (!h) return null;
  let best = { key: '', score: 0 };
  let second = 0;
  for (const [key, names] of Object.entries(APPS)) {
    const score = Math.max(...names.map((n) => (appSound(n) === h ? 1 : similarity(h, appSound(n)))));
    if (score > best.score) {
      second = best.score;
      best = { key, score };
    } else if (score > second) second = score;
  }
  if (best.score === 1) return best.key; // the same after spelling/sound clean-up
  return best.score >= APP_MATCH_MIN && best.score - second >= GAP ? best.key : null;
}
