import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';

export default function App() {
  return (
    // SafeAreaProvider measures the phone's notch and gesture bar, so screens
    // can keep buttons clear of them (SafeAreaView inside each screen).
    <SafeAreaProvider>
      {/* Status bar (clock, battery): light icons. In RN 0.87 the app draws behind
          the status bar, so each screen's charcoal background shows through it. */}
      <StatusBar barStyle="light-content" />
      <AppNavigator />
    </SafeAreaProvider>
  );
}