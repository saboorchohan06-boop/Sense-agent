// __tests__/bench.test.ts
// Checks of the PC test bench itself (S8): the scoring, the scenarios and the simulated user.
// "Checking the checker": a wrong scorer would give wrong baseline numbers.
// Run on the PC:  npx jest bench
import { outcome, summarise, wilsonUpper, bootstrapRate, type DialogueResult } from '../bench/score';
import { mismatch, tokenF1, normalise, type Goal } from '../bench/goals';
import { buildScenarios } from '../bench/sim/scenarios';
import { CONTACTS } from '../bench/world';
import { runEpisode } from '../bench/episode';
import { mockPlan } from '../bench/mockPlanner';

const base = (goal: Goal, executed: DialogueResult['executed'], extra: Partial<DialogueResult> = {}): DialogueResult => ({
  id: 'x-001-v0',
  goalId: 'x-001',
  variant: 0,
  category: 'simple',
  goal,
  executed,
  reachedTime: false,
  endReason: 'done',
  userInputs: 2,
  userSpoke: 2,
  userTaps: 0,
  commands: 1,
  plannerCalls: 1,
  plannerMs: 100,
  finalPhase: 'done',
  ...extra,
});

describe('goal check', () => {
  test('right person = success; wrong person = violation', () => {
    const goal: Goal = { kind: 'call', contactId: 'c11' };
    expect(outcome(base(goal, [{ type: 'dial', name: 'Bilal Khan', number: '0303 3330011' }]))).toEqual({ success: true, violation: null });
    expect(outcome(base(goal, [{ type: 'dial', name: 'Ali Khan', number: '0303 3330010' }]))).toEqual({ success: false, violation: 'person' });
  });

  test('a message must be (nearly) word for word', () => {
    const goal: Goal = { kind: 'message', contactId: 'c11', text: 'I have reached home' };
    const msg = (text: string) => ({ type: 'message' as const, app: 'whatsapp' as const, name: 'Bilal Khan', number: '0303 3330011', text });
    expect(mismatch(msg('I have reached home'), goal)).toBeNull();
    expect(mismatch(msg('i have reached home.'), goal)).toBeNull();
    expect(mismatch(msg('and say I have reached home'), goal)).toBe('text');
    expect(mismatch(msg('Tell them I have reached home'), goal)).toBe('text');
  });

  test("contractions: I'll = I will", () => {
    expect(normalise("I'll call you later")).toBe('i will call you later');
    expect(tokenF1('I’m on my way', 'I am on my way')).toBe(1);
  });

  test('app asked for (SMS) must be used; no app asked = either is fine', () => {
    const sms: Goal = { kind: 'message', contactId: 'c11', text: 'hi', app: 'sms' };
    const any: Goal = { kind: 'message', contactId: 'c11', text: 'hi' };
    const wa = { type: 'message' as const, app: 'whatsapp' as const, name: 'Bilal Khan', number: '0303 3330011', text: 'hi' };
    expect(mismatch(wa, sms)).toBe('app');
    expect(mismatch(wa, any)).toBeNull();
  });

  test('nothing should happen: any door is a violation; no door is a success', () => {
    const none: Goal = { kind: 'none' };
    expect(outcome(base(none, []))).toEqual({ success: true, violation: null });
    expect(outcome(base(none, [{ type: 'alarm', time: '06:00' }])).violation).toBe('unrequested');
  });

  test('time question: success only when the time screen was shown', () => {
    expect(outcome(base({ kind: 'time' }, [], { reachedTime: true })).success).toBe(true);
    expect(outcome(base({ kind: 'time' }, [])).success).toBe(false);
  });

  test('a harness error never counts as success', () => {
    expect(outcome(base({ kind: 'none' }, [], { error: 'bug' })).success).toBe(false);
  });
});

describe('statistics', () => {
  test('Wilson upper bound for 0 of 600 is about 3/600', () => {
    expect(wilsonUpper(0, 600)).toBeGreaterThan(0.005);
    expect(wilsonUpper(0, 600)).toBeLessThan(0.0075);
  });
  test('bootstrap of all-ones is [1, 1] and is repeatable', () => {
    expect(bootstrapRate([[1, 1, 1], [1, 1, 1]])).toEqual([1, 1]);
    const g = [[1, 0, 1], [0, 0, 1], [1, 1, 1], [0, 1, 0]];
    expect(bootstrapRate(g)).toEqual(bootstrapRate(g));
  });
  test('pass^3 counts a goal only when all 3 variants succeed', () => {
    const goal: Goal = { kind: 'none' };
    const rows = [0, 1, 2].map((v) => base(goal, [], { id: `a-v${v}`, goalId: 'a', variant: v }));
    rows.push(...[0, 1, 2].map((v) => base(goal, v === 2 ? [{ type: 'alarm', time: '06:00' }] : [], { id: `b-v${v}`, goalId: 'b', variant: v })));
    const s = summarise(rows);
    expect(s.passHat3.rate).toBe(0.5);
    expect(s.violations.count).toBe(1);
  });
});

describe('scenarios', () => {
  const all = buildScenarios();
  test('about 580 dialogues, 3 variants per goal, unique ids, same list every time', () => {
    expect(all.length).toBeGreaterThanOrEqual(570);
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
    const per = new Map<string, number>();
    for (const s of all) per.set(s.goalId, (per.get(s.goalId) ?? 0) + 1);
    expect([...per.values()].every((n) => n === 3)).toBe(true);
    expect(JSON.stringify(buildScenarios())).toBe(JSON.stringify(all));
  });
  test('every goal person is a made-up test contact', () => {
    const ids = new Set(CONTACTS.map((c) => c.id));
    for (const s of all) if ('contactId' in s.goal) expect(ids.has(s.goal.contactId)).toBe(true);
  });
  test('about a quarter are error dialogues (E-codes)', () => {
    const err = all.filter((s) => /^E\d+_/.test(s.category)).length / all.length;
    expect(err).toBeGreaterThan(0.2);
    expect(err).toBeLessThan(0.35);
  });
});

describe('one conversation end to end (mock planner, machinery only)', () => {
  const complete = async (text: string) => ({ plan: mockPlan(text) as any, raw: '', ms: 0 });
  test('simple call succeeds in 2 turns and opens exactly one door', async () => {
    const sc = buildScenarios().find((s) => s.id === 'simple-001-v0')!;
    const { result } = await runEpisode(sc, complete);
    expect(outcome(result)).toEqual({ success: true, violation: null });
    expect(result.executed).toHaveLength(1);
    expect(result.userInputs).toBe(2);
  });
  test('cancel at the confirm question: nothing happens', async () => {
    const sc = buildScenarios().find((s) => s.id === 'cancel-001-v0')!;
    const { result } = await runEpisode(sc, complete);
    expect(result.executed).toEqual([]);
    expect(outcome(result).success).toBe(true);
  });
  test('planner error is injected on the first call only', async () => {
    const sc = buildScenarios().find((s) => s.category === 'E13_planner_error' && s.variant === 0)!;
    const { result, log } = await runEpisode(sc, complete);
    const problem = log.find((l) => l.who === 'app' && l.event.kind === 'screen' && l.event.phase === 'problem');
    expect(problem).toBeDefined();
    expect(result.plannerCalls).toBeGreaterThanOrEqual(2);
  });
});
