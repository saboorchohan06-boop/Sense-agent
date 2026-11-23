import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import ReadyScreen from '../screens/ReadyScreen';
import HomeScreen from '../screens/HomeScreen';
import SpeakScreen from '../screens/SpeakScreen';
import SettingsScreen from '../screens/SettingsScreen';
import { DEV_TOOLS } from '../config/devTools';

// This type is what gives each screen its navigation.navigate() autocomplete + safety.
// The developer routes stay in the list so their code still type-checks when the switch is on.
export type RootStackParamList = {
  Ready: undefined; // "Getting ready…": loads the two AI models once (src/ai/brain.ts)
  Home: undefined;
  Speak: undefined;
  LlmTest: undefined;
  Harness: undefined;
  SpeechBench: undefined;
  Settings: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Ready">
        {/* Redesigned screens draw their own title, so the grey top bar is hidden */}
        <Stack.Screen name="Ready" component={ReadyScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Home" component={HomeScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Settings" component={SettingsScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Speak" component={SpeakScreen} options={{ headerShown: false }} />
        {/* Developer screens: only when the switch in src/config/devTools.ts is on.
            getComponent + require = the screen's code is loaded only when it is opened,
            so with the switch off it never runs (and never loads its AI libraries). */}
        {DEV_TOOLS && (
          <>
            <Stack.Screen
              name="LlmTest"
              getComponent={() => require('../screens/LlmTestScreen').default}
              options={{ title: 'LLM Test' }}
            />
            <Stack.Screen
              name="Harness"
              getComponent={() => require('../screens/HarnessScreen').default}
              options={{ title: 'Benchmark' }}
            />
            <Stack.Screen
              name="SpeechBench"
              getComponent={() => require('../screens/SpeechBenchScreen').default}
              options={{ title: 'Speech Test' }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
