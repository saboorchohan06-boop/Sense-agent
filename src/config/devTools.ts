// src/config/devTools.ts
// ONE switch for all developer screens (LLM Test, Benchmark, Speech Test).
//   false = the app shows only what a real user needs: Home, Speak, Settings.
//           The developer screens are not shown, not opened, and their code is not even loaded.
//   true  = the developer buttons come back on Home (debug builds only), for future testing.
// Their code stays in the project (src/screens), so nothing is lost.
export const SHOW_DEV_TOOLS = false;

// Release builds (the real app) never show developer tools, even if the switch is true.
export const DEV_TOOLS = __DEV__ && SHOW_DEV_TOOLS;
