SenseAgent zip B (4 Dec 2026): EVERYTHING so far in one zip (fix 4 + zip A + A2 + labels)
=========================================================================================
One build. No new native library (the label book uses react-native-fs, already in the app).

NEW IN THIS ZIP
1. "Call one two three" -> "That is not a full phone number..." (no random contact list)   [zip A2]
2. Remembered names (proposal FE-5.9, like Siri remembering "Mom is ..."):
   - You say "call Bilal" -> "Which one?" -> "the second one" -> "yes" -> it calls, and says:
     "Next time, Bilal will mean Bilal Shop."  Next "call Bilal" -> straight to "Call Bilal Shop?"
   - If the remembered person is wrong, just say "no" at the read-back: "Okay, I will forget that.
     Who do you mean?"
   - Kept only on this phone (labels.json in the app's private folder). Nothing is sent anywhere.
3. Already in zip A: phone-number tool; the noise detector in LOG-ONLY mode (SA-VAD lines).
Tests: 146 pass. PC check of 582 conversations with the mock: 0 wrong actions, 0 stuck.

STEP 1 - unzip + install packages
  cd D:\dev\SenseAgent
  Expand-Archive -Force "$HOME\Downloads\SenseAgent_zipB.zip" -DestinationPath D:\dev
  npm install
STEP 2 - check
  npx tsc --noEmit          Good result: no output
  npx jest                  Good result: Tests: 146 passed (App.test.tsx fails as before)
STEP 3 - ONE build (close Chrome first)
  npx react-native run-android --mode release
STEP 4 - log window
  adb logcat -c
  adb logcat -s ReactNativeJS | Select-String "SA-"
STEP 5 - phone check (made-up test contacts "Bilal Test" and "Bilal Shop Test" are best)
  1. "Call one two three"                -> asks for the number again (no contact list)
  2. "Call Bilal" -> "Which one?" -> "the second one" -> "yes" -> dialer + "Next time, Bilal will mean ..."
  3. Back in SenseAgent: "Call Bilal"     -> straight to "Call <the same person>?" -> say "no"
                                          -> "Okay, I will forget that. Who do you mean?"
  4. "What time is it?" once in a quiet room, once with a fan on -> copy the 2 SA-VAD lines
  Send me: PASS/FAIL for 1-3 and the 2 SA-VAD lines.
