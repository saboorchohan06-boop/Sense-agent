// bench/fidelity.ts — Is the PC planner the SAME as the phone's planner?
// Runs the 50 commands of our Module 2 test set (src/eval/testset.json) through runCommand() with
// the grammar on (mode B3), exactly like the phone benchmark, and compares:
//   1. the scores with the phone's B3 result (Qwen3-1.7B: 74% exact, 88% intent, 100% valid JSON)
//   2. item by item with the phone's own result file, if you give it (--phone path\to\file.json)
// Only if they agree is the bench allowed to stand in for the phone (honesty rule: say how well).
// Usage:
//   npx tsx bench/fidelity.ts --server http://127.0.0.1:8080
//   npx tsx bench/fidelity.ts --server http://127.0.0.1:8080 --phone results\qwen3-1.7b_B_2026-11-08T....json
import { runCommand } from '../src/llm/complete';
import { runPlanV2 } from '../src/agent/turnModel';
import { parsePlan, type Plan } from '../src/llm/prompt';
import { serverContext, serverInfo } from './llamaServer';
import { args, exists, path, print, proc, readText, writeText } from './node';

const PHONE_B3 = { exact: 0.74, intent: 0.88, valid: 1.0 }; // Module2_Final_Results.md (12 Nov 2026)
const FREE_TEXT = new Set(['message', 'title', 'destination']);
const FILLER = new Set(['my', 'the', 'a', 'an', 'to', 'for', 'that', 'me']); // test set README

type Item = { id: string; text: string; gold: Plan; category: string };

const norm = (s: string) => String(s).toLowerCase().replace(/[^a-z0-9\s:]/g, ' ').replace(/\s+/g, ' ').trim();

function f1(a: string, b: string): number {
  const t = (s: string) => norm(s).split(' ').filter((w) => w && !FILLER.has(w));
  const x = t(a);
  const y = [...t(b)];
  if (!x.length && !y.length) return 1;
  let c = 0;
  for (const w of x) {
    const i = y.indexOf(w);
    if (i >= 0) {
      c++;
      y.splice(i, 1);
    }
  }
  if (!c) return 0;
  const p = c / x.length;
  const r = c / t(b).length;
  return (2 * p * r) / (p + r);
}

function slotOk(key: string, got: string | undefined, want: string): boolean {
  if (got === undefined) return false;
  return FREE_TEXT.has(key) ? f1(got, want) >= 0.5 : norm(got) === norm(want);
}

// Exact match (test set README): right intent, every gold slot right, no extra slots
function exact(plan: Plan | null, gold: Plan): boolean {
  if (!plan || plan.intent !== gold.intent) return false;
  const got = plan.slots ?? {};
  const want = gold.slots ?? {};
  if (Object.keys(got).some((k) => !(k in want))) return false;
  return Object.entries(want).every(([k, v]) => slotOk(k, got[k], String(v)));
}

// The test set file may have its list at the top or inside a field; read it carefully
function loadTestset(file: string): Item[] {
  const json = JSON.parse(readText(file));
  const list: any[] = Array.isArray(json) ? json : json.items ?? json.commands ?? json.testset ?? json.data ?? [];
  return list.map((it, i) => {
    const gold = it.gold ?? it.expected ?? it.label ?? { intent: it.intent, slots: it.slots ?? {} };
    return {
      id: String(it.id ?? it.ID ?? `#${i + 1}`),
      text: String(it.text ?? it.input ?? it.command ?? it.utterance ?? ''),
      gold: { intent: gold.intent, slots: gold.slots ?? {} },
      category: String(it.category ?? ''),
    };
  });
}

// The phone's result file: find every record that has an id and the model's raw answer
function loadPhone(file: string): Map<string, Plan | null> {
  const out = new Map<string, Plan | null>();
  const walk = (x: any) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      const id = x.id ?? x.itemId ?? x.item_id;
      const raw = x.raw ?? x.output ?? x.answer;
      if (id !== undefined && (typeof raw === 'string' || (x.plan && typeof x.plan === 'object'))) {
        out.set(String(id), typeof raw === 'string' ? parsePlan(raw) : (x.plan as Plan));
      } else Object.values(x).forEach(walk);
    }
  };
  walk(JSON.parse(readText(file)));
  return out;
}

const samePlan = (a: Plan | null, b: Plan | null) => {
  if (!a || !b) return a === b;
  if (a.intent !== b.intent) return false;
  const ka = Object.keys(a.slots ?? {}).sort();
  const kb = Object.keys(b.slots ?? {}).sort();
  return ka.join() === kb.join() && ka.every((k) => norm(a.slots[k]) === norm(b.slots[k]));
};

async function main() {
  const a = args();
  const server = a.server ?? 'http://127.0.0.1:8080';
  const testset = a.testset ?? path.join('src', 'eval', 'testset.json');
  const ctx = serverContext(server);
  if (!exists(testset)) throw new Error(`test set not found: ${testset}`);
  // S9: --prompt v2 measures the v2 agent's first-turn prompt (V2_SYSTEM_PROMPT) on the same 50 commands (BO-3)
  const v2 = a.prompt === 'v2';
  const plan = async (text: string) => (v2 ? runPlanV2(ctx, text) : runCommand(ctx, text, true));
  const items = loadTestset(testset).filter((x) => x.text && x.gold.intent);
  if (!items.length) throw new Error(`no items read from ${testset}: please send the first lines of the file to Claude`);
  const info = await serverInfo(server);
  print(`Fidelity check: ${items.length} commands · model ${info.model}`);
  await plan('Warm up.'); // like the phone harness: the first call is slower

  const rows: { id: string; text: string; category: string; raw: string; plan: Plan | null; valid: boolean; intent: boolean; exact: boolean; ms: number; phone?: Plan | null; samePhone?: boolean }[] = [];
  for (const it of items) {
    const r = await plan(it.text);
    const valid = !!r.plan && typeof r.plan.intent === 'string';
    rows.push({ id: it.id, text: it.text, category: it.category, raw: r.raw, plan: r.plan, valid, intent: r.plan?.intent === it.gold.intent, exact: exact(r.plan, it.gold), ms: r.ms });
    print(`${it.id.padEnd(5)} ${exact(r.plan, it.gold) ? 'exact' : r.plan?.intent === it.gold.intent ? 'intent' : 'WRONG'}  ${it.text}`);
  }
  const rate = (k: 'valid' | 'intent' | 'exact') => rows.filter((r) => r[k]).length / rows.length;
  let agree: number | null = null;
  if (a.phone) {
    const phone = loadPhone(a.phone);
    let compared = 0;
    let same = 0;
    for (const r of rows) {
      if (!phone.has(r.id)) continue;
      r.phone = phone.get(r.id) ?? null;
      r.samePhone = samePlan(r.plan, r.phone);
      compared++;
      if (r.samePhone) same++;
    }
    agree = compared ? same / compared : null;
    print(`Phone file: ${phone.size} answers found, ${compared} compared, ${same} identical plans`);
  }
  const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
  const md = [
    '# Fidelity check: PC planner vs phone planner',
    '',
    `- Date: ${new Date().toISOString()}`,
    `- Model on the PC: ${info.model} (n_ctx ${info.nCtx}${info.build ? `, llama.cpp ${info.build}` : ''})`,
    `- Test set: ${testset} (${rows.length} commands), mode B3 (grammar on), temperature 0, prompt ${v2 ? 'V2 (S9 agent)' : 'B3 (Module 2)'}`,
    '',
    '| Measure | PC (llama-server) | Phone (Module 2 result, 12 Nov) |',
    '|---|---|---|',
    `| Exact match | ${pct(rate('exact'))} | ${pct(PHONE_B3.exact)} |`,
    `| Intent accuracy | ${pct(rate('intent'))} | ${pct(PHONE_B3.intent)} |`,
    `| Valid JSON | ${pct(rate('valid'))} | ${pct(PHONE_B3.valid)} |`,
    agree === null ? '| Same plan as the phone, item by item | (phone file not given) | |' : `| Same plan as the phone, item by item | ${pct(agree)} | |`,
    '',
    'Rule: the bench may stand in for the phone only if exact match is within 4 points of the phone (2 of 50 commands)',
    'and, when the phone file is given, at least 90% of plans are identical. Differences are listed below.',
    '',
    '| ID | Command | PC plan | Phone plan |',
    '|---|---|---|---|',
    ...rows
      .filter((r) => r.samePhone === false || (agree === null && !r.exact))
      .map((r) => `| ${r.id} | ${r.text} | ${JSON.stringify(r.plan)} | ${r.phone === undefined ? '' : JSON.stringify(r.phone)} |`),
    '',
  ].join('\n');
  const dir = path.join('bench', 'results', `fidelity_${v2 ? 'v2prompt_' : ''}${new Date().toISOString().slice(0, 10)}`);
  writeText(path.join(dir, 'fidelity.md'), md);
  writeText(path.join(dir, 'fidelity.json'), JSON.stringify({ info, rows, agree }, null, 2));
  print('');
  print(md);
  print(`Saved in ${dir}`);
}

main().catch((e) => {
  print(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
  proc.exitCode = 1;
});
