import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, PermissionsAndroid, Platform } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

export default function SpeakScreen({ navigation }: Props) {
  const [micStatus, setMicStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');

  const requestMicPermission = async () => {
    if (Platform.OS !== 'android') return; // we're Android-only for now
    try {
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: 'Microphone Permission',
          message: 'SenseAgent needs access to your microphone to hear your voice commands.',
          buttonPositive: 'Allow',
          buttonNegative: 'Deny',
        }
      );
      setMicStatus(result === PermissionsAndroid.RESULTS.GRANTED ? 'granted' : 'denied');
    } catch (err) {
      console.warn(err);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Speak Screen</Text>
      <Text style={styles.status}>
        Mic permission: <Text style={styles.bold}>{micStatus}</Text>
      </Text>
      <Pressable style={styles.button} onPress={requestMicPermission}>
        <Text style={styles.buttonText}>Request Mic Permission</Text>
      </Pressable>
      <Pressable style={[styles.button, styles.backButton]} onPress={() => navigation.goBack()}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 20, marginBottom: 16 },
  status: { fontSize: 16, marginBottom: 32 },
  bold: { fontWeight: 'bold' },
  button: { backgroundColor: '#1F3864', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 8, marginBottom: 16 },
  backButton: { backgroundColor: '#555' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});