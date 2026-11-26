// src/config/devTools.ts
// ONE switch for all developer screens (LLM Test, Benchmark, Speech Test).
//   false = the app shows only what a real user needs: Home, Speak, Settings.
//           The developer screens are not shown, not opened, and their code is not even loaded.
//   true  = the developer buttons come back on Home (debug builds only), for future testing.
// Their code stays in the project (src/screens), so nothing is lost.
export const SHOW_DEV_TOOLS = false;

// Release builds (the real app) never show developer tools, even if the switch is true.
export const DEV_TOOLS = __DEV__ && SHOW_DEV_TOOLS;

// Step 11: the timing line on the Speak screen ("words ready … ms", "plan … ms", "total … s").
// Debug builds always show it. TRUE = the release build shows it too, so we can MEASURE the
// real speed (BO-7: ≤ 15 s). Set it to false before recording the demo videos (a clean screen).
export const SHOW_TIMINGS = true;
export const TIMINGS = __DEV__ || SHOW_TIMINGS;

