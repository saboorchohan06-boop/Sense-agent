// src/device/device.ts
// One friendly place for the phone things from our Android module (Step 10):
// voice, the two sounds, the buzz, and the direct doors (alarm, open app).
// If the module is missing (before the rebuild) every function quietly does nothing,
// so the app never crashes because of it.
import NativeDevice from '../../specs/NativeSenseAgentDevice';

// Normal speed (1.0). Research: slowed-down synthetic speech made word recognition WORSE
// for older listeners (Roring et al. 2007; Wolters et al. 2007). A speed setting comes later.
export const SPEECH_RATE = 1.0;

let voiceBroken = !NativeDevice; // true = this phone cannot speak: fall back to TalkBack announcements

export const hasVoice = () => !voiceBroken;

// Start the voice engine early, on the Getting ready screen
export function prepareVoice(): void {
  NativeDevice?.prepare();
}

// Speak a sentence. Resolves true when it was fully spoken, false when it was stopped.
export async function say(text: string): Promise<boolean> {
  if (!NativeDevice || voiceBroken || !text) return false;
  try {
    return await NativeDevice.speak(text, SPEECH_RATE);
  } catch {
    voiceBroken = true; // no working voice on this phone
    return false;
  }
}

// Barge-in: stop talking at once (every button press calls this)
export function stopSaying(): void {
  NativeDevice?.stopSpeaking();
}

// 'micOn' (rising) before the mic opens, 'micOff' (falling) after it closes.
// Resolves when the sound has ended, so the mic never records it.
export async function tone(kind: 'micOn' | 'micOff'): Promise<void> {
  if (!NativeDevice) return;
  try {
    await NativeDevice.playTone(kind);
  } catch {
    // no sound: carry on
  }
}

export function buzz(kind: 'confirm' | 'reject'): void {
  NativeDevice?.haptic(kind);
}

// "07:30" → asks the Clock app for an alarm at 7:30. false = no clock app could do it.
export async function setAlarmAt(hhmm: string, label: string): Promise<boolean> {
  if (!NativeDevice) return false;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return false;
  try {
    return await NativeDevice.setAlarm(h, m, label);
  } catch {
    return false;
  }
}

// "whatsapp", "camera"… false = that app is not on this phone (or unknown name)
export async function openAppNamed(name: string): Promise<boolean> {
  if (!NativeDevice) return false;
  try {
    return await NativeDevice.openApp(name);
  } catch {
    return false;
  }
}
