# Fidelity check: PC planner vs phone planner

- Date: 2026-11-26T18:22:35.245Z
- Model on the PC: D:\dev\models\Qwen3-1.7B-Q4_K_M.gguf (n_ctx 1024, llama.cpp b12780-09c141064)
- Test set: src\eval\testset.json (50 commands), mode B3 (grammar on), temperature 0

| Measure | PC (llama-server) | Phone (Module 2 result, 12 Nov) |
|---|---|---|
| Exact match | 72.0% | 74.0% |
| Intent accuracy | 88.0% | 88.0% |
| Valid JSON | 100.0% | 100.0% |
| Same plan as the phone, item by item | 92.0% | |

Rule: the bench may stand in for the phone only if exact match is within 4 points of the phone (2 of 50 commands)
and, when the phone file is given, at least 90% of plans are identical. Differences are listed below.

| ID | Command | PC plan | Phone plan |
|---|---|---|---|
| T22 | Set a reminder to call Ahmed at 5 p.m. | {"intent":"set_reminder","slots":{"title":"call Ahmed","time":"17:00"}} | {"intent":"set_reminder","slots":{"title":"Ahmed","time":"17:00"}} |
| T24 | Remind me to drink water. | {"intent":"set_reminder","slots":{"title":"drink water","date":"today","time":"now"}} | {"intent":"set_reminder","slots":{"title":"drink water","time":"today","date":"today"}} |
| T39 | Open my contacts. | {"intent":"open_app","slots":{"app":"contacts"}} | {"intent":"call_contact","slots":{"contact":"my contacts"}} |
| T46 | Turn on the flashlight. | {"intent":"open_app","slots":{"app":"flashlight"}} | {"intent":"unknown","slots":{}} |
