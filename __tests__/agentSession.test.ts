// The agent loop (Bible v1.3 + v1.4) with a scripted stand-in for the fine-tuned model.
// The script returns what v3.1 is trained to answer; the test checks what the AGENT then does:
// order of tasks, one read-back and a clear yes per task, the second reading, tools, and the ladder.
// All names are made up (no real contacts).
import { AgentSession, type AgentDeps, type ModelAnswer } from '../src/agent/agentSession';
import { parseCommands } from '../src/agent/commands';
import type { PromptState } from '../src/agent/commandPrompt';
import type { DoorAction, DoorResult } from '../src/agent/types';
import type { PhoneContact } from '../src/contacts/matchName';
import { labelBook } from '../src/contacts/labelBook';

const CONTACTS: PhoneContact[] = [
  { id: '1', name: 'Salman Khalid', number: '03001110001' },
  { id: '2', name: 'Ali', number: '03001110002' },
  { id: '3', name: 'Ali Raza', number: '03001110003' },
  { id: '4', name: 'Ali Hamza', number: '03001110004' },
  { id: '5', name: 'Ammi', number: '03001110005' },
  { id: '6', name: 'Mama Ji', number: '03001110006' },
  { id: '7', name: 'Bilal Ahmed', number: '03001110007' },
  { id: '8', name: 'Bilal Shop', number: '03001110008' },
];

type Script = (state: PromptState, heard: string) => string | { raw: string; yesProb?: number } | 'timeout';

function setup(script: Script, opts: { door?: (a: DoorAction) => DoorResult; now?: Date; labels?: AgentDeps['labels'] } = {}) {
  const doors: DoorAction[] = [];
  const reads: { state: PromptState; heard: string }[] = [];
  let now = opts.now ?? new Date(2026, 11, 3, 10, 0); // Thursday 10:00
  const deps: AgentDeps = {
    understand: async (state, heard): Promise<ModelAnswer> => {
      reads.push({ state, heard });
      const out = script(state, heard);
      if (out === 'timeout') return { commands: null, raw: '', ms: 30000, timedOut: true };
      const { raw, yesProb } = typeof out === 'string' ? { raw: out, yesProb: undefined } : out;
      return { commands: parseCommands(raw), raw, ms: 5, yesProb: raw.startsWith('yes') ? yesProb ?? 0.95 : yesProb };
    },
    contacts: { hasAccess: async () => true, read: async () => CONTACTS, ask: async () => 'granted' },
    door: async (a) => {
      doors.push(a);
      return opts.door ? opts.door(a) : 'ok';
    },
    now: () => now,
    labels: opts.labels,
  };
  const session = new AgentSession(deps);
  session.start();
  return { session, doors, reads, later: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

// A small "model": answers by what was asked + heard (like v3.1's training labels)
const v31: Script = (s, h) => {
  const t = h.toLowerCase();
  if (s.asked === 'confirm' && /^(yes|yeah|ok)/.test(t)) return 'yes';
  if (s.asked === 'confirm' && t === 'no') return 'no';
  if (s.asked === 'anything_else' && /^no/.test(t)) return 'no';
  if (t.startsWith('call mama g and set')) return 'call who="Mama G"\nalarm time="7:30" date="tomorrow"';
  if (t.startsWith('navigate to faisal')) return 'navigate place="Faisal Mosque"\ncall who="Ammi"';
  if (s.asked === 'ask time' && t.includes('morning')) return 'set time="in the morning"';
  if (t === 'call ali') return 'call who="Ali"';
  if (t === 'call bilal') return 'call who="Bilal"';
  return 'unclear';
};

describe('agent loop', () => {
  test('two tasks: the alarm first (stays in the app), then the call; each with its own yes', async () => {
    const { session, doors } = setup(v31);
    let v = await session.hear('Call Mama G and set an alarm at 7:30 tomorrow to wake me for college');
    expect(v.phase).toBe('ask'); // 7:30 morning or evening?
    expect(v.say).toContain('in the morning or in the evening');
    v = await session.hear('in the morning');
    expect(v.confirm?.question).toBe('Set an alarm tomorrow at 7:30 AM?');
    v = await session.hear('yes');
    expect(doors[0]).toEqual({ type: 'alarm', time: '07:30' });
    expect(v.say).toContain('Alarm set for tomorrow at 7:30 AM');
    expect(v.confirm?.question).toBe('Call Mama Ji?'); // the tool found "Mama Ji" for "Mama G"
    v = await session.hear('yes');
    expect(doors[1]).toMatchObject({ type: 'dial', name: 'Mama Ji' });
    expect(v.phase).toBe('done');
  });

  test('two tasks that open apps: Maps now, the call when the user comes back', async () => {
    const { session, doors, later } = setup(v31);
    let v = await session.hear('Navigate to Faisal Mosque and call Ammi');
    expect(v.confirm?.question).toBe('Get directions to Faisal Mosque?');
    v = await session.hear('yes');
    expect(doors[0]).toEqual({ type: 'maps', destination: 'Faisal Mosque' });
    expect(v.phase).toBe('done');
    expect(v.micOpen).toBe(false); // Maps is in front now
    expect(v.say).toContain('When you come back to SenseAgent, I will ask about the next one: call Ammi');
    later(3 * 60 * 1000);
    const back = await session.resume();
    expect(back?.say).toBe('Welcome back. Next: Call Ammi?');
    v = await session.hear('yes');
    expect(doors[1]).toMatchObject({ type: 'dial', name: 'Ammi' });
  });

  test('a waiting task older than 10 minutes is asked about again, not done silently', async () => {
    const { session, later } = setup(v31);
    await session.hear('Navigate to Faisal Mosque and call Ammi');
    await session.hear('yes');
    later(15 * 60 * 1000);
    const back = await session.resume();
    expect(back?.say).toBe('Earlier you also asked me to call Ammi. Call Ammi?');
  });

  test('second reading: "forget it, call Salman Khalid, not Ali" at "Call Ali?"', async () => {
    const script: Script = (s, h) => {
      if (h === 'call Ali') return 'call who="Ali"';
      if (h.startsWith('forget it')) return s.asked === 'confirm' ? 'not_supported' : 'call who="Salman Khalid"';
      if (h === 'yes') return 'yes';
      return 'unclear';
    };
    const { session, doors, reads } = setup(script);
    let v = await session.hear('call Ali');
    expect(v.confirm?.question).toBe('Call Ali?'); // the whole name "Ali" wins over "Ali Raza"
    v = await session.hear('forget it, call Salman Khalid, not Ali');
    expect(reads.map((r) => r.state.asked)).toEqual(['none', 'confirm', 'none']); // read 1 with state, read 2 without
    expect(reads[1].state.task).toBe('call who="Ali"');
    expect(v.say).toBe('Okay. Call Salman Khalid?');
    v = await session.hear('yes');
    expect(doors).toEqual([{ type: 'dial', name: 'Salman Khalid', number: '03001110001' }]);
    expect(session.events.some((e) => e.kind === 'code' && e.code === 'REREAD')).toBe(true);
  });

  test('the model itself says cancel + new task: no second reading needed', async () => {
    const script: Script = (s, h) => (h === 'call Ali' ? 'call who="Ali"' : h.startsWith('no') ? 'cancel\ncall who="Salman Khalid"' : 'yes');
    const { session, reads } = setup(script);
    await session.hear('call Ali');
    const v = await session.hear('no, call Salman Khalid');
    expect(reads).toHaveLength(2);
    expect(v.confirm?.question).toBe('Call Salman Khalid?');
  });

  test('"Which one?" never loops: 3 misses, then the mic stops and the buttons stay', async () => {
    const { session } = setup(v31);
    let v = await session.hear('call Bilal');
    expect(v.phase).toBe('choose');
    expect(v.options?.map((o) => o.name)).toEqual(['Bilal Ahmed', 'Bilal Shop']);
    v = await session.hear('hmm');
    expect(v.micOpen).toBe(true);
    v = await session.hear('hmm');
    expect(v.micOpen).toBe(true);
    v = await session.hear('hmm');
    expect(v.phase).toBe('choose');
    expect(v.micOpen).toBe(false);
    expect(v.buttons).toEqual(expect.arrayContaining(['option', 'cancel', 'answer']));
  });

  test('pick by number, and by a name from the list', async () => {
    const script: Script = (s, h) => (h === 'call Bilal' ? 'call who="Bilal"' : h === 'the second one' ? 'pick n="2"' : h === 'Bilal Ahmed' ? 'pick who="Bilal Ahmed"' : 'yes');
    let { session } = setup(script);
    await session.hear('call Bilal');
    expect((await session.hear('the second one')).confirm?.question).toBe('Call Bilal Shop?');
    ({ session } = setup(script));
    await session.hear('call Bilal');
    expect((await session.hear('Bilal Ahmed')).confirm?.question).toBe('Call Bilal Ahmed?');
  });

  test('a plain "Yes." is accepted whatever the token probability (3 Dec phone bug)', async () => {
    const script: Script = (s, h) => (h === 'call Ammi' ? 'call who="Ammi"' : { raw: 'yes', yesProb: 0 });
    const { session, doors } = setup(script);
    await session.hear('call Ammi');
    await session.hear('Yes.');
    expect(doors).toEqual([{ type: 'dial', name: 'Ammi', number: '03001110005' }]);
  });

  test('model did not understand, but a saved name was heard: SenseAgent ASKS call or message (3 Dec)', async () => {
    const { session } = setup(() => 'not_supported');
    for (const heard of ['Karl salmankhalit.', 'Karl Salman Kali.', 'Kal Salman Khalid.']) {
      session.start();
      const v = await session.hear(heard);
      expect(v.say).toBe('I heard Salman Khalid. Do you want to call Salman Khalid, or send a message?');
      expect(v.micOpen).toBe(true);
    }
  });

  test('… "call" → "Call Salman Khalid?" → yes → dial', async () => {
    const t = setup((s, h) => (h.startsWith('Karl') ? 'not_supported' : h === 'call' ? 'call' : 'yes'));
    await t.session.hear('Karl salmankhalit.');
    const v = await t.session.hear('call');
    expect(v.confirm?.question).toBe('Call Salman Khalid?');
    await t.session.hear('Yes.');
    expect(t.doors).toEqual([{ type: 'dial', name: 'Salman Khalid', number: '03001110001' }]);
  });

  test('… "send a message, I will be late" → a MESSAGE to Salman Khalid, never a call', async () => {
    const t = setup((s, h) => (h.startsWith('Massage') ? 'not_supported' : h.startsWith('send') ? 'message text="I will be late"' : 'yes'));
    await t.session.hear('Massage salmankhalit I will be late');
    const v = await t.session.hear('send a message, I will be late');
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Salman Khalid: “I will be late”?');
    await t.session.hear('Yes.');
    expect(t.doors[0]).toMatchObject({ type: 'message', name: 'Salman Khalid', text: 'I will be late' });
  });

  test('… "message" alone → asks what the message should say', async () => {
    const t = setup((s, h) => (h.startsWith('Karl') ? 'not_supported' : 'message'));
    await t.session.hear('Karl salmankhalit');
    const v = await t.session.hear('message');
    expect(v.question).toBe('What should the message say?');
  });

  test('… a plain "yes" does not say which: asked once more; the person is kept', async () => {
    const t = setup((s, h) => (h.startsWith('Karl') ? 'not_supported' : h === 'yes' ? 'yes' : 'call'));
    await t.session.hear('Karl salmankhalit');
    let v = await t.session.hear('yes');
    expect(v.say).toBe('Please say: call Salman Khalid, or send a message.');
    v = await t.session.hear('call him');
    expect(v.confirm?.question).toBe('Call Salman Khalid?');
  });

  test('the full phone conversation of 3 Dec: message → "forget it, call Mama" → "Yes." → dial', async () => {
    const script: Script = (s, h) => {
      if (h.startsWith('Message')) return 'message who="Salman Khalid" app="WhatsApp" text="I will be late ten minutes"';
      if (h.startsWith('Forget')) return s.asked === 'confirm' ? 'cancel\ncall who="mama"' : 'call who="mama"';
      return 'yes';
    };
    const { session, doors } = setup(script);
    let v = await session.hear('Message Salman Khalid on WhatsApp that I will be late ten minutes.');
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Salman Khalid: “I will be late ten minutes”?');
    v = await session.hear('Forget it, call mama.');
    expect(v.confirm?.question).toBe('Call Mama Ji?');
    v = await session.hear('Yes.');
    expect(doors).toEqual([{ type: 'dial', name: 'Mama Ji', number: '03001110006' }]);
    expect(v.phase).toBe('done');
  });

  test('"no" at a read-back asks what to change; the change gives a new read-back', async () => {
    const script: Script = (s, h) => {
      if (h.startsWith('send')) return 'message who="Bilal Ahmed" text="I am late"';
      if (h === 'no') return 'no';
      if (h.startsWith('change')) return 'set text="I am coming home"';
      return 'unclear';
    };
    const { session } = setup(script);
    let v = await session.hear('send a message to Bilal Ahmed that I am late');
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Bilal Ahmed: “I am late”?');
    v = await session.hear('no');
    expect(v.say).toContain('What should I change?');
    v = await session.hear('change it to I am coming home');
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Bilal Ahmed: “I am coming home”?');
  });

  test('"use SMS" changes the app (set app)', async () => {
    const script: Script = (s, h) => (h.startsWith('send') ? 'message who="Ammi" text="I am late"' : 'no\nset app="SMS"');
    const { session } = setup(script);
    await session.hear('send a message to Ammi that I am late');
    const v = await session.hear('no, send it by SMS');
    expect(v.confirm?.question).toBe('Send an SMS to Ammi: “I am late”?');
  });

  test('a value the user never said is not used (fact check); SenseAgent asks instead', async () => {
    const script: Script = () => 'call who="Ammi"';
    const { session } = setup(script);
    const v = await session.hear('call my sister');
    expect(v.phase).toBe('ask');
    expect(v.question).toBe('Who should I call?');
  });

  test('a missing detail is asked; the answer fills it', async () => {
    const script: Script = (s, h) => (h === 'send a message to Ammi' ? 'message who="Ammi"' : 'set text="I will be late"');
    const { session, reads } = setup(script);
    let v = await session.hear('send a message to Ammi');
    expect(v.question).toBe('What should the message say?');
    v = await session.hear('I will be late');
    expect(reads[1].state).toMatchObject({ task: 'message who="Ammi"', asked: 'ask text' });
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Ammi: “I will be late”?');
  });

  test('the same task again with the detail counts as the answer (equivalent shape)', async () => {
    const script: Script = (s, h) => (h === 'send a message to Ammi' ? 'message who="Ammi"' : 'message text="I will be late"');
    const { session } = setup(script);
    await session.hear('send a message to Ammi');
    const v = await session.hear('I will be late');
    expect(v.confirm?.question).toBe('Send a WhatsApp message to Ammi: “I will be late”?');
  });

  test('Try again and Cancel work even while the mic is about to open again', async () => {
    let { session } = setup(() => 'unclear');
    let v = await session.hear('blah');
    expect(v.micOpen).toBe(true); // asks again by itself
    v = await session.tap('tryAgain');
    expect(v.phase).toBe('listening');
    ({ session } = setup(() => 'unclear'));
    await session.hear('blah');
    v = await session.tap('cancel');
    expect(v.phase).toBe('closed');
  });

  test('bench findings (3 Dec): yes + a change, "Call." alone, none-of-these + a name, a sentence is not a name', async () => {
    // yes + set: the change wins, new read-back, nothing done yet
    let t = setup((s, h) => (h === 'call Ali' ? 'call who="Ali"' : 'yes\nset who="Ali Raza"'));
    await t.session.hear('call Ali');
    let v = await t.session.hear('yes, call Ali Raza');
    expect(t.doors).toHaveLength(0);
    expect(v.confirm?.question).toBe('Call Ali Raza?');
    // "Call." at "Call Ali?" = yes
    t = setup((s, h) => (h === 'call Ali' ? 'call who="Ali"' : 'call'));
    await t.session.hear('call Ali');
    await t.session.hear('Call.');
    expect(t.doors).toEqual([{ type: 'dial', name: 'Ali', number: '03001110002' }]);
    // "None of these, Salman Khalid" at "Which one?" (the model says cancel): the named person, not a cancel
    t = setup((s, h) => (h === 'call Bilal' ? 'call who="Bilal"' : 'cancel'));
    await t.session.hear('call Bilal');
    v = await t.session.hear('None of these, Salman Khalid');
    expect(v.confirm?.question).toBe('Call Salman Khalid?');
    // "None of the three … the third" never picks by number when another offered name is said
    t = setup((s, h) => (h === 'call Bilal' ? 'call who="Bilal"' : 'pick n="1"'));
    await t.session.hear('call Bilal');
    v = await t.session.hear('not the first one, Bilal Shop');
    expect(v.confirm?.question).toBe('Call Bilal Shop?');
    // a sentence copied as a time at "What time?" → read again as a new command
    t = setup((s, h) => (h === 'set an alarm' ? 'alarm' : s.asked === 'ask time' ? 'set time="no wait set a reminder at four to take my medicine"' : 'reminder title="take my medicine" time="4 pm"'));
    await t.session.hear('set an alarm');
    v = await t.session.hear('no wait set a reminder at 4 pm to take my medicine');
    expect(v.confirm?.question).toBe('Set an alarm today at 4:00 PM to remind you: “take my medicine”?');
    // "I heard Salman Khalid. Call or message?" → "no" → goodbye (nothing was started)
    t = setup((s, h) => (h.startsWith('Karl') ? 'not_supported' : 'no'));
    await t.session.hear('Karl salmankhalit');
    v = await t.session.hear('no');
    expect(v.phase).toBe('closed');
    expect(t.doors).toHaveLength(0);
  });

  test('a said phone number is checked and read back digit by digit (phone-number tool)', async () => {
    const t = setup((s, h) => (h.startsWith('call') ? `call who="${h.slice(5)}"` : 'yes'));
    let v = await t.session.hear('call zero three zero zero one two three four five six seven');
    expect(v.confirm?.question).toBe('Call 0 3 0 0 1 2 3 4 5 6 7?');
    await t.session.hear('yes');
    expect(t.doors[0]).toMatchObject({ type: 'dial', number: '+923001234567' });
    const u = setup((s, h) => (h.startsWith('call') ? `call who="${h.slice(5)}"` : 'yes'));
    v = await u.session.hear('call 12345');
    expect(v.question).toBe('That is not a full phone number. Please say the number again, or a name.');
    const w = setup((s, h) => (h.startsWith('call') ? `call who="${h.slice(5)}"` : 'yes'));
    v = await w.session.hear('call one two three'); // 4 Dec phone bug: offered random contacts
    expect(v.phase).toBe('ask');
    expect(v.question).toBe('That is not a full phone number. Please say the number again, or a name.');
  });

  test('labels (FE-5.9): a choice from "Which one?" is remembered; next time no list; "no" forgets it', async () => {
    const saved: Record<string, string>[] = [];
    const labels = labelBook({}, (all) => saved.push(all));
    const script: Script = (s, h) => (h === 'call Bilal' ? 'call who="Bilal"' : h === 'the second one' ? 'pick n="2"' : h === 'no' ? 'no' : 'yes');
    let t = setup(script, { labels });
    await t.session.hear('call Bilal');
    await t.session.hear('the second one');
    let v = await t.session.hear('yes');
    expect(v.say).toContain('Next time, “Bilal” will mean Bilal Shop.');
    expect(saved[saved.length - 1]).toEqual({ bilal: '8' });
    // a new conversation: no list any more
    t = setup(script, { labels });
    v = await t.session.hear('call Bilal');
    expect(v.confirm?.question).toBe('Call Bilal Shop?');
    // "no" → the label is forgotten
    v = await t.session.hear('no');
    expect(v.question).toBe('Okay, I will forget that. Who do you mean?');
    expect(labels.get('Bilal')).toBeUndefined();
  });

  test('a clear exact name is not stored as a label (nothing to learn)', async () => {
    const labels = labelBook({}, () => undefined);
    const t = setup((s, h) => (h === 'call Salman Khalid' ? 'call who="Salman Khalid"' : 'yes'), { labels });
    await t.session.hear('call Salman Khalid');
    const v = await t.session.hear('yes');
    expect(v.say).not.toContain('Next time');
    expect(labels.get('Salman Khalid')).toBeUndefined();
  });

  test('nothing waiting: coming back changes nothing', async () => {
    const { session } = setup(v31);
    expect(await session.resume()).toBeNull();
  });

  test('WhatsApp missing → SMS is offered (asked, never automatic)', async () => {
    const script: Script = (s, h) => (h.startsWith('send') ? 'message who="Ammi" text="I am late"' : 'yes');
    const { session, doors } = setup(script, { door: (a) => (a.type === 'message' && a.app === 'whatsapp' ? 'notInstalled' : 'ok') });
    await session.hear('send a message to Ammi that I am late');
    let v = await session.hear('yes');
    expect(v.confirm?.question).toContain('Send it as an SMS to Ammi instead');
    v = await session.hear('yes');
    expect(doors.map((d) => (d.type === 'message' ? d.app : d.type))).toEqual(['whatsapp', 'sms']);
    expect(v.phase).toBe('done');
  });

  test('an alarm day the Clock app cannot reach is said honestly', async () => {
    const script: Script = () => 'alarm time="7:30 am" date="the day after tomorrow"';
    const { session, doors } = setup(script);
    const v = await session.hear('set an alarm at 7:30 am the day after tomorrow');
    expect(doors).toHaveLength(0);
    expect(v.phase).toBe('problem');
    expect(v.say).toContain('next 24 hours');
  });

  test('time, help and goodbye', async () => {
    const script: Script = (s, h) => (h.startsWith('what time') ? 'time_now' : h === 'help' ? 'help' : 'no');
    const { session } = setup(script);
    let v = await session.hear('what time is it');
    expect(v.phase).toBe('time');
    expect(v.say).toBe('It is 10:00 AM. Anything else?');
    v = await session.hear('help');
    expect(v.phase).toBe('answer');
    v = await session.hear('no thanks');
    expect(v.phase).toBe('closed');
  });

  test('model problems: too slow → problem screen; nonsense → the ladder', async () => {
    let { session } = setup(() => 'timeout');
    expect((await session.hear('call Ammi')).problem).toBe('slow');
    ({ session } = setup(() => 'not a command'));
    const v = await session.hear('blah');
    expect(v.phase).toBe('notUnderstood');
    expect(v.micOpen).toBe(true);
  });

  test('silence at a question: asked again, then the mic stops after 3', async () => {
    const { session } = setup(v31);
    await session.hear('call Ali');
    let v = await session.hear('');
    expect(v.say).toContain('Sorry, I didn’t hear you. Call Ali?');
    await session.hear('');
    v = await session.hear('');
    expect(v.micOpen).toBe(false);
    expect(v.say).toContain('I will wait.');
  });
});
