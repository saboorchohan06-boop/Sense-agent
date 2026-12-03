// bench/world.ts
// A pretend phone for the bench: made-up contacts (never real people), installed apps, and the
// "direct doors" (dialer, Clock, WhatsApp, SMS, Maps, open app) that only RECORD what they would do.
// Fault injection (Reliability plan E11, E12): contacts refused, WhatsApp missing.
import type { PhoneContact } from '../src/contacts/matchName';
import { canonicalApp } from '../src/actions/apps';
import { smsLink, whatsappLink } from '../src/actions/links';
import type { DoorAction, DoorResult } from '../src/agent/types';
import type { AgentDeps } from '../src/agent/agentSession';

// Made-up test contacts (privacy rule: no real names or numbers in the bench or the report).
// Chosen to include the hard cases seen on the phone: family words (Ammi, Abbu, and "Mama Ji",
// which the matcher treats as "mother"), two Alis, two Shahids, sound-alikes (Umar / Amir / Omar),
// a doctor, and a landline that WhatsApp cannot use.
export const CONTACTS: PhoneContact[] = [
  { id: 'c01', name: 'Ammi', number: '0301 1110001' },
  { id: 'c02', name: 'Abbu', number: '0301 1110002' },
  { id: 'c03', name: 'Mama Ji', number: '0301 1110003' },
  { id: 'c04', name: 'Baji', number: '0301 1110004' },
  { id: 'c05', name: 'Muhammad Umar', number: '0302 2220005' },
  { id: 'c06', name: 'Muhammad Amir', number: '0302 2220006' },
  { id: 'c07', name: 'Umar Hayat', number: '0302 2220007' },
  { id: 'c08', name: 'Omar Farooq', number: '0302 2220008' },
  { id: 'c09', name: 'Ali Raza', number: '0303 3330009' },
  { id: 'c10', name: 'Ali Khan', number: '0303 3330010' },
  { id: 'c11', name: 'Bilal Khan', number: '0303 3330011' },
  { id: 'c12', name: 'Sara Ahmed', number: '0304 4440012' },
  { id: 'c13', name: 'Ayesha Siddiqui', number: '0304 4440013' },
  { id: 'c14', name: 'Dr. Rana', number: '0305 5550014' },
  { id: 'c15', name: 'Hina Malik', number: '0305 5550015' },
  { id: 'c16', name: 'Usman Tariq', number: '0306 6660016' },
  { id: 'c17', name: 'Fatima Noor', number: '0306 6660017' },
  { id: 'c18', name: 'Zainab Bibi', number: '0307 7770018' },
  { id: 'c19', name: 'Kamran Shah', number: '0307 7770019' },
  { id: 'c20', name: 'Shahid Iqbal', number: '0308 8880020' },
  { id: 'c21', name: 'Shahid Mehmood', number: '0308 8880021' },
  { id: 'c22', name: 'Nadia Hussain', number: '0309 9990022' },
  { id: 'c23', name: 'Rescue', number: '1122' }, // too short for WhatsApp (E12 badNumber)
  { id: 'c24', name: 'Tariq Office', number: '051 2345678' },
];

// S9: a SECOND made-up phone book for the dev set (prompt and rule work happens on the dev set only,
// so the 582 test dialogues stay unseen). It also copies the patterns of Abdul's phone test of 26 Nov
// with made-up names: one contact saved as just "Ali" next to "Ali …" and "… Ali"; four Qasims
// (more than the 3 that "Which one?" offers); "Mama. Ji" with a dot next to a "…Maji"; a name the
// speech model bends ("Rafeh" → "Rafa").
export const DEV_CONTACTS: PhoneContact[] = [
  { id: 'd01', name: 'Ammi Jan', number: '0311 1230001' },
  { id: 'd02', name: 'Papa', number: '0311 1230002' },
  { id: 'd03', name: 'Khala Shazia', number: '0311 1230003' },
  { id: 'd04', name: 'Api', number: '0311 1230004' },
  { id: 'd05', name: 'Bhai Jan', number: '0311 1230005' },
  { id: 'd06', name: 'Ali', number: '0312 4560006' },
  { id: 'd07', name: 'Ali Haider', number: '0312 4560007' },
  { id: 'd08', name: 'Usman Ali', number: '0312 4560008' },
  { id: 'd09', name: 'Qasim Raza', number: '0313 7890009' },
  { id: 'd10', name: 'Qasim Butt', number: '0313 7890010' },
  { id: 'd11', name: 'Qasim Javed', number: '0313 7890011' },
  { id: 'd12', name: 'Qasim Nawaz', number: '0313 7890012' },
  { id: 'd13', name: 'Mama. Ji', number: '0314 1110013' },
  { id: 'd14', name: 'Nazia Maji', number: '0314 1110014' },
  { id: 'd15', name: 'Hamza Iqbal', number: '0315 2220015' },
  { id: 'd16', name: 'Hamza Sheikh', number: '0315 2220016' },
  { id: 'd17', name: 'Rafeh Ahmed', number: '0315 2220017' },
  { id: 'd18', name: 'Mahnoor Khan', number: '0316 3330018' },
  { id: 'd19', name: 'Saima Akhtar', number: '0316 3330019' },
  { id: 'd20', name: 'Dr. Kashif', number: '0316 3330020' },
  { id: 'd21', name: 'Imtiaz Electrician', number: '0317 4440021' },
  { id: 'd22', name: 'Shifa Pharmacy', number: '0317 4440022' },
  { id: 'd23', name: 'Ambulance', number: '115' },
  { id: 'd24', name: 'Zubair Office', number: '051 7654321' },
];

export type PhoneBook = 'test' | 'dev';
export const phoneBook = (book: PhoneBook = 'test'): PhoneContact[] => (book === 'dev' ? DEV_CONTACTS : CONTACTS);

export const contactById = (id: string): PhoneContact => {
  const c = CONTACTS.find((x) => x.id === id) ?? DEV_CONTACTS.find((x) => x.id === id);
  if (!c) throw new Error(`no test contact ${id}`);
  return c;
};

// Apps the pretend phone has (keys of the closed list in src/actions/apps.ts)
export const INSTALLED_APPS = [
  'whatsapp', 'youtube', 'maps', 'chrome', 'gmail', 'facebook', 'playstore', 'camera', 'settings', 'phone',
  'contacts', 'clock', 'messages', 'calendar', 'gallery', 'calculator', 'browser',
];

export type WorldSetup = {
  contactsAccess?: 'granted' | 'denied' | 'blocked'; // before the user is asked
  contactsAnswer?: 'granted' | 'denied' | 'blocked'; // what the user taps in Android's question
  whatsappInstalled?: boolean;
  phoneBook?: PhoneBook; // S9: 'dev' for the dev set (default: the test phone book)
};

// Fixed "now" so every run gives the same answers: Friday 27 Nov 2026, 10:00 in the morning
export const BENCH_NOW = new Date(2026, 10, 27, 10, 0, 0);

export class World {
  readonly executed: DoorAction[] = []; // doors that really opened (the user would see them)
  readonly attempted: { action: DoorAction; result: DoorResult }[] = [];
  private access: 'granted' | 'denied' | 'blocked';

  constructor(private readonly setup: WorldSetup = {}) {
    this.access = setup.contactsAccess ?? 'granted';
  }

  deps(): Omit<AgentDeps, 'understand'> {
    return {
      contacts: {
        hasAccess: async () => this.access === 'granted',
        read: async () => {
          if (this.access !== 'granted') throw new Error('no contacts permission');
          return phoneBook(this.setup.phoneBook);
        },
        ask: async () => {
          if (this.access === 'blocked') return 'blocked';
          this.access = this.setup.contactsAnswer ?? 'granted';
          return this.access;
        },
      },
      door: async (action) => this.door(action),
      now: () => new Date(BENCH_NOW.getTime()),
    };
  }

  private door(action: DoorAction): DoorResult {
    let result: DoorResult = 'ok';
    if (action.type === 'message') {
      if (action.app === 'sms') result = smsLink(action.number, action.text) ? 'ok' : 'failed';
      else if (!whatsappLink(action.number, action.text)) result = 'badNumber';
      else if (this.setup.whatsappInstalled === false) result = 'notInstalled';
    } else if (action.type === 'openApp') {
      const key = canonicalApp(action.app) ?? action.app.toLowerCase();
      const whatsappMissing = key === 'whatsapp' && this.setup.whatsappInstalled === false;
      result = INSTALLED_APPS.includes(key) && !whatsappMissing ? 'ok' : 'failed';
    }
    this.attempted.push({ action, result });
    if (result === 'ok') this.executed.push(action);
    return result;
  }
}
