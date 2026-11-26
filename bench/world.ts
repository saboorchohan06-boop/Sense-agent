// bench/world.ts
// A pretend phone for the bench: made-up contacts (never real people), installed apps, and the
// "direct doors" (dialer, Clock, WhatsApp, SMS, Maps, open app) that only RECORD what they would do.
// Fault injection (Reliability plan E11, E12): contacts refused, WhatsApp missing.
import type { PhoneContact } from '../src/contacts/matchName';
import { canonicalApp } from '../src/actions/apps';
import { smsLink, whatsappLink } from '../src/actions/links';
import type { DoorAction, DoorResult, V1Deps } from '../src/agent/v1Session';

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

export const contactById = (id: string): PhoneContact => {
  const c = CONTACTS.find((x) => x.id === id);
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

  deps(): Omit<V1Deps, 'complete'> {
    return {
      contacts: {
        hasAccess: async () => this.access === 'granted',
        read: async () => {
          if (this.access !== 'granted') throw new Error('no contacts permission');
          return CONTACTS;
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
