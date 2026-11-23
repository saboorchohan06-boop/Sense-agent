import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import HomeScreen from '../screens/HomeScreen';
import SpeakScreen from '../screens/SpeakScreen';
import LlmTestScreen from '../screens/LlmTestScreen';
import HarnessScreen from '../screens/HarnessScreen';
import SpeechBenchScreen from '../screens/SpeechBenchScreen';
import SettingsScreen from '../screens/SettingsScreen';

// This type is what gives each screen its navigation.navigate() autocomplete + safety
export type RootStackParamList = {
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
      <Stack.Navigator initialRouteName="Home">
        {/* Redesigned screens draw their own title, so the grey top bar is hidden */}
        <Stack.Screen name="Home" component={HomeScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Settings" component={SettingsScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Speak" component={SpeakScreen} options={{ headerShown: false }} />
        {/* Developer screens (debug builds only): keep the top bar with its back arrow */}
        <Stack.Screen name="LlmTest" component={LlmTestScreen} options={{ title: 'LLM Test' }} />
        <Stack.Screen name="Harness" component={HarnessScreen} options={{ title: 'Benchmark' }} />
        <Stack.Screen name="SpeechBench" component={SpeechBenchScreen} options={{ title: 'Speech Test' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
