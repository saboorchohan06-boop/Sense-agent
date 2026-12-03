// src/agent/v1Session.ts
// S8 (27 Nov 2026): the v1 conversation rules of the Speak screen, moved into ONE plain module.
// Why:
//   1. The PC test bench (bench/) runs hundreds of conversations through the SAME rules the phone
//      uses, so the v1 baseline numbers are about the real app, not a copy written from memory.
//   2. In S9 this becomes the "safe mode" of the v2 agent (error E13: if the LLM loop breaks,
//      the old rules still work, and they still confirm before acting).
// It follows SpeakScreen.tsx step by step; the "SpeakScreen:" comments say which part.
// SpeakScreen itself is NOT changed in S8: the phone keeps working exactly as before.
// Pure logic: no microphone, no screen, no Android. The phone parts come in through `deps`
// (Module 2 planner, contacts, the "direct doors", the clock), so the PC can give fake ones.
import type { Plan } from '../llm/prompt';
import { cleanTranscript } from '../audio/listening';
import {
  cleanPlan,
  confirmQuestion,
  decideNext,
  fillContact,
  looksLikeNewCommand,
  messageApp,
  messageCommand,
  nextRingDay,
  reminderFitsClock,
  repairCallWord,
  speakTime,
  spokenName,
  appName,
} from '../flow/planFlow';
import { applyCorrection, classifyReply, pickOption } from '../flow/reply';
import { callFromHeardText, isSureMatch, matchContact, type MatchResult, type PhoneContact } from '../contacts/matchName';

// ---------- Types (same names as in SpeakScreen.tsx) ----------
export type V1Phase =
  | 'listening' // the mic is open for a new command (or after "Answer" / "Try again")
  | 'time'
  | 'ask'
  | 'contactsNeeded'
  | 'choose'
  | 'confirm'
  | 'notFound'
  | 'notUnderstood'
  | 'done'
  | 'cancelled'
  | 'nothingHeard'
  | 'problem'
  | 'closed' // the user left the Speak screen (Back, Home, Cancel, OK, No, Not now)
  | 'answer'; // S9 (v2 only): SenseAgent answered a question about itself ("Who made you?")

export type Problem =
  | 'mic'
  | 'speech'
  | 'slow'
  | 'planner'
  | 'contacts'
  | 'dial'
  | 'alarm'
  | 'app'
  | 'whatsapp'
  | 'whatsappNumber'
  | 'sms'
  | 'maps'
  | 'reminderDay';

// What "Yes" on the Confirm screen will do (SpeakScreen: type Action)
export type DoorAction =
  | { type: 'dial'; name: string; number: string }
  | { type: 'alarm'; time: string }
  | { type: 'openApp'; app: string }
  | { type: 'message'; app: 'whatsapp' | 'sms'; name: string; number: string; text: string }
  | { type: 'maps'; destination: string }
  | { type: 'reminder'; time: string; title: string }
  | { type: 'show'; summary: string };

// How a door answered: opened, or why not (dial / alarm / SMS / Maps / apps only say yes or no)
export type DoorResult = 'ok' | 'failed' | 'badNumber' | 'notInstalled';

export type ConfirmInfo = { question: string; detail: string; action: DoorAction };
export type DoneInfo = { title: string; text: string; sub: string };

// Buttons the screen shows (only the ones that change the conversation)
export type V1Button =
  | 'yes'
  | 'no'
  | 'option'
  | 'answer'
  | 'tryAgain'
  | 'speakAgain'
  | 'cancel'
  | 'home'
  | 'ok'
  | 'allowContacts'
  | 'notNow';

type ReplyKind = 'confirm' | 'choose' | 'ask' | 'again';

// Module 2's answer for one text: runCommand(getPlanner(), text, true) on the phone
export type PlannerAnswer = {
  plan: Plan | null;
  raw: string;
  ms: number;
  timedOut?: boolean; // the bench's fault injection: "this took longer than 30 s" (SpeakScreen: watchSlowWork)
};

export type V1Deps = {
  complete: (text: string) => Promise<PlannerAnswer>;
  contacts: {
    hasAccess: () => Promise<boolean>;
    read: () => Promise<PhoneContact[]>;
    ask: () => Promise<'granted' | 'denied' | 'blocked'>;
  };
  door: (action: DoorAction) => Promise<DoorResult>;
  now: () => Date;
};

export type V1View = {
  phase: V1Phase;
  say: string; // what SenseAgent says for this screen (SpeakScreen: voiceLine)
  micOpen: boolean; // the mic is open now (by itself after a question, or after Answer / Try again)
  listeningFor: ReplyKind | null; // which question the open mic answers (null = a new command)
  buttons: V1Button[];
  heard: string;
  question?: string;
  options?: PhoneContact[];
  confirm?: ConfirmInfo;
  done?: DoneInfo;
  problem?: Problem;
  timeSentence?: string;
};

export type V1Event =
  | { kind: 'screen'; phase: V1Phase; say: string; micOpen: boolean }
  | { kind: 'plan'; text: string; raw: string; ms: number; plan: Plan | null }
  | { kind: 'door'; action: DoorAction; result: DoorResult };

// ---------- Constants (SpeakScreen.tsx) ----------
// Talk back: how many times per command the mic may open BY ITSELF after a question
export const AUTO_LISTENS = 4;
const REPLY_FOR: Partial<Record<V1Phase, ReplyKind>> = {
  confirm: 'confirm',
  choose: 'choose',
  ask: 'ask',
  notUnderstood: 'again',
};

export const PROBLEM_TEXT: Record<Problem, string> = {
  mic: 'The microphone did not work. Nothing was done.',
  speech: 'I could not turn your voice into words. Nothing was done.',
  slow: 'This took too long, so I stopped. Nothing was done.',
  planner: 'I could not work out what to do. Nothing was done.',
  contacts: 'I could not read your contacts. Nothing was done.',
  dial: 'I could not open the phone app. Nothing was done.',
  alarm: 'I could not set the alarm. Nothing was changed.',
  app: 'I could not open that app on this phone. Nothing was done.',
  whatsapp: 'I could not open WhatsApp. It may not be on this phone. Nothing was sent. You can say: send an SMS.',
  whatsappNumber: 'This contact’s number cannot be used for WhatsApp. Nothing was sent.',
  sms: 'I could not open the Messages app. Nothing was sent.',
  maps: 'I could not open Google Maps. Nothing was done.',
  reminderDay:
    'For now, a reminder rings the next time the clock reaches that time, and that is today, not tomorrow. Nothing was set. Please ask again later today.',
};
const COULD_NOT_FINISH = new Set<Problem>(['dial', 'alarm', 'app', 'whatsapp', 'whatsappNumber', 'sms', 'maps', 'reminderDay']);
const capitalFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// ---------- The session ----------
export class V1Session {
  // Everything the conversation needs to remember (SpeakScreen: state + refs)
  private phase: V1Phase = 'closed';
  private micOpen = false;
  private autoLeft = AUTO_LISTENS;
  private reply: { kind: ReplyKind; backTo: V1Phase } | null = null; // SpeakScreen: replyRef
  private pending: { plan: Plan; heard: string; slot: string } | null = null; // SpeakScreen: pendingRef
  private waitingCall: { plan: Plan; name: string } | null = null;
  private contactPlan: Plan | null = null;
  private confirmPlan: { plan: Plan; heard: string } | null = null;
  private confirmInfo: ConfirmInfo | null = null;
  private options: PhoneContact[] = [];
  private sayName = '';
  private question = '';
  private timeSentence = '';
  private doneInfo: DoneInfo | null = null;
  private problem: Problem | null = null;
  private problemApp = '';
  private heardText = '';
  private contactsBlocked = false;
  private lastSay = '';

  readonly events: V1Event[] = []; // every screen, plan and door, in order (the bench saves them)

  constructor(private readonly deps: V1Deps) {}

  // The Speak screen opens: the mic opens for a command (SpeakScreen: checkMicThenListen → beginListening)
  start(): V1View {
    this.autoLeft = AUTO_LISTENS;
    this.beginListening();
    return this.view();
  }

  // The mic closed. words = what the speech model wrote; null or '' = nothing was heard.
  // SpeakScreen: finishListening + transcribe (part 4)
  async hear(raw: string | null): Promise<V1View> {
    if (!this.micOpen) throw new Error(`hear() while the mic is closed (phase ${this.phase})`);
    this.micOpen = false;
    const words = raw ? cleanTranscript(raw) : '';
    if (!words) {
      if (!this.backToQuestion()) this.setPhase('nothingHeard'); // silence after a question → the question again
      return this.view();
    }
    this.heardText = words;
    // Talk back: these words answer the question that was just asked
    const reply = this.reply;
    this.reply = null;
    if (reply?.kind === 'confirm') {
      await this.answerConfirm(words);
      return this.view();
    }
    if (reply?.kind === 'choose') {
      this.answerChoose(words);
      return this.view();
    }
    const pending = this.pending;
    this.pending = null;
    if (pending && pending.slot === 'contact' && !looksLikeNewCommand(words)) {
      // Answer to "Who should I call?": the words ARE the name
      await this.handlePlan(fillContact(pending.plan, words), `${pending.heard} ${words}`);
    } else if (pending && pending.slot !== 'contact') {
      // Answer to "What time…?" etc.: Qwen reads both sentences together
      await this.planWords(`${pending.heard} ${words}`);
    } else {
      await this.planWords(words);
    }
    return this.view();
  }

  // A button was tapped. option = the index of the "Which one?" choice.
  async tap(button: V1Button, option?: number): Promise<V1View> {
    const p = this.phase;
    const allowed = this.buttons();
    if (!allowed.includes(button)) throw new Error(`button "${button}" is not on the ${p} screen`);
    // SpeakScreen: answerByTap: a tap while the mic waits for an answer closes the mic first
    if (this.micOpen) {
      this.micOpen = false;
      this.reply = null;
    }
    switch (button) {
      case 'yes':
        await this.sayYes();
        break;
      case 'option':
        if (option === undefined || !this.options[option]) throw new Error('no such option');
        this.confirmContact(this.options[option]);
        break;
      case 'answer':
        this.beginListening(); // "Answer" on a question: the mic opens; the question is still waiting
        break;
      case 'tryAgain':
        if (p === 'nothingHeard') this.beginListening(); // keeps a waiting question ("Who should I call?")
        else this.startFresh();
        break;
      case 'speakAgain':
        this.startFresh();
        break;
      case 'allowContacts':
        await this.askForContacts();
        break;
      default: // no, cancel, home, ok, notNow: the screen closes (SpeakScreen: goBack)
        this.setPhase('closed');
    }
    return this.view();
  }

  view(): V1View {
    const v: V1View = {
      phase: this.phase,
      say: this.lastSay,
      micOpen: this.micOpen,
      listeningFor: this.micOpen ? (this.reply?.kind ?? null) : null,
      buttons: this.buttons(),
      heard: this.heardText,
    };
    if (this.phase === 'ask') v.question = this.question;
    if (this.phase === 'choose') v.options = [...this.options];
    if (this.phase === 'confirm' && this.confirmInfo) v.confirm = { ...this.confirmInfo };
    if (this.phase === 'done' && this.doneInfo) v.done = { ...this.doneInfo };
    if (this.phase === 'problem' && this.problem) v.problem = this.problem;
    if (this.phase === 'time') v.timeSentence = this.timeSentence;
    return v;
  }

  // ---------- Listening (SpeakScreen part 1) ----------
  private startFresh() {
    this.pending = null;
    this.waitingCall = null;
    this.reply = null;
    this.autoLeft = AUTO_LISTENS;
    this.beginListening();
  }

  private beginListening() {
    this.phase = 'listening';
    this.micOpen = true;
    this.lastSay = '';
    this.events.push({ kind: 'screen', phase: 'listening', say: '', micOpen: true });
  }

  // Nothing (or nothing clear) was said: show the question again; the buttons wait (no mic loop)
  private backToQuestion(): boolean {
    const r = this.reply;
    this.reply = null;
    if (!r) return false;
    this.autoLeft = 0;
    this.setPhase(r.backTo);
    return true;
  }

  // A new screen. Like SpeakScreen's voice effect: the screen's words are spoken, and after a
  // question the mic opens by itself (only AUTO_LISTENS times per command).
  private setPhase(phase: V1Phase) {
    this.phase = phase;
    this.micOpen = false;
    this.lastSay = this.voiceLine();
    const kind = REPLY_FOR[phase];
    if (kind && this.autoLeft > 0) {
      this.autoLeft--;
      this.reply = { kind, backTo: phase };
      this.micOpen = true;
    }
    this.events.push({ kind: 'screen', phase, say: this.lastSay, micOpen: this.micOpen });
  }

  private showProblem(kind: Problem) {
    this.problem = kind;
    this.setPhase('problem');
  }

  // ---------- Module 2 (SpeakScreen part 5) ----------
  private async planWords(text: string) {
    let answer: PlannerAnswer;
    try {
      // The SAME function and settings as the benchmark (mode B3); "Kal Ali" → "Call Ali" first
      answer = await this.deps.complete(repairCallWord(text));
    } catch {
      this.showProblem('planner');
      return;
    }
    this.events.push({ kind: 'plan', text, raw: answer.raw, ms: answer.ms, plan: answer.plan });
    if (answer.timedOut) {
      this.showProblem('slow');
      return;
    }
    const plan = answer.plan ? cleanPlan(answer.plan, text) : null; // FE-2.6 clean-up check
    if (!plan) {
      this.setPhase('notUnderstood');
      return;
    }
    await this.handlePlan(plan, text);
  }

  // ---------- Choose the next screen for this plan (SpeakScreen part 6) ----------
  private async handlePlan(plan: Plan, heard: string) {
    if (plan.intent === 'unknown') {
      // "Kalabu": "call" + a name heard as strange words → check the contacts (only if already allowed)
      try {
        if (await this.deps.contacts.hasAccess()) {
          const rescue = callFromHeardText(heard, await this.deps.contacts.read());
          if (rescue.kind !== 'none') {
            this.showMatch({ intent: 'call_contact', slots: {} }, '', rescue);
            return;
          }
        }
      } catch {
        // reading contacts failed: just say we didn't understand
      }
      this.setPhase('notUnderstood');
      return;
    }
    const next = decideNext(plan, this.deps.now());
    switch (next.kind) {
      case 'time':
        this.timeSentence = next.sentence;
        this.setPhase('time');
        break;
      case 'notUnderstood':
        this.setPhase('notUnderstood');
        break;
      case 'ask':
        this.pending = { plan, heard, slot: next.slot };
        this.question = next.question;
        this.setPhase('ask');
        break;
      case 'findContact':
        await this.findContact(plan, next.name);
        break;
      case 'confirm': {
        const s = plan.slots;
        if (plan.intent === 'set_reminder' && !reminderFitsClock(s.time, s.date, this.deps.now())) {
          this.showProblem('reminderDay');
          break;
        }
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
        this.confirmPlan = { plan, heard };
        this.confirmInfo = { question: next.question, detail: '', action };
        this.setPhase('confirm');
        break;
      }
    }
  }

  // ---------- Contacts (SpeakScreen part 7) ----------
  private async findContact(plan: Plan, name: string) {
    if (!(await this.deps.contacts.hasAccess())) {
      this.waitingCall = { plan, name };
      this.setPhase('contactsNeeded'); // explain first, then Android asks
      return;
    }
    try {
      const contacts = await this.deps.contacts.read();
      this.showMatch(plan, name, matchContact(name, contacts));
    } catch {
      this.showProblem('contacts');
    }
  }

  private showMatch(plan: Plan, name: string, result: MatchResult) {
    this.sayName = name;
    this.contactPlan = plan;
    this.confirmPlan = {
      plan: plan.intent === 'send_message' ? plan : { intent: 'call_contact', slots: { contact: name } },
      heard: name,
    };
    if (result.kind === 'one') {
      this.confirmContact(result.contact, isSureMatch(name, result.contact));
    } else if (result.kind === 'several') {
      this.waitingCall = { plan, name };
      this.options = result.options;
      this.setPhase('choose');
    } else {
      this.setPhase('notFound');
    }
  }

  private confirmContact(contact: PhoneContact, sure = true) {
    const plan = this.contactPlan;
    if (plan?.intent === 'send_message') this.confirmMessage(plan, contact, sure);
    else this.confirmCall(contact, sure);
  }

  private confirmMessage(plan: Plan, contact: PhoneContact, sure: boolean) {
    const who = spokenName(contact.name);
    this.confirmInfo = {
      question: sure ? confirmQuestion(plan, who) : `Did you mean ${who}? ${confirmQuestion(plan, 'this person')}`,
      detail: contact.number,
      action: { type: 'message', app: messageApp(plan), name: contact.name, number: contact.number, text: plan.slots.message },
    };
    this.setPhase('confirm');
  }

  private confirmCall(contact: PhoneContact, sure = true) {
    const who = spokenName(contact.name);
    this.confirmInfo = {
      question: sure ? `Call ${who}?` : `Did you mean ${who}? Call this person?`,
      detail: contact.number,
      action: { type: 'dial', name: contact.name, number: contact.number },
    };
    this.setPhase('confirm');
  }

  // Our explanation screen → Android's question
  private async askForContacts() {
    if (this.contactsBlocked) return; // the app now sends the user to Android Settings: nothing changes here
    const answer = await this.deps.contacts.ask();
    if (answer === 'granted') {
      const waiting = this.waitingCall;
      this.waitingCall = null;
      if (waiting) await this.findContact(waiting.plan, waiting.name);
    } else if (answer === 'blocked') {
      this.contactsBlocked = true;
      this.setPhase('contactsNeeded');
    } else {
      this.setPhase('contactsNeeded'); // 'denied': stay here
    }
  }

  // ---------- Talk back (SpeakScreen part 8b) ----------
  private async answerConfirm(words: string) {
    const base = this.confirmPlan;
    const aboutPerson = base?.plan.intent === 'send_message' || base?.plan.intent === 'call_contact';
    let contacts: PhoneContact[] = [];
    if (aboutPerson && (await this.deps.contacts.hasAccess())) contacts = await this.deps.contacts.read().catch(() => []);
    const isContact = (n: string) => contacts.length > 0 && matchContact(n, contacts).kind !== 'none';
    let reply = classifyReply(words);
    if (reply.kind === 'unclear' && aboutPerson && isContact(words)) reply = { kind: 'correction', text: words.trim().replace(/[.!?]+$/, '') };
    if (reply.kind === 'yes') {
      await this.sayYes(); // only a CLEAR yes acts
    } else if (reply.kind === 'no') {
      this.setPhase('cancelled');
    } else if (reply.kind === 'correction') {
      const fix = base ? applyCorrection(base.plan, reply.text, isContact) : { kind: 'replan' as const, text: reply.text };
      if (fix.kind === 'plan') {
        const heard = fix.plan.intent === 'send_message' ? messageCommand(fix.plan) : `${base?.heard ?? ''} ${reply.text}`.trim();
        await this.handlePlan(cleanPlan(fix.plan, heard), heard);
      } else {
        await this.planWords(fix.text);
      }
    } else {
      this.setPhase('confirm'); // unclear: ask the same question again
    }
  }

  private answerChoose(words: string) {
    const pick = pickOption(words, this.options);
    if (pick === 'cancel') this.setPhase('cancelled');
    else if (typeof pick === 'number') this.confirmContact(this.options[pick]);
    else this.setPhase('choose'); // unclear: ask again
  }

  // ---------- Yes: open the direct door (SpeakScreen part 8) ----------
  private async sayYes() {
    const action = this.confirmInfo?.action;
    if (!action) return;
    if (action.type === 'show') {
      this.finish({
        title: 'I understood',
        text: action.summary,
        sub: 'Doing this for you comes in the next version of SenseAgent. Nothing was changed on your phone.',
      });
      return;
    }
    const result = await this.deps.door(action);
    this.events.push({ kind: 'door', action, result });
    if (action.type === 'dial') {
      if (result !== 'ok') return this.showProblem('dial');
      this.finish({ title: `Calling ${action.name}`, text: 'I opened your phone app with the number.', sub: 'Press the green call button to start the call.' });
    } else if (action.type === 'alarm') {
      if (result !== 'ok') return this.showProblem('alarm');
      this.finish({
        title: `Alarm set for ${speakTime(action.time)}`,
        text: `It will ring ${nextRingDay(action.time, this.deps.now())}.`,
        sub: 'It is in your phone’s Clock app.',
      });
    } else if (action.type === 'reminder') {
      if (result !== 'ok') return this.showProblem('alarm');
      this.finish({
        title: `Reminder set for ${nextRingDay(action.time, this.deps.now())} at ${speakTime(action.time)}`,
        text: `An alarm called “${capitalFirst(action.title)}” will ring.`,
        sub: 'It is in your phone’s Clock app.',
      });
    } else if (action.type === 'message') {
      const who = spokenName(action.name);
      if (action.app === 'sms') {
        if (result !== 'ok') return this.showProblem('sms');
        this.finish({ title: 'Messages is open', text: `Your message to ${who} is typed in.`, sub: 'Press Send to send it.' });
      } else {
        if (result !== 'ok') return this.showProblem(result === 'badNumber' ? 'whatsappNumber' : 'whatsapp');
        this.finish({ title: 'WhatsApp is open', text: `Your message to ${who} is typed in.`, sub: 'Press the Send button at the bottom right to send it.' });
      }
    } else if (action.type === 'maps') {
      if (result !== 'ok') return this.showProblem('maps');
      this.finish({ title: 'Google Maps is open', text: `Directions to ${action.destination}.`, sub: 'Google Maps uses the internet for directions.' });
    } else if (action.type === 'openApp') {
      if (result !== 'ok') {
        this.problemApp = appName(action.app);
        return this.showProblem('app');
      }
      this.finish({ title: `Opened ${appName(action.app)}`, text: '', sub: '' });
    }
  }

  private finish(info: DoneInfo) {
    this.doneInfo = info;
    this.setPhase('done');
  }

  // ---------- What each screen shows and says (SpeakScreen: "What each phase shows") ----------
  private buttons(): V1Button[] {
    if (this.micOpen) {
      // While listening only these stay on the screen (SpeakScreen: replyView)
      if (this.reply?.kind === 'confirm') return ['yes', 'no'];
      if (this.reply?.kind === 'choose') return ['option', 'cancel'];
      return [];
    }
    switch (this.phase) {
      case 'time':
      case 'cancelled':
        return ['speakAgain', 'home'];
      case 'ask':
        return ['answer', 'cancel'];
      case 'contactsNeeded':
        return ['allowContacts', 'notNow'];
      case 'choose':
        return ['option', 'cancel'];
      case 'confirm':
        return ['yes', 'no'];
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

  private voiceLine(): string {
    const heard = this.heardText ? `You said: ${this.heardText}` : '';
    const join = (...parts: string[]) =>
      parts
        .filter(Boolean)
        .map((part) => (/[.?!…”]$/.test(part) ? part : `${part}.`))
        .join(' ');
    switch (this.phase) {
      case 'confirm':
        return `${this.confirmInfo?.question ?? ''} Say yes or no.`;
      case 'ask':
        return this.question;
      case 'choose':
        return `Which one? ${this.options.map((o) => spokenName(o.name)).join(', ')}? Say the name.`;
      case 'time':
        return join(this.timeSentence, 'From your phone’s clock.', heard);
      case 'contactsNeeded':
        return join(
          'Contacts needed',
          this.contactsBlocked
            ? 'Contacts are turned off for SenseAgent. Tap Open settings, then Permissions, then Contacts, and choose Allow.'
            : 'To call or message people by name, SenseAgent needs to read the contacts on this phone.',
          'Your contacts stay on this phone. Nothing is sent to the internet.',
        );
      case 'notFound':
        return join(`I couldn’t find “${this.sayName}”`, 'Please try again and say the name the way it is saved in your contacts.', heard);
      case 'notUnderstood':
        return join('Sorry, please say it again', 'I didn’t understand what to do. Nothing was done.', heard);
      case 'done':
        return join(this.doneInfo?.title ?? '', this.doneInfo?.text ?? '', this.doneInfo?.sub ?? '');
      case 'cancelled':
        return 'Okay, nothing was done.';
      case 'nothingHeard':
        return join('I didn’t hear any words', 'Please try again, and hold the phone close to your mouth.');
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
