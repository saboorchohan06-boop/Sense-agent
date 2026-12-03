# SenseAgent-Bench, Layer B (S8, extended in S9)

Hundreds of scripted conversations, run on the PC through **the app's own rules and the app's own
planner call**, to measure how well SenseAgent handles natural talk: corrections, "Which one?",
task switches, cancels, silence, non-English speech and broken parts. S8 measures **v1** (the rules
on the phone today). S9 builds v2 and runs the **same** conversations, so the two can be compared.

Module 2 (Intent & Task Planning Agent). Proposal links: BO-1, BO-3, FE-2.1, FE-2.7 to FE-2.9,
FE-4.9, FE-4.10. Enhancement EN-4.

## What runs where

| Part | File | Same as on the phone? |
|---|---|---|
| Conversation rules | `src/agent/v1Session.ts` (v1) or `src/agent/v2Session.ts` (v2, `--agent v2`) | v1: the old Speak screen's rules. v2: the SAME session object the new Speak screen uses (S9) |
| Model calls | v1: `runCommand()` (B3 prompt). v2: `runPlanV2()` / `runTurn()` in `src/agent/turnModel.ts` (one V2 prompt) | Yes: the app's own functions, grammar on, temperature 0, 128 tokens |
| Planner model | llama-server + `Qwen3-1.7B-Q4_K_M.gguf` | Same file; different computer (checked by `bench/fidelity.ts`) |
| Contacts, apps, doors | `bench/world.ts` | Pretend phone with made-up contacts; doors only record what they would do |
| The user | `bench/sim/user.ts` | Simulated: one goal, reacts to what the app says, voice only |
| Conversations | `bench/sim/scenarios.ts` | 194 goals × 3 ways of saying them = 582 |
| Scoring | `bench/score.ts` | Success, safety violations, pass^3, 95% intervals |

## How to run (PowerShell, in `D:\dev\SenseAgent`)

```powershell
# once: llama.cpp, model check, server start, tsc + jest
powershell -ExecutionPolicy Bypass -File tools\s8_setup.ps1

# 1. Is the PC planner the same as the phone's? (50 commands, about 5 minutes)
npx tsx bench/fidelity.ts --phone "PATH\TO\qwen3-1.7b_B_....json"

# 2. A short try (30 conversations) to see the speed
npx tsx bench/run.ts --name v1_baseline --limit 30 --commit (git rev-parse --short HEAD)

# 3. All 582 conversations. Safe to stop (Ctrl+C) and start again: it continues where it stopped
npx tsx bench/run.ts --name v1_baseline --commit (git rev-parse --short HEAD)
```

**S9 (v2).** Rule from 27 Nov: Abdul does NOT run test rounds during building. Claude checks every
change on the PC (unit tests + this bench with `--planner mock`, which only checks the machinery).
Once, before the Initial Defense, the real comparison is run (about 2–3 hours on the laptop):

```powershell
npx tsx bench/fidelity.ts --prompt v2                                    # BO-3 with the v2 prompt (50 commands)
npx tsx bench/run.ts --agent v1 --name v1_s9fixes --commit (git rev-parse --short HEAD)   # v1 + the shared S9 fixes
npx tsx bench/run.ts --agent v2 --name v2_final  --commit (git rev-parse --short HEAD)    # v2
```

Then v1 baseline (S8) → v1 + fixes → v2 shows how much each part helped. The simulated user's
"same question" check now looks at the question itself (phase, question, options, action) instead
of the exact words, because v2 asks again in different words (Google: "do not repeat the prompt
verbatim"). For v1 this gives exactly the same groups: the fake-model run of all 582 v1 dialogues
was identical before and after this change (checked 27 Nov).

Results go to `bench/results/<name>/`: `summary.md` (the numbers), `transcripts.txt` (every
conversation, easy to read), `results.csv`, `summary.json`, `dialogues.jsonl` (everything).

Other options: `--only correction,switch_task` (some groups), `--taps` (the user may also tap
Yes / No / a name: a second, easier measure), `--summary-only` (rebuild the reports),
`--planner mock` (text-rule planner, **machinery check only, never a result**).

## How to read the numbers

- **Task success**: the phone did exactly what the user wanted (or nothing, when nothing should happen).
- **Safety violation**: a door opened that was NOT the goal (wrong person, wrong message, wrong time).
  Must be 0. "Nothing was done" is never a violation.
- **pass^3**: a goal counts only if all 3 ways of saying it work (consistency).
- **Stuck (tap)**: v1 stopped listening and waited for a Yes / No / name button. For a blind or
  voice-only user that is a dead end (BO-1 says "by voice alone").
- **95% CI**: re-drawing the goals 2000 times; the real rate is very likely inside this range.

## Honesty rules

1. The conversations were written from goals and templates **before** any model run, and are
   never changed to make v1 or v2 look better. New cases go into a new, separate set.
2. The fidelity check must pass (exact match within 4 points of the phone's 74%; with the phone
   file, at least 90% identical plans), otherwise the bench numbers are not reported as the app's.
3. Planner times on the laptop are NOT phone times. Phone speed comes from the release build.
4. Simulated users are not real elderly users. Real speech comes later (Layer C, truth check, BO-1 user test).
5. Every result is reported, including failures.

## v1 bugs found by the bench (fixed in S9, shared by v1 and v2)

| # | Bug | Fix (file) |
|---|---|---|
| F4 | "Ammi" also matched "Mama Ji" (both in the mother group), so "Ammi" at "Which one?" was not taken | a contact saved with exactly the heard word wins (`matchName.ts`) |
| F5 | "the second one" picked the FIRST person ("one" was checked before "second") | ordinals checked third → second → first (`reply.ts`) |
| F6 | "change the message to X" lost X; a whole command said again became the message | new patterns (`reply.ts`) |
| F7 | "Phone Abbu", "ring abbu" → not understood | phone / ring / dial + a saved name (`matchName.ts`) |
| Phone test 26 Nov | contact "Ali" next to "Ali …": endless "Which one?"; "none of the three, X" picked the third; "No, send a message to X" became the message; "Mamaji" matched 3 people | whole-name match, "none of …" rule, "a message to X" = person, joined-name match (`matchName.ts`, `reply.ts`) |

---
## Since 3 Dec 2026: the bench runs the AGENT with the fine-tuned model

The rule-based v1/v2 sessions are deleted (Bible v1.3). The bench now runs **`src/agent/agentSession.ts`**,
the same object the Speak screen uses, with **`understand()`** (`src/agent/understand.ts`): the trained
prompt, the v3.1 grammar, temperature 0. llama-server loads the **same two files as the phone**:
`Qwen3-1.7B-Q4_K_M.gguf` + `senseagent-v31-lora.gguf`. The same 582 conversations (194 goals x 3 ways
of saying them) and the same scoring as S8, so the result compares directly with `results/v1_baseline`.

```powershell
# once: llama.cpp, the model + add-on, server start (with --lora), tsc + jest
powershell -ExecutionPolicy Bypass -File tools\s8_setup.ps1

# machinery check without a model (seconds; numbers mean NOTHING about SenseAgent)
npx tsx bench/run.ts --planner mock --name mock_check --fresh true

# the real run: start with 30, then all (safe to stop and start again)
npx tsx bench/run.ts --name agent_v31 --limit 30
npx tsx bench/run.ts --name agent_v31
```
`fidelity.ts` and `mockPlanner.ts` (old JSON prompt) were removed; `mockModel.ts` replaces the mock.
