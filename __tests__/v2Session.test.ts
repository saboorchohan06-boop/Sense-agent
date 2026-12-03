// __tests__/v2Session.test.ts
// S9 Part 1: the v2 agent loop (src/agent/v2Session.ts). The model is replaced by a fixed script, so
// each test checks the CONVERSATION RULES. Many tests copy Abdul's phone test of 26 Nov with
// made-up names: one contact saved as just "Ali", four Qasims, "Mama. Ji" said as "Mamaji",
// "none of the three, …", "No, send a message to …".
// Run on the PC:  npx jest v2Session
import { V2Session, AUTO_LISTENS_V2, type TurnAnswer } from '../src/agent/v2Session';
import type { DoorAction, DoorResult, PlannerAnswer } from '../src/agent/v1Session';
import type { Plan } from '../src/llm/prompt';
import type { TurnAct, TurnState } from '../src/agent/turnPrompt';
import type { PhoneContact } from '../src/contacts/matchName';
import { ABOUT } from '../src/agent/aboutMe';

const CONTACTS: PhoneContact[] = [
  { id: '1', name: 'Ammi', number: '0301 1110001' },
  { id: '2', name: 'Abbu', number: '0301 1110002' },
  { id: '3', name: 'Mama. Ji', number: '0301 1110003' },
  { id: '4', name: 'Nazia Maji', number: '0301 1110004' },
  { id: '5', name: 'Ali', number: '0312 4560005' },
  { id: '6', name: 'Ali Haider', number: '0312 4560006' },
  { id: '7', name: 'Usman Ali', number: '0312 4560007' },
  { id: '8', name: 'Qasim Raza', number: '0313 7890008' },
  { id: '9', name: 'Qasim Butt', number: '0313 7890009' },
  { id: '10', name: 'Qasim Javed', number: '0313 7890010' },
  { id: '11', name: 'Qasim Nawaz', number: '0313 7890011' },
  { id: '12', name: 'Bilal Khan', number: '0303 3330012' },
  { id: '13', name: 'Hamza Iqbal', number: '0315 2220013' },
  { id: '14', name: 'Hamza Sheikh', number: '0315 2220014' },
  { id: '15', name: 'Ambulance', number: '115' },
];

type Script = {
  plans?: Record<string, Plan>; // a new command → the planner's plan
  turn?: (state: TurnState, message: string) => TurnAct | null | 'throw'; // a reply → the model's act
  door?: (a: DoorAction) => DoorResult;
};

function setup(script: Script = {}) {
  const doors: DoorAction[] = [];
  const turns: { state: TurnState; message: string }[] = [];
  const session = new V2Session({
    plan: async (text): Promise<PlannerAnswer> => {
      const plan = script.plans?.[text] ?? { intent: 'unknown', slots: {} };
      return { plan, raw: JSON.stringify(plan), ms: 5 };
    },
    turn: async (state, message): Promise<TurnAnswer> => {
      turns.push({ state, message });
      const act = script.turn ? script.turn(state, message) : { act: 'unclear' as const, slots: {} };
      if (act === 'throw') throw new Error('model failed');
      return { act, raw: JSON.stringify(act), ms: 5 };
    },
    contacts: { hasAccess: async () => true, read: async () => CONTACTS, ask: async () => 'granted' },
    door: async (a) => {
      const r = script.door ? script.door(a) : 'ok';
      if (r === 'ok') doors.push(a);
      return r;
    },
    now: () => new Date(2026, 10, 27, 10, 0, 0),
  });
  return { session, doors, turns };
}

const msgPlan = (contact: string, message: string): Plan => ({ intent: 'send_message', slots: { contact, message } });
const callPlan = (contact: string): Plan => ({ intent: 'call_contact', slots: { contact } });

describe('v2: plain answers need no model (like Alexa built-in Yes / No / Cancel)', () => {
  test('"Yes, that’s right." acts at once (S8 finding F1)', async () => {
    const { session, doors, turns } = setup({ plans: { 'Call Bilal Khan.': callPlan('Bilal Khan') } });
    session.start();
    let v = await session.hear('Call Bilal Khan.');
    expect(v.phase).toBe('confirm');
    v = await session.hear('Yes, that’s right.');
    expect(v.phase).toBe('done');
    expect(doors).toEqual([{ type: 'dial', name: 'Bilal Khan', number: '0303 3330012' }]);
    expect(turns).toEqual([]); // no model call for a plain yes
  });

  test('"Forget it, call Abbu" at the confirm question starts the new task (F2)', async () => {
    const { session, doors } = setup({ plans: { 'Call Bilal Khan.': callPlan('Bilal Khan'), 'call Abbu.': callPlan('Abbu') } });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.hear('Forget it, call Abbu.');
    expect(v.confirm?.question).toBe('Call Abbu?');
    expect(doors).toEqual([]);
  });

  test('"Wait" keeps the question and listens again (not an error)', async () => {
    const { session } = setup({ plans: { 'Call Bilal Khan.': callPlan('Bilal Khan') } });
    session.start();
    await session.hear('Call Bilal Khan.');
    const v = await session.hear('Wait.');
    expect(v.phase).toBe('confirm');
    expect(v.micOpen).toBe(true);
    expect(v.say).toBe('Okay, take your time.');
  });
});

describe('v2: any saved person, not only the 3 offered (phone test 26 Nov)', () => {
  test('"Call Ali" with "Ali", "Ali Haider", "Usman Ali" → the contact saved as just "Ali" (no loop)', async () => {
    const { session } = setup({ plans: { 'Call Ali.': callPlan('Ali') } });
    session.start();
    const v = await session.hear('Call Ali.');
    expect(v.confirm?.question).toBe('Call Ali?');
  });

  test('the speech model writes "Alice" for "Ali" → "Did you mean Ali?"', async () => {
    const { session } = setup({ plans: { 'Call Alice.': callPlan('Alice') } });
    session.start();
    const v = await session.hear('Call Alice.');
    expect(v.confirm?.question).toBe('Did you mean Ali? Call this person?');
  });

  test('four Qasims: says how many, offers 3, "None of these, Qasim Nawaz" works', async () => {
    const { session } = setup({ plans: { 'Send a message to Qasim saying I am outside.': msgPlan('Qasim', 'I am outside') } });
    session.start();
    let v = await session.hear('Send a message to Qasim saying I am outside.');
    expect(v.phase).toBe('choose');
    expect(v.options).toHaveLength(3);
    expect(v.say).toContain('I found 4 people called Qasim');
    expect(v.say).toContain('Or say the full name');
    v = await session.hear('None of these, Qasim Nawaz.');
    expect(v.confirm?.action).toEqual({ type: 'message', app: 'whatsapp', name: 'Qasim Nawaz', number: '0313 7890011', text: 'I am outside' });
  });

  test('"None of the three, …" never means "the third one"', async () => {
    const { session } = setup({ plans: { 'Call Qasim.': callPlan('Qasim') } });
    session.start();
    await session.hear('Call Qasim.');
    const v = await session.hear('None of the three, Qasim Nawaz.');
    expect(v.confirm?.question).toBe('Call Qasim Nawaz?');
  });

  test('"the second one" picks the second person (F5)', async () => {
    const { session } = setup({ plans: { 'Call Hamza.': callPlan('Hamza') } });
    session.start();
    let v = await session.hear('Call Hamza.');
    const second = v.options![1].name;
    v = await session.hear('The second one.');
    expect(v.confirm?.question).toBe(`Call ${second}?`);
  });

  test('"Mamaji" said as one word → "Mama. Ji" (not "Nazia Maji")', async () => {
    const { session } = setup({ plans: { 'Call Mamaji.': callPlan('Mamaji') } });
    session.start();
    const v = await session.hear('Call Mamaji.');
    expect(v.confirm?.question).toBe('Call Mama Ji?');
  });

  test('a person who was not offered can be named at "Which one?" (F8)', async () => {
    const { session } = setup({ plans: { 'Call Hamza.': callPlan('Hamza') } });
    session.start();
    await session.hear('Call Hamza.');
    const v = await session.hear('No, Bilal Khan.');
    expect(v.confirm?.question).toBe('Call Bilal Khan?');
  });
});

describe('v2: the user can change anything at the confirm question', () => {
  const plans = { 'Send a message to Qasim Raza saying I am outside.': msgPlan('Qasim Raza', 'I am outside') };

  test('"No, send a message to Qasim Butt" changes the PERSON, keeps the message (phone test)', async () => {
    const { session } = setup({ plans });
    session.start();
    await session.hear('Send a message to Qasim Raza saying I am outside.');
    const v = await session.hear('No, send a message to Qasim Butt.');
    expect(v.confirm?.action).toEqual({ type: 'message', app: 'whatsapp', name: 'Qasim Butt', number: '0313 7890009', text: 'I am outside' });
  });

  test('"No, change the message to I am coming" changes the MESSAGE (F6)', async () => {
    const { session } = setup({ plans });
    session.start();
    await session.hear('Send a message to Qasim Raza saying I am outside.');
    const v = await session.hear('No, change the message to I am coming.');
    expect(v.confirm?.action).toMatchObject({ name: 'Qasim Raza', text: 'I am coming' });
  });

  test('"Use SMS, not WhatsApp" changes the APP', async () => {
    const { session } = setup({ plans });
    session.start();
    await session.hear('Send a message to Qasim Raza saying I am outside.');
    const v = await session.hear('Use SMS, not WhatsApp.');
    expect(v.confirm?.action).toMatchObject({ app: 'sms', name: 'Qasim Raza', text: 'I am outside' });
  });

  test('other changes go to the model with the task; only details really said are used', async () => {
    const { session, turns } = setup({
      plans,
      turn: (state) => (state === 'confirm' ? { act: 'change', slots: { message: 'I will reach in ten minutes' } } : null),
    });
    session.start();
    await session.hear('Send a message to Qasim Raza saying I am outside.');
    const v = await session.hear('Hmm actually make that I will reach in ten minutes.');
    expect(turns[0].message).toContain('Task: send_message (contact: Qasim Raza');
    expect(v.confirm?.action).toMatchObject({ text: 'I will reach in ten minutes' });
  });

  test('a model "change" with a detail the user never said is NOT used (v1 rules read it instead)', async () => {
    const { session } = setup({ plans, turn: () => ({ act: 'change', slots: { message: 'something nobody said' } }) });
    session.start();
    await session.hear('Send a message to Qasim Raza saying I am outside.');
    const v = await session.hear('Hmm, maybe later.');
    expect(v.confirm?.action ?? null).not.toMatchObject({ text: 'something nobody said' });
  });
});

describe('v2: safety (nothing happens without a clear yes)', () => {
  test('the model says "yes" to "Yes, call Ali Haider" at "Call Ali?" → NOT accepted (another person was named)', async () => {
    const { session, doors } = setup({ plans: { 'Call Ali.': callPlan('Ali') }, turn: () => ({ act: 'yes', slots: {} }) });
    session.start();
    await session.hear('Call Ali.');
    const v = await session.hear('Yes, call Ali Haider.');
    expect(doors).toEqual([]);
    expect(v.phase).toBe('confirm');
  });

  test('the model fails in the middle → the v1 rules read that reply (safe mode, E13)', async () => {
    const { session, doors } = setup({ plans: { 'Message Bilal Khan that hi.': msgPlan('Bilal Khan', 'hi') }, turn: () => 'throw' });
    session.start();
    await session.hear('Message Bilal Khan that hi.');
    const v = await session.hear('Change the message.');
    expect(v.phase).toBe('ask');
    expect(v.question).toBe('What should the message say?');
    expect(doors).toEqual([]);
    expect(session.events.some((e) => e.kind === 'code' && e.code === 'E13')).toBe(true);
  });

  test('a sentence is never taken as a person’s name', async () => {
    const { session } = setup({
      plans: { 'Send a message.': { intent: 'send_message', slots: {} } },
      turn: () => ({ act: 'answer', slots: { contact: 'I want to use WhatsApp please open it' } }),
    });
    session.start();
    await session.hear('Send a message.');
    const v = await session.hear('I want to use WhatsApp, please open it.');
    expect(v.phase).toBe('ask');
    expect(v.question).toBe('Who should I send the message to?');
  });

  test('WhatsApp missing → asks before sending it as an SMS (E12)', async () => {
    const { session, doors } = setup({
      plans: { 'Message Bilal Khan that hi.': msgPlan('Bilal Khan', 'hi') },
      door: (a) => (a.type === 'message' && a.app === 'whatsapp' ? 'notInstalled' : 'ok'),
    });
    session.start();
    await session.hear('Message Bilal Khan that hi.');
    let v = await session.hear('Yes.');
    expect(v.phase).toBe('confirm');
    expect(v.confirm?.question).toContain('Send it as an SMS');
    expect(doors).toEqual([]);
    v = await session.hear('Yes.');
    expect(doors).toEqual([{ type: 'message', app: 'sms', name: 'Bilal Khan', number: '0303 3330012', text: 'hi' }]);
  });
});

describe('v2: recovery ladder (Google: errors; Bohus 2005)', () => {
  test('silence at a question: asked again twice with the mic open, then it waits with a mic button (F3)', async () => {
    const { session } = setup({ plans: { 'Call Bilal Khan.': callPlan('Bilal Khan') } });
    session.start();
    await session.hear('Call Bilal Khan.');
    let v = await session.hear(null);
    expect(v.micOpen).toBe(true);
    expect(v.say).toContain('Sorry, I didn’t hear you.');
    v = await session.hear(null);
    expect(v.micOpen).toBe(true);
    expect(v.say).toContain('You can say yes, no');
    v = await session.hear(null);
    expect(v.micOpen).toBe(false);
    expect(v.phase).toBe('confirm');
    expect(v.buttons).toEqual(['yes', 'no', 'answer']);
    v = await session.tap('answer');
    expect(v.micOpen).toBe(true);
    v = await session.hear('Yes.');
    expect(v.phase).toBe('done');
  });

  test('the mic opens by itself at most AUTO_LISTENS_V2 times per command', async () => {
    const { session } = setup({ plans: { 'Call Bilal Khan.': callPlan('Bilal Khan') } });
    session.start();
    let v = await session.hear('Call Bilal Khan.');
    let opened = v.micOpen ? 1 : 0;
    for (let i = 0; i < 40 && v.micOpen; i++) {
      v = await session.hear(i % 3 === 2 ? 'Wait.' : 'hmm');
      if (v.micOpen) opened++;
    }
    expect(opened).toBeLessThanOrEqual(AUTO_LISTENS_V2);
    expect(v.micOpen).toBe(false);
  });

  test('Urdu words that are not understood → "I understand English only" (E2)', async () => {
    const { session } = setup({ turn: () => ({ act: 'unclear', slots: {} }) });
    session.start();
    const v = await session.hear('Mujhe kuch samajh nahi aa raha, kya karun.');
    expect(v.say).toContain('I understand English only');
    expect(v.micOpen).toBe(true);
  });

  test('out of scope → says what SenseAgent can do (E4)', async () => {
    const { session } = setup({ turn: (state) => (state === 'command' ? { act: 'out_of_scope', slots: {} } : null) });
    session.start();
    const v = await session.hear('What is the weather today?');
    expect(v.say).toContain('I can’t do that yet');
    expect(v.say).toContain('I can call someone');
  });
});

describe('v2: keeps the conversation going ("Anything else?")', () => {
  test('the time → "Anything else?" → "No, thank you" ends politely', async () => {
    const { session } = setup({ plans: { 'What time is it?': { intent: 'get_time', slots: {} } } });
    session.start();
    let v = await session.hear('What time is it?');
    expect(v.phase).toBe('time');
    expect(v.say).toBe('It is 10:00 AM. Anything else?');
    expect(v.micOpen).toBe(true);
    v = await session.hear('No, thank you.');
    expect(v.phase).toBe('closed');
  });

  test('after an alarm: "Anything else?" and a new command works without a tap', async () => {
    const { session, doors } = setup({
      plans: { 'Set an alarm for 6 am.': { intent: 'set_alarm', slots: { time: '06:00' } }, 'Call Abbu.': callPlan('Abbu') },
    });
    session.start();
    await session.hear('Set an alarm for 6 am.');
    let v = await session.hear('Yes.');
    expect(v.phase).toBe('done');
    expect(v.say).toContain('Anything else?');
    v = await session.hear('Call Abbu.');
    expect(v.confirm?.question).toBe('Call Abbu?');
    expect(doors).toHaveLength(1);
  });

  test('silence after "Anything else?" just ends: the mic closes, nothing more is said', async () => {
    const { session } = setup({ plans: { 'What time is it?': { intent: 'get_time', slots: {} } } });
    session.start();
    await session.hear('What time is it?');
    const v = await session.hear(null);
    expect(v.phase).toBe('time');
    expect(v.micOpen).toBe(false);
    expect(v.say).toBe('');
  });

  test('after a call the phone app is in front, so the mic does NOT open', async () => {
    const { session } = setup({ plans: { 'Call Abbu.': callPlan('Abbu') } });
    session.start();
    await session.hear('Call Abbu.');
    const v = await session.hear('Yes.');
    expect(v.phase).toBe('done');
    expect(v.micOpen).toBe(false);
  });
});

describe('v2: About me (fixed answers, never made up by the model)', () => {
  test('"Who made you?" → the approved makers sentence, then it listens for more', async () => {
    const { session, turns } = setup();
    session.start();
    const v = await session.hear('Who made you?');
    expect(v.phase).toBe('answer');
    expect(v.say).toBe(`${ABOUT.makers} Anything else?`);
    expect(v.micOpen).toBe(true);
    expect(turns).toEqual([]);
  });

  test('"Hey SenseAgent, what can you do?" → the list of skills', async () => {
    const { session } = setup();
    session.start();
    const v = await session.hear('Hey SenseAgent, what can you do?');
    expect(v.say).toContain('I can call someone');
  });
});
