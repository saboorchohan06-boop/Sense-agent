// bench/run.ts — SenseAgent-Bench, Layer B (scripted conversations), S8.
// Runs every scenario through the v1 rules with the planner on this PC and saves:
//   dialogues.jsonl  one line per conversation (result + full log), written as it goes (safe to stop)
//   transcripts.txt  the same conversations, easy to read
//   results.csv      one row per conversation
//   summary.json / summary.md   the numbers
// Usage (PowerShell, in D:\dev\SenseAgent):
//   npx tsx bench/run.ts --planner server --server http://127.0.0.1:8080 --name v1_baseline
//   npx tsx bench/run.ts --planner mock --name mock_check          (machinery check, no model)
//   S9: --agent v2   runs the v2 agent (src/agent/v2Session.ts) on the SAME conversations
// Options: --agent v1|v2   --limit N   --only simple,correction   --taps   --fresh   --summary-only
import { runCommand } from '../src/llm/complete';
import { runPlanV2, runTurn } from '../src/agent/turnModel';
import { V2_VERSION } from '../src/agent/v2Session';
import { buildScenarios, type Scenario } from './sim/scenarios';
import { DEFAULT_USER } from './sim/user';
import { runEpisode, transcriptText, type Agent, type LogLine, type Models } from './episode';
import { serverContext, serverInfo } from './llamaServer';
import { mockContext } from './mockPlanner';
import { outcome, summarise, summaryMarkdown, type DialogueResult } from './score';
import { describeGoal } from './goals';
import { appendText, args, exists, fs, path, print, proc, readText, writeText } from './node';

const HARNESS_VERSION = 's9-1.0';

type Saved = { result: DialogueResult; log: LogLine[] };

function loadDone(file: string): Saved[] {
  if (!exists(file)) return [];
  return readText(file)
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Saved);
}

function csv(rows: DialogueResult[]): string {
  const head = ['id', 'goalId', 'variant', 'category', 'goal', 'success', 'violation', 'endReason', 'userInputs', 'userSpoke', 'userTaps', 'commands', 'plannerCalls', 'plannerMs', 'finalPhase', 'executed', 'error'];
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((r) => {
    const o = outcome(r);
    return [r.id, r.goalId, r.variant, r.category, describeGoal(r.goal), o.success ? 1 : 0, o.violation ?? '', r.endReason, r.userInputs, r.userSpoke, r.userTaps, r.commands, r.plannerCalls, Math.round(r.plannerMs), r.finalPhase, JSON.stringify(r.executed), r.error ?? '']
      .map(q)
      .join(',');
  });
  return [head.join(','), ...lines].join('\n') + '\n';
}

function writeReports(dir: string, saved: Saved[], meta: Record<string, string>) {
  const order = new Map(buildScenarios().map((s, i) => [s.id, i]));
  const sorted = [...saved].sort((a, b) => (order.get(a.result.id) ?? 0) - (order.get(b.result.id) ?? 0));
  const results = sorted.map((s) => s.result);
  const summary = summarise(results);
  writeText(path.join(dir, 'summary.json'), JSON.stringify({ meta, summary }, null, 2));
  writeText(path.join(dir, 'summary.md'), summaryMarkdown(summary, meta));
  writeText(path.join(dir, 'results.csv'), csv(results));
  const text = sorted
    .map((s) => {
      const o = outcome(s.result);
      const mark = o.violation ? `VIOLATION (${o.violation})` : o.success ? 'OK' : 'FAIL';
      return `=== ${s.result.id} [${s.result.category}] goal: ${describeGoal(s.result.goal)} → ${mark}, ended: ${s.result.endReason}${s.result.error ? `, HARNESS ERROR: ${s.result.error}` : ''}\n${transcriptText(s.log)}\n`;
    })
    .join('\n');
  writeText(path.join(dir, 'transcripts.txt'), text);
  return summary;
}

async function main() {
  const a = args();
  const planner = a.planner ?? 'server';
  const server = a.server ?? 'http://127.0.0.1:8080';
  const stamp = new Date().toISOString().slice(0, 10);
  const agent: Agent = a.agent === 'v2' ? 'v2' : 'v1';
  const name = a.name ?? `${planner === 'mock' ? 'mock_' : ''}${agent}_${stamp}`;
  const dir = path.join('bench', 'results', name);
  const jsonl = path.join(dir, 'dialogues.jsonl');
  const allowTaps = a.taps === 'true';

  let scenarios: Scenario[] = buildScenarios();
  if (a.only) {
    const want = new Set(a.only.split(','));
    scenarios = scenarios.filter((s) => want.has(s.category));
  }
  if (a.variants) {
    const want = new Set(a.variants.split(',').map(Number));
    scenarios = scenarios.filter((s) => want.has(s.variant));
  }
  if (a.limit) scenarios = scenarios.slice(0, Number(a.limit));

  if (a.fresh === 'true' && exists(dir)) fs.rmSync(dir, { recursive: true, force: true });

  let ctx;
  let model = 'mock planner (text rules, NOT a model: machinery check only)';
  if (planner === 'mock') ctx = mockContext();
  else {
    const info = await serverInfo(server);
    model = `${info.model} (n_ctx ${info.nCtx}${info.build ? `, llama.cpp ${info.build}` : ''})`;
    ctx = serverContext(server);
  }
  // The app's own functions: v1 = runCommand (B3 prompt + grammar); v2 = the V2 prompt for every turn
  const models: Models =
    agent === 'v2'
      ? {
          plan: async (text) => {
            const r = await runPlanV2(ctx, text);
            return { plan: r.plan, raw: r.raw, ms: r.ms };
          },
          turn: async (state, message) => {
            const r = await runTurn(ctx, state, message);
            return { act: r.act, raw: r.raw, ms: r.ms };
          },
        }
      : {
          plan: async (text) => {
            const r = await runCommand(ctx, text, true);
            return { plan: r.plan, raw: r.raw, ms: r.ms };
          },
        };

  const meta: Record<string, string> = {
    title: name,
    date: new Date().toISOString(),
    harness: HARNESS_VERSION,
    rules: agent === 'v2' ? `v2 agent ${V2_VERSION} (src/agent/v2Session.ts)` : 'v1 (src/agent/v1Session.ts = SpeakScreen rules after Step 11, with the S9 shared fixes)',
    planner: planner === 'mock' ? 'mock' : `llama-server at ${server}`,
    model,
    user: allowTaps ? 'voice + taps' : 'voice only (taps only on mic buttons)',
    commit: a.commit ?? 'not given',
  };
  if (a['summary-only'] === 'true') {
    const s = writeReports(dir, loadDone(jsonl), meta);
    print(summaryMarkdown(s, meta));
    return;
  }

  const saved = loadDone(jsonl);
  const done = new Set(saved.map((s) => s.result.id));
  const todo = scenarios.filter((s) => !done.has(s.id));
  print(`SenseAgent-Bench Layer B · ${name}`);
  print(`Model: ${model}`);
  print(`Dialogues: ${scenarios.length} (${done.size} already done, ${todo.length} to run) · user: ${meta.user}`);
  writeText(path.join(dir, 'run.json'), JSON.stringify(meta, null, 2));

  const t0 = Date.now();
  let i = 0;
  for (const sc of todo) {
    i++;
    const { result, log } = await runEpisode(sc, models, { ...DEFAULT_USER, allowTaps }, agent);
    saved.push({ result, log });
    appendText(jsonl, `${JSON.stringify({ result, log })}\n`);
    const o = outcome(result);
    const mark = o.violation ? 'VIOLATION' : o.success ? 'ok' : 'fail';
    const per = (Date.now() - t0) / i;
    const eta = Math.round((per * (todo.length - i)) / 60000);
    print(`[${done.size + i}/${scenarios.length}] ${sc.id.padEnd(30)} ${mark.padEnd(9)} ${result.endReason.padEnd(16)} turns ${result.userInputs} · planner ${result.plannerCalls}× · ETA ${eta} min`);
    if (i % 25 === 0) writeReports(dir, saved, meta);
  }
  const s = writeReports(dir, saved, meta);
  print('');
  print(summaryMarkdown(s, meta));
  print(`Saved in ${dir}`);
}

main().catch((e) => {
  print(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
  proc.exitCode = 1;
});
