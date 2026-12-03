SenseAgent zip D (4 Dec 2026): animated splash + round loading ring
Includes everything from zip C, so if you have not applied zip C yet, apply this one only.

WHAT CHANGED
1. Android splash (Android 12+ SplashScreen API, no new library):
   - android/app/src/main/res/drawable/splash_icon_animated.xml  (NEW, 900 ms animation)
     the mint talk button settles in, then a mint ring draws once around it. Plays once, no flashing.
   - values-v31/styles.xml  (uses the animated icon)
   - values-v33/styles.xml  (NEW: icon_preferred = always show the icon on Android 13)
   - values/styles.xml, values/colors.xml, the mipmap icons (same as zip C)
2. Getting-ready screen:
   - src/components/LoadingRing.tsx  (NEW: round ring with 3 arcs, one per loading step)
   - src/screens/ReadyScreen.tsx     (uses the ring; the ring closes, "Ready", then Home)
   With Android "Remove animations" on, nothing moves.

STEPS (PowerShell, in D:\dev\SenseAgent)
1. Unzip over the project (Replace all):
     Expand-Archive -Force "$HOME\Downloads\SenseAgent_zipD.zip" -DestinationPath D:\dev\SenseAgent
2. Check:
     npx tsc --noEmit
3. Close Chrome (low RAM), then install (do NOT uninstall the app: it would delete the models):
     npx react-native run-android --mode release
4. Look: close the app fully (swipe it away from Recents), then open it from the icon.
   You should see the icon grow, the ring draw, then the Getting-ready screen with the round ring.
5. If it looks right:
     git add -A
     git commit -m "Zip D: animated splash icon + round 3-step loading ring"
     git push
