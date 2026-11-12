// Debug helper: makes the llama.cpp engine print its detailed messages.
// Use only while investigating problems (it slows things down a little).
import { toggleNativeLog, addNativeLogListener } from 'llama.rn';

let started = false; // so we never register the listener twice

export async function enableEngineLogs(): Promise<void> {
  if (started) return;
  started = true;
  await toggleNativeLog(true); // "engine, please write your messages"
  addNativeLogListener((level, text) => {
    // every engine message goes to the phone's diary (logcat, tag ReactNativeJS)
    console.log(`[llama ${level}] ${text}`);
  });
}