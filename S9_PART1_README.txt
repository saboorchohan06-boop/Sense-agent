SenseAgent S9 Part 1 — "You are the boss of the conversation" (27 Nov 2026)
=========================================================================
JavaScript/TypeScript only: NO Android rebuild needed (no new native library).

WHAT CHANGED (24 files)
- New: src/agent/v2Session.ts (the conversation brain), quick.ts (sure rules, no model call),
  turnPrompt.ts + turnModel.ts (one prompt for every turn), aboutMe.ts + sayings.ts ("Who made you?")
- New Speak screen: src/screens/SpeakScreen.tsx (phone work only). The old one is kept unchanged as
  src/screens/SpeakScreen.v1.tsx (rollback: in AppNavigator import '../screens/SpeakScreen.v1').
- Fixes shared with v1: src/contacts/matchName.ts, src/flow/reply.ts
- Warm-up uses the new prompt: src/ai/brain.ts
- Tests: 215 on the PC (4 test files changed/added). Bench: --agent v2.

STEP 1 — safety point, then unzip (PowerShell)
  cd D:\dev\SenseAgent
  git add -A
  git commit -m "Before S9 Part 1 (includes S8 baseline results)"
  Expand-Archive -Force "$HOME\Downloads\S9_part1.zip" -DestinationPath .
  Good result: no red text. "git status" lists the files above as modified/new.

STEP 2 — check on the PC (about 1 minute)
  npx tsc
  npx jest --testPathIgnorePatterns "App.test.tsx"
  Good result: tsc prints nothing; jest ends with "Tests: 215 passed" (12 test suites).
  If anything is red: copy the whole red text and send it to Claude. Do not go on.

STEP 3 — run it on the phone (debug build with Metro, as before)
  adb reverse tcp:8081 tcp:8081
  npx react-native start
  Open SenseAgent on the phone (or press R twice in the Metro window to reload).
  Note: "Getting ready" may take longer than before (the new prompt is longer). Please tell me how
  many seconds it takes.

STEP 4 — phone check (about 10 minutes, use YOUR contacts; screenshots stay private)
  Tap "Tap and speak" and say:
   1. "Call Ali"  (you have a contact saved as just Ali)  → should ask "Call Ali?" directly.
   2. "Send a message to Qasim saying I am outside"  → "I found N people called Qasim. The first
      three are … Which one? Or say the full name."  → say "None of these, <a 4th Qasim's full name>"
      → the question names that Qasim.
   3. At "Send a WhatsApp message to …? Say yes or no." say "No, send a message to <another person>"
      → the person changes, the message stays.
   4. Then say "No, change the message to I am coming" → the message changes.
   5. Then say "Use SMS" → it becomes an SMS.
   6. Then say "Forget it, call Abbu" → "Call Abbu?"  (then say "No").
   7. Start a call to someone, and at the question say "Wait" → "Okay, take your time." and it listens.
   8. At a question say nothing 3 times → it asks again twice, then waits with Yes / No / Speak.
   9. "What time is it?" → the time + "Anything else?" → say "No thanks" → back to Home.
  10. "Set an alarm for <a time>" → "Yes" → "Anything else?" → say "Call Abbu" (no tap needed).
  11. "Who made you?"  "What can you do?"  "Why can't you tell the weather?"  "Is my data safe?"
  12. While it is still asking a question, tap "Tap here to answer now" → the mic opens at once.
  13. "Mamaji" said as one word → should go straight to the "Mama Ji" contact.
  14. Say something in Urdu → "Sorry, I didn't catch that. I understand English only…"

STEP 5 — evidence for the book (logcat, after the check)
  adb logcat -d -s ReactNativeJS | Select-String "SA-ERROR|SA-RULE|SA-TURN|SA-PLAN|SA-TIMING" > S9_part1_log.txt
  Send S9_part1_log.txt (it contains what you said, so check it has no private message text first)
  and tell me which steps (1–14) failed and what the app said.

STEP 6 — if all is fine, save it
  git add -A
  git commit -m "S9 Part 1: v2 agent (user is the boss), About me, Anything else"
