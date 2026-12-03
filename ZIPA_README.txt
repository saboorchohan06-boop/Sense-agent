SenseAgent zip A (4 Dec 2026): phone-number tool + the noise detector redone (shadow mode)
==========================================================================================
Apply on top of fix 4. JavaScript only, no native rebuild. One new npm package.

WHAT IS NEW
1. Phone-number tool (src/tools/phoneNumber.ts), source: libphonenumber-js (MIT), which uses Google's
   libphonenumber number plans. "Call zero three zero zero one two three four five six seven" ->
   checked as a real Pakistani number -> "Call 0 3 0 0 1 2 3 4 5 6 7?" (digit by digit) -> yes -> dialer.
   A number that is not valid is never dialled: "That is not a full phone number. Please say it again."
2. Noise detector (Silero VAD) redone after reading whisper.rn 0.7.4's native code
   (cpp/jsi/RNWhisperJSI.cpp: detectSpeechData -> decodePcm16 = 16-bit PCM). Zip 1 sent float32: that
   was the bug. It now runs in SHADOW mode: it does NOT end listening yet. It only writes one SA-VAD line
   per command, next to what the old loudness rule did. Your listening works exactly like fix 4.
   When the log shows the VAD is right (also with a fan on), one small change switches it on.
Tests: 143 pass (new: phone number 3, VAD format 1, agent number 1).

STEP 1 - unzip and install the new package
  cd D:\dev\SenseAgent
  Expand-Archive -Force "$HOME\Downloads\SenseAgent_zipA.zip" -DestinationPath D:\dev
  npm install
     Good result: "added 1 package" (libphonenumber-js) or "up to date"

STEP 2 - check
  npx tsc --noEmit          Good result: no output
  npx jest                  Good result: Tests: 143 passed (App.test.tsx fails as before)

STEP 3 - install (close Chrome first)
  npx react-native run-android --mode release

STEP 4 - log window
  adb logcat -c
  adb logcat -s ReactNativeJS | Select-String "SA-"

STEP 5 - phone check (4 things)
  1. "Call zero three zero zero one two three four five six seven" (a made-up number)
       -> "Call 0 3 0 0 1 2 3 4 5 6 7?" -> "yes" -> the dialer shows the number (do NOT press call)
  2. "Call one two three" -> it asks you to say the number again
  3. In a quiet room: "What time is it?"            -> copy the SA-VAD line
  4. With a fan or TV on: "What time is it?"        -> copy the SA-VAD line
  Send me: PASS/FAIL for 1-2, and the two SA-VAD lines (they contain no private data).
