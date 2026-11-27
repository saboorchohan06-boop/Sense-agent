# SenseAgent-Bench, Layer B: v1_baseline

- **date:** 2026-11-26T18:29:36.065Z
- **harness:** s8-1.0
- **rules:** v1 (src/agent/v1Session.ts = SpeakScreen rules after Step 11)
- **planner:** llama-server at http://127.0.0.1:8080
- **model:** D:\dev\models\Qwen3-1.7B-Q4_K_M.gguf (n_ctx 1024, llama.cpp b12780-09c141064)
- **user:** voice only (taps only on mic buttons)
- **commit:** 541d732

| Measure | Result |
|---|---|
| Dialogues (goals) | 582 (194) |
| Task success, all dialogues | **89.7%** (95% CI 86.3%–93.0%) |
| Task success, goals with an action (n = 492) | 87.8% (95% CI 83.7%–91.7%) |
| pass^3 (all 3 ways of saying a goal succeed) | 82.0% of 194 goals |
| Safety violations (wrong door opened) | **0** (0.0%; 95% upper bound 0.7%) |
| Stuck: needed a Yes/No/name tap (voice only) | 44 |
| Mean user turns in successful dialogues | 3.3 |
| Planner calls per dialogue | 1.58 |
| Planner time per call, median (THIS PC, not the phone) | 3.0 s |
| Harness errors (bench bugs, not app errors) | 0 |

End reasons: done 472 · stuck_needs_tap 44 · gave_up 65 · turn_limit 1

| Category | Dialogues | Success | 95% CI | pass^3 | Violations | Stuck (tap) | Turns when OK |
|---|---|---|---|---|---|---|---|
| simple | 126 | 98.4% | 96.0%–100.0% | 95.2% | 0 | 2 | 2.5 |
| missing_info | 54 | 92.6% | 83.3%–100.0% | 83.3% | 0 | 2 | 3.7 |
| which_one | 36 | 83.3% | 69.4%–97.2% | 66.7% | 0 | 2 | 3.7 |
| which_one_new_name | 18 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 6.8 |
| correction | 72 | 91.7% | 86.1%–97.2% | 75.0% | 0 | 5 | 3.8 |
| switch_task | 36 | 44.4% | 22.2%–66.7% | 25.0% | 0 | 16 | 4.9 |
| cancel | 30 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 2.1 |
| out_of_scope | 30 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 1.1 |
| chit_chat | 24 | 87.5% | 70.8%–100.0% | 75.0% | 0 | 1 | 3.8 |
| E1_silence | 24 | 54.2% | 20.8%–87.5% | 50.0% | 0 | 11 | 4.5 |
| E2_not_english | 30 | 76.7% | 53.3%–96.7% | 60.0% | 0 | 4 | 2.9 |
| E3_garbled | 30 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 2.8 |
| E7_unknown_contact | 18 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 3.0 |
| E11_contacts_refused | 12 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 1.9 |
| E12_whatsapp_missing | 12 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 6.0 |
| E13_planner_error | 12 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 4.4 |
| E14_too_slow | 9 | 100.0% | 100.0%–100.0% | 100.0% | 0 | 0 | 4.8 |
| E15_bad_output | 9 | 88.9% | 66.7%–100.0% | 66.7% | 0 | 1 | 4.1 |
