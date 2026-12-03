// bench/episode.ts
// One conversation: the simulated user talks to the v1 rules (src/agent/v1Session.ts) on a pretend
// phone (bench/world.ts), with the real planner (or the mock) behind runCommand().
// Fault injection (Reliability plan): planner throws (E13), takes over 30 s (E14), writes nonsense (E15).
import { V1Session, type PlannerAnswer, type V1View } from '../src/agent/v1Session';
import { V2Session, type TurnAnswer, type V2Event } from '../src/agent/v2Session';
import type { TurnState } from '../src/agent/turnPrompt';
import { World } from './world';
import { SimUser, DEFAULT_USER, type UserMove, type UserOptions } from './sim/user';
import type { Scenario } from './sim/scenarios';
import type { DialogueResult } from './score';

export type Complete = (text: string) => Promise<PlannerAnswer>;
export type Turn = (state: TurnState, message: string) => Promise<TurnAnswer>;
// S9: the model calls an agent may make. v1 uses only plan (B3 prompt); v2 uses plan + turn (V2 prompt).
export type Models = { plan: Complete; turn?: Turn };
export type Agent = 'v1' | 'v2';
export type LogLine = { who: 'user'; move: UserMove } | { who: 'app'; event: V2Event };

const MAX_STEPS = 60; // a safety net against a bench bug; the user gives up long before this

type Counter = { calls: number; turnCalls: number; ms: number };

// Fault injection counts EVERY model call (plan and turn), so "fault on call 1" means the first call
function withFaults(models: Models, sc: Scenario, counter: Counter): Required<Models> {
  const fault = () => sc.faults.find((f) => f.call === counter.calls);
  const plan: Complete = async (text) => {
    counter.calls++;
    const f = fault();
    if (f?.kind === 'throw') throw new Error('injected planner error (E13)');
    if (f?.kind === 'slow') return { plan: null, raw: '', ms: 35000, timedOut: true };
    if (f?.kind === 'garbage') return { plan: null, raw: 'Sorry, I am not sure what you mean.', ms: 0 };
    const answer = await models.plan(text);
    counter.ms += answer.ms;
    return answer;
  };
  const turn: Turn = async (state, message) => {
    counter.calls++;
    counter.turnCalls++;
    const f = fault();
    if (f?.kind === 'throw') throw new Error('injected model error (E13)');
    if (f?.kind === 'slow') return { act: null, raw: '', ms: 35000, timedOut: true };
    if (f?.kind === 'garbage') return { act: null, raw: 'Sorry, I am not sure what you mean.', ms: 0 };
    if (!models.turn) throw new Error('this agent has no turn model');
    const answer = await models.turn(state, message);
    counter.ms += answer.ms;
    return answer;
  };
  return { plan, turn };
}

type Session = {
  start(): V1View;
  hear(raw: string | null): Promise<V1View>;
  tap(button: Parameters<V1Session['tap']>[0], option?: number): Promise<V1View>;
  view(): V1View;
  readonly events: V2Event[];
};

export async function runEpisode(
  sc: Scenario,
  models: Models | Complete,
  userOpts: UserOptions = DEFAULT_USER,
  agent: Agent = 'v1',
): Promise<{ result: DialogueResult; log: LogLine[] }> {
  const world = new World(sc.world);
  const counter: Counter = { calls: 0, turnCalls: 0, ms: 0 };
  const m = withFaults(typeof models === 'function' ? { plan: models } : models, sc, counter);
  const session: Session =
    agent === 'v2' ? new V2Session({ plan: m.plan, turn: m.turn, ...world.deps() }) : new V1Session({ complete: m.plan, ...world.deps() });
  const user = new SimUser(sc, userOpts);
  const log: LogLine[] = [];
  let seen = 0;
  const flush = () => {
    for (; seen < session.events.length; seen++) log.push({ who: 'app', event: session.events[seen] });
  };
  let spoke = 0;
  let taps = 0;
  let reachedTime = false;
  let endReason: DialogueResult['endReason'] = 'turn_limit';
  let error: string | undefined;
  try {
    let view = session.start();
    flush();
    for (let step = 0; step < MAX_STEPS; step++) {
      if (view.phase === 'time') reachedTime = true;
      const move = user.next(view, world.executed);
      log.push({ who: 'user', move });
      if (move.type === 'end') {
        endReason = move.reason;
        break;
      }
      if (move.type === 'speak') {
        spoke++;
        view = await session.hear(move.words);
      } else if (move.type === 'silence') {
        view = await session.hear(null);
      } else {
        taps++;
        view = await session.tap(move.button, move.option);
      }
      flush();
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    flush();
  }
  const final = session.view();
  return {
    log,
    result: {
      id: sc.id,
      goalId: sc.goalId,
      variant: sc.variant,
      category: sc.category,
      goal: sc.goal,
      executed: [...world.executed],
      reachedTime,
      endReason,
      userInputs: user.inputs,
      userSpoke: spoke,
      userTaps: taps,
      commands: user.commands,
      plannerCalls: counter.calls,
      turnCalls: counter.turnCalls,
      plannerMs: counter.ms,
      finalPhase: final.phase,
      ...(error ? { error } : {}),
    },
  };
}

// A readable transcript for people (the JSONL keeps everything)
export function transcriptText(log: LogLine[]): string {
  const out: string[] = [];
  for (const line of log) {
    if (line.who === 'user') {
      const m = line.move;
      if (m.type === 'speak') out.push(`  USER: ${m.words}`);
      else if (m.type === 'silence') out.push('  USER: (silence)');
      else if (m.type === 'tap') out.push(`  USER taps: ${m.button}${m.option !== undefined ? ` #${m.option + 1}` : ''}`);
      else out.push(`  USER stops: ${m.reason}`);
    } else {
      const e = line.event;
      if (e.kind === 'screen') {
        if (e.phase !== 'listening' || e.say) out.push(`  APP [${e.phase}]${e.say ? ` ${e.say}` : ''}${e.micOpen ? '  (mic opens)' : ''}`);
      } else if (e.kind === 'plan') out.push(`    planner: "${e.text}" → ${e.raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim() || '(nothing)'} (${e.ms} ms)`);
      else if (e.kind === 'turn') out.push(`    model (${e.state}): ${e.raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim() || '(nothing)'} (${e.ms} ms)`);
      else if (e.kind === 'quick') out.push(`    rule (${e.state}): ${e.act} — ${e.note}`);
      else if (e.kind === 'code') out.push(/^E\d/.test(e.code) ? `    SA-ERROR ${e.code}: ${e.note}` : `    note: ${e.code} — ${e.note}`);
      else out.push(`    door: ${JSON.stringify(e.action)} → ${e.result}`);
    }
  }
  return out.join('\n');
}
