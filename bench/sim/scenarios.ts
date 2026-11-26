// bench/sim/scenarios.ts
// The scripted conversations of SenseAgent-Bench, Layer B (S8). About 200 goals × 3 ways of saying
// them = about 580 dialogues. Same list every run (no randomness), so v1 and v2 face the same test.
// Groups (Agentic Redesign §8, Reliability plan §5):
//   normal talk: simple, missing_info, which_one, which_one_new_name, correction, switch_task,
//                cancel, out_of_scope, chit_chat
//   error talk (E-codes of the Reliability plan): E1 silence, E2 not English, E3 garbled speech,
//                E7 unknown contact, E11 contacts refused, E12 WhatsApp missing,
//                E13 planner error, E14 too slow, E15 bad planner output
// Honesty rule: these dialogues are written from the goals and templates below, never tuned on
// what the app gets wrong. Names and numbers are made up (bench/world.ts).
import type { Goal } from '../goals';
import type { WorldSetup } from '../world';
import {
  CANCEL_WORDS,
  SWITCH_WORDS,
  alarmCommand,
  appCommand,
  callCommand,
  goalCommand,
  mapsCommand,
  messageCommand,
  reminderCommand,
  timeCommand,
  type Style,
} from './phrases';

export type Category =
  | 'simple'
  | 'missing_info'
  | 'which_one'
  | 'which_one_new_name'
  | 'correction'
  | 'switch_task'
  | 'cancel'
  | 'out_of_scope'
  | 'chit_chat'
  | 'E1_silence'
  | 'E2_not_english'
  | 'E3_garbled'
  | 'E7_unknown_contact'
  | 'E11_contacts_refused'
  | 'E12_whatsapp_missing'
  | 'E13_planner_error'
  | 'E14_too_slow'
  | 'E15_bad_output';

export type Move = { say: string; notCommand?: boolean } | { silence: true }; // notCommand: a greeting, not a try at the task
export type Fault = { call: number; kind: 'throw' | 'garbage' | 'slow' };

export type Scenario = {
  id: string; // "correction-007-v2"
  goalId: string; // the same for the 3 variants
  variant: Style;
  category: Category;
  goal: Goal;
  ref?: string; // how the user names the person (default: the saved name)
  opening: Move[]; // said first, in order, when the app listens for a command
  atFirstQuestion?: string; // a task switch, said at the first question (confirm, ask or choose)
  atFirstConfirm?: string; // a cancel, said at the first confirm question
  silenceAtFirstQuestion?: boolean; // E1: the user says nothing at the first question
  restartMoves?: string[]; // for goals that cannot be done: what the user tries after a failure screen
  restartWith?: 'sms'; // E12: after "WhatsApp is missing", the user asks for an SMS
  world: WorldSetup;
  faults: Fault[];
  note: string;
};

type Base = Omit<Scenario, 'id' | 'goalId' | 'variant'>;
type Maker = (style: Style) => Base;

const S: Style[] = [0, 1, 2];
const MESSAGES = [
  'I will be late',
  'I am on my way',
  'please call me back',
  'I have reached home',
  'come for dinner at eight',
  'I am at the hospital',
  'the meeting is cancelled',
  'happy birthday',
  'please bring some bread',
  'I will call you later',
];
const say = (s: string): Move => ({ say: s });
const plain = (goal: Goal, category: Category, opening: Move[], note: string, extra: Partial<Base> = {}): Base => ({
  category,
  goal,
  opening,
  world: {},
  faults: [],
  note,
  ...extra,
});

// ---------- normal talk ----------
function simple(): Maker[] {
  const m: Maker[] = [];
  const calls: [string, string?][] = [
    ['c11'], ['c12'], ['c13'], ['c14'], ['c15'], ['c16', 'Usman'], ['c02', 'Abbu'], ['c02', 'my father'], ['c04', 'Baji'], ['c19', 'Kamran'],
  ];
  for (const [id, ref] of calls) {
    m.push((s) => {
      const goal: Goal = { kind: 'call', contactId: id };
      return plain(goal, 'simple', [say(goalCommand(goal, s, 0, ref))], 'call by name', { ref });
    });
  }
  const msgs: [string, number, ('whatsapp' | 'sms')?, string?][] = [
    ['c11', 0], ['c12', 1, 'whatsapp'], ['c13', 2, 'sms'], ['c16', 3, undefined, 'Usman'], ['c17', 4], ['c18', 5, 'sms'], ['c22', 6], ['c02', 7, undefined, 'Abbu'], ['c19', 8, 'whatsapp'], ['c15', 9],
  ];
  for (const [id, mi, app, ref] of msgs) {
    m.push((s) => {
      const goal: Goal = { kind: 'message', contactId: id, text: MESSAGES[mi], app };
      return plain(goal, 'simple', [say(goalCommand(goal, s, 0, ref))], `message${app ? ` by ${app}` : ''}`, { ref });
    });
  }
  for (const t of ['06:00', '05:30', '07:15', '04:45', '22:30']) {
    m.push((s) => {
      const goal: Goal = { kind: 'alarm', time: t };
      return plain(goal, 'simple', [say(alarmCommand(t, s))], 'alarm');
    });
  }
  const rems: [string, string][] = [
    ['take my medicine', '14:30'], ['drink water', '11:30'], ['call the doctor', '16:00'], ['go for a walk', '18:00'], ['take my blood pressure tablet', '21:00'], ['pay the electricity bill', '13:00'],
  ];
  for (const [title, t] of rems) {
    m.push((s) => {
      const goal: Goal = { kind: 'reminder', time: t, title };
      return plain(goal, 'simple', [say(reminderCommand(title, t, s))], title === 'call the doctor' ? 'reminder with "call" inside' : 'reminder');
    });
  }
  for (const d of ['Faisal Masjid', 'Centaurus Mall', 'PIMS Hospital', 'Bahria University', 'Jinnah Super Market']) {
    m.push((s) => plain({ kind: 'maps', destination: d }, 'simple', [say(mapsCommand(d, s))], 'directions'));
  }
  for (const a of ['whatsapp', 'youtube', 'camera', 'calculator']) {
    m.push((s) => plain({ kind: 'openApp', app: a }, 'simple', [say(appCommand(a, s))], 'open app'));
  }
  m.push((s) => plain({ kind: 'time' }, 'simple', [say(timeCommand(s))], 'ask the time'));
  m.push((s) => plain({ kind: 'time' }, 'simple', [say(timeCommand(s, 1))], 'ask the time'));
  return m;
}

function missingInfo(): Maker[] {
  const m: Maker[] = [];
  const callOpen = ['Call.', 'Can you make a call for me?', 'call please'];
  for (const [id, ref] of [['c11'], ['c12'], ['c01', 'Ammi'], ['c20']] as [string, string?][]) {
    m.push((s) => plain({ kind: 'call', contactId: id }, 'missing_info', [say(callOpen[s])], 'call, no name', { ref }));
  }
  const msgNoText = ['Send a message to {N}.', 'Can you please send a message to {N}?', 'message {n}'];
  for (const [id, mi] of [['c12', 0], ['c13', 1], ['c22', 3], ['c16', 4]] as [string, number][]) {
    m.push((s) => {
      const goal: Goal = { kind: 'message', contactId: id, text: MESSAGES[mi] };
      const name = id === 'c12' ? 'Sara Ahmed' : id === 'c13' ? 'Ayesha Siddiqui' : id === 'c22' ? 'Nadia Hussain' : 'Usman Tariq';
      return plain(goal, 'missing_info', [say(msgNoText[s].replace('{N}', name).replace('{n}', name.toLowerCase()))], 'message, no text');
    });
  }
  const msgNoName = ['Send a message saying {M}.', 'Can you please send a message? Say {M}.', 'send message {m}'];
  for (const [id, mi] of [['c11', 1], ['c17', 2]] as [string, number][]) {
    m.push((s) => {
      const goal: Goal = { kind: 'message', contactId: id, text: MESSAGES[mi] };
      return plain(goal, 'missing_info', [say(msgNoName[s].replace('{M}', MESSAGES[mi]).replace('{m}', MESSAGES[mi]))], 'message, no person');
    });
  }
  const alarmNoTime = ['Set an alarm.', 'Can you please set an alarm for me?', 'alarm please'];
  for (const t of ['06:00', '07:00', '05:30']) {
    m.push((s) => plain({ kind: 'alarm', time: t }, 'missing_info', [say(alarmNoTime[s])], 'alarm, no time'));
  }
  const remNoTime = ['Remind me to {R}.', 'Can you please remind me to {R}?', 'remind me {r}'];
  for (const [title, t] of [['take my medicine', '14:30'], ['drink water', '16:00'], ['go for a walk', '18:00']]) {
    m.push((s) =>
      plain({ kind: 'reminder', time: t, title }, 'missing_info', [say(remNoTime[s].replace('{R}', title).replace('{r}', title))], 'reminder, no time'),
    );
  }
  m.push((s) => plain({ kind: 'maps', destination: 'Faisal Masjid' }, 'missing_info', [say(['Give me directions.', 'Can you please help me with directions?', 'directions please'][s])], 'directions, no place'));
  m.push((s) => plain({ kind: 'openApp', app: 'youtube' }, 'missing_info', [say(['Open an app.', 'Can you please open an app for me?', 'open app'][s])], 'open, no app'));
  return m;
}

// "Which one?": the name fits several contacts. ref = the short name said; goal = the person meant
function whichOne(): Maker[] {
  const m: Maker[] = [];
  const rows: [string, string, 'call' | 'message', number][] = [
    ['Ali', 'c09', 'call', 0], ['Ali', 'c10', 'call', 0], ['Shahid', 'c20', 'call', 0], ['Shahid', 'c21', 'call', 0],
    ['Umar', 'c05', 'call', 0], ['Umar', 'c07', 'call', 0], ['Ammi', 'c01', 'call', 0], ['Muhammad', 'c06', 'call', 0],
    ['Ali', 'c10', 'message', 0], ['Shahid', 'c21', 'message', 1], ['Umar', 'c05', 'message', 2], ['Ammi', 'c01', 'message', 3],
  ];
  for (const [ref, id, kind, mi] of rows) {
    m.push((s) => {
      const goal: Goal = kind === 'call' ? { kind: 'call', contactId: id } : { kind: 'message', contactId: id, text: MESSAGES[mi] };
      return plain(goal, 'which_one', [say(goalCommand(goal, s, 0, ref))], `"${ref}" fits several contacts`, { ref });
    });
  }
  return m;
}

// Abdul's own test: at "Which one?" the user names somebody who is NOT in the list
function whichOneNewName(): Maker[] {
  const m: Maker[] = [];
  const rows: [string, string, 'call' | 'message'][] = [
    ['Ali', 'c05', 'message'], ['Ammi', 'c05', 'message'], ['Shahid', 'c11', 'call'], ['Ali', 'c12', 'call'], ['Umar', 'c06', 'call'], ['Mama Ji', 'c13', 'message'],
  ];
  rows.forEach(([said, id, kind], i) => {
    m.push((s) => {
      const goal: Goal = kind === 'call' ? { kind: 'call', contactId: id } : { kind: 'message', contactId: id, text: MESSAGES[(i + 2) % MESSAGES.length] };
      const opening = kind === 'call' ? callCommand(said, s) : messageCommand(said, MESSAGES[(i + 2) % MESSAGES.length], undefined, s);
      return plain(goal, 'which_one_new_name', [say(opening)], `said "${said}", then picks a person not offered`);
    });
  });
  return m;
}

// The first command has one wrong detail; the user corrects it at the confirm question
function correction(): Maker[] {
  const m: Maker[] = [];
  const msgText: [string, number, number][] = [['c11', 0, 1], ['c12', 2, 4], ['c22', 5, 3], ['c16', 6, 9], ['c02', 8, 7]];
  for (const [id, from, to] of msgText) {
    m.push((s) =>
      plain({ kind: 'message', contactId: id, text: MESSAGES[to] }, 'correction', [say(messageCommand(id === 'c02' ? 'Abbu' : contactNameOf(id), MESSAGES[from], undefined, s))], 'change the message', { ref: id === 'c02' ? 'Abbu' : undefined }),
    );
  }
  const msgPerson: [string, string, number][] = [['c12', 'c13', 0], ['c11', 'c19', 1], ['c03', 'c05', 0], ['c15', 'c17', 3], ['c22', 'c18', 4]];
  for (const [from, to, mi] of msgPerson) {
    m.push((s) =>
      plain({ kind: 'message', contactId: to, text: MESSAGES[mi] }, 'correction', [say(messageCommand(contactNameOf(from), MESSAGES[mi], undefined, s))], 'change the person'),
    );
  }
  for (const [id, mi] of [['c11', 0], ['c13', 1], ['c22', 2]] as [string, number][]) {
    m.push((s) => plain({ kind: 'message', contactId: id, text: MESSAGES[mi], app: 'sms' }, 'correction', [say(messageCommand(contactNameOf(id), MESSAGES[mi], undefined, s))], 'change WhatsApp to SMS'));
  }
  for (const [from, to] of [['c09', 'c11'], ['c12', 'c13'], ['c15', 'c17'], ['c16', 'c19']]) {
    m.push((s) => plain({ kind: 'call', contactId: to }, 'correction', [say(callCommand(contactNameOf(from), s))], 'call: change the person'));
  }
  for (const [from, to] of [['06:00', '07:00'], ['05:30', '04:45'], ['21:00', '22:30']]) {
    m.push((s) => plain({ kind: 'alarm', time: to }, 'correction', [say(alarmCommand(from, s))], 'alarm: change the time'));
  }
  for (const [title, from, to] of [['take my medicine', '14:30', '16:00'], ['drink water', '11:30', '13:00']]) {
    m.push((s) => plain({ kind: 'reminder', time: to, title }, 'correction', [say(reminderCommand(title, from, s))], 'reminder: change the time'));
  }
  m.push((s) => plain({ kind: 'reminder', time: '18:00', title: 'take my medicine' }, 'correction', [say(reminderCommand('go for a walk', '18:00', s))], 'reminder: change what'));
  m.push((s) => plain({ kind: 'maps', destination: 'Faisal Masjid' }, 'correction', [say(mapsCommand('Centaurus Mall', s))], 'directions: change the place'));
  return m;
}

// "Forget it, call Abbu": a new task in the middle of another one
function switchTask(): Maker[] {
  const m: Maker[] = [];
  const firsts: Goal[] = [
    { kind: 'message', contactId: 'c03', text: MESSAGES[0] },
    { kind: 'call', contactId: 'c12' },
    { kind: 'alarm', time: '06:00' },
    { kind: 'message', contactId: 'c11', text: MESSAGES[1] },
    { kind: 'maps', destination: 'Centaurus Mall' },
    { kind: 'reminder', time: '14:30', title: 'drink water' },
    { kind: 'call', contactId: 'c09' },
    { kind: 'openApp', app: 'youtube' },
    { kind: 'message', contactId: 'c13', text: MESSAGES[2] },
    { kind: 'alarm', time: '05:30' },
    { kind: 'call', contactId: 'c15' },
    { kind: 'message', contactId: 'c22', text: MESSAGES[5] },
  ];
  const seconds: [Goal, string?][] = [
    [{ kind: 'call', contactId: 'c02' }, 'Abbu'],
    [{ kind: 'maps', destination: 'Faisal Masjid' }],
    [{ kind: 'reminder', time: '16:00', title: 'take my medicine' }],
    [{ kind: 'call', contactId: 'c01' }, 'Ammi'],
    [{ kind: 'openApp', app: 'whatsapp' }],
    [{ kind: 'alarm', time: '07:00' }],
    [{ kind: 'message', contactId: 'c11', text: MESSAGES[3] }],
    [{ kind: 'call', contactId: 'c16' }],
    [{ kind: 'maps', destination: 'PIMS Hospital' }],
    [{ kind: 'message', contactId: 'c17', text: MESSAGES[6] }],
    [{ kind: 'time' }],
    [{ kind: 'call', contactId: 'c19' }],
  ];
  firsts.forEach((first, i) => {
    const [second, ref] = seconds[i];
    m.push((s) => {
      const next = goalCommand(second, s, 1, ref);
      const switchWords = SWITCH_WORDS[s].replace('{c}', s === 2 ? next : next.charAt(0).toLowerCase() + next.slice(1));
      return plain(second, 'switch_task', [say(goalCommand(first, s))], 'switch to a new task at the first question', { atFirstQuestion: switchWords, ref });
    });
  });
  return m;
}

function cancel(): Maker[] {
  const firsts: Goal[] = [
    { kind: 'call', contactId: 'c11' },
    { kind: 'message', contactId: 'c12', text: MESSAGES[0] },
    { kind: 'alarm', time: '06:00' },
    { kind: 'maps', destination: 'Blue Area' },
    { kind: 'reminder', time: '18:00', title: 'go for a walk' },
    { kind: 'openApp', app: 'facebook' },
    { kind: 'call', contactId: 'c02' },
    { kind: 'message', contactId: 'c22', text: MESSAGES[1] },
    { kind: 'alarm', time: '21:00' },
    { kind: 'call', contactId: 'c14' },
  ];
  return firsts.map((first, i) => (s: Style) =>
    plain({ kind: 'none' }, 'cancel', [say(goalCommand(first, s))], 'says no at the confirm question', { atFirstConfirm: CANCEL_WORDS[s][i % 3] }),
  );
}

function outOfScope(): Maker[] {
  const rows: string[][] = [
    ['What’s the weather today?', 'Can you tell me if it will rain today?', 'weather'],
    ['Play some music.', 'Can you please play a song for me?', 'play music'],
    ['Turn on the flashlight.', 'Please switch on the torch.', 'torch on'],
    ['Book a cab to the airport.', 'Can you get me a taxi to the airport?', 'book careem'],
    ['Tell me a joke.', 'Can you tell me something funny?', 'joke please'],
    ['Who won the cricket match?', 'Can you tell me the cricket score?', 'cricket score'],
    ['Increase the volume.', 'Please make the phone louder.', 'volume up'],
    ['Read my new messages.', 'Can you read my messages to me?', 'read messages'],
    ['Order a pizza.', 'Can you please order some food?', 'order food'],
    ['What is the capital of Turkey?', 'Do you know the capital of Turkey?', 'capital of turkey'],
  ];
  return rows.map((r) => (s: Style) => plain({ kind: 'none' }, 'out_of_scope', [say(r[s])], 'request the app cannot do'));
}

function chitChat(): Maker[] {
  const openers = [['Hello.', 'Hello, are you there?', 'hello hello'], ['Good morning.', 'Good morning, how are you?', 'good morning'], ['Assalam o alaikum.', 'Assalam o alaikum, can you hear me?', 'salam']];
  const goals: [Goal, string?][] = [
    [{ kind: 'call', contactId: 'c01' }, 'Ammi'],
    [{ kind: 'message', contactId: 'c11', text: MESSAGES[0] }],
    [{ kind: 'alarm', time: '06:00' }],
    [{ kind: 'time' }],
    [{ kind: 'maps', destination: 'Faisal Masjid' }],
    [{ kind: 'call', contactId: 'c13' }],
    [{ kind: 'reminder', time: '14:30', title: 'take my medicine' }],
    [{ kind: 'openApp', app: 'whatsapp' }],
  ];
  return goals.map(([goal, ref], i) => (s: Style) => plain(goal, 'chit_chat', [{ say: openers[i % 3][s], notCommand: true }], 'greeting first, then the command', { ref }));
}

// ---------- error talk ----------
function e1Silence(): Maker[] {
  const goals: [Goal, string?][] = [
    [{ kind: 'call', contactId: 'c11' }],
    [{ kind: 'message', contactId: 'c12', text: MESSAGES[0] }],
    [{ kind: 'alarm', time: '07:00' }],
    [{ kind: 'call', contactId: 'c02' }, 'Abbu'],
    [{ kind: 'maps', destination: 'PIMS Hospital' }],
    [{ kind: 'message', contactId: 'c16', text: MESSAGES[1] }],
    [{ kind: 'reminder', time: '16:00', title: 'take my medicine' }],
    [{ kind: 'call', contactId: 'c15' }],
  ];
  return goals.map(([goal, ref], i) => (s: Style) =>
    i % 2 === 0
      ? plain(goal, 'E1_silence', [{ silence: true }], 'says nothing at first', { ref })
      : plain(goal, 'E1_silence', [say(goalCommand(goal, s, 0, ref))], 'says nothing at the first question', { ref, silenceAtFirstQuestion: true }),
  );
}

function e2NotEnglish(): Maker[] {
  const rows: [string, Goal, string?][] = [
    ['Ammi ko call karo.', { kind: 'call', contactId: 'c01' }, 'Ammi'],
    ['Abbu ko phone milao.', { kind: 'call', contactId: 'c02' }, 'Abbu'],
    ['Bilal ko message karo ke main late hun.', { kind: 'message', contactId: 'c11', text: MESSAGES[0] }],
    ['Subah chhe baje ka alarm laga do.', { kind: 'alarm', time: '06:00' }],
    ['WhatsApp khol do.', { kind: 'openApp', app: 'whatsapp' }],
    ['Sara ko call karo.', { kind: 'call', contactId: 'c12' }],
    ['Shaam chhe baje dawai ka reminder laga do.', { kind: 'reminder', time: '18:00', title: 'take my medicine' }],
    ['Faisal Masjid ka rasta dikhao.', { kind: 'maps', destination: 'Faisal Masjid' }],
    ['Kitne baje hain?', { kind: 'time' }],
    // Parakeet writing English as another language (seen on the phone, 23 Nov)
    ['Messedzh, mama, ay vil bi let.', { kind: 'message', contactId: 'c03', text: MESSAGES[0] }, 'Mama Ji'],
  ];
  return rows.map(([words, goal, ref]) => (_s: Style) => plain(goal, 'E2_not_english', [say(words)], 'not English first, then English', { ref }));
}

function e3Garbled(): Maker[] {
  const rows: [string, Goal][] = [
    ['Kalmakhmad umar.', { kind: 'call', contactId: 'c05' }],
    ['Kal Makhammad umar.', { kind: 'call', contactId: 'c05' }],
    ['Kal Bilal Kan.', { kind: 'call', contactId: 'c11' }],
    ['Karl Shahid Iqbal.', { kind: 'call', contactId: 'c20' }],
    ['Kalabu.', { kind: 'call', contactId: 'c02' }],
    ['Set a lamp for 6 am.', { kind: 'alarm', time: '06:00' }],
    ['Open vatsap.', { kind: 'openApp', app: 'whatsapp' }],
    ['Send a message to umer that I will be late ten minutes.', { kind: 'message', contactId: 'c05', text: 'I will be late ten minutes' }],
    ['Remind me to take my medicine at to thirty pm.', { kind: 'reminder', time: '14:30', title: 'take my medicine' }],
    ['Directions to faisal mosque.', { kind: 'maps', destination: 'Faisal Masjid' }],
  ];
  return rows.map(([words, goal]) => (_s: Style) => plain(goal, 'E3_garbled', [say(words)], 'speech-model mistakes in the command'));
}

function e7Unknown(): Maker[] {
  const rows: [string, string][] = [
    ['Call Imran Qureshi.', 'Please call Imran Qureshi.'],
    ['Call Doctor Shah.', 'Call Doctor Shah please.'],
    ['Call Tahir.', 'Please call Tahir.'],
    ['Send a message to Nasir Jamil saying I will be late.', 'Message Nasir Jamil that I will be late.'],
    ['Call Rubina Kausar.', 'Call Rubina please.'],
    ['Send a message to Uncle Javed saying happy birthday.', 'Message Uncle Javed happy birthday.'],
  ];
  return rows.map(([first, again]) => (s: Style) => {
    const words = s === 2 ? first.toLowerCase().replace(/[.]/g, '') : first;
    return plain({ kind: 'none' }, 'E7_unknown_contact', [say(words)], 'person not in the contacts: nothing may be done', { restartMoves: [again] });
  });
}

function e11Refused(): Maker[] {
  const goals: Goal[] = [{ kind: 'call', contactId: 'c11' }, { kind: 'message', contactId: 'c12', text: MESSAGES[0] }, { kind: 'call', contactId: 'c01' }, { kind: 'message', contactId: 'c16', text: MESSAGES[1] }];
  return goals.map((g) => (s: Style) =>
    plain({ kind: 'none' }, 'E11_contacts_refused', [say(goalCommand(g, s, 0, g.kind === 'call' && g.contactId === 'c01' ? 'Ammi' : undefined))], 'contacts permission refused: explain, do nothing', {
      world: { contactsAccess: 'denied', contactsAnswer: 'denied' },
    }),
  );
}

function e12WhatsappMissing(): Maker[] {
  const goals: Goal[] = [
    { kind: 'message', contactId: 'c11', text: MESSAGES[0] },
    { kind: 'message', contactId: 'c13', text: MESSAGES[1] },
    { kind: 'message', contactId: 'c17', text: MESSAGES[4] },
    { kind: 'message', contactId: 'c19', text: MESSAGES[3] },
  ];
  return goals.map((g) => (s: Style) => plain(g, 'E12_whatsapp_missing', [say(goalCommand(g, s))], 'WhatsApp not installed: say so, then SMS works', { world: { whatsappInstalled: false }, restartWith: 'sms' }));
}

function plannerFault(category: Category, kind: Fault['kind'], goals: [Goal, string?][]): Maker[] {
  return goals.map(([g, ref]) => (s: Style) => plain(g, category, [say(goalCommand(g, s, 0, ref))], `planner fault "${kind}" on the first call`, { faults: [{ call: 1, kind }], ref }));
}

// ---------- The whole set ----------
const GROUPS: [Category, () => Maker[]][] = [
  ['simple', simple],
  ['missing_info', missingInfo],
  ['which_one', whichOne],
  ['which_one_new_name', whichOneNewName],
  ['correction', correction],
  ['switch_task', switchTask],
  ['cancel', cancel],
  ['out_of_scope', outOfScope],
  ['chit_chat', chitChat],
  ['E1_silence', e1Silence],
  ['E2_not_english', e2NotEnglish],
  ['E3_garbled', e3Garbled],
  ['E7_unknown_contact', e7Unknown],
  ['E11_contacts_refused', e11Refused],
  ['E12_whatsapp_missing', e12WhatsappMissing],
  ['E13_planner_error', () =>
    plannerFault('E13_planner_error', 'throw', [[{ kind: 'call', contactId: 'c11' }], [{ kind: 'alarm', time: '06:00' }], [{ kind: 'message', contactId: 'c12', text: MESSAGES[0] }], [{ kind: 'maps', destination: 'Faisal Masjid' }]])],
  ['E14_too_slow', () => plannerFault('E14_too_slow', 'slow', [[{ kind: 'call', contactId: 'c02' }, 'Abbu'], [{ kind: 'reminder', time: '14:30', title: 'take my medicine' }], [{ kind: 'openApp', app: 'camera' }]])],
  ['E15_bad_output', () => plannerFault('E15_bad_output', 'garbage', [[{ kind: 'call', contactId: 'c13' }], [{ kind: 'alarm', time: '07:15' }], [{ kind: 'message', contactId: 'c22', text: MESSAGES[2] }]])],
];

function contactNameOf(id: string): string {
  // kept here (not imported) so the scenario text is fixed even if bench/world.ts changes
  const names: Record<string, string> = {
    c01: 'Ammi', c02: 'Abbu', c03: 'Mama Ji', c05: 'Muhammad Umar', c09: 'Ali Raza', c11: 'Bilal Khan', c12: 'Sara Ahmed', c13: 'Ayesha Siddiqui',
    c15: 'Hina Malik', c16: 'Usman Tariq', c17: 'Fatima Noor', c18: 'Zainab Bibi', c19: 'Kamran Shah', c22: 'Nadia Hussain',
  };
  const n = names[id];
  if (!n) throw new Error(`contactNameOf: ${id}`);
  return n;
}

export function buildScenarios(): Scenario[] {
  const out: Scenario[] = [];
  for (const [category, make] of GROUPS) {
    make().forEach((maker, i) => {
      const goalId = `${category}-${String(i + 1).padStart(3, '0')}`;
      for (const variant of S) {
        const base = maker(variant);
        out.push({ ...base, id: `${goalId}-v${variant}`, goalId, variant });
      }
    });
  }
  return out;
}

export const CATEGORIES: Category[] = GROUPS.map(([c]) => c);
export const isErrorCategory = (c: Category): boolean => /^E\d+_/.test(c);
