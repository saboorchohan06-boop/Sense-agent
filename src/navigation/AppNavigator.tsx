import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import HomeScreen from '../screens/HomeScreen';
import SpeakScreen from '../screens/SpeakScreen';

// This type is what gives HomeScreen/SpeakScreen their navigation.navigate() autocomplete + safety
export type RootStackParamList = {
  Home: undefined;
  Speak: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Home">
        <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'SenseAgent' }} />
        <Stack.Screen name="Speak" component={SpeakScreen} options={{ title: 'Speak' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}