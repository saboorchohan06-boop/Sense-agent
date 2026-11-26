// __tests__/v1Session.test.ts
// Proof that src/agent/v1Session.ts behaves like the Speak screen (S8). The planner is replaced by
// a fixed table (text → plan), so each test checks the conversation rules only.
// Run on the PC:  npx jest v1Session
import { V1Session, AUTO_LISTENS, type DoorAction, type PlannerAnswer } from '../src/agent/v1Session';
import type { Plan } from '../src/llm/prompt';
import type { PhoneContact } from '../src/contacts/matchName';

const CONTACTS: PhoneContact[] = [
  { id: '1', name: 'Ammi', number: '0301 1110001' },
  { id: '2', name: 'Abbu', number: '0301 1110002' },
  { id: '3', name: 'Mama Ji', number: '0301 1110003' },
  { id: '4', name: 'Ali Raza', number: '0303 3330009' },
  { id: '5', name: 'Ali Khan', number: '0303 3330010' },
  { id: '6', name: 'Muhammad Umar', number: '0302 2220005' },
  { id: '7', name: 'Bilal Khan', number: '0303 3330011' },
];

function setup(plans: Record<string, Plan>, opts: { access?: boolean; answer?: 'granted' | 'denied' | 'blocked'; door?: 'ok' | 'failed' | 'notInstalled' } = {}) {
  let access = opts.access ?? true;
  const doors: DoorAction[] = [];
  const asked: string[] = [];
  const session = new V1Session({
    complete: async (text): Promise<PlannerAnswer> => {
      asked.push(text);
      const plan = plans[text] ?? { intent: 'unknown', slots: {} };
      return { plan, raw: JSON.stringify(plan), ms: 5 };
    },
    contacts: {
      hasAccess: async () => access,
      read: async () => CONTACTS,
      ask: async () => {
        const a = opts.answer ?? 'granted';
        access = a === 'granted';
        return a;
      },
    },
    door: async (a) => {
      doors.push(a);
      return opts.door ?? 'ok';
    },
    now: () => new Date(2026, 10, 27, 10, 0, 0),
  });
  return { session, doors, asked };
}

describe('v1Session: same rules as the Speak screen', () => {
  test('call: plan → contact → confirm → spoken yes opens the dialer', async () => {
    const { session, doors } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    let v = session.start();
    expect(v.micOpen).toBe(true);
    v = await session.hear('Call Bilal Khan.');
    expect(v.phase).toBe('confirm');
    expect(v.say).toBe('Call Bilal Khan? Say yes or no.');
    expect(v.micOpen).toBe(true); // Talk back: the mic opens by itself
    v = await session.hear('Yes.');
    expect(v.phase).toBe('done');
    expect(doors).toEqual([{ type: 'dial', name: 'Bilal Khan', number: '0303 3330011' }]);
  });

  test('"Kal Bilal Khan" is repaired to "Call …" before the planner sees it', async () => {
    const { session, asked } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    session.start();
    await session.hear('Kal Bilal Khan.');
    expect(asked).toEqual(['Call Bilal Khan.']);
  });

  test('only a CLEAR yes acts: "Yes, that’s right." is unclear, the question comes again', async () => {
    const { session, doors } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.hear('Yes, that’s right.');
    expect(v.phase).toBe('confirm');
    expect(doors).toEqual([]);
  });

  test('which one? → "second" → confirm', async () => {
    const { session } = setup({ 'Call Ali.': { intent: 'call_contact', slots: { contact: 'Ali' } } });
    session.start();
    let v = await session.hear('Call Ali.');
    expect(v.phase).toBe('choose');
    expect(v.options?.map((o) => o.name).sort()).toEqual(['Ali Khan', 'Ali Raza']);
    const second = v.options![1].name;
    v = await session.hear('Second.');
    expect(v.phase).toBe('confirm');
    expect(v.confirm?.question).toBe(`Call ${second}?`);
  });

  // KNOWN v1 BUG found by the S8 bench (27 Nov): "the second one" contains the word "one", and
  // pickOption() checks "first|one" before "second", so it picks the FIRST person. The confirm
  // question still names the person, so nothing goes out silently. Kept as it is for the v1
  // baseline (the bench measures the app as it is on the phone); fix planned with S9.
  // test.failing = this test is EXPECTED to fail until the bug is fixed (then Jest says so).
  test.failing('KNOWN BUG: "the second one" should pick the second person', async () => {
    const { session } = setup({ 'Call Ali.': { intent: 'call_contact', slots: { contact: 'Ali' } } });
    session.start();
    let v = await session.hear('Call Ali.');
    const second = v.options![1].name;
    v = await session.hear('The second one.');
    expect(v.confirm?.question).toBe(`Call ${second}?`);
  });

  // KNOWN v1 BUG 2 (S8 bench, 27 Nov): "Mama Ji" and "Ammi" are both in the "mother" family group of
  // matchName.ts, so at "Which one? Ammi, Mama Ji?" the answer "Ammi" still matches BOTH and is not
  // taken (only "first" / "second" work). In Urdu "Mama" is the mother's brother, so this group is
  // also wrong for "Mama Ji". Kept for the v1 baseline; fix planned with S9.
  test.failing('KNOWN BUG: at "Which one? Ammi, Mama Ji?" the answer "Ammi" should pick Ammi', async () => {
    const { session } = setup({ 'Call Ammi.': { intent: 'call_contact', slots: { contact: 'Ammi' } } });
    session.start();
    let v = await session.hear('Call Ammi.');
    expect(v.phase).toBe('choose');
    v = await session.hear('Ammi.');
    expect(v.confirm?.question).toBe('Call Ammi?');
  });

  test('which one? → a person NOT in the list is not understood (the phone test of 26 Nov)', async () => {
    const { session } = setup({ 'Send a message to Mama Ji saying I will be late.': { intent: 'send_message', slots: { contact: 'Mama Ji', message: 'I will be late' } } });
    session.start();
    let v = await session.hear('Send a message to Mama Ji saying I will be late.');
    expect(v.phase).toBe('choose'); // "Mama" is in the same family group as "Ammi"
    v = await session.hear('Muhammad Umar.');
    expect(v.phase).toBe('choose'); // asked again: v1 only accepts a name from the list
  });

  test('"forget it, call Abbu" at the confirm question is not understood by v1', async () => {
    const { session, doors } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.hear('Forget it, call Abbu.');
    expect(v.phase).toBe('confirm');
    expect(v.confirm?.question).toBe('Call Bilal Khan?');
    expect(doors).toEqual([]);
  });

  test('correction "No, say hello" changes only the message', async () => {
    const { session } = setup({ 'Send a message to Bilal Khan saying I will be late.': { intent: 'send_message', slots: { contact: 'Bilal Khan', message: 'I will be late' } } });
    session.start();
    await session.hear('Send a message to Bilal Khan saying I will be late.');
    const v = await session.hear('No, say I am on my way.');
    expect(v.phase).toBe('confirm');
    expect(v.confirm?.action).toEqual({ type: 'message', app: 'whatsapp', name: 'Bilal Khan', number: '0303 3330011', text: 'I am on my way' });
  });

  test('a missing detail is asked; the contact answer is used as the name', async () => {
    const { session } = setup({ 'Call.': { intent: 'call_contact', slots: {} } });
    session.start();
    let v = await session.hear('Call.');
    expect(v.phase).toBe('ask');
    expect(v.question).toBe('Who should I call?');
    v = await session.hear('Bilal Khan.');
    expect(v.phase).toBe('confirm');
    expect(v.confirm?.question).toBe('Call Bilal Khan?');
  });

  test('silence after a question: the question comes back, the mic stays closed, buttons wait', async () => {
    const { session } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.hear(null);
    expect(v.phase).toBe('confirm');
    expect(v.micOpen).toBe(false);
    expect(v.buttons).toEqual(['yes', 'no']);
  });

  test('the mic opens by itself at most AUTO_LISTENS times per command', async () => {
    const { session } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } });
    session.start();
    let v = await session.hear('Call Bilal Khan.');
    let opened = v.micOpen ? 1 : 0;
    while (v.micOpen) {
      v = await session.hear('hmm');
      if (v.micOpen) opened++;
    }
    expect(opened).toBe(AUTO_LISTENS);
    expect(v.phase).toBe('confirm');
  });

  test('unknown command → "Sorry, please say it again" and the mic opens for the new try', async () => {
    const { session } = setup({});
    session.start();
    const v = await session.hear('What is the weather?');
    expect(v.phase).toBe('notUnderstood');
    expect(v.micOpen).toBe(true);
    expect(v.listeningFor).toBe('again');
  });

  test('contacts not allowed: explain first; after Allow the call goes on', async () => {
    const { session } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } }, { access: false, answer: 'granted' });
    session.start();
    let v = await session.hear('Call Bilal Khan.');
    expect(v.phase).toBe('contactsNeeded');
    v = await session.tap('allowContacts');
    expect(v.phase).toBe('confirm');
  });

  test('contacts refused: nothing is done', async () => {
    const { session, doors } = setup({ 'Call Bilal Khan.': { intent: 'call_contact', slots: { contact: 'Bilal Khan' } } }, { access: false, answer: 'denied' });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.tap('allowContacts');
    expect(v.phase).toBe('contactsNeeded');
    expect(doors).toEqual([]);
  });

  test('WhatsApp missing: "I couldn’t finish" and nothing is counted as sent', async () => {
    const { session } = setup({ 'Message Bilal Khan that hi.': { intent: 'send_message', slots: { contact: 'Bilal Khan', message: 'hi' } } }, { door: 'notInstalled' });
    session.start();
    await session.hear('Message Bilal Khan that hi.');
    const v = await session.hear('Yes.');
    expect(v.phase).toBe('problem');
    expect(v.problem).toBe('whatsapp');
  });

  test('planner error → problem; "Try again" starts fresh', async () => {
    const session = new V1Session({
      complete: async () => {
        throw new Error('boom');
      },
      contacts: { hasAccess: async () => true, read: async () => CONTACTS, ask: async () => 'granted' },
      door: async () => 'ok',
      now: () => new Date(2026, 10, 27, 10, 0, 0),
    });
    session.start();
    let v = await session.hear('Call Bilal Khan.');
    expect(v.phase).toBe('problem');
    expect(v.problem).toBe('planner');
    v = await session.tap('tryAgain');
    expect(v.phase).toBe('listening');
    expect(v.micOpen).toBe(true);
  });

  test('a reminder for tomorrow evening said in the morning is refused (the Clock app would ring today)', async () => {
    const { session, doors } = setup({ 'Remind me tomorrow at 9 pm to pray.': { intent: 'set_reminder', slots: { title: 'pray', time: '21:00', date: 'tomorrow' } } });
    session.start();
    const v = await session.hear('Remind me tomorrow at 9 pm to pray.');
    expect(v.phase).toBe('problem');
    expect(v.problem).toBe('reminderDay');
    expect(doors).toEqual([]);
  });

  test('a button that is not on the screen is a bench bug, not a silent success', async () => {
    const { session } = setup({});
    session.start();
    await expect(session.tap('yes')).rejects.toThrow('not on the');
  });
});
