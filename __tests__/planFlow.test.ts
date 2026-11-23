// __tests__/planFlow.test.ts
// Proof that the clean-up check (FE-2.6) and the "what comes next" rules are right.
// Run on the PC:  npx jest planFlow
import { cleanPlan, clock, confirmQuestion, decideNext, fillContact, speakTime } from '../src/flow/planFlow';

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
