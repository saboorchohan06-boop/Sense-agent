SenseAgent fix 4 (3 Dec 2026, night) - contains EVERYTHING from zip 1 + fix 1 + fix 2 + the review
==================================================================================================
After the phone test, every deleted rule file was reviewed job by job (project doc
"S10_Deleted_Rules_Review_2026-12-03"). Every job is now covered by the model, a tool, the agent or
safety - and the S8 PC bench is back, so the agent can be measured with the REAL model on the laptop
instead of testing on the phone again and again.

STEP 1 - unzip over the project (PowerShell)
  cd D:\dev\SenseAgent
  Expand-Archive -Force "$HOME\Downloads\SenseAgent_fix4.zip" -DestinationPath D:\dev

STEP 2 - check
  npx tsc --noEmit                       Good result: no output
  npx jest                               Good result: Tests: 139 passed (App.test.tsx fails as before)

STEP 3 - the PC bench with the REAL model + the add-on (no phone). Close Chrome first.
  powershell -ExecutionPolicy Bypass -File tools\s8_setup.ps1 -ModelPath "D:\dev\models\Qwen3-1.7B-Q4_K_M.gguf" -LoraPath "$HOME\Downloads\senseagent-v31-lora.gguf"
     Good result: "Add-on: ...senseagent-v31-lora.gguf (33.3 MB)", "llama-server is answering", tsc + jest OK.
     A small llama-server window opens: leave it open.
  npx tsx bench/run.ts --name agent_v31 --limit 30
     Good result: 30 lines like "[1/30] simple-001-v0  ok  done ..." (about 5 minutes).
  If those 30 look fine, run all 582 (about 1.5-2 hours; you can stop with Ctrl+C and run the same
  line again later - it continues where it stopped):
  npx tsx bench/run.ts --name agent_v31

STEP 4 - send me these 2 files (made-up contacts only, no private data inside):
  bench\results\agent_v31\summary.md
  bench\results\agent_v31\transcripts.txt
  I compare with your S8 result (rules: 89.7% success, 44 times stuck) and fix what the real model
  shows, BEFORE you install on the phone again.
