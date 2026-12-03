// __tests__/quick.test.ts — S9: the sure rules of the v2 agent (src/agent/quick.ts) and About me
import { choosePick, dropLead, isCancel, isRepeat, isWait, looksNonEnglish, nameLike, quickChange, quickNo, quickYes, tidyPlan, yesGuard } from '../src/agent/quick';
import { aboutTopic } from '../src/agent/aboutMe';
import type { PhoneContact } from '../src/contacts/matchName';

const book: PhoneContact[] = [
  { id: '1', name: 'Qasim Raza', number: '1' },
  { id: '2', name: 'Qasim Butt', number: '2' },
  { id: '3', name: 'Qasim Javed', number: '3' },
  { id: '4', name: 'Qasim Nawaz', number: '4' },
  { id: '5', name: 'Bilal Khan', number: '5' },
];
const msg = { intent: 'send_message' as const, slots: { contact: 'Qasim Raza', message: 'I am outside' } };
const call = { intent: 'call_contact' as const, slots: { contact: 'Qasim Raza' } };

describe('yes / no / cancel / wait / repeat', () => {
  test('natural yes', () => {
    for (const y of ['Yes.', 'Yes, that’s right.', 'Okay, send it.', 'Sure, go ahead.', 'Haan ji, do it.', 'Yes please.', 'That’s correct.']) expect(quickYes(y)).toBe(true);
    for (const n of ['Yes but use SMS.', 'No.', 'Not now.', 'Yes, call Ali Khan.', 'Maybe later.', 'Wait.']) expect(quickYes(n)).toBe(false);
  });
  test('plain no', () => {
    expect(quickNo('No.')).toBe(true);
    expect(quickNo('No, thank you.')).toBe(true);
    expect(quickNo('No, send it to Bilal.')).toBe(false);
  });
  test('cancel, wait, repeat', () => {
    expect(isCancel('Never mind.')).toBe(true);
    expect(isCancel('Forget it.')).toBe(true);
    expect(isCancel('None of them.')).toBe(true);
    expect(isWait('Wait.')).toBe(true);
    expect(isWait('Hold on a bit.')).toBe(true);
    expect(isWait('One minute please.')).toBe(true);
    expect(isWait('Wait, call Abbu.')).toBe(false);
    expect(isRepeat('Say that again?')).toBe(true);
    expect(isRepeat('Pardon?')).toBe(true);
  });
  test('the model’s yes needs a yes-word and nothing new', () => {
    expect(yesGuard('Yes, call Qasim Raza.', 'Call Qasim Raza? Say yes or no.')).toBe(true);
    expect(yesGuard('Yes, call Qasim Butt.', 'Call Qasim Raza? Say yes or no.')).toBe(false);
    expect(yesGuard('Call him.', 'Call Qasim Raza? Say yes or no.')).toBe(true);
    expect(yesGuard('No.', 'Call Qasim Raza? Say yes or no.')).toBe(false);
  });
});

describe('switching task and changing details', () => {
  test('"forget it, …" / "no wait, call …" start a new task; "no wait, 7 am" does not', () => {
    expect(dropLead('Forget it, call Abbu.')).toEqual({ rest: 'call Abbu.' });
    expect(dropLead('Never mind.')).toEqual({ rest: '' });
    expect(dropLead('No wait, could you call Abbu?')).toEqual({ rest: 'could you call Abbu?' });
    expect(dropLead('No wait, 7 am.')).toBeNull();
  });
  test('person, message and app changes for a message', () => {
    expect(quickChange(msg, 'No, send a message to Qasim Butt.', book)).toEqual({ contact: 'Qasim Butt' });
    expect(quickChange(msg, 'No, send it to Bilal Khan.', book)).toEqual({ contact: 'Bilal Khan' });
    expect(quickChange(msg, 'Not to him, to Qasim Javed.', book)).toEqual({ contact: 'Qasim Javed' });
    expect(quickChange(msg, 'No, change the message to I am coming.', book)).toEqual({ message: 'I am coming' });
    expect(quickChange(msg, 'No, say I will be late.', book)).toEqual({ message: 'I will be late' });
    expect(quickChange(msg, 'The message should be see you soon.', book)).toEqual({ message: 'see you soon' });
    expect(quickChange(msg, 'SMS, not WhatsApp.', book)).toEqual({ app: 'sms' });
    expect(quickChange(msg, 'Use a normal text message.', book)).toEqual({ app: 'sms' });
    expect(quickChange(msg, 'No, Qasim Nawaz.', book)).toEqual({ contact: 'Qasim Nawaz' });
    expect(quickChange(msg, 'No wait, call Abbu.', book)).toBeNull(); // a new task, not a change
  });
  test('person changes for a call', () => {
    expect(quickChange(call, 'No, call Bilal Khan instead.', book)).toEqual({ contact: 'Bilal Khan' });
    expect(quickChange(call, 'Wrong person, I want Qasim Butt.', book)).toEqual({ contact: 'Qasim Butt' });
    expect(quickChange(call, 'No, Qasim Nawaz.', book)).toEqual({ contact: 'Qasim Nawaz' });
  });
});

describe('"Which one?" answers', () => {
  const offered = book.slice(0, 3);
  test('positions, names, people not offered, and "none of these"', () => {
    expect(choosePick('The second one.', offered, book)).toEqual({ kind: 'index', index: 1 });
    expect(choosePick('Qasim Javed please.', offered, book)).toEqual({ kind: 'index', index: 2 });
    expect(choosePick('None of the three, Qasim Nawaz.', offered, book)).toMatchObject({ kind: 'person', name: 'Qasim Nawaz' });
    expect(choosePick('None of them.', offered, book)).toEqual({ kind: 'cancel' });
    expect(choosePick('I mean Bilal Khan.', offered, book)).toMatchObject({ kind: 'person' });
  });
  test('a sentence is not a name', () => {
    expect(nameLike('Qasim Nawaz')).toBe(true);
    expect(nameLike('my son')).toBe(true);
    expect(nameLike('I want to use WhatsApp please open it')).toBe(false);
  });
});

describe('words and clean-up', () => {
  test('Roman Urdu or other scripts are spotted (E2); English with Urdu names is not', () => {
    expect(looksNonEnglish('Ammi ko call karo.')).toBe(true);
    expect(looksNonEnglish('Позвони маме')).toBe(true);
    expect(looksNonEnglish('Call Ammi please.')).toBe(false);
  });
  test('"Tell them I will call you later" → the message is "I will call you later"; contact "you" is not a name', () => {
    expect(tidyPlan({ intent: 'send_message', slots: { contact: 'Hina', message: 'Tell them I will call you later' } }).slots.message).toBe('I will call you later');
    expect(tidyPlan({ intent: 'call_contact', slots: { contact: 'you' } }).slots.contact).toBeUndefined();
  });
});

describe('About me questions (and commands that are NOT about me)', () => {
  test.each([
    ['Who made you?', 'makers'],
    ['Hey SenseAgent, who are you?', 'who'],
    ['What is your name?', 'who'],
    ['What can you do?', 'canDo'],
    ['Why can’t you tell the weather?', 'why'],
    ['What can’t you do?', 'cannotDo'],
    ['Is my data safe?', 'privacy'],
    ['Do you need the internet?', 'internet'],
    ['Are you a robot?', 'human'],
    ['Are you Siri?', 'otherAssistant'],
    ['Do you understand Urdu?', 'language'],
    ['Help.', 'help'],
    ['Can you please tell me what is your purpose?', 'purpose'],
  ])('%s → %s', (text, topic) => {
    expect(aboutTopic(text)).toBe(topic);
  });
  test.each(['Help me call Ali.', 'Call Abbu.', 'What time is it?', 'Send a message to Ammi saying who made you.'])('%s is a command, not a question about me', (text) => {
    expect(aboutTopic(text)).toBeNull();
  });
});
