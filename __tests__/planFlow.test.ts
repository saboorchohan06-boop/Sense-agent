// __tests__/planFlow.test.ts
// Proof that the clean-up check (FE-2.6) and the "what comes next" rules are right.
// Run on the PC:  npx jest planFlow
import {
  cleanPlan,
  clock,
  confirmQuestion,
  decideNext,
  fillContact,
  looksLikeNewCommand,
  messageApp,
  messageCommand,
  nameCase,
  nextRingDay,
  reminderFitsClock,
  repairCallWord,
  speakTime,
  spokenName,
} from '../src/flow/planFlow';

const at = new Date(2026, 10, 23, 18, 5); // 23 Nov 2026, 6:05 PM

describe('clean-up check after Qwen (FE-2.6)', () => {
  test('removes "date: today" that the user never said (our benchmark\'s biggest error)', () => {
    const p = cleanPlan({ intent: 'set_reminder', slots: { title: 'medicine', time: '21:00', date: 'today' } }, 'Remind me to take my medicine at nine p.m.');
    expect(p.slots).toEqual({ title: 'medicine', time: '21:00' });
  });
  test('keeps "tomorrow" when the user said it', () => {
    const p = cleanPlan({ intent: 'set_reminder', slots: { title: 'call Dr Saleem', time: '08:00', date: 'tomorrow' } }, 'Remind me tomorrow at eight to call Dr. Saleem.');
    expect(p.slots.date).toBe('tomorrow');
  });
  test('drops a time that is not a clock time, so the app asks for it', () => {
    const p = cleanPlan({ intent: 'set_alarm', slots: { time: 'morning' } }, 'Wake me up in the morning');
    expect(p.slots).toEqual({});
  });
  test('7:30 becomes 07:30; details that do not belong to the command are removed', () => {
    const p = cleanPlan({ intent: 'set_alarm', slots: { time: '7:30', contact: 'Ali' } }, 'alarm 7:30');
    expect(p.slots).toEqual({ time: '07:30' });
  });
  test('"my son" → "son"; an unknown intent word → unknown', () => {
    expect(cleanPlan({ intent: 'call_contact', slots: { contact: 'my son' } }, 'Call my son').slots.contact).toBe('son');
    expect(cleanPlan({ intent: 'dance' as never, slots: {} }, 'dance').intent).toBe('unknown');
  });
});

describe('what comes next', () => {
  test('"What is the time?" → answer at once, no Yes/No', () => {
    expect(decideNext({ intent: 'get_time', slots: {} }, at)).toEqual({ kind: 'time', sentence: 'It is 6:05 PM.' });
  });
  test('"Call." with no name → "Who should I call?"', () => {
    expect(decideNext({ intent: 'call_contact', slots: {} }, at)).toEqual({ kind: 'ask', slot: 'contact', question: 'Who should I call?' });
  });
  test('call with a name → find the contact first', () => {
    expect(decideNext({ intent: 'call_contact', slots: { contact: 'Mamad Umar' } }, at)).toEqual({ kind: 'findContact', name: 'Mamad Umar' });
  });
  test('alarm → confirm with an easy-to-check time', () => {
    const n = decideNext({ intent: 'set_alarm', slots: { time: '19:30' } }, at);
    expect(n.kind === 'confirm' ? n.question : '').toBe('Set an alarm for 7:30 PM?');
  });
  test('unknown → didn\'t understand', () => {
    expect(decideNext({ intent: 'unknown', slots: {} }, at).kind).toBe('notUnderstood');
  });
});

describe('sentences', () => {
  test('times in words people use', () => {
    expect(speakTime('00:15')).toBe('12:15 AM');
    expect(speakTime('12:00')).toBe('12:00 PM');
    expect(speakTime('21:00')).toBe('9:00 PM');
    expect(clock(at)).toBe('6:05 PM');
  });
  test('message confirmation shows who and what', () => {
    expect(confirmQuestion({ intent: 'send_message', slots: { contact: 'Ali', app: 'whatsapp', message: 'I will be ten minutes late' } }))
      .toBe('Send a WhatsApp message to Ali: “I will be ten minutes late”?');
  });
  test('answer to "Who should I call?" fills the contact', () => {
    expect(fillContact({ intent: 'call_contact', slots: {} }, 'Muhammad Umar.').slots.contact).toBe('Muhammad Umar');
  });
});

// ---------- Mistakes found in the phone test (23 Nov 2026) ----------

describe('phone test fixes (23 Nov)', () => {
  test('"Kal" / "Karl" at the start becomes "Call" before planning; real words stay', () => {
    expect(repairCallWord('Kal Makhammad umar.')).toBe('Call Makhammad umar.');
    expect(repairCallWord('Karl Shahid')).toBe('Call Shahid');
    expect(repairCallWord('Call Ali')).toBe('Call Ali');
    expect(repairCallWord('Calculator')).toBe('Calculator');
    expect(repairCallWord('Open WhatsApp.')).toBe('Open WhatsApp.');
  });
  test('a message that only repeats the command is removed, so the app asks "What should the message say?"', () => {
    const p = cleanPlan({ intent: 'send_message', slots: { contact: 'umer', message: 'send a message to Umar' } }, 'Send a message to Umar.');
    expect(p.slots).toEqual({ contact: 'umer' });
    expect(decideNext(p, at)).toEqual({ kind: 'ask', slot: 'message', question: 'What should the message say?' });
  });
  test('a real message is kept', () => {
    const p = cleanPlan({ intent: 'send_message', slots: { contact: 'umer', message: 'I will be late ten minutes' } }, 'Send a message to umer that I will be late ten minutes.');
    expect(p.slots.message).toBe('I will be late ten minutes');
  });
  test('names in small letters get capitals on the screen', () => {
    expect(nameCase('umer')).toBe('Umer');
    expect(nameCase('McDonald')).toBe('McDonald');
    expect(confirmQuestion({ intent: 'send_message', slots: { contact: 'umer', message: 'hi' } })).toBe('Send a WhatsApp message to Umer: “hi”?');
  });
  test('answering "Who should I call?" with a new command is treated as a new command', () => {
    expect(looksLikeNewCommand('Open contacts.')).toBe(true);
    expect(looksLikeNewCommand('Kal Ali')).toBe(true);
    expect(looksLikeNewCommand('Muhammad Umar.')).toBe(false);
  });
});

// ---------- Step 10c (25–26 Nov 2026): messages, reminders, directions really happen ----------

describe('Step 10c', () => {
  test('a message finds the person in the contacts first (like a call)', () => {
    expect(decideNext({ intent: 'send_message', slots: { contact: 'Ammi', message: 'I will be late' } }, at)).toEqual({
      kind: 'findContact',
      name: 'Ammi',
    });
  });
  test('no app named → WhatsApp; "sms" → the Messages app', () => {
    expect(messageApp({ intent: 'send_message', slots: { contact: 'Ali', message: 'hi' } })).toBe('whatsapp');
    expect(messageApp({ intent: 'send_message', slots: { contact: 'Ali', app: 'sms', message: 'hi' } })).toBe('sms');
    expect(confirmQuestion({ intent: 'send_message', slots: { contact: 'Ali', app: 'sms', message: 'Dinner is ready' } }, 'Ali Khan')).toBe(
      'Send an SMS to Ali Khan: “Dinner is ready”?',
    );
  });
  test('a reminder says honestly that it is an alarm', () => {
    const n = decideNext({ intent: 'set_reminder', slots: { title: 'take eye drops', time: '19:30' } }, at);
    expect(n.kind === 'confirm' ? n.question : '').toBe('Set an alarm at 7:30 PM to remind you: “take eye drops”?');
  });
  test('spoken names lose dots ("Mama. Ji" was read with a pause on 25 Nov)', () => {
    expect(spokenName('Mama. Ji')).toBe('Mama Ji');
    expect(spokenName('Ali_Office')).toBe('Ali Office');
    expect(spokenName('Muhammad Umar')).toBe('Muhammad Umar');
  });
  test('the Clock app rings at the NEXT time: later today, or tomorrow if that time has passed', () => {
    expect(nextRingDay('19:30', at)).toBe('today'); // it is 6:05 PM
    expect(nextRingDay('07:30', at)).toBe('tomorrow');
    expect(nextRingDay('18:05', at)).toBe('tomorrow'); // this very minute → tomorrow (as the Clock app does)
  });
  test('"tomorrow at 9 PM" said at 6 PM cannot be a Clock alarm (it would ring today) → not set', () => {
    expect(reminderFitsClock('21:00', 'tomorrow', at)).toBe(false);
    expect(reminderFitsClock('08:00', 'tomorrow', at)).toBe(true);
    expect(reminderFitsClock('21:00', undefined, at)).toBe(true);
  });
});

describe('Step 10d: the app follows the words the user said (phone test 26 Nov)', () => {
  test('"Send an Sms to Salman Khalid. I love him." → Qwen left out the app → SMS from the words', () => {
    const p = cleanPlan({ intent: 'send_message', slots: { contact: 'Salman Khalid', message: 'I love him' } }, 'Send an Sms to Salman Khalid. I love him.');
    expect(p.slots.app).toBe('sms');
  });
  test('WhatsApp named → WhatsApp, even if the planner said SMS', () => {
    const p = cleanPlan({ intent: 'send_message', slots: { contact: 'Ali', app: 'sms', message: 'hi' } }, 'Send a WhatsApp to Ali saying hi');
    expect(p.slots.app).toBe('whatsapp');
  });
  test('an app word INSIDE the message does not choose the app', () => {
    const p = cleanPlan(
      { intent: 'send_message', slots: { contact: 'Ali', message: 'check your WhatsApp' } },
      'Send a message to Ali saying check your WhatsApp',
    );
    expect(p.slots.app).toBe(undefined);
  });
  test('"text" alone does not choose SMS (test-set labelling rule 6)', () => {
    const p = cleanPlan({ intent: 'send_message', slots: { contact: 'Ali', message: 'hi' } }, 'Text Ali hi');
    expect(p.slots.app).toBe(undefined);
  });
  test('a message plan as a plain command (used after a spoken correction)', () => {
    expect(messageCommand({ intent: 'send_message', slots: { contact: 'Mama G', app: 'sms', message: 'x' } })).toBe('Send a message to Mama G by SMS');
    expect(messageCommand({ intent: 'send_message', slots: { contact: 'Ali' } })).toBe('Send a message to Ali');
  });
});

describe('Step 10e: a misheard app name (phone test 26 Nov, release build)', () => {
  test('"Open votsap." → app = whatsapp → "Open WhatsApp?"', () => {
    const p = cleanPlan({ intent: 'open_app', slots: { app: 'votsap' } }, 'Open votsap.');
    expect(p.slots.app).toBe('whatsapp');
    const n = decideNext(p, at);
    expect(n.kind === 'confirm' ? n.question : '').toBe('Open WhatsApp?');
  });
  test('an app not on our list keeps its heard name (the app then says it could not open it)', () => {
    expect(cleanPlan({ intent: 'open_app', slots: { app: 'Ulife' } }, 'Open Ulife').slots.app).toBe('ulife');
  });
});

