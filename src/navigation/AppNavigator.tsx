import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import HomeScreen from '../screens/HomeScreen';
import SpeakScreen from '../screens/SpeakScreen';
import LlmTestScreen from '../screens/LlmTestScreen';
import HarnessScreen from '../screens/HarnessScreen';

// This type is what gives each screen its navigation.navigate() autocomplete + safety
export type RootStackParamList = {
  Home: undefined;
  Speak: undefined;
  LlmTest: undefined;
  Harness: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Home">
        <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'SenseAgent' }} />
        <Stack.Screen name="Speak" component={SpeakScreen} options={{ title: 'Speak' }} />
        <Stack.Screen name="LlmTest" component={LlmTestScreen} options={{ title: 'LLM Test' }} />
        <Stack.Screen name="Harness" component={HarnessScreen} options={{ title: 'Benchmark' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
