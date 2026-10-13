import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Home'>;

export default function HomeScreen({ navigation }: Props) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>SenseAgent</Text>
      <Text style={styles.subtitle}>Your voice-first assistant</Text>
      <Pressable
        style={styles.button}
        onPress={() => navigation.navigate('Speak')}
      >
        <Text style={styles.buttonText}>Start Speaking</Text>
      </Pressable>
      {/* Developer screen for Module 2 (LLM evaluation) */}
      <Pressable
        style={[styles.button, styles.devButton]}
        onPress={() => navigation.navigate('LlmTest')}
      >
        <Text style={styles.buttonText}>LLM Test (dev)</Text>
      </Pressable>
      <Pressable
        style={[styles.button, styles.devButton]}
        onPress={() => navigation.navigate('Harness')}
      >
        <Text style={styles.buttonText}>Benchmark (dev)</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 32, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#555', marginBottom: 32 },
  button: { backgroundColor: '#1F3864', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 8, marginBottom: 16 },
  devButton: { backgroundColor: '#555' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
