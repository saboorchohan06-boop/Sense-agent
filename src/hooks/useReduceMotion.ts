// src/hooks/useReduceMotion.ts
// Is Android's "Remove animations" setting ON? (Settings → Accessibility)
// If yes, our ring and dots stay still. Words stay, so nothing is lost.
// A "hook" is a reusable piece of screen logic; its name must start with "use".
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export default function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let alive = true; // false after the screen closes, so we never update a closed screen
    AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (alive) setReduceMotion(on);
    });
    // If the user changes the setting while the app is open, follow it at once
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}
