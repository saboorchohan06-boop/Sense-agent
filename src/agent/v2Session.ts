// src/agent/v2Session.ts
// S9 (27 Nov 2026): the v2 agent loop (Agentic Redesign §5, Reliability plan §4, S9 plan).
// Same outside shape as V1Session (start / hear / tap / view / events), so the PC bench runs both on
// the same 582 conversations, and the Speak screen can switch to it in S9b.
//
// What is new compared with v1 (each line names the S8 finding it answers):
//   1. Every reply is read WITH the task: "Task / Asked / Reply" → one turn act from Qwen3
//      (yes, no, change, answer, pick, new_task, cancel, repeat, …). Code keeps the state and decides.
//   2. Plain answers need no model call (like Alexa's built-in Yes / No / Cancel): "Yes, that's
//      right" (F1), "the second one" (F5), a listed name (F4), a person who was not listed (F8).
//   3. "Forget it, call Abbu" starts the new task (F2; Alexa: switch intent during a dialog).
//   4. Recovery ladder for silence and for words that were not understood (F3; Google: errors;
//      Bohus 2005): 1) short apology + the question, 2) options or an example, 3) the mic stops
//      opening by itself, the question and its buttons stay, with a mic button.
//   5. Errors get codes (E1–E15) in the events, like the "SA-ERROR code=…" log of the Reliability plan.
//   6. Safety: nothing happens without a clear yes. The model's "yes" must pass yesGuard; details from
//      the model must be found in the user's words (groundedSlots); a model failure in the middle of a
//      task falls back to the v1 rules for that reply ("safe mode", E13/E15).
import type { Plan } from '../llm/prompt';
import { cleanTranscript } from '../audio/listening';
import {
  appName,
  cleanPlan,
  confirmQuestion,
  decideNext,
  messageApp,
  messageCommand,
  nextRingDay,
  reminderFitsClock,
  repairCallWord,
  speakTime,
  spokenName,
} from '../flow/planFlow';
import { applyCorrection, classifyReply } from '../flow/reply';
import { callFromHeardText, isSureMatch, matchContact, type MatchResult, type PhoneContact } from '../contacts/matchName';
import {
  PROBLEM_TEXT,
  type ConfirmInfo,
  type DoneInfo,
  type DoorAction,
  type PlannerAnswer,
  type Problem,
  type V1Button,
  type V1Deps,
  type V1Event,
  type V1Phase,
  type V1View,
} from './v1Session';
import { ACTS_FOR, turnMessage, type TurnAct, type TurnState } from './turnPrompt';
import {
  choosePick,
  contactAnswer,
  dropLead,
  groundedSlots,
  isCancel,
  isClosing,
  isGreeting,
  isRepeat,
  isWait,
  looksNonEnglish,
  plain,
  quickChange,
  quickNo,
  quickYes,
  tidyPlan,
  yesGuard,
  type Pick,
} from './quick';
import { aboutAnswer } from './aboutMe';
import { ANYTHING_ELSE, CAN_DO_SENTENCE, E2_TEXT } from './sayings';

export const V2_VERSION = 'v2.1 (S9 Part 1, 27 Nov 2026)';
export const AUTO_LISTENS_V2 = 10; // the mic opens by itself at most this often per command (no endless loops)
export const MAX_ERRORS = 3; // errors in a row at one question before the mic stops opening (Google: 2–3)

export type TurnAnswer = { act: TurnAct | null; raw: string; ms: number; timedOut?: boolean };

export type V2Deps = Omit<V1Deps, 'complete'> & {
  plan: (text: string) => Promise<PlannerAnswer>; // a new command (V2 prompt + B3 plan grammar)
  turn: (state: TurnState, message: string) => Promise<TurnAnswer>; // a reply (V2 prompt + turn grammar)
};

export type V2Event =
  | V1Event
  | { kind: 'turn'; state: TurnState; message: string; raw: string; ms: number; act: TurnAct | null }
  | { kind: 'quick'; state: TurnState; act: string; note: string }
  | { kind: 'code'; code: string; note: string };

type ReplyKind = NonNullable<V1View['listeningFor']>;
const LISTEN_FOR: Partial<Record<V1Phase, ReplyKind | null>> = {
  confirm: 'confirm',
  choose: 'choose',
  ask: 'ask',
  notUnderstood: 'again',
  nothingHeard: null,
  listening: null,
  // S9 Part 1.4: after an answer or a finished task, the mic opens once more ("Anything else?")
  answer: null,
  time: null,
  done: null,
};
const stateOf = (k: ReplyKind | null): TurnState => (k === 'confirm' || k === 'choose' || k === 'ask' ? k : 'command');
const COULD_NOT_FINISH = new Set<Problem>(['dial', 'alarm', 'app', 'whatsapp', 'whatsappNumber', 'sms', 'maps', 'reminderDay']);
const capitalFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const join = (...parts: string[]) =>
  parts
    .filter(Boolean)
    .map((p) => (/[.?!…”]$/.test(p) ? p : `${p}.`))
    .join(' ');

// What SenseAgent can do (E4 and the 2nd step of the ladder: Bohus 2005 "FullHelp")
export const CAN_DO = CAN_DO_SENTENCE;
export { E2_TEXT };
const EXAMPLE: Record<string, string> = {
  message: 'For example: I am coming home.',
  time: 'For example: 7 AM.',
  title: 'For example: take my tablets.',
  destination: 'For example: the nearest hospital.',
  app: 'For example: WhatsApp.',
  contact: 'Please say the name the way it is saved in your contacts.',
};

// The words of a plan as one command (used after a change, so cleanPlan sees what the plan says)
function planSentence(plan: Plan): string {
  const s = plan.slots;
  switch (plan.intent) {
    case 'call_contact':
      return `Call ${s.contact ?? ''}`.trim();
    case 'send_message':
      return `${messageCommand(plan)}${s.message ? ` saying ${s.message}` : ''}`;
    case 'set_reminder':
      return `Remind me ${s.date === 'tomorrow' ? 'tomorrow ' : ''}to ${s.title ?? ''} at ${s.time ?? ''}`;
    case 'set_alarm':
      return `Set an alarm for ${s.time ?? ''}`;
    case 'navigate_to':
      return `Directions to ${s.destination ?? ''}`;
    case 'open_app':
      return `Open ${s.app ?? ''}`;
    default:
      return '';
  }
}
const cleanPlanV2 = (plan: Plan, heard: string): Plan => tidyPlan(cleanPlan(plan, heard));
const CONTACT_QUESTION = (intent: string) => (intent === 'send_message' ? 'Who should I send the message to?' : 'Who should I call?');

export class V2Session {
  private phase: V1Phase = 'closed';
  private micOpen = false;
  private listen: ReplyKind | null = null;
  private autoLeft = AUTO_LISTENS_V2;
  private errors = 0; // errors in a row at the current question (silence or not understood)

  private task: Plan | null = null; // what the user wants now
  private taskHeard = ''; // the words the task came from (for cleanPlan)
  private askSlot = '';
  private question = '';
  private confirmInfo: ConfirmInfo | null = null;
  private confirmSure = true;
  private options: PhoneContact[] = [];
  private contactPlan: Plan | null = null; // the call / message that needs a person
  private waitingCall: { plan: Plan; name: string } | null = null;
  private sayName = '';
  private timeSentence = '';
  private doneInfo: DoneInfo | null = null;
  private problem: Problem | null = null;
  private problemApp = '';
  private heardText = '';
  private contactsBlocked = false;
  private lastSay = '';
  private followUp = false; // the open mic is the "Anything else?" after an answer or a finished task
  private answerText = ''; // the answer about SenseAgent itself (phase 'answer')
  private chooseTotal = 0; // how many contacts fit the name ("I found 4 Qasims")

  readonly events: V2Event[] = [];

  constructor(private readonly deps: V2Deps) {}

  start(): V1View {
    this.startFresh();
    return this.view();
  }

  async hear(raw: string | null): Promise<V1View> {
    if (!this.micOpen) throw new Error(`hear() while the mic is closed (phase ${this.phase})`);
    const state = stateOf(this.listen);
    const follow = this.followUp;
    this.followUp = false;
    this.micOpen = false;
    this.listen = null;
    const words = raw ? cleanTranscript(raw) : '';
    if (!words) {
      if (follow) this.quietEnd(); // nothing more to do: like Google, the conversation just ends
      else this.noInput(state);
      return this.view();
    }
    this.heardText = words;
    if (follow) {
      // "Anything else?" → "No, thanks" ends; anything else is a new command (a fresh start)
      if (isClosing(words) || quickNo(words) || isCancel(words)) {
        this.close();
        return this.view();
      }
      this.autoLeft = AUTO_LISTENS_V2;
      this.errors = 0;
    }
    if (state === 'command') await this.newCommand(words);
    else await this.reply(state, words);
    return this.view();
  }

  async tap(button: V1Button, option?: number): Promise<V1View> {
    const p = this.phase;
    if (!this.buttons().includes(button)) throw new Error(`button "${button}" is not on the ${p} screen`);
    if (this.micOpen) {
      this.micOpen = false;
      this.listen = null;
    }
    switch (button) {
      case 'yes':
        await this.sayYes();
        break;
      case 'option':
        if (option === undefined || !this.options[option]) throw new Error('no such option');
        this.confirmContact(this.options[option]);
        break;
      case 'answer': // the mic button on a question: open the mic for THIS question (a tap, so it does not count)
        this.errors = 0;
        this.micOpen = true;
        this.listen = LISTEN_FOR[p] ?? null;
        this.lastSay = '';
        this.events.push({ kind: 'screen', phase: p, say: '', micOpen: true });
        break;
      case 'tryAgain':
      case 'speakAgain':
        this.startFresh();
        break;
      case 'allowContacts':
        await this.askForContacts();
        break;
      default: // no, cancel, home, ok, notNow: the screen closes
        this.show('closed', '', 'off');
    }
    return this.view();
  }

  // The user came back from Android Settings after turning contacts on: go on with the waiting call
  async contactsAllowed(): Promise<V1View> {
    if (this.phase !== 'contactsNeeded' || !(await this.deps.contacts.hasAccess())) return this.view();
    this.contactsBlocked = false;
    const waiting = this.waitingCall;
    this.waitingCall = null;
    if (waiting) await this.findContact(waiting.plan, waiting.name);
    return this.view();
  }

  // For the screen: is the contacts permission blocked ("Open settings" instead of "Allow")?
  get contactsAreBlocked(): boolean {
    return this.contactsBlocked;
  }

  view(): V1View {
    const v: V1View = {
      phase: this.phase,
      say: this.lastSay,
      micOpen: this.micOpen,
      listeningFor: this.micOpen ? this.listen : null,
      buttons: this.buttons(),
      heard: this.heardText,
    };
    if (this.phase === 'ask') v.question = this.question;
    if (this.phase === 'choose') v.options = [...this.options];
    if (this.phase === 'confirm' && this.confirmInfo) v.confirm = { ...this.confirmInfo };
    if (this.phase === 'done' && this.doneInfo) v.done = { ...this.doneInfo };
    if (this.phase === 'problem' && this.problem) v.problem = this.problem;
    if (this.phase === 'time') v.timeSentence = this.timeSentence;
    if (this.phase === 'answer') v.timeSentence = this.answerText; // the answer is shown like the time
    return v;
  }

  // ---------- Screens ----------
  private startFresh() {
    this.dropTask();
    this.autoLeft = AUTO_LISTENS_V2;
    this.errors = 0;
    this.phase = 'listening';
    this.micOpen = true;
    this.listen = null;
    this.lastSay = '';
    this.events.push({ kind: 'screen', phase: 'listening', say: '', micOpen: true });
  }

  private dropTask() {
    this.task = null;
    this.taskHeard = '';
    this.askSlot = '';
    this.question = '';
    this.confirmInfo = null;
    this.options = [];
    this.contactPlan = null;
    this.waitingCall = null;
  }

  // A new screen; after a question the mic opens by itself (at most AUTO_LISTENS_V2 times per command)
  private show(phase: V1Phase, say?: string, mic: 'auto' | 'off' = 'auto') {
    this.phase = phase;
    this.micOpen = false;
    this.listen = null;
    this.lastSay = say ?? this.defaultSay();
    if (mic === 'auto' && phase in LISTEN_FOR && this.autoLeft > 0) {
      this.autoLeft--;
      this.micOpen = true;
      this.listen = LISTEN_FOR[phase] ?? null;
    }
    this.followUp = this.micOpen && (phase === 'answer' || phase === 'time' || phase === 'done');
    this.events.push({ kind: 'screen', phase, say: this.lastSay, micOpen: this.micOpen });
  }

  private code(code: string, note: string) {
    this.events.push({ kind: 'code', code, note });
  }

  private showProblem(kind: Problem) {
    this.problem = kind;
    this.show('problem', undefined, 'off');
  }

  // Silence after "Anything else?": the screen stays, the mic closes, nothing more is said
  private quietEnd() {
    this.show(this.phase, '', 'off');
  }

  // "Wait" / "hold on": keep the question, listen again (not an error)
  private waitHere(state: TurnState) {
    this.code('wait', `user asked to wait at ${state}`);
    const phase: V1Phase = state === 'confirm' ? 'confirm' : state === 'choose' ? 'choose' : state === 'ask' ? 'ask' : 'listening';
    this.show(phase, 'Okay, take your time.');
  }

  private cancelTask() {
    this.dropTask();
    this.show('cancelled', 'Okay, I stopped. Nothing was done.', 'off');
  }

  // ---------- 1. A new command ----------
  private async newCommand(words: string) {
    this.dropTask();
    // "Who are you?", "Who made you?", "What can you do?": fixed answers, no model (S9 Part 1.5)
    const about = aboutAnswer(words);
    if (about) {
      this.code('about', about.topic);
      this.errors = 0;
      this.answerText = about.say;
      const next = about.topic === 'help' || about.topic === 'canDo' ? 'What would you like me to do?' : ANYTHING_ELSE;
      this.show('answer', `${about.say} ${next}`);
      return;
    }
    let answer: PlannerAnswer;
    try {
      answer = await this.deps.plan(repairCallWord(words));
    } catch {
      this.code('E13', 'planner error on a new command');
      this.showProblem('planner');
      return;
    }
    this.events.push({ kind: 'plan', text: words, raw: answer.raw, ms: answer.ms, plan: answer.plan });
    if (answer.timedOut) {
      this.code('E14', 'planner too slow');
      this.showProblem('slow');
      return;
    }
    if (!answer.plan) {
      this.code('E15', 'planner output not valid');
      this.commandNotUnderstood(words);
      return;
    }
    const plan = cleanPlanV2(answer.plan, words);
    if (plan.intent === 'unknown') {
      await this.notACommand(words);
      return;
    }
    this.errors = 0;
    await this.handlePlan(plan, words);
  }

  // The planner said "unknown": a name after "call"? a greeting? out of scope? or not understood?
  private async notACommand(words: string) {
    const contacts = await this.allContacts();
    const rescue = contacts.length ? callFromHeardText(words, contacts) : ({ kind: 'none' } as MatchResult);
    if (rescue.kind !== 'none') {
      this.events.push({ kind: 'quick', state: 'command', act: 'new_task', note: 'call + a saved name' });
      this.showMatch({ intent: 'call_contact', slots: {} }, '', rescue);
      return;
    }
    if (isClosing(words)) return this.close();
    if (isGreeting(words)) return this.chat();
    const act = await this.modelTurn('command', words);
    if (act === 'slow') return;
    if (act === 'failed') return this.commandNotUnderstood(words);
    if (act.act === 'chat') return this.chat();
    if (act.act === 'close') return this.close();
    if (act.act === 'out_of_scope') return this.outOfScope();
    return this.commandNotUnderstood(words);
  }

  private chat() {
    this.code('chat', 'greeting answered');
    if (this.autoLeft === 0) return this.show('notUnderstood', 'Hello! Tap Try again and tell me what to do.', 'off');
    this.show('listening', 'Hello! What can I do for you?');
  }

  private close() {
    this.code('E10', 'natural closing');
    this.dropTask();
    this.show('closed', 'Okay. Goodbye.', 'off');
  }

  private outOfScope() {
    this.code('E4', 'out of scope');
    this.errors++;
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopCommand();
    this.show('notUnderstood', `Sorry, I can’t do that yet. ${CAN_DO} What would you like me to do?`);
  }

  // Ladder at the command level (Reliability plan §4.1): example → what I can do → stop
  private commandNotUnderstood(words: string) {
    const other = looksNonEnglish(words);
    this.code(other ? 'E2' : 'E3', 'command not understood');
    this.errors++;
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopCommand();
    if (other) return this.show('notUnderstood', E2_TEXT);
    if (this.errors === 1) return this.show('notUnderstood', 'Sorry, I didn’t catch that. You can say, for example: Call Abbu.');
    this.show('notUnderstood', `${CAN_DO} What would you like?`);
  }

  private stopCommand() {
    this.show('notUnderstood', 'Sorry, I still could not understand, so I stopped. Nothing was done. Tap Try again when you are ready.', 'off');
  }

  // ---------- 2. Silence (E1) ----------
  private noInput(state: TurnState) {
    this.code('E1', `no speech (${state})`);
    this.errors++;
    if (state === 'command') {
      if (this.errors >= MAX_ERRORS || this.autoLeft === 0) {
        this.show('nothingHeard', 'I didn’t hear anything, so I stopped. Tap Try again when you are ready.', 'off');
        return;
      }
      this.show(
        'nothingHeard',
        this.errors === 1 ? 'I didn’t hear anything. What would you like me to do?' : 'I still didn’t hear you. Hold the phone close and say, for example: What time is it?',
      );
      return;
    }
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopAtQuestion(state);
    this.reAsk(state, 'silence');
  }

  // ---------- 3. A reply to a question ----------
  private async reply(state: TurnState, words: string) {
    // "Forget it, call Abbu" / "No wait, take me to …": stop this task, the rest is a new command
    const drop = dropLead(words);
    if (drop) {
      this.events.push({ kind: 'quick', state, act: drop.rest ? 'new_task' : 'cancel', note: 'stop words first' });
      this.code('E8', 'task switched or stopped');
      if (!drop.rest) return this.cancelTask();
      return this.newCommand(drop.rest);
    }
    const quick = await this.quickAct(state, words);
    if (quick) return quick();
    const act = await this.modelTurn(state, words);
    if (act === 'slow') return;
    if (act === 'failed') return this.safeMode(state, words);
    return this.apply(state, act, words);
  }

  // Plain answers that need no model call. Returns the step to run, or null.
  private async quickAct(state: TurnState, words: string): Promise<(() => void | Promise<void>) | null> {
    const note = (act: string, why: string) => this.events.push({ kind: 'quick', state, act, note: why });
    if (isRepeat(words)) {
      note('repeat', 'asked to hear it again');
      return () => this.reAsk(state, 'repeat');
    }
    if (isWait(words)) {
      note('wait', 'asked to wait');
      return () => this.waitHere(state);
    }
    if (state === 'confirm') {
      if (quickYes(words)) {
        note('yes', 'plain yes');
        return () => this.sayYes();
      }
      if (quickNo(words)) {
        note('no', 'plain no');
        return () => this.sayNo();
      }
      if (isCancel(words)) {
        note('cancel', 'cancel words');
        return () => this.cancelTask();
      }
      // The user is the boss: a clear new person / message / app (no model needed)
      const task = this.task;
      const change = task ? quickChange(task, words, await this.allContacts()) : null;
      if (change) {
        note('change', Object.keys(change).join(', '));
        return () => this.change(change, words);
      }
      // "No, 7 AM" / "No, take me to …": the v1 correction rules are good at these (S8: 91.7%)
      if (task && !['send_message', 'call_contact'].includes(task.intent) && /^\s*(no|nope|wrong|not)\b/i.test(words) && plain(words).split(' ').length >= 2) {
        note('change', 'v1 correction rules');
        return () => this.v1Correction(words);
      }
      return null;
    }
    if (state === 'choose') {
      // "Use SMS" / "the message is …" while choosing the person: change that, keep asking
      const task = this.task;
      const change = task ? quickChange(task, words, await this.allContacts()) : null;
      if (change && !change.contact) {
        note('change', Object.keys(change).join(', '));
        return () => this.change(change, words);
      }
      const pick = choosePick(words, this.options, await this.allContacts());
      if (!pick) return null;
      note(pick.kind === 'cancel' ? 'cancel' : 'pick', pick.kind === 'index' ? `option ${pick.index + 1}` : pick.kind === 'person' ? `another person: ${pick.name}` : 'cancel');
      return () => this.applyPick(pick, words);
    }
    if (state === 'ask') {
      if (isCancel(words) || quickNo(words)) {
        note('cancel', 'cancel words');
        return () => this.cancelTask();
      }
      if (this.askSlot === 'contact') {
        const name = contactAnswer(words, await this.allContacts());
        if (name) {
          note('answer', `a saved name: ${name}`);
          return () => this.useAnswer({ contact: name }, words);
        }
      }
    }
    return null;
  }

  // The model reads the reply with the task (one call, the same system prompt every time)
  private async modelTurn(state: TurnState, words: string): Promise<TurnAct | 'failed' | 'slow'> {
    const message = turnMessage(state === 'command' ? null : this.task, this.asked(state), words);
    let answer: { act: TurnAct | null; raw: string; ms: number; timedOut?: boolean };
    try {
      answer = await this.deps.turn(state, message);
    } catch {
      this.code('E13', 'model error: safe mode');
      return 'failed';
    }
    this.events.push({ kind: 'turn', state, message, raw: answer.raw, ms: answer.ms, act: answer.act });
    if (answer.timedOut) {
      this.code('E14', 'model too slow');
      this.showProblem('slow');
      return 'slow';
    }
    if (!answer.act || !ACTS_FOR[state].includes(answer.act.act)) {
      this.code('E15', 'model output not valid: safe mode');
      return 'failed';
    }
    return answer.act;
  }

  private async apply(state: TurnState, act: TurnAct, words: string) {
    switch (act.act) {
      case 'yes':
        // Safety rule 1: the model's yes counts only if the words are a clear yes (yesGuard)
        if (state === 'confirm' && yesGuard(words, this.asked('confirm'))) return this.sayYes();
        this.code('E9', 'yes not clear enough: asked again');
        return this.notUnderstood(state, words);
      case 'no':
        return state === 'confirm' ? this.sayNo() : this.cancelTask();
      case 'cancel':
        return this.cancelTask();
      case 'repeat':
        return this.reAsk(state, 'repeat');
      case 'new_task':
        return this.newTaskFromAct(state, act, words);
      case 'change':
        return this.change(act.slots, words);
      case 'answer':
        return this.useAnswer(act.slots, words);
      case 'pick':
        return this.pickFromModel(act.slots, words);
      default:
        return this.notUnderstood(state, words);
    }
  }

  // "No" at a "Did you mean …?" question = wrong person → ask for the person; otherwise stop
  private sayNo() {
    const plan = this.task;
    if (plan && !this.confirmSure && (plan.intent === 'call_contact' || plan.intent === 'send_message')) {
      const { contact: _drop, ...rest } = plan.slots;
      this.task = { intent: plan.intent, slots: rest };
      this.askFor('contact', CONTACT_QUESTION(plan.intent), 'Okay.');
      return;
    }
    this.cancelTask();
  }

  private async newTaskFromAct(state: TurnState, act: TurnAct, words: string) {
    const { position: _p, ...slots } = act.slots;
    const plan = cleanPlanV2({ intent: act.intent ?? 'unknown', slots }, words);
    // The same action with new details is a change, not a new task ("no, send it to Ali instead")
    if (this.task && plan.intent === this.task.intent) return this.change(plan.slots, words);
    this.code('E8', 'new task in the middle');
    this.dropTask();
    this.errors = 0;
    if (plan.intent === 'unknown') return this.commandNotUnderstood(words);
    await this.handlePlan(plan, words);
  }

  // Change some details of the task, then ask again (Google: one-step correction)
  private async change(slots: Record<string, string>, words: string) {
    const task = this.task;
    if (!task) return this.notUnderstood('confirm', words);
    const checked = groundedSlots(slots, words);
    delete checked.position;
    if (!Object.keys(checked).length) {
      // Nothing the user really said: the v1 correction rules read the reply instead
      this.code('safe', 'model change not found in the words: v1 correction rules');
      return this.v1Correction(words);
    }
    const merged: Plan = { intent: task.intent, slots: { ...task.slots, ...checked } };
    const heard = planSentence(merged);
    await this.handlePlan(cleanPlanV2(merged, heard), heard);
  }

  // The answer to "What time…?", "What should the message say?", "Who should I call?"
  private async useAnswer(slots: Record<string, string>, words: string) {
    const task = this.task;
    if (!task) return this.notUnderstood('ask', words);
    const need = this.askSlot;
    const checked = groundedSlots(slots, words);
    if (!checked[need]) {
      if (need === 'contact') return this.notUnderstood('ask', words);
      // v1's way: the planner reads the first command and the answer together
      this.code('safe', 'answer not found in the words: planner reads both sentences');
      return this.planBoth(`${this.taskHeard} ${words}`, words);
    }
    const merged: Plan = { intent: task.intent, slots: { ...task.slots, ...checked } };
    const heard = `${this.taskHeard} ${words}`;
    await this.handlePlan(cleanPlanV2(merged, heard), heard);
  }

  private async planBoth(text: string, words: string) {
    let answer: PlannerAnswer;
    try {
      answer = await this.deps.plan(repairCallWord(text));
    } catch {
      this.code('E13', 'planner error');
      return this.showProblem('planner');
    }
    this.events.push({ kind: 'plan', text, raw: answer.raw, ms: answer.ms, plan: answer.plan });
    if (answer.timedOut) {
      this.code('E14', 'planner too slow');
      return this.showProblem('slow');
    }
    const plan = answer.plan ? cleanPlanV2(answer.plan, text) : null;
    if (!plan || plan.intent === 'unknown') return this.notUnderstood('ask', words);
    await this.handlePlan(plan, text);
  }

  private async pickFromModel(slots: Record<string, string>, words: string) {
    const n = this.options.length;
    const pos = slots.position?.toLowerCase();
    if (pos) {
      const i = pos === 'last' ? n - 1 : Number.parseInt(pos, 10) - 1;
      if (i >= 0 && i < n) return this.confirmContact(this.options[i]);
    }
    const name = slots.contact;
    if (name && groundedSlots({ contact: name }, words).contact) {
      const result = matchContact(name, await this.allContacts());
      if (result.kind !== 'none') return this.applyPick({ kind: 'person', name, result }, words);
      return this.notUnderstood('choose', words, `I couldn’t find ${name} in your contacts.`);
    }
    return this.notUnderstood('choose', words);
  }

  private applyPick(pick: Pick, words: string) {
    if (pick.kind === 'cancel') return this.cancelTask();
    if (pick.kind === 'index') return this.confirmContact(this.options[pick.index]);
    // Someone who was not in the list (S8 finding F8; phone test 26 Nov "none of these, …")
    this.code('E6', 'a person who was not offered');
    const listed = pick.result.kind === 'one' ? this.options.findIndex((o) => o.id === (pick.result as { contact: PhoneContact }).contact.id) : -1;
    if (listed >= 0) return this.confirmContact(this.options[listed]);
    if (pick.result.kind === 'one') return this.confirmContact(pick.result.contact, isSureMatch(pick.name, pick.result.contact));
    if (pick.result.kind === 'several') {
      this.sayName = pick.name;
      this.options = pick.result.options;
      this.chooseTotal = pick.result.total ?? pick.result.options.length;
      this.errors = 0;
      return this.show('choose');
    }
    return this.notUnderstood('choose', words);
  }

  // ---------- 4. Safe mode: the model failed in the middle of a task → v1 rules for this reply ----------
  private async safeMode(state: TurnState, words: string) {
    this.code('safe', 'v1 rules read this reply');
    if (state === 'confirm') return this.v1Correction(words);
    if (state === 'choose') {
      const pick = choosePick(words, this.options, await this.allContacts());
      return pick ? this.applyPick(pick, words) : this.notUnderstood('choose', words);
    }
    if (state === 'ask') {
      if (this.askSlot === 'contact') {
        const name = contactAnswer(words, await this.allContacts());
        return name ? this.useAnswer({ contact: name }, words) : this.notUnderstood('ask', words);
      }
      return this.planBoth(`${this.taskHeard} ${words}`, words);
    }
    this.commandNotUnderstood(words);
  }

  // The v1 rules at "…? Say yes or no." (SpeakScreen answerConfirm), with the S9 fixes F6 and P4
  private async v1Correction(words: string) {
    const base = this.task;
    const aboutPerson = base?.intent === 'send_message' || base?.intent === 'call_contact';
    const contacts = aboutPerson ? await this.allContacts() : [];
    const isContact = (n: string) => contacts.length > 0 && matchContact(n, contacts).kind !== 'none';
    let reply = classifyReply(words);
    if (reply.kind === 'unclear' && aboutPerson && isContact(words)) reply = { kind: 'correction', text: words.trim().replace(/[.!?]+$/, '') };
    if (reply.kind === 'yes') return this.sayYes();
    if (reply.kind === 'no') return this.sayNo();
    if (reply.kind === 'unclear' || !base) return this.notUnderstood('confirm', words);
    const fix = applyCorrection(base, reply.text, isContact);
    if (fix.kind === 'plan') {
      const heard = planSentence(fix.plan);
      return this.handlePlan(cleanPlanV2(fix.plan, heard), heard);
    }
    return this.newCommand(fix.text);
  }

  // ---------- 5. The ladder at a question (Google: errors; Bohus 2005) ----------
  private notUnderstood(state: TurnState, words: string, prefix = '') {
    if (state === 'command') return this.commandNotUnderstood(words);
    const other = looksNonEnglish(words);
    this.code(other ? 'E2' : 'E3', `not understood at ${state}`);
    this.errors++;
    if (this.errors >= MAX_ERRORS || this.autoLeft === 0) return this.stopAtQuestion(state);
    this.reAsk(state, other ? 'english' : 'nomatch', prefix);
  }

  // The same question again, NOT word for word (Google): 1st short, 2nd with options or an example
  private reAsk(state: TurnState, why: 'silence' | 'nomatch' | 'english' | 'repeat', prefix = '') {
    const opener = why === 'silence' ? 'Sorry, I didn’t hear you.' : why === 'english' ? 'Sorry, I understand English only.' : why === 'nomatch' ? 'Sorry, I didn’t catch that.' : '';
    const second = why !== 'repeat' && this.errors >= 2;
    let say = '';
    if (state === 'confirm') {
      const q = this.confirmInfo?.question ?? '';
      say = why === 'repeat' ? `${q} Say yes or no.` : second ? `${q} You can say yes, no, or ${this.changeHint()}.` : `${opener} ${q} Please say yes or no.`;
    } else if (state === 'choose') {
      const names = this.options.map((o) => spokenName(o.name));
      const numbered = names.map((n, i) => `${['first', 'second', 'third', 'fourth', 'fifth'][i] ?? `number ${i + 1}`}: ${n}`).join('; ');
      say = second ? `Please say first, second${names.length > 2 ? ' or third' : ''}, or say the full name. ${numbered}.` : why === 'repeat' ? this.defaultSay('choose') : `${opener} Which one? ${names.join(', ')}? Or say the full name.`;
    } else {
      const q = this.question;
      say = why === 'repeat' ? q : second ? `${q} ${EXAMPLE[this.askSlot] ?? ''}`.trim() : `${opener} ${q}`;
    }
    const phase: V1Phase = state === 'confirm' ? 'confirm' : state === 'choose' ? 'choose' : 'ask';
    this.show(phase, [prefix, say.trim()].filter(Boolean).join(' '));
  }

  private changeHint(): string {
    switch (this.task?.intent) {
      case 'send_message':
        return 'tell me what to change, like the message or the person';
      case 'call_contact':
        return 'say the name of the person you want';
      case 'set_alarm':
      case 'set_reminder':
        return 'tell me the right time';
      case 'navigate_to':
        return 'tell me the right place';
      default:
        return 'tell me what to change';
    }
  }

  // 3rd error: the mic stops opening by itself; the question and its buttons stay (+ a mic button)
  private stopAtQuestion(state: TurnState) {
    this.code('ladder', `stopped at ${state} after ${this.errors} errors`);
    if (state === 'confirm') return this.show('confirm', `I will wait. ${this.confirmInfo?.question ?? ''} Tap Yes or No, or tap the microphone to answer.`, 'off');
    if (state === 'choose') return this.show('choose', 'I will wait. Tap the name you want, or tap the microphone to answer.', 'off');
    this.show('ask', `I will wait. ${this.question} Tap Answer when you are ready.`, 'off');
  }

  // ---------- 6. What to do with a plan (same rules as v1: SpeakScreen part 6) ----------
  private async handlePlan(plan: Plan, heard: string) {
    this.task = plan;
    this.taskHeard = heard;
    const next = decideNext(plan, this.deps.now());
    switch (next.kind) {
      case 'time':
        this.timeSentence = next.sentence;
        this.dropTask();
        this.show('time', `${next.sentence} ${ANYTHING_ELSE}`);
        return;
      case 'notUnderstood':
        return this.commandNotUnderstood(heard);
      case 'ask':
        return this.askFor(next.slot, next.question);
      case 'findContact':
        return this.findContact(plan, next.name);
      case 'confirm': {
        const s = plan.slots;
        if (plan.intent === 'set_reminder' && !reminderFitsClock(s.time, s.date, this.deps.now())) return this.showProblem('reminderDay');
        const action: DoorAction =
          plan.intent === 'set_alarm'
            ? { type: 'alarm', time: s.time }
            : plan.intent === 'open_app'
              ? { type: 'openApp', app: s.app }
              : plan.intent === 'set_reminder'
                ? { type: 'reminder', time: s.time, title: s.title }
                : plan.intent === 'navigate_to'
                  ? { type: 'maps', destination: s.destination }
                  : { type: 'show', summary: next.summary };
        return this.askConfirm({ question: next.question, detail: '', action }, true);
      }
    }
  }

  private askFor(slot: string, question: string, prefix = '', sameQuestion = false) {
    if (sameQuestion) {
      this.errors++;
      if (this.errors >= MAX_ERRORS || this.autoLeft === 0) {
        this.askSlot = slot;
        this.question = question;
        return this.stopAtQuestion('ask');
      }
    } else this.errors = 0;
    this.askSlot = slot;
    this.question = question;
    this.show('ask', prefix ? `${prefix} ${question}` : question);
  }

  private askConfirm(info: ConfirmInfo, sure: boolean) {
    this.confirmInfo = info;
    this.confirmSure = sure;
    this.errors = 0;
    this.show('confirm');
  }

  // ---------- 7. Contacts ----------
  private async allContacts(): Promise<PhoneContact[]> {
    try {
      return (await this.deps.contacts.hasAccess()) ? await this.deps.contacts.read() : [];
    } catch {
      return [];
    }
  }

  private async findContact(plan: Plan, name: string) {
    if (!(await this.deps.contacts.hasAccess())) {
      this.waitingCall = { plan, name };
      this.code('E11', 'contacts permission needed');
      this.show('contactsNeeded', undefined, 'off');
      return;
    }
    try {
      const contacts = await this.deps.contacts.read();
      this.showMatch(plan, name, matchContact(name, contacts));
    } catch {
      this.code('E11', 'contacts could not be read');
      this.showProblem('contacts');
    }
  }

  private showMatch(plan: Plan, name: string, result: MatchResult) {
    const wasAskingPerson = this.phase === 'ask' && this.askSlot === 'contact';
    this.sayName = name;
    this.contactPlan = plan;
    this.task = plan;
    if (result.kind === 'one') return this.confirmContact(result.contact, isSureMatch(name, result.contact));
    if (result.kind === 'several') {
      this.code('E6', 'several contacts fit');
      this.options = result.options;
      this.chooseTotal = result.total ?? result.options.length;
      this.errors = 0;
      return this.show('choose');
    }
    // E7: nobody with that name → ask for the person again; the rest of the task is kept
    this.code('E7', 'contact not found');
    const { contact: _c, ...rest } = plan.slots;
    this.task = { intent: plan.intent, slots: rest };
    this.askFor('contact', CONTACT_QUESTION(plan.intent), name ? `I couldn’t find ${spokenName(name)} in your contacts.` : '', wasAskingPerson);
  }

  private confirmContact(contact: PhoneContact, sure = true) {
    const plan = this.contactPlan ?? this.task ?? { intent: 'call_contact' as const, slots: {} };
    const who = spokenName(contact.name);
    this.task = { intent: plan.intent, slots: { ...plan.slots, contact: contact.name } };
    if (plan.intent === 'send_message') {
      this.askConfirm(
        {
          question: sure ? confirmQuestion(plan, who) : `Did you mean ${who}? ${confirmQuestion(plan, 'this person')}`,
          detail: contact.number,
          action: { type: 'message', app: messageApp(plan), name: contact.name, number: contact.number, text: plan.slots.message },
        },
        sure,
      );
      return;
    }
    this.askConfirm(
      {
        question: sure ? `Call ${who}?` : `Did you mean ${who}? Call this person?`,
        detail: contact.number,
        action: { type: 'dial', name: contact.name, number: contact.number },
      },
      sure,
    );
  }

  private async askForContacts() {
    if (this.contactsBlocked) return;
    const answer = await this.deps.contacts.ask();
    if (answer === 'granted') {
      const waiting = this.waitingCall;
      this.waitingCall = null;
      if (waiting) await this.findContact(waiting.plan, waiting.name);
    } else {
      if (answer === 'blocked') this.contactsBlocked = true;
      this.code('E11', `contacts ${answer}`);
      this.show('contactsNeeded', undefined, 'off');
    }
  }

  // ---------- 8. Yes: open the direct door ----------
  private async sayYes() {
    const action = this.confirmInfo?.action;
    if (!action) return;
    if (action.type === 'show') {
      return this.finish({ title: 'I understood', text: action.summary, sub: 'Doing this for you comes in the next version of SenseAgent. Nothing was changed on your phone.' }, true);
    }
    const result = await this.deps.door(action);
    this.events.push({ kind: 'door', action, result });
    if (action.type === 'dial') {
      if (result !== 'ok') return this.showProblem('dial');
      return this.finish({ title: `Calling ${action.name}`, text: 'I opened your phone app with the number.', sub: 'Press the green call button to start the call.' });
    }
    if (action.type === 'alarm') {
      if (result !== 'ok') return this.showProblem('alarm');
      return this.finish({ title: `Alarm set for ${speakTime(action.time)}`, text: `It will ring ${nextRingDay(action.time, this.deps.now())}.`, sub: 'It is in your phone’s Clock app.' }, true);
    }
    if (action.type === 'reminder') {
      if (result !== 'ok') return this.showProblem('alarm');
      return this.finish({
        title: `Reminder set for ${nextRingDay(action.time, this.deps.now())} at ${speakTime(action.time)}`,
        text: `An alarm called “${capitalFirst(action.title)}” will ring.`,
        sub: 'It is in your phone’s Clock app.',
      }, true);
    }
    if (action.type === 'message') {
      const who = spokenName(action.name);
      if (action.app === 'sms') {
        if (result !== 'ok') return this.showProblem('sms');
        return this.finish({ title: 'Messages is open', text: `Your message to ${who} is typed in.`, sub: 'Press Send to send it.' });
      }
      if (result !== 'ok') {
        // E12: WhatsApp missing or this number cannot use WhatsApp → offer SMS (asked first, never automatic)
        this.code('E12', `WhatsApp ${result}`);
        const why = result === 'badNumber' ? 'This number cannot use WhatsApp.' : 'I could not open WhatsApp on this phone.';
        if (this.task) this.task = { ...this.task, slots: { ...this.task.slots, app: 'sms' } };
        return this.askConfirm({ question: `${why} Send it as an SMS to ${who} instead: “${action.text}”?`, detail: action.number, action: { ...action, app: 'sms' } }, true);
      }
      return this.finish({ title: 'WhatsApp is open', text: `Your message to ${who} is typed in.`, sub: 'Press the Send button at the bottom right to send it.' });
    }
    if (action.type === 'maps') {
      if (result !== 'ok') return this.showProblem('maps');
      return this.finish({ title: 'Google Maps is open', text: `Directions to ${action.destination}.`, sub: 'Google Maps uses the internet for directions.' });
    }
    if (action.type === 'openApp') {
      if (result !== 'ok') {
        this.problemApp = appName(action.app);
        return this.showProblem('app');
      }
      return this.finish({ title: `Opened ${appName(action.app)}`, text: '', sub: '' });
    }
  }

  // listenAfter: SenseAgent is still on the screen (alarm, reminder), so it asks "Anything else?" and
  // listens once more. Not after a call, WhatsApp, SMS, Maps or another app: that app is now in front.
  private finish(info: DoneInfo, listenAfter = false) {
    this.doneInfo = info;
    this.dropTask();
    if (listenAfter) this.show('done', `${this.defaultSay('done')} ${ANYTHING_ELSE}`);
    else this.show('done', undefined, 'off');
  }

  // What the user was asked (the "Asked:" line for the model)
  private asked(state: TurnState): string {
    if (state === 'confirm') return `${this.confirmInfo?.question ?? ''} Say yes or no.`;
    if (state === 'choose') return `Which one? ${this.options.map((o, i) => `${i + 1}. ${spokenName(o.name)}`).join(', ')}`;
    if (state === 'ask') return this.question;
    return '';
  }

  // ---------- 9. Buttons and default words of each screen ----------
  private buttons(): V1Button[] {
    if (this.micOpen) {
      if (this.listen === 'confirm') return ['yes', 'no'];
      if (this.listen === 'choose') return ['option', 'cancel'];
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
        return ['option', 'cancel', 'answer']; // v2: a mic button, so a voice-only user is never stuck (F3)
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

  private defaultSay(phase: V1Phase = this.phase): string {
    switch (phase) {
      case 'confirm':
        return `${this.confirmInfo?.question ?? ''} Say yes or no.`;
      case 'ask':
        return this.question;
      case 'choose': {
        const names = this.options.map((o) => spokenName(o.name));
        const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0] ?? '';
        // More people fit than are offered (phone test 26 Nov: four Qasims): say so, and that any full name works
        if (this.chooseTotal > names.length) {
          const who = this.sayName ? `people called ${spokenName(this.sayName)}` : 'matching contacts';
          return `I found ${this.chooseTotal} ${who}. The first ${names.length} are ${list}. Which one? Or say the full name.`;
        }
        return `Which one? ${list}? Say the name.`;
      }
      case 'time':
        return join(this.timeSentence, 'From your phone’s clock.');
      case 'answer':
        return this.answerText;
      case 'contactsNeeded':
        return join(
          'Contacts needed',
          this.contactsBlocked
            ? 'Contacts are turned off for SenseAgent. Tap Open settings, then Permissions, then Contacts, and choose Allow.'
            : 'To call or message people by name, SenseAgent needs to read the contacts on this phone.',
          'Your contacts stay on this phone. Nothing is sent to the internet.',
        );
      case 'done':
        return join(this.doneInfo?.title ?? '', this.doneInfo?.text ?? '', this.doneInfo?.sub ?? '');
      case 'cancelled':
        return 'Okay, nothing was done.';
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

// For the bench and the tests: which words were plain enough for the quick path?
export const _forTests = { plainWords: plain };
