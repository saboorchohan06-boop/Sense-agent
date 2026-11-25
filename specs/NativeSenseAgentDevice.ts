// specs/NativeSenseAgentDevice.ts
// The "contract" between our JavaScript and our own small Android code (Step 10).
// React Native's Codegen reads this file at build time and writes the matching Java class
// (NativeSenseAgentDeviceSpec). Our Kotlin file SenseAgentDeviceModule.kt fills it in.
// Official pattern: reactnative.dev/docs/turbo-native-modules-introduction (React Native 0.87).
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  // Voice (Android TextToSpeech, offline). Resolves true when the sentence was fully spoken,
  // false when it was stopped (barge-in). Rejects when the phone has no working voice.
  prepare(): void;
  speak(text: string, rate: number): Promise<boolean>;
  stopSpeaking(): void;
  // Two short sounds: 'micOn' (rising) and 'micOff' (falling). Resolves when the sound has ended.
  playTone(kind: string): Promise<boolean>;
  // Android's own feedback buzz: 'confirm' or 'reject'
  haptic(kind: string): void;
  // Direct doors (Module 4): resolve true if Android started the other app
  setAlarm(hour: number, minute: number, message: string): Promise<boolean>;
  openApp(name: string): Promise<boolean>;
}

// get (not getEnforcing): before the rebuild the module does not exist yet; then this is null
// and the app still works, only silently.
export default TurboModuleRegistry.get<Spec>('NativeSenseAgentDevice');
