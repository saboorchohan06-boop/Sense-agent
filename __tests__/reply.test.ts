// __tests__/reply.test.ts
// Proof that answering by voice is understood safely (Step 10b, "talk back").
// Run on the PC:  npx jest reply
import { applyCorrection, classifyReply, pickOption } from '../src/flow/reply';
import type { PhoneContact } from '../src/contacts/matchName';

describe('yes / no / correction after "…? Say yes or no."', () => {
  test('clear yes in English and Urdu', () => {
    for (const s of ['Yes.', 'Yeah', 'Okay', 'Yes please', 'Haan', 'Ji', 'Theek hai', 'Send it', 'Call him', 'Go ahead', 'Haan ji']) {
      expect(classifyReply(s)).toEqual({ kind: 'yes' });
    }
  });
  test('clear no', () => {
    for (const s of ['No.', 'No no', 'Nahi', 'Cancel', 'No thanks', 'Nope']) {
      expect(classifyReply(s)).toEqual({ kind: 'no' });
    }
  });
  test('one-step corrections keep the new words (Google: "No, 7 AM")', () => {
    expect(classifyReply('No, say hello.')).toEqual({ kind: 'correction', text: 'say hello' });
    expect(classifyReply('No no, 7 AM')).toEqual({ kind: 'correction', text: '7 AM' });
    expect(classifyReply('Nahi, Umar Hayat')).toEqual({ kind: 'correction', text: 'Umar Hayat' });
  });
  test('a whole new command is a correction (it will be confirmed again)', () => {
    expect(classifyReply('Call Ali instead')).toEqual({ kind: 'correction', text: 'Call Ali instead' });
  });
  test('SAFETY: noise or mixed answers are never a yes', () => {
    for (const s of ['', 'Ha ha', 'Yes no', 'The weather is nice today', 'Yes but wait', 'Hmm']) {
      expect(classifyReply(s).kind === 'yes').toBe(false);
    }
  });
});

describe('"Which one?" answered by voice', () => {
  const options: PhoneContact[] = [
    { id: '1', name: 'Omar', number: '1' },
    { id: '2', name: 'Umar Hayat', number: '2' },
    { id: '3', name: 'Hafiz Omar', number: '3' },
  ];
  test('first / second / third (also in Urdu)', () => {
    expect(pickOption('The first one', options)).toBe(0);
    expect(pickOption('Second', options)).toBe(1);
    expect(pickOption('teesra', options)).toBe(2);
  });
  test('by name, cancel, unclear', () => {
    expect(pickOption('Umar Hayat', options)).toBe(1);
    expect(pickOption('No, cancel', options)).toBe('cancel');
    expect(pickOption('banana', options)).toBe(null);
  });
});

describe('applying a correction to the plan', () => {
  test('message: "say hello" replaces the message, "to Ali" replaces the person', () => {
    const plan = { intent: 'send_message' as const, slots: { contact: 'Mama', message: 'hi' } };
    expect(applyCorrection(plan, 'say hello')).toEqual({ kind: 'plan', plan: { intent: 'send_message', slots: { contact: 'Mama', message: 'hello' } } });
    expect(applyCorrection(plan, 'to Ali')).toEqual({ kind: 'plan', plan: { intent: 'send_message', slots: { contact: 'Ali', message: 'hi' } } });
    expect(applyCorrection(plan, 'I will be late')).toEqual({ kind: 'plan', plan: { intent: 'send_message', slots: { contact: 'Mama', message: 'I will be late' } } });
  });
  test('call: a new name (also "Ali ko")', () => {
    expect(applyCorrection({ intent: 'call_contact', slots: { contact: 'Omar' } }, 'Ali ko')).toEqual({
      kind: 'plan',
      plan: { intent: 'call_contact', slots: { contact: 'Ali' } },
    });
  });
  test('alarm: the new time goes back to Qwen as a full command', () => {
    expect(applyCorrection({ intent: 'set_alarm', slots: { time: '06:00' } }, '7 AM')).toEqual({ kind: 'replan', text: 'Set an alarm for 7 AM' });
  });
  test('reminder: a new time keeps the title; a new title keeps the time', () => {
    const plan = { intent: 'set_reminder' as const, slots: { title: 'take medicine', time: '21:00' } };
    expect(applyCorrection(plan, 'at 8 pm')).toEqual({ kind: 'replan', text: 'Remind me to take medicine at 8 pm' });
    expect(applyCorrection(plan, 'take eye drops')).toEqual({ kind: 'replan', text: 'Remind me to take eye drops at 9:00 PM' });
  });
  test('a whole new command is planned again', () => {
    expect(applyCorrection({ intent: 'call_contact', slots: { contact: 'Omar' } }, 'Open WhatsApp')).toEqual({
      kind: 'replan',
      text: 'Open WhatsApp',
    });
  });
});

describe('Step 10c: changing the messaging app by voice', () => {
  const plan = { intent: 'send_message' as const, slots: { contact: 'Mama', message: 'I will be late' } };
  test('"No, SMS" / "SMS" alone are corrections, never a yes', () => {
    expect(classifyReply('No, SMS.')).toEqual({ kind: 'correction', text: 'SMS' });
    expect(classifyReply('SMS')).toEqual({ kind: 'correction', text: 'SMS' });
  });
  test('only the app changes; person and message stay', () => {
    expect(applyCorrection(plan, 'SMS')).toEqual({ kind: 'plan', plan: { intent: 'send_message', slots: { ...plan.slots, app: 'sms' } } });
    expect(applyCorrection(plan, 'on WhatsApp')).toEqual({ kind: 'plan', plan: { intent: 'send_message', slots: { ...plan.slots, app: 'whatsapp' } } });
    // starts with "send", but it is NOT a new command
    expect(applyCorrection(plan, 'send it as a text message')).toEqual({
      kind: 'plan',
      plan: { intent: 'send_message', slots: { ...plan.slots, app: 'sms' } },
    });
  });
  test('an app name at a call question just asks the same question again', () => {
    const call = { intent: 'call_contact' as const, slots: { contact: 'Omar' } };
    expect(applyCorrection(call, 'WhatsApp')).toEqual({ kind: 'plan', plan: call });
  });
});
