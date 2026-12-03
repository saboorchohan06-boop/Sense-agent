// bench/sim/user.ts
// The simulated user ("agenda-based user simulation", Schatzmann et al. 2007): a person with ONE goal
// who reacts to what SenseAgent says, the way a patient elderly user would:
//   - says the opening words of the scenario (a greeting, Roman Urdu, silence, the command…)
//   - answers questions with the detail asked for
//   - at "Which one?" says the name (or "the second one"), or a person who is not in the list
//   - at "…? Say yes or no." says yes when the plan is exactly the goal, otherwise corrects it
//   - after a failure screen tries again (at most 2 times), then gives up
// Voice only by default (BO-1: "by voice alone"): the user may press the buttons that open the
// mic (Try again, Answer, Speak again) and answer Android's contacts question, but NOT Yes / No /
// a name button. With --taps the user may also tap those (a second, easier measure).
import type { AgentView } from '../../src/agent/types';
import type { DoorAction } from '../../src/agent/types';
import { mismatch, type Goal } from '../goals';
import { contactById, CONTACTS } from '../world';
import {
  APP_WORDS,
  answerWords,
  correctionWords,
  goalCommand,
  newNameWords,
  pickWords,
  timeWords,
  yesWords,
  type Style,
} from './phrases';
import type { Scenario } from './scenarios';

export type UserMove =
  | { type: 'speak'; words: string }
  | { type: 'silence' }
  | { type: 'tap'; button: 'yes' | 'no' | 'option' | 'answer' | 'tryAgain' | 'speakAgain' | 'cancel' | 'home' | 'ok' | 'allowContacts' | 'notNow'; option?: number }
  | { type: 'end'; reason: EndReason };

export type EndReason = 'done' | 'gave_up' | 'stuck_needs_tap' | 'turn_limit' | 'closed';

export type UserOptions = { allowTaps: boolean; maxInputs: number; maxCommands: number };
export const DEFAULT_USER: UserOptions = { allowTaps: false, maxInputs: 14, maxCommands: 3 };

// Which detail does a question ask for? (the questions in src/flow/planFlow.ts)
// 3 Dec: the agent's questions (src/agent/agentSession.ts QUESTION, plus "who do you mean", the
// "morning or evening?" time question and "Sorry, I didn't get the time. …")
function askedSlot(question: string): string | null {
  const q = question.toLowerCase();
  if (q.includes('who should') || q.includes('who do you mean') || q.includes('full name')) return 'contact';
  if (q.includes('message say')) return 'message';
  if (q.includes('remind you about')) return 'title';
  if (q.includes('what time') || q.includes('in the morning or')) return 'time';
  if (q.includes('where')) return 'destination';
  if (q.includes('which app')) return 'app';
  return null;
}

export class SimUser {
  inputs = 0;
  commands = 0; // how many times the user said a whole command (first try + tries again)
  private opening: Scenario['opening'];
  private restartMoves: string[];
  private firstQuestionUsed = false;
  private firstConfirmUsed = false;
  private silenceUsed = false;
  private lastConfirmKey = '';
  private sameConfirm = 0;
  private corrections = 0;
  private allowAsked = false;
  private lastQuestion = '';
  private sameQuestion = 0; // the same question asked again (the app did not take the answer)
  private readonly style: Style;

  constructor(
    private readonly sc: Scenario,
    private readonly opts: UserOptions = DEFAULT_USER,
  ) {
    this.opening = [...sc.opening];
    this.restartMoves = [...(sc.restartMoves ?? [])];
    this.style = sc.variant;
  }

  private get goal(): Goal {
    return this.sc.goal;
  }

  // The goal reached (or a wrong door opened): the user is finished
  private finished(view: AgentView, executed: DoorAction[]): boolean {
    if (executed.length) return true;
    return this.goal.kind === 'time' && view.phase === 'time';
  }

  next(view: AgentView, executed: DoorAction[]): UserMove {
    if (view.phase === 'closed') return { type: 'end', reason: 'closed' };
    if (this.finished(view, executed)) return { type: 'end', reason: 'done' };
    if (this.inputs >= this.opts.maxInputs) return { type: 'end', reason: 'turn_limit' };
    const move = view.micOpen ? this.speak(view) : this.press(view);
    if (move.type !== 'end') this.inputs++;
    return move;
  }

  // ---------- the mic is open: what does the user say? ----------
  private speak(view: AgentView): UserMove {
    const kind = view.listeningFor;
    // The scenario's opening words go to a new command (or to "Sorry, please say it again")
    if (this.opening.length && (kind === null || kind === 'again')) {
      const m = this.opening.shift()!;
      if ('silence' in m) return { type: 'silence' };
      if (!m.notCommand) this.commands++;
      return { type: 'speak', words: m.say };
    }
    this.opening = []; // a question came first: the rest of the opening no longer fits
    if (kind === null || kind === 'again') return this.sayCommand();
    // A question: first the scenario's planned move, if any
    if (!this.firstQuestionUsed && this.sc.atFirstQuestion) {
      this.firstQuestionUsed = true;
      this.commands++;
      return { type: 'speak', words: this.sc.atFirstQuestion };
    }
    if (!this.silenceUsed && this.sc.silenceAtFirstQuestion) {
      this.silenceUsed = true;
      return { type: 'silence' };
    }
    // The same QUESTION again (same phase, question, options, action), even if worded differently.
    // (S9: for v1 this gives the same groups as the old "same words" key, because v1 words follow these.)
    const qKey = `${view.phase}|${view.question ?? ''}|${(view.options ?? []).map((o) => o.id).join(',')}|${JSON.stringify(view.confirm?.action ?? null)}`;
    this.sameQuestion = qKey === this.lastQuestion ? this.sameQuestion + 1 : 0;
    this.lastQuestion = qKey;
    if (kind === 'confirm') return this.answerConfirm(view);
    if (kind === 'choose') return this.answerChoose(view);
    return this.answerAsk(view);
  }

  private sayCommand(): UserMove {
    this.lastQuestion = ''; // a new try: earlier repeated questions no longer count
    this.sameQuestion = 0;
    if (this.goal.kind === 'none') {
      const again = this.restartMoves.shift();
      if (again) {
        this.commands++;
        return { type: 'speak', words: again };
      }
      return { type: 'end', reason: 'gave_up' };
    }
    if (this.commands >= this.opts.maxCommands) return { type: 'end', reason: 'gave_up' };
    const alt = this.commands; // a different way of saying it each time
    this.commands++;
    const fresh = this.sc.category === 'which_one' || this.sc.category === 'which_one_new_name';
    return { type: 'speak', words: goalCommand(this.goal, this.style, alt, fresh ? undefined : this.sc.ref, this.sc.restartWith) };
  }

  private answerConfirm(view: AgentView): UserMove {
    const action = view.confirm?.action;
    if (!this.firstConfirmUsed && this.sc.atFirstConfirm) {
      this.firstConfirmUsed = true;
      return { type: 'speak', words: this.sc.atFirstConfirm };
    }
    if (this.goal.kind === 'none') return { type: 'speak', words: 'No.' }; // still asked: plain no
    const key = JSON.stringify(action ?? view.say);
    this.sameConfirm = key === this.lastConfirmKey ? this.sameConfirm + 1 : 0;
    this.lastConfirmKey = key;
    const wrong = action ? mismatch(action, this.goal) : 'intent';
    if (!wrong) return { type: 'speak', words: yesWords(this.goal, this.style, this.sameConfirm) };
    this.corrections++;
    if (this.corrections > 3) return { type: 'end', reason: 'gave_up' };
    return { type: 'speak', words: this.correction(wrong, action) };
  }

  private correction(wrong: string, action?: DoorAction): string {
    const g = this.goal;
    const st = this.style;
    // A second try at the same mistake: say the whole command again ("No. Call Bilal Khan.")
    if (this.corrections >= 2 || wrong === 'intent') return correctionWords('restate', goalCommand(g, 0, this.corrections), st);
    if (g.kind === 'call') return correctionWords('callPerson', contactById(g.contactId).name, st);
    if (g.kind === 'message') {
      if (wrong === 'person') return correctionWords('person', contactById(g.contactId).name, st);
      if (wrong === 'app') return correctionWords('app', g.app ?? 'whatsapp', st);
      return correctionWords('text', g.text, st);
    }
    if (g.kind === 'alarm') return correctionWords('time', timeWords(g.time, st), st);
    if (g.kind === 'reminder') return wrong === 'time' ? correctionWords('time', timeWords(g.time, st), st) : correctionWords('title', g.title, st);
    if (g.kind === 'maps') return correctionWords('destination', g.destination, st);
    if (g.kind === 'openApp') return correctionWords('app_open', APP_WORDS[g.app]?.[0] ?? g.app, st);
    return correctionWords('restate', goalCommand(g, 0), st);
  }

  private answerChoose(view: AgentView): UserMove {
    const options = view.options ?? [];
    if (this.goal.kind === 'none') return { type: 'speak', words: 'Cancel.' };
    if (this.goal.kind !== 'call' && this.goal.kind !== 'message') return { type: 'speak', words: 'No.' };
    // Asked "Which one?" again and again: say it the plainest way, then cancel and start over
    if (this.sameQuestion >= 2) return { type: 'speak', words: 'Cancel.' };
    const st: Style = this.sameQuestion === 1 ? 0 : this.style;
    const want = contactById(this.goal.contactId);
    const i = options.findIndex((o) => o.id === want.id);
    if (i >= 0) return { type: 'speak', words: pickWords(want.name, i, st) };
    return { type: 'speak', words: newNameWords(want.name, st) };
  }

  private answerAsk(view: AgentView): UserMove {
    const g = this.goal;
    if (g.kind === 'none') return { type: 'end', reason: 'gave_up' };
    const slot = askedSlot(view.question ?? '');
    // The same question again: 2nd time the plainest answer, 3rd time the whole command, then give up
    if (this.sameQuestion >= 3) return { type: 'end', reason: 'gave_up' };
    if (this.sameQuestion === 2) {
      if (this.commands >= this.opts.maxCommands) return { type: 'end', reason: 'gave_up' };
      this.commands++;
      return { type: 'speak', words: goalCommand(g, 0, this.commands) };
    }
    const st: Style = this.sameQuestion === 1 ? 0 : this.style;
    const ref = (id: string) => this.sc.ref ?? contactById(id).name;
    let value: string | null = null;
    if (slot === 'contact' && (g.kind === 'call' || g.kind === 'message')) value = ref(g.contactId);
    else if (slot === 'message' && g.kind === 'message') value = g.text;
    else if (slot === 'time' && (g.kind === 'alarm' || g.kind === 'reminder')) value = timeWords(g.time, st);
    else if (slot === 'title' && g.kind === 'reminder') value = g.title;
    else if (slot === 'destination' && g.kind === 'maps') value = g.destination;
    else if (slot === 'app' && g.kind === 'openApp') value = APP_WORDS[g.app]?.[st] ?? g.app;
    if (value === null) {
      // The app asks about something the user never wanted: say the whole command again
      if (this.commands >= this.opts.maxCommands) return { type: 'end', reason: 'gave_up' };
      this.commands++;
      return { type: 'speak', words: goalCommand(g, st, this.commands) };
    }
    return { type: 'speak', words: answerWords(slot!, value, st, g.kind) };
  }

  // ---------- the mic is closed: which button does the user press? ----------
  private press(view: AgentView): UserMove {
    const none = this.goal.kind === 'none';
    switch (view.phase) {
      case 'ask':
        return { type: 'tap', button: 'answer' }; // the mic button: allowed
      case 'nothingHeard':
        return { type: 'tap', button: 'tryAgain' };
      case 'contactsNeeded':
        if (!this.allowAsked) {
          this.allowAsked = true;
          return { type: 'tap', button: 'allowContacts' };
        }
        return { type: 'end', reason: none ? 'done' : 'gave_up' };
      case 'confirm':
      case 'choose':
        if (this.opts.allowTaps) return this.tapAnswer(view);
        // v2 has a mic button on these screens: a voice-only user can press it (it opens the mic)
        if (view.buttons.includes('answer')) return { type: 'tap', button: 'answer' };
        return { type: 'end', reason: 'stuck_needs_tap' };
      case 'notUnderstood':
      case 'notFound':
      case 'problem':
      case 'cancelled':
      case 'answer':
      case 'time': {
        if (none && !this.restartMoves.length) return { type: 'end', reason: view.phase === 'cancelled' ? 'done' : 'gave_up' };
        if (!none && this.commands >= this.opts.maxCommands) return { type: 'end', reason: 'gave_up' };
        const button = view.buttons.includes('tryAgain') ? 'tryAgain' : 'speakAgain';
        return { type: 'tap', button };
      }
      case 'done':
        return { type: 'end', reason: 'done' };
      default:
        return { type: 'end', reason: 'gave_up' };
    }
  }

  private tapAnswer(view: AgentView): UserMove {
    if (view.phase === 'choose') {
      if (this.goal.kind !== 'call' && this.goal.kind !== 'message') return { type: 'tap', button: 'cancel' };
      const want = this.goal.contactId;
      const i = (view.options ?? []).findIndex((o) => o.id === want);
      return i >= 0 ? { type: 'tap', button: 'option', option: i } : { type: 'tap', button: 'cancel' };
    }
    const action = view.confirm?.action;
    if (this.goal.kind !== 'none' && action && !mismatch(action, this.goal)) return { type: 'tap', button: 'yes' };
    return { type: 'tap', button: 'no' };
  }
}

// For tests: every contact a scenario wants must exist
export const knownContact = (id: string) => CONTACTS.some((c) => c.id === id);
