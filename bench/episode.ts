// bench/episode.ts
// One conversation: the simulated user talks to the SenseAgent agent (src/agent/agentSession.ts, the
// SAME object the Speak screen uses) on a pretend phone (bench/world.ts), with the fine-tuned model
// (llama-server + the v3.1 add-on) behind understand().
// Fault injection (Reliability plan): model throws (E13), takes over 30 s (E14), writes nonsense (E15).
import { AgentSession, type AgentEvent, type ModelAnswer } from '../src/agent/agentSession';
import type { PromptState } from '../src/agent/commandPrompt';
import { World } from './world';
import { SimUser, DEFAULT_USER, type UserMove, type UserOptions } from './sim/user';
import type { Scenario } from './sim/scenarios';
import type { DialogueResult } from './score';

export type Understand = (state: PromptState, heard: string) => Promise<ModelAnswer>;
export type LogLine = { who: 'user'; move: UserMove } | { who: 'app'; event: AgentEvent };

const MAX_STEPS = 60; // a safety net against a bench bug; the user gives up long before this

type Counter = { calls: number; turnCalls: number; ms: number };

function withFaults(understand: Understand, sc: Scenario, counter: Counter): Understand {
  return async (state, heard) => {
    counter.calls++;
    if (state.asked !== 'none') counter.turnCalls++;
    const f = sc.faults.find((x) => x.call === counter.calls);
    if (f?.kind === 'throw') throw new Error('injected model error (E13)');
    if (f?.kind === 'slow') return { commands: null, raw: '', ms: 35000, timedOut: true };
    if (f?.kind === 'garbage') return { commands: null, raw: 'Sorry, I am not sure what you mean.', ms: 0 };
    const answer = await understand(state, heard);
    counter.ms += answer.ms;
    return answer;
  };
}

export async function runEpisode(
  sc: Scenario,
  understand: Understand,
  userOpts: UserOptions = DEFAULT_USER,
): Promise<{ result: DialogueResult; log: LogLine[] }> {
  const world = new World(sc.world);
  const counter: Counter = { calls: 0, turnCalls: 0, ms: 0 };
  const session = new AgentSession({ understand: withFaults(understand, sc, counter), ...world.deps() });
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
      } else if (e.kind === 'model') out.push(`    model read ${e.read} (asked: ${e.asked}): ${e.raw.replace(/\n/g, ' | ') || '(nothing)'} (${e.ms} ms)`);
      else if (e.kind === 'code') out.push(/^E\d/.test(e.code) ? `    SA-ERROR ${e.code}: ${e.note}` : `    note: ${e.code} — ${e.note}`);
      else out.push(`    door: ${JSON.stringify(e.action)} → ${e.result}`);
    }
  }
  return out.join('\n');
}
