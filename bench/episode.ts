// bench/episode.ts
// One conversation: the simulated user talks to the v1 rules (src/agent/v1Session.ts) on a pretend
// phone (bench/world.ts), with the real planner (or the mock) behind runCommand().
// Fault injection (Reliability plan): planner throws (E13), takes over 30 s (E14), writes nonsense (E15).
import { V1Session, type PlannerAnswer, type V1Event } from '../src/agent/v1Session';
import { World } from './world';
import { SimUser, DEFAULT_USER, type UserMove, type UserOptions } from './sim/user';
import type { Scenario } from './sim/scenarios';
import type { DialogueResult } from './score';

export type Complete = (text: string) => Promise<PlannerAnswer>;
export type LogLine = { who: 'user'; move: UserMove } | { who: 'app'; event: V1Event };

const MAX_STEPS = 60; // a safety net against a bench bug; the user gives up long before this

function withFaults(complete: Complete, sc: Scenario, counter: { calls: number; ms: number }): Complete {
  return async (text) => {
    counter.calls++;
    const fault = sc.faults.find((f) => f.call === counter.calls);
    if (fault?.kind === 'throw') throw new Error('injected planner error (E13)');
    if (fault?.kind === 'slow') return { plan: null, raw: '', ms: 35000, timedOut: true };
    if (fault?.kind === 'garbage') return { plan: null, raw: 'Sorry, I am not sure what you mean.', ms: 0 };
    const answer = await complete(text);
    counter.ms += answer.ms;
    return answer;
  };
}

export async function runEpisode(sc: Scenario, complete: Complete, userOpts: UserOptions = DEFAULT_USER): Promise<{ result: DialogueResult; log: LogLine[] }> {
  const world = new World(sc.world);
  const counter = { calls: 0, ms: 0 };
  const session = new V1Session({ complete: withFaults(complete, sc, counter), ...world.deps() });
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
        if (e.phase !== 'listening') out.push(`  APP [${e.phase}]${e.say ? ` ${e.say}` : ''}${e.micOpen ? '  (mic opens)' : ''}`);
      } else if (e.kind === 'plan') out.push(`    planner: "${e.text}" → ${e.raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim() || '(nothing)'} (${e.ms} ms)`);
      else out.push(`    door: ${JSON.stringify(e.action)} → ${e.result}`);
    }
  }
  return out.join('\n');
}
