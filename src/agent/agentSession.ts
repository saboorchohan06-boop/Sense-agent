// src/agent/agentSession.ts
// The SenseAgent agent loop (Bible v1.3 + v1.4, 3 Dec 2026).
//
// "The model understands, the code keeps the state, calls tools, asks and acts."
//   - Every sentence the user says goes to the fine-tuned model (v3.1) with the state
//     (task / asked / heard). The model answers with commands: tasks (call, message, alarm, …) and
//     acts (yes, no, set, pick, cancel, more, repeat, …). NO rule reads the user's words.
//   - Second reading (v1.4 §1b): when the answer does not fit the question, the model reads the same
//     words again with no state, the way it reads a brand-new command (Dialogflow: context-free intents
//     can match at any time). A task found there replaces the current one.
//   - Tools turn the model's copied values into facts: contacts by sound (matchName), app names
//     (apps.ts), the time reader (timeReader.ts), and the value check (grounding.ts).
//   - Safety: every task has its own read-back and needs a clear yes (yes-confidence from the model's
//     own probability, or the Yes button). Nothing is done on a guess.
//   - Several tasks (v1.4 §2): tasks that stay in SenseAgent first, then tasks that open another app,
//     one at a time; the rest waits until the user comes back (resume()).
//   - Each question has its own error counter (max 3), so a question can never repeat forever.
// Pure logic: no microphone, no screen, no Android. Tested on the PC (__tests__/agentSession.test.ts).
import { cleanTranscript } from '../audio/listening';
import { canonicalApp } from '../actions/apps';
import { contactHeardIn, isSureMatch, matchContact, type MatchResult, type PhoneContact } from '../contacts/matchName';
import { valueHeard } from '../tools/grounding';
import { looksLikeNumber, readPhoneNumber } from '../tools/phoneNumber';
import { resolveTime } from '../tools/timeReader';
import { appName, capitalFirst, clock, dayWords, nameCase, speakTime, spokenName } from '../tools/words';
import { labelKey, type Labels } from '../contacts/labelBook';
import { ABOUT, type AboutTopic } from './aboutMe';
import { commandText, isTask, SLOTS, type Command, type TaskVerb } from './commands';
import { NO_STATE, type PromptState } from './commandPrompt';
import { ANYTHING_ELSE, CAN_DO_SENTENCE, E2_TEXT } from './sayings';
import {
  PROBLEM_TEXT,
  type AgentView,
  type ConfirmInfo,
  type DoneInfo,
  type DoorAction,
  type DoorResult,
  type Phase,
  type Problem,
  type ReplyKind,
  type ScreenButton,
} from './types';

export const AGENT_VERSION = 'agent v3.1 (3 Dec 2026)';
export const MAX_ERRORS = 3; // errors in a row at one question, then the mic stops opening by itself
export const AUTO_LISTENS = 12; // the mic opens by itself at most this often per conversation
export const RESUME_MS = 10 * 60 * 1000; // waiting tasks are kept 10 minutes (v1.4 §2)

// What the model said for one sentence
export type ModelAnswer = {
  commands: Command[] | null; // null = not in the format
  raw: string;
  ms: number;
  yesProb?: number; // the model's probability for "yes" as its first word (n_probs)
  timedOut?: boolean;
};

export type AgentDeps = {
  understand: (state: PromptState, heard: string) => Promise<ModelAnswer>;
  contacts: {
    hasAccess: () => Promise<boolean>;
    read: () => Promise<PhoneContact[]>;
    ask: () => Promise<'granted' | 'denied' | 'blocked'>;
  };
  door: (action: DoorAction) => Promise<DoorResult>;
  now: () => Date;
  labels?: Labels; // facts the user taught: "Ammi" → the contact they chose (contacts/labels.ts)
};

export type AgentEvent =
  | { kind: 'screen'; phase: Phase; say: string; micOpen: boolean }
  | { kind: 'model'; read: 1 | 2; asked: string; raw: string; ms: number; yesProb?: number }
  | { kind: 'door'; action: DoorAction; result: DoorResult }
  | { kind: 'code'; code: string; note: string };

// One task the user asked for, with what the tools have found so far
type Task = {
  verb: TaskVerb;
  args: Record<string, string>; // values copied by the model
  contact?: PhoneContact;
  sure?: boolean; // the contact matched clearly (otherwise "Did you mean …?")
  hhmm?: string;
  day?: number;
  period?: { h: number; m: number }; // asked "morning or evening?" for this hour
  guessed?: boolean; // offered by the contact tool after the model did not understand ("Did you want to call …?")
  said?: string; // the name as the user said it ("Ammi"), for the label book
  chosen?: boolean; // the user chose this person ("Which one?" or a name) → remember it after yes
  fromLabel?: boolean; // found in the label book (a "no" forgets that label)
};

type Asked = 'none' | 'confirm' | 'which' | 'anything_else' | `ask ${string}`;

// Tasks that stay inside SenseAgent are done first (v1.4 §2)
const STAYS_IN_APP: TaskVerb[] = ['alarm', 'reminder', 'time_now'];
const OPENS_APP: TaskVerb[] = ['call', 'message', 'navigate', 'open'];

// Acts that answer each question; anything else does not fit and gets a second reading
const FITS: Record<string, string[]> = {
  confirm: ['yes', 'no', 'set', 'cancel', 'reject', 'repeat', 'wait', 'help', 'about'],
  which: ['pick', 'more', 'set', 'no', 'cancel', 'reject', 'repeat', 'wait', 'help', 'about'],
  ask: ['set', 'no', 'cancel', 'reject', 'repeat', 'wait', 'help', 'about'],
};

const QUESTION: Record<string, string> = {
  'call.who': 'Who should I call?',
  'message.who': 'Who should I send the message to?',
  'message.text': 'What should the message say?',
  'alarm.time': 'What time should the alarm ring?',
  'reminder.title': 'What should I remind you about?',
  'reminder.time': 'What time should I remind you?',
  'navigate.place': 'Where do you want to go?',
  'open.app': 'Which app should I open?',
};
const EXAMPLE: Record<string, string> = {
  text: 'For example: I am coming home.',
  time: 'For example: 7 AM.',
  title: 'For example: take my tablets.',
  place: 'For example: the nearest hospital.',
  app: 'For example: WhatsApp.',
  who: 'Please say the name the way it is saved in your contacts.',
};
const REQUIRED: Record<TaskVerb, string[]> = {
  call: ['who'],
  message: ['who', 'text'],
  alarm: ['time'],
  reminder: ['title', 'time'],
  navigate: ['place'],
  open: ['app'],
  time_now: [],
};
// v3.2's about topics → the reviewed answers in aboutMe.ts (never written by the model)
const ABOUT_OF: Record<string, AboutTopic> = { who: 'who', maker: 'makers', human: 'human', age: 'age' };
const COULD_NOT_FINISH = new Set<Problem>(['dial', 'alarm', 'app', 'whatsapp', 'whatsappNumber', 'sms', 'maps', 'reminderDay']);

const join = (...parts: string[]) =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (/[.?!…”:]$/.test(p) ? p : `${p}.`))
    .join(' ');

// The messaging app named by the model's copied value ("SMS", "text", "WhatsApp", "whats up")
function messageAppOf(value: string | undefined): 'whatsapp' | 'sms' {
  const v = (value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return /^(sms|text|textmessage|message|messages)$/.test(v) ? 'sms' : 'whatsapp';
}

export class AgentSession {
  private phase: Phase = 'closed';
  private micOpen = false;
  private asked: Asked = 'none';
  private autoLeft = AUTO_LISTENS;
  private errors = 0;
  private lastSay = '';
  private heardText = '';

  private current: Task | null = null;
  private queue: Task[] = [];
  private waitingSince = 0; // when the user left for another app with tasks still waiting
  private saidNoOnce = false; // "No" once at a read-back → "What should I change?"
  private options: PhoneContact[] = [];
  private moreOptions = false;
  private confirmInfo: ConfirmInfo | null = null;
  private doneInfo: DoneInfo | null = null;
  private problem: Problem | null = null;
  private problemApp = '';
  private question = '';
  private answerText = '';
  private timeSentence = '';
  private contactsBlocked = false;
  private heardPerson: PhoneContact | null = null; // a saved name the contact tool found, for the NEXT answer only
  private waitingForContacts = false;

  readonly events: AgentEvent[] = [];

  constructor(private readonly deps: AgentDeps) {}

  // ---------- What the screen calls ----------
  start(): AgentView {
    this.dropAll();
    this.autoLeft = AUTO_LISTENS;
    this.errors = 0;
    this.show('listening', '', 'on', 'none');
    return this.view();
  }

  // The mic closed. raw = what the speech model wrote ('' or null = nothing heard).
  async hear(raw: string | null): Promise<AgentView> {
    if (!this.micOpen) throw new Error(`hear() while the mic is closed (phase ${this.phase})`);
    const asked = this.asked;
    this.micOpen = false;
    const words = raw ? cleanTranscript(raw) : '';
    if (!words) {
      if (asked === 'anything_else') this.show(this.phase, '', 'off'); // silence after "Anything else?" just ends
      else this.noInput(asked);
      return this.view();
    }
    this.heardText = words;
    await this.understandAndAct(asked, words);
    return this.view();
  }

  async tap(button: ScreenButton, option?: number): Promise<AgentView> {
    // A tap always wins over an open mic: close the mic FIRST, then check the button. (3 Dec fix: the
    // screen shows Try again / Cancel while SenseAgent is still speaking, before the mic opens; checking
    // with the mic still marked open refused those buttons, so they did nothing.)
    this.micOpen = false;
    if (!this.buttons().includes(button) && !(button === 'cancel' || button === 'home')) {
      throw new Error(`button "${button}" is not on the ${this.phase} screen`);
    }
    switch (button) {
      case 'yes':
        await this.sayYes();
        break;
      case 'no':
        this.cancelCurrent('Okay, I won’t do that.');
        break;
      case 'option':
        if (option === undefined || !this.options[option]) throw new Error('no such option');
        await this.useContact(this.options[option], true);
        break;
      case 'answer': // the mic button on a question: listen again for THIS question
        this.errors = 0;
        this.show(this.phase, '', 'on');
        break;
      case 'tryAgain':
      case 'speakAgain':
        this.start();
        break;
      case 'allowContacts':
        await this.askForContacts();
        break;
      default: // cancel, home, ok, notNow: the screen closes
        this.dropAll();
        this.show('closed', '', 'off');
    }
    return this.view();
  }

  // The user came back to SenseAgent (Android AppState "active"). Returns null when nothing waits.
  async resume(): Promise<AgentView | null> {
    if (this.waitingForContacts && this.phase === 'contactsNeeded') return this.contactsAllowed();
    if (!this.queue.length || !this.waitingSince) return null;
    const late = this.deps.now().getTime() - this.waitingSince > RESUME_MS;
    this.waitingSince = 0;
    this.autoLeft = AUTO_LISTENS;
    this.errors = 0;
    const first = this.queue[0];
    await this.next(late ? `Earlier you also asked me to ${this.taskWords(first)}.` : 'Welcome back. Next:');
    return this.view();
  }

  async contactsAllowed(): Promise<AgentView> {
    if (this.phase !== 'contactsNeeded' || !(await this.deps.contacts.hasAccess())) return this.view();
    this.contactsBlocked = false;
    this.waitingForContacts = false;
    await this.work();
    return this.view();
  }

  get contactsAreBlocked(): boolean {
    return this.contactsBlocked;
  }

  view(): AgentView {
    const v: AgentView = {
      phase: this.phase,
      say: this.lastSay,
      micOpen: this.micOpen,
      listeningFor: this.micOpen ? this.replyKind() : null,
      buttons: this.buttons(),
      heard: this.heardText,
    };
    if (this.phase === 'ask') v.question = this.question;
    if (this.phase === 'choose') v.options = [...this.options];
    if (this.phase === 'confirm' && this.confirmInfo) v.confirm = { ...this.confirmInfo };
    if (this.phase === 'done' && this.doneInfo) v.done = { ...this.doneInfo };
    if (this.phase === 'problem' && this.problem) v.problem = this.problem;
    if (this.phase === 'time') v.timeSentence = this.timeSentence;
    if (this.phase === 'answer') v.timeSentence = this.answerText;
    return v;
  }

  // ---------- 1. Understanding: first reading, second reading ----------
  private promptState(asked: Asked): PromptState {
    if (asked === 'none' || asked === 'anything_else' || !this.current) return { ...NO_STATE, asked: asked === 'anything_else' ? 'anything_else' : 'none' };
    const task = commandText({ verb: this.current.verb, args: this.taskArgs(this.current) });
    if (asked === 'which') return { task, asked: 'which', options: this.options.map((o) => spokenName(o.name)), more: this.moreOptions };
    return { task, asked, options: [], more: false };
  }

  private async read(read: 1 | 2, state: PromptState, words: string): Promise<ModelAnswer | 'slow' | 'failed'> {
    let a: ModelAnswer;
    try {
      a = await this.deps.understand(state, words);
    } catch {
      this.code('E13', 'model error');
      return 'failed';
    }
    this.events.push({ kind: 'model', read, asked: state.asked, raw: a.raw, ms: a.ms, yesProb: a.yesProb });
    if (a.timedOut) {
      this.code('E14', 'model too slow');
      return 'slow';
    }
    if (!a.commands) {
      this.code('E15', 'model answer not in the format');
      return 'failed';
    }
    return a;
  }

  private fits(asked: Asked, cmds: Command[]): boolean {
    if (asked === 'none' || asked === 'anything_else') return true;
    // A whole sentence copied as a name, time, place or app at a question is not an answer to it
    // ("No wait, set a reminder at 4 …" as set time=…): read it again as a new command instead.
    const tooLong = cmds.some((c) => c.verb === 'set' && ['who', 'time', 'date', 'place', 'app'].some((k) => (c.args[k] ?? '').split(/\s+/).length > 5));
    if (tooLong) return false;
    const allowed = FITS[asked.startsWith('ask') ? 'ask' : asked] ?? [];
    // A task in the answer is a fit when the model also says what happens to the current one, or a switch
    return cmds.every((c) => isTask(c) || allowed.includes(c.verb)) && cmds.some((c) => c.verb !== 'unclear');
  }

  private async understandAndAct(asked: Asked, words: string) {
    const person = this.heardPerson;
    const first = await this.read(1, this.promptState(asked), words);
    if (first === 'slow') return this.showProblem('slow');
    const fresh = asked === 'none' || asked === 'anything_else';
    const understood = first !== 'failed' && first.commands!.some((c) => isTask(c) || !['not_supported', 'unclear', 'chat'].includes(c.verb));
    // A new command the model did not understand, but a SAVED name was heard in it ("Karl salmankhalit"):
    // the contact tool finds the name and the agent ASKS "Did you want to call …?" (Bible v1.3 D).
    if (fresh && !understood && !person && (await this.offerCallFromHeard(words))) return;
    if (first !== 'failed' && person && first.commands!.length === 1 && first.commands![0].verb === 'yes') {
      // "Yes" to "Call or send a message?" does not say which: ask once more, keep the person
      return this.show('listening', `Please say: call ${spokenName(person.name)}, or send a message.`, 'on', 'none');
    }
    if (first !== 'failed' && this.fits(asked, first.commands!)) return this.act(asked, first.commands!, words, first.yesProb);
    if (fresh) return this.notUnderstood(asked);
    // Second reading (Bible v1.4 §1b): the same words, no state, like a brand-new command
    this.code('REREAD', `answer did not fit "${asked}"`);
    const second = await this.read(2, NO_STATE, words);
    if (second === 'slow') return this.showProblem('slow');
    if (second !== 'failed') {
      const cmds = second.commands!;
      if (cmds.some(isTask)) return this.act(asked, [{ verb: 'cancel', args: {} }, ...cmds.filter(isTask)], words);
      if (cmds.some((c) => c.verb === 'help' || c.verb === 'about')) return this.act(asked, cmds, words);
      if (cmds.some((c) => c.verb === 'cancel')) return this.act(asked, [{ verb: 'cancel', args: {} }], words);
    }
    this.notUnderstood(asked);
  }

  // The model did not understand a new command, but the contact tool found a SAVED name in the words
  // ("Karl salmankhalit"). The agent does not guess the action (call? message?): it ASKS, and the
  // model reads the answer as a new command. The found person fills the missing name in that answer.
  private async offerCallFromHeard(words: string): Promise<boolean> {
    const contact = await this.savedNameIn(words);
    if (!contact) return false;
    this.code('E3b', 'not understood, but a saved name was heard: asking what to do');
    this.queue = [];
    this.current = null;
    this.heardPerson = contact;
    this.errors = 0;
    const who = spokenName(contact.name);
    this.show('listening', `I heard ${who}. Do you want to call ${who}, or send a message?`, 'on', 'none');
    return true;
  }

  private async savedNameIn(words: string): Promise<PhoneContact | null> {
    try {
      if (!(await this.deps.contacts.hasAccess())) return null;
      return contactHeardIn(words, await this.deps.contacts.read());
    } catch {
      return null;
    }
  }

  // ---------- 2. Acting on the commands ----------
  private async act(asked: Asked, cmds: Command[], words: string, yesProb?: number) {
    const tasks = cmds.filter(isTask).map((c) => this.newTask(c, words));
    this.heardPerson = null; // used for this one answer only
    const acts = cmds.filter((c) => !isTask(c));

    // The same task again with details ("message text=…" at "What should the message say?") is the
    // same as `set` (Bible v1.3 C: equivalent shapes are accepted)
    const cur = this.current;
    if (cur && tasks.length === 1 && tasks[0].verb === cur.verb && !acts.some((c) => c.verb === 'cancel') && asked !== 'none' && asked !== 'anything_else') {
      const details = cmds.find(isTask)!.args;
      // "Call." / "Send it." alone at "Call Ali?": the same task with nothing new = yes
      if (asked === 'confirm' && !Object.keys(details).length) return this.sayYes();
      return this.change(details, words);
    }
    // A new task in the middle of a question: the current task is dropped (the user is the boss)
    if (tasks.length && this.current && asked !== 'none' && asked !== 'anything_else') {
      this.code('E8', 'new task in the middle');
      this.current = null;
      this.queue = [...this.ordered(tasks), ...this.queue];
      this.errors = 0;
      return this.next('Okay.');
    }
    if (tasks.length) {
      this.queue = [...this.ordered(tasks), ...this.queue];
      this.errors = 0;
      return this.next();
    }

    const a = acts[0];
    // "Yes, but send it to Bilal" → the model says yes AND a change: the change wins, then a new read-back
    if (a?.verb === 'yes' && acts.some((c) => c.verb === 'set')) {
      return this.change(Object.assign({}, ...acts.filter((c) => c.verb === 'set').map((c) => c.args)), words);
    }
    // At "Which one?": "None of these, <a saved person>" names someone who was not offered. The contact
    // tool checks the words for a saved name before "none"/"no" drops the task (old phone test F8).
    if (asked === 'which' && ['cancel', 'no', 'reject', 'more'].includes(a?.verb ?? '') && this.current) {
      const other = await this.savedNameIn(words);
      if (other) return this.useContact(other, true);
    }
    switch (a?.verb) {
      case 'yes':
        if (asked === 'confirm') {
          // 3 Dec phone test: the yes-probability gate refused clear "Yes." answers (the runtime's token
          // probabilities are not a reliable yes-score), so it is only LOGGED now. Safety stays: the
          // read-back + the model's own "yes" (or the Yes button).
          if (yesProb !== undefined) this.code('yes', `p=${yesProb.toFixed(2)}`);
          return this.sayYes();
        }
        if (asked === 'anything_else') return this.show('listening', 'What would you like me to do?', 'on', 'none');
        return this.notUnderstood(asked);
      case 'no':
      case 'reject': {
        const set = acts.find((c) => c.verb === 'set');
        if (set) return this.change(set.args, words);
        if (asked === 'anything_else' || asked === 'none') return this.close();
        if (asked === 'which') return this.askFor('who', 'Who do you mean? Please say the full name.');
        if (asked === 'confirm' && this.current?.guessed) {
          // "Did you want to call …?" → "No": the guess is dropped; listen for the command again
          this.current = null;
          this.confirmInfo = null;
          return this.show('listening', 'Okay. What would you like me to do?', 'on', 'none');
        }
        if (asked === 'confirm' && this.current?.fromLabel && this.current.said) {
          // The remembered person was wrong: forget the label and ask again
          this.deps.labels?.remove(this.current.said);
          this.code('label', 'forgotten after "no"');
          this.current.contact = undefined;
          this.current.fromLabel = false;
          delete this.current.args.who;
          return this.askFor('who', 'Okay, I will forget that. Who do you mean?');
        }
        if (asked === 'confirm' && this.current && !this.current.sure && this.current.contact) {
          this.current.contact = undefined;
          delete this.current.args.who;
          return this.askFor('who', 'Okay. Who do you mean?');
        }
        if (asked === 'confirm' && !this.saidNoOnce) {
          this.saidNoOnce = true;
          return this.show('confirm', join('Okay. What should I change? Or say cancel'), 'on', 'confirm');
        }
        return this.cancelCurrent('Okay, I won’t do that.');
      }
      case 'set':
        return this.change(Object.assign({}, ...acts.filter((c) => c.verb === 'set').map((c) => c.args)), words);
      case 'cancel':
        return this.cancelCurrent('Okay, I stopped that.');
      case 'pick':
        return this.pick(a.args, words);
      case 'more':
        return this.askFor('who', 'Please say the full name of the person.');
      case 'repeat':
        return this.reAsk(asked, '');
      case 'wait':
        return this.reAsk(asked, 'Okay, take your time.');
      case 'help':
        return this.answer(ABOUT.help, asked);
      case 'about':
        return this.answer(ABOUT[ABOUT_OF[a.args.topic] ?? 'who'], asked);
      case 'chat':
        if (asked === 'none' || asked === 'anything_else') return this.show('listening', 'Hello! What can I do for you?', 'on', 'none');
        return this.reAsk(asked, 'Hello!');
      case 'not_supported':
        return this.outOfScope(asked);
      default:
        return this.notUnderstood(asked);
    }
  }

  // A task from the model: values that were not heard are dropped (then SenseAgent asks for them)
  private newTask(c: Command, words: string): Task {
    const args: Record<string, string> = {};
    for (const [k, v] of Object.entries(c.args)) {
      if (valueHeard(v, words)) args[k] = v;
      else this.code('G1', `value not heard: ${k}`);
    }
    const t: Task = { verb: c.verb as TaskVerb, args };
    // "I heard Salman Khalid. Call or send a message?" → "send a message, I will be late": the person
    // found before fills the name the user did not repeat
    const p = this.heardPerson;
    if (p && (t.verb === 'call' || t.verb === 'message') && !args.who) {
      t.args.who = p.name;
      t.contact = p;
      t.sure = true;
    }
    return t;
  }

  // In-app tasks first, then tasks that open another app; spoken order inside each group
  private ordered(tasks: Task[]): Task[] {
    return [...tasks.filter((t) => STAYS_IN_APP.includes(t.verb)), ...tasks.filter((t) => OPENS_APP.includes(t.verb))];
  }

  // "No, make it 8" / "change the message to …" / "use SMS": new details for the current task
  private async change(args: Record<string, string>, words: string) {
    const t = this.current;
    if (!t) return this.notUnderstood(this.asked);
    const allowed = SLOTS[t.verb];
    let changed = 0;
    for (const [k, v] of Object.entries(args)) {
      if (k === 'task' || !allowed.includes(k) || !valueHeard(v, words)) continue;
      t.args[k] = v;
      changed++;
      if (k === 'who') t.contact = undefined;
      if (k === 'time' || k === 'date') {
        t.hhmm = undefined;
        if (k === 'date') t.period = undefined;
      }
    }
    if (!changed) return this.notUnderstood(this.asked);
    this.saidNoOnce = false;
    this.errors = 0;
    await this.work();
  }

  private async pick(args: Record<string, string>, words: string) {
    const n = Number.parseInt(args.n ?? '', 10);
    // Fact check with the contact tool: if the words name exactly one of the OTHER offered people,
    // that person wins over a number ("None of the three, Qasim Nawaz" is never "the third one")
    const named = contactHeardIn(words, this.options);
    if (named && (n < 1 || this.options[n - 1]?.id !== named.id)) return this.useContact(named, true);
    if (n >= 1 && n <= this.options.length) return this.useContact(this.options[n - 1], true);
    const name = args.who;
    if (name && valueHeard(name, words)) {
      const inList = matchContact(name, this.options);
      if (inList.kind === 'one') return this.useContact(inList.contact, true);
      if (this.current) {
        this.current.args.who = name;
        this.current.contact = undefined;
        return this.work();
      }
    }
    this.notUnderstood('which');
  }

  // ---------- 3. Working on the current task ----------
  private async next(prefix = '') {
    if (!this.current) this.current = this.queue.shift() ?? null;
    this.saidNoOnce = false;
    if (!this.current) {
      this.show('listening', prefix || 'What would you like me to do?', 'on', 'none');
      return;
    }
    await this.work(prefix);
  }

  private async work(prefix = '') {
    const t = this.current;
    if (!t) return this.next(prefix);
    if (t.verb === 'time_now') {
      this.current = null;
      this.timeSentence = `It is ${clock(this.deps.now())}.`;
      if (this.queue.length) return this.next(join(prefix, this.timeSentence));
      return this.show('time', join(prefix, this.timeSentence, ANYTHING_ELSE), 'on', 'anything_else');
    }
    for (const slot of REQUIRED[t.verb]) {
      if (!t.args[slot]) return this.askFor(slot, QUESTION[`${t.verb}.${slot}`], prefix);
    }
    if (t.verb === 'call' || t.verb === 'message') {
      // "Call 0300 1234567": a said number is checked by the phone-number tool, never searched as a name
      if (!t.contact && looksLikeNumber(t.args.who)) {
        const n = readPhoneNumber(t.args.who);
        if (!n) {
          delete t.args.who;
          return this.askFor('who', 'That is not a full phone number. Please say the number again, or a name.', prefix);
        }
        t.contact = { id: 'said-number', name: n.spoken, number: n.number };
        t.sure = true;
      }
      if (!t.contact) return this.findContact(prefix);
    }
    if (t.verb === 'alarm' || t.verb === 'reminder') {
      if (!t.hhmm) {
        const r = resolveTime(t.args.time, t.args.date, this.deps.now(), t.period);
        if (r.kind === 'askPeriod') {
          t.period = { h: r.h, m: r.m };
          return this.askFor('time', `${r.h}${r.m ? `:${String(r.m).padStart(2, '0')}` : ''} in the morning or in the evening?`, prefix);
        }
        if (r.kind === 'unreadable') {
          delete t.args.time;
          return this.askFor('time', `Sorry, I didn’t get the time. ${QUESTION[`${t.verb}.time`]}`, prefix);
        }
        if (r.kind === 'tooFar') {
          this.code('E16', 'alarm day out of reach');
          this.current = null;
          if (this.queue.length) return this.next(join(prefix, PROBLEM_TEXT.reminderDay, 'Next:'));
          return this.showProblem('reminderDay');
        }
        t.hhmm = r.hhmm;
        t.day = r.day;
      }
    }
    this.readBack(prefix);
  }

  // The read-back: what exactly will happen, then wait for a clear yes
  private readBack(prefix = '') {
    const t = this.current!;
    const a = t.args;
    const now = this.deps.now();
    let info: ConfirmInfo;
    switch (t.verb) {
      case 'call': {
        const who = spokenName(t.contact!.name);
        info = { question: t.sure ? `Call ${who}?` : `Did you mean ${who}? Call this person?`, detail: t.contact!.number, action: { type: 'dial', name: t.contact!.name, number: t.contact!.number } };
        break;
      }
      case 'message': {
        const who = spokenName(t.contact!.name);
        const app = messageAppOf(a.app);
        const q = app === 'sms' ? `Send an SMS to ${who}: “${a.text}”?` : `Send a WhatsApp message to ${who}: “${a.text}”?`;
        info = { question: t.sure ? q : `Did you mean ${who}? ${q}`, detail: t.contact!.number, action: { type: 'message', app, name: t.contact!.name, number: t.contact!.number, text: a.text } };
        break;
      }
      case 'alarm':
        info = { question: `Set an alarm ${dayWords(t.day ?? 0, now)} at ${speakTime(t.hhmm!)}?`, detail: '', action: { type: 'alarm', time: t.hhmm! } };
        break;
      case 'reminder':
        info = { question: `Set an alarm ${dayWords(t.day ?? 0, now)} at ${speakTime(t.hhmm!)} to remind you: “${a.title}”?`, detail: '', action: { type: 'reminder', time: t.hhmm!, title: a.title } };
        break;
      case 'navigate':
        info = { question: `Get directions to ${a.place}?`, detail: '', action: { type: 'maps', destination: a.place } };
        break;
      default: {
        const app = canonicalApp(a.app) ?? a.app.toLowerCase();
        info = { question: `Open ${appName(app)}?`, detail: '', action: { type: 'openApp', app } };
      }
    }
    this.confirmInfo = info;
    this.errors = 0;
    this.show('confirm', join(prefix, info.question), 'on', 'confirm');
  }

  private askFor(slot: string, question: string, prefix = '') {
    const same = this.asked === `ask ${slot}`;
    if (same) {
      this.errors++;
      if (this.errors >= MAX_ERRORS) {
        this.question = question;
        return this.stopAtQuestion(`ask ${slot}`);
      }
    } else this.errors = 0;
    this.question = question;
    this.show('ask', join(prefix, question), 'on', `ask ${slot}`);
  }

  // ---------- 4. Contacts (tool: matchName) ----------
  private async findContact(prefix = '') {
    const t = this.current!;
    if (!(await this.deps.contacts.hasAccess())) {
      this.waitingForContacts = true;
      this.code('E11', 'contacts permission needed');
      return this.show('contactsNeeded', undefined, 'off');
    }
    let contacts: PhoneContact[];
    try {
      contacts = await this.deps.contacts.read();
    } catch {
      this.code('E11', 'contacts could not be read');
      return this.showProblem('contacts');
    }
    const name = t.args.who;
    t.said = name;
    // A label the user taught before ("Ammi" → the contact chosen last time): no list needed
    const id = this.deps.labels?.get(name);
    const known = id ? contacts.find((c) => c.id === id) : undefined;
    if (known) {
      t.fromLabel = true;
      return this.useContact(known, true, prefix);
    }
    const result: MatchResult = matchContact(name, contacts);
    if (result.kind === 'one') return this.useContact(result.contact, isSureMatch(name, result.contact), prefix);
    if (result.kind === 'several') {
      this.code('E6', 'several contacts fit');
      this.options = result.options;
      this.moreOptions = (result.total ?? result.options.length) > result.options.length;
      this.errors = 0;
      const names = this.options.map((o) => spokenName(o.name));
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
      const say = this.moreOptions
        ? `I found ${result.total} people called ${spokenName(name)}. The first ${names.length} are ${list}. Which one? Or say the full name.`
        : `Which one? ${list}?`;
      return this.show('choose', join(prefix, say), 'on', 'which');
    }
    this.code('E7', 'contact not found');
    delete t.args.who;
    this.askFor('who', QUESTION[`${t.verb}.who`], join(prefix, `I couldn’t find ${spokenName(name)} in your contacts`));
  }

  private async useContact(contact: PhoneContact, sure: boolean, prefix = '') {
    const t = this.current;
    if (!t) return;
    if (this.asked === 'which' && !t.fromLabel) t.chosen = true; // picked from "Which one?" by the user
    t.contact = contact;
    t.sure = sure;
    this.options = [];
    await this.work(prefix);
  }

  private async askForContacts() {
    if (this.contactsBlocked) return;
    const answer = await this.deps.contacts.ask();
    if (answer === 'granted') {
      this.waitingForContacts = false;
      return this.work();
    }
    if (answer === 'blocked') this.contactsBlocked = true;
    this.code('E11', `contacts ${answer}`);
    this.show('contactsNeeded', undefined, 'off');
  }

  // ---------- 5. Yes: open the direct door ----------
  private async sayYes() {
    const action = this.confirmInfo?.action;
    const t = this.current;
    if (!action || !t) return this.notUnderstood(this.asked);
    const result = await this.deps.door(action);
    this.events.push({ kind: 'door', action, result });
    const now = this.deps.now();
    if (action.type === 'alarm' || action.type === 'reminder') {
      if (result !== 'ok') return this.showProblem('alarm');
      const when = `${dayWords(t.day ?? 0, now)} at ${speakTime(action.time)}`;
      const done = action.type === 'alarm' ? `Alarm set for ${when}` : `Reminder set for ${when}: “${capitalFirst(action.title)}”`;
      this.current = null;
      if (this.queue.length) return this.next(join(done));
      return this.finish({ title: done, text: '', sub: 'It is in your phone’s Clock app.' }, true);
    }
    if (action.type === 'message' && result !== 'ok') {
      // WhatsApp missing, or this number can't use WhatsApp → offer SMS (asked, never automatic)
      this.code('E12', `WhatsApp ${result}`);
      t.args.app = 'SMS';
      const why = result === 'badNumber' ? 'This number cannot use WhatsApp.' : 'I could not open WhatsApp on this phone.';
      this.confirmInfo = { question: `${why} Send it as an SMS to ${spokenName(action.name)} instead: “${action.text}”?`, detail: action.number, action: { ...action, app: 'sms' } };
      return this.show('confirm', this.confirmInfo.question, 'on', 'confirm');
    }
    if (result !== 'ok') {
      this.current = null;
      if (action.type === 'openApp') this.problemApp = appName(action.app);
      return this.showProblem(action.type === 'dial' ? 'dial' : action.type === 'maps' ? 'maps' : action.type === 'message' ? 'sms' : 'app');
    }
    // Remember the user's choice ("Ammi" → this contact) when they chose it from a list or the
    // said name is not the saved name; said aloud, so it is never a hidden change
    let learned = '';
    const said = t.said;
    if ((action.type === 'dial' || action.type === 'message') && said && t.contact && t.contact.id !== 'said-number' && !t.fromLabel) {
      if (t.chosen || labelKey(said) !== labelKey(t.contact.name)) {
        this.deps.labels?.set(said, t.contact.id);
        if (this.deps.labels) learned = `Next time, “${nameCase(said)}” will mean ${spokenName(t.contact.name)}.`;
      }
    }
    this.current = null;
    const info: DoneInfo =
      action.type === 'dial'
        ? { title: `Calling ${spokenName(action.name)}`, text: 'I opened your phone app with the number.', sub: 'Press the green call button to start the call.' }
        : action.type === 'message'
          ? { title: action.app === 'sms' ? 'Messages is open' : 'WhatsApp is open', text: `Your message to ${spokenName(action.name)} is typed in.`, sub: 'Press Send to send it.' }
          : action.type === 'maps'
            ? { title: 'Google Maps is open', text: `Directions to ${action.destination}.`, sub: 'Google Maps uses the internet for directions.' }
            : { title: `Opened ${appName(action.app)}`, text: '', sub: '' };
    if (learned) info.text = join(info.text, learned);
    if (this.queue.length) {
      // Another app is now in front; the next task waits until the user comes back (v1.4 §2)
      this.waitingSince = now.getTime();
      info.sub = join(info.sub, `When you come back to SenseAgent, I will ask about the next one: ${this.taskWords(this.queue[0])}`);
    }
    this.finish(info, false);
  }

  private finish(info: DoneInfo, listenAfter: boolean) {
    this.doneInfo = info;
    const say = join(info.title, info.text, info.sub);
    if (listenAfter) this.show('done', join(say, ANYTHING_ELSE), 'on', 'anything_else');
    else this.show('done', say, 'off');
  }

  // "call Ammi", "set an alarm" … for "I will ask about the next one"
  private taskWords(t: Task): string {
    const a = t.args;
    switch (t.verb) {
      case 'call':
        return `call ${a.who ? nameCase(a.who) : 'someone'}`;
      case 'message':
        return `send a message${a.who ? ` to ${nameCase(a.who)}` : ''}`;
      case 'navigate':
        return `give directions${a.place ? ` to ${a.place}` : ''}`;
      case 'open':
        return `open ${a.app ? appName(canonicalApp(a.app) ?? a.app) : 'an app'}`;
      case 'alarm':
        return 'set an alarm';
      case 'reminder':
        return 'set a reminder';
      default:
        return 'tell you the time';
    }
  }

  // The task line the model reads: the values the user said, plus the contact that was found
  private taskArgs(t: Task): Record<string, string> {
    const args = { ...t.args };
    if (t.contact) args.who = spokenName(t.contact.name);
    return args;
  }

  // ---------- 6. Stopping, errors and the ladder ----------
  private cancelCurrent(say: string) {
    this.current = null;
    this.confirmInfo = null;
    this.options = [];
    if (this.queue.length) return this.next(join(say, 'Next:'));
    this.show('cancelled', join(say, 'Nothing was done.'), 'off');
  }

  private close() {
    this.code('E10', 'natural closing');
    this.dropAll();
    this.show('closed', 'Okay. Goodbye.', 'off');
  }

  private dropAll() {
    this.heardPerson = null;
    this.current = null;
    this.queue = [];
    this.waitingSince = 0;
    this.options = [];
    this.confirmInfo = null;
    this.saidNoOnce = false;
    this.waitingForContacts = false;
  }

  private answer(text: string, asked: Asked) {
    if (asked === 'none' || asked === 'anything_else' || !this.current) {
      this.answerText = text;
      return this.show('answer', join(text, ANYTHING_ELSE), 'on', 'anything_else');
    }
    this.reAsk(asked, text);
  }

  private outOfScope(asked: Asked) {
    this.code('E4', 'out of scope');
    this.errors++;
    const say = `Sorry, I can’t do that yet. ${CAN_DO_SENTENCE}`;
    if (asked !== 'none' && asked !== 'anything_else' && this.current) return this.reAsk(asked, say);
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopCommand();
    this.show('notUnderstood', join(say, 'What would you like me to do?'), 'on', 'none');
  }

  private noInput(asked: Asked) {
    this.code('E1', `no speech (${asked})`);
    this.errors++;
    if (asked === 'none') {
      if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.show('nothingHeard', 'I didn’t hear anything, so I stopped. Tap Try again when you are ready.', 'off');
      return this.show('nothingHeard', this.errors === 1 ? 'I didn’t hear anything. What would you like me to do?' : 'I still didn’t hear you. Hold the phone close and say, for example: What time is it?', 'on', 'none');
    }
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopAtQuestion(asked);
    this.reAsk(asked, 'Sorry, I didn’t hear you.');
  }

  private notUnderstood(asked: Asked) {
    this.errors++;
    this.code('E3', `not understood (${asked})`);
    if (asked === 'none' || asked === 'anything_else' || !this.current) {
      if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopCommand();
      return this.show('notUnderstood', this.errors === 1 ? E2_TEXT : `${CAN_DO_SENTENCE} What would you like?`, 'on', 'none');
    }
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopAtQuestion(asked);
    this.reAsk(asked, 'Sorry, I didn’t catch that.');
  }

  private stopCommand() {
    this.show('notUnderstood', 'Sorry, I still could not understand, so I stopped. Nothing was done. Tap Try again when you are ready.', 'off');
  }

  // The same question again, not word for word: the 2nd time with an example (Google: errors)
  private reAsk(asked: Asked, prefix: string) {
    const second = this.errors >= 2;
    if (asked === 'confirm') {
      const q = this.confirmInfo?.question ?? '';
      return this.show('confirm', join(prefix, q, second ? 'You can say yes, no, or what to change' : 'Please say yes or no'), 'on', 'confirm');
    }
    if (asked === 'which') {
      const names = this.options.map((o, i) => `${['first', 'second', 'third'][i] ?? `number ${i + 1}`}: ${spokenName(o.name)}`).join('; ');
      return this.show('choose', join(prefix, second ? `Please say first, second or third, or say the full name. ${names}` : `Which one? ${this.options.map((o) => spokenName(o.name)).join(', ')}? Or say the full name`), 'on', 'which');
    }
    if (asked.startsWith('ask')) {
      const slot = asked.slice(4);
      return this.show('ask', join(prefix, this.question, second ? EXAMPLE[slot] ?? '' : ''), 'on', asked);
    }
    this.show('listening', join(prefix, 'What would you like me to do?'), 'on', 'none');
  }

  // 3rd error at a question: the mic stops opening by itself; the question and its buttons stay
  private stopAtQuestion(asked: Asked) {
    this.code('ladder', `stopped at ${asked} after ${this.errors} errors`);
    if (asked === 'confirm') return this.show('confirm', `I will wait. ${this.confirmInfo?.question ?? ''} Tap Yes or No, or tap the microphone to answer.`, 'off', 'confirm');
    if (asked === 'which') return this.show('choose', 'I will wait. Tap the name you want, or tap the microphone to answer.', 'off', 'which');
    this.show('ask', `I will wait. ${this.question} Tap Speak when you are ready.`, 'off', asked);
  }

  private showProblem(kind: Problem) {
    this.problem = kind;
    this.current = null;
    this.show('problem', undefined, 'off');
  }

  private code(code: string, note: string) {
    this.events.push({ kind: 'code', code, note });
  }

  // ---------- 7. Screens ----------
  private show(phase: Phase, say: string | undefined, mic: 'on' | 'off', asked?: Asked) {
    this.phase = phase;
    if (asked) this.asked = asked;
    this.lastSay = say ?? this.defaultSay(phase);
    this.micOpen = false;
    if (mic === 'on' && this.autoLeft > 0) {
      this.autoLeft--;
      this.micOpen = true;
    }
    this.events.push({ kind: 'screen', phase, say: this.lastSay, micOpen: this.micOpen });
  }

  private replyKind(): ReplyKind | null {
    if (this.asked === 'confirm') return 'confirm';
    if (this.asked === 'which') return 'choose';
    if (this.asked.startsWith('ask')) return 'ask';
    return this.phase === 'notUnderstood' ? 'again' : null;
  }

  private buttons(): ScreenButton[] {
    if (this.micOpen) {
      if (this.asked === 'confirm') return ['yes', 'no'];
      if (this.asked === 'which') return ['option', 'cancel'];
      return [];
    }
    switch (this.phase) {
      case 'time':
      case 'answer':
      case 'cancelled':
        return ['speakAgain', 'home'];
      case 'ask':
        return ['answer', 'cancel'];
      case 'contactsNeeded':
        return ['allowContacts', 'notNow'];
      case 'choose':
        return ['option', 'cancel', 'answer'];
      case 'confirm':
        return ['yes', 'no', 'answer'];
      case 'notFound':
      case 'problem':
        return ['tryAgain', 'home'];
      case 'notUnderstood':
      case 'nothingHeard':
        return ['tryAgain', 'cancel'];
      case 'done':
        return ['ok'];
      default:
        return [];
    }
  }

  private defaultSay(phase: Phase): string {
    switch (phase) {
      case 'contactsNeeded':
        return join(
          'Contacts needed',
          this.contactsBlocked
            ? 'Contacts are turned off for SenseAgent. Tap Open settings, then Permissions, then Contacts, and choose Allow'
            : 'To call or message people by name, SenseAgent needs to read the contacts on this phone',
          'Your contacts stay on this phone. Nothing is sent to the internet',
        );
      case 'problem': {
        const kind = this.problem ?? 'planner';
        const title = COULD_NOT_FINISH.has(kind) ? 'I couldn’t finish' : 'Sorry, something went wrong';
        const sub = kind === 'app' && this.problemApp ? `I could not open ${this.problemApp} on this phone. Nothing was done.` : PROBLEM_TEXT[kind];
        return join(title, sub);
      }
      default:
        return '';
    }
  }
}
