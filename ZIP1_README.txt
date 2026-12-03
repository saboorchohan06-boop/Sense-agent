SenseAgent zip 1 (3 Dec 2026): the agentic loop with the fine-tuned model (v3.1) + the noise fix
=================================================================================================
JavaScript/TypeScript only. NO native rebuild of new libraries (Silero VAD is already inside whisper.rn).
Needs on the phone (done on 3 Dec): senseagent-v31-lora.gguf and ggml-silero-v6.2.0.bin in files/models/.

WHAT CHANGED
- New  src/agent/agentSession.ts  the agent loop (Bible v1.3 + v1.4): model reads every turn, second
                                   reading, task list, one read-back + clear yes per task, no endless questions
- New  src/agent/understand.ts     one call to Qwen3-1.7B + the v3.1 add-on (trained prompt, grammar, yes-confidence)
- New  src/agent/commands.ts, commandPrompt.ts, commandGrammar.ts, types.ts
- New  src/tools/timeReader.ts (time words -> clock), grounding.ts (value must be heard), words.ts (how times/names are said)
- New  src/audio/vad.ts            Silero VAD: speech vs noise ends the listening (fan/traffic fix)
- Changed src/ai/brain.ts (loads the add-on + VAD), src/screens/SpeakScreen.tsx (new agent + VAD + "welcome back"),
          src/agent/aboutMe.ts (word patterns removed; answers kept)
- DELETED (rule-based understanding, Bible v1.3): quick.ts, reply.ts, planFlow.ts, v1Session.ts, v2Session.ts,
          turnModel.ts, turnPrompt.ts, SpeakScreen.v1.tsx, their tests, and the S8 bench code (results kept)
- Tests: 125 on the PC (agent loop 19, prompt parity 5, time reader 23, tools 9, + the old tool tests)

STEP 1 - safety point (PowerShell)
  cd D:\dev\SenseAgent
  git status
  git add -A
  git commit -m "Before zip 1 (agent v3.1)"
  (If it says "nothing to commit", that is fine.)

STEP 2 - delete the rule files (one line, copy all of it)
  git rm -q S9_PART1_README.txt __tests__/bench.test.ts __tests__/planFlow.test.ts __tests__/quick.test.ts __tests__/reply.test.ts __tests__/v1Session.test.ts __tests__/v2Session.test.ts bench/episode.ts bench/fidelity.ts bench/goals.ts bench/llamaServer.ts bench/mockPlanner.ts bench/node.ts bench/run.ts bench/score.ts bench/sim/phrases.ts bench/sim/scenarios.ts bench/sim/user.ts bench/world.ts src/agent/quick.ts src/agent/turnModel.ts src/agent/turnPrompt.ts src/agent/v1Session.ts src/agent/v2Session.ts src/flow/planFlow.ts src/flow/reply.ts src/screens/SpeakScreen.v1.tsx

STEP 3 - unzip over the project
  Expand-Archive -Force "$HOME\Downloads\SenseAgent_zip1.zip" -DestinationPath D:\dev
  Good result: no red text. "git status" shows the new files (src/agent/agentSession.ts ...) and the deleted ones.

STEP 4 - check on the laptop
  npx tsc --noEmit
     Good result: no output at all.
  npx jest
     Good result: "Tests: 125 passed". 10 test files pass. App.test.tsx fails to run, exactly as before
     this zip (an old Jest setup problem with React Navigation; not part of the app).

STEP 5 - install the release build (phone connected; never uninstall)
  npx react-native run-android --mode release
  If you see INSTALL_FAILED_UPDATE_INCOMPATIBLE or "signatures do not match": STOP and send the error.

STEP 6 - phone test (use MADE-UP test contacts only, e.g. save "Bilal Test" and "Danish Test" first)
  Open a second PowerShell for the log:
     adb logcat -s ReactNativeJS | Select-String "SA-"
  Then on the phone, Tap and speak:
   1. "What time is it?"                       -> says the time, "Anything else?"
   2. "Set an alarm at 7:30"                   -> "7:30 in the morning or in the evening?" -> "in the morning"
                                                  -> "Set an alarm tomorrow at 7:30 AM?" -> "yes"
   3. "Call Bilal Test"                         -> "Call Bilal Test?" -> "yes" -> dialer opens
   4. "Send a message to Bilal Test that I am late" -> WhatsApp read-back -> "no, send it by SMS" -> SMS read-back
   5. "Call Bilal Test" -> at "Call Bilal Test?" say "forget it, call Danish Test" -> "Call Danish Test?"
   6. "Navigate to Faisal Mosque and call Bilal Test" -> Maps opens; come back to SenseAgent -> "Welcome back. Next: Call Bilal Test?"
   7. Turn on a fan or the TV, say "call Bilal Test" -> the mic should stop about 2 s after you stop talking
   8. "Who made you?"                           -> write down what it says (v3.1 may not know; v3.2 adds it)
   9. Stay silent at a question 3 times         -> the mic stops opening; the buttons stay
  10. At a read-back, say something unclear     -> it asks again; nothing is done
  For each: write PASS or FAIL, and send me the SA- lines of the FAILED ones only.
  The SA- lines contain the names you said: only made-up test names, please.
  Useful lines: SA-MODEL (what the model answered), SA-REREAD (second reading used), SA-ERROR, SA-DOOR, SA-TIMING.
