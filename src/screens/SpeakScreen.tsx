import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, PermissionsAndroid, Platform } from 'react-native';
import AudioRecord from 'react-native-audio-record';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

const audioOptions = {
  sampleRate: 16000,      // Whisper expects 16kHz
  channels: 1,            // mono
  bitsPerSample: 16,
  audioSource: 6,         // VOICE_RECOGNITION source on Android
  wavFile: 'senseagent_recording.wav',
};

export default function SpeakScreen({ navigation }: Props) {
  const [micStatus, setMicStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [isRecording, setIsRecording] = useState(false);
  const [lastFilePath, setLastFilePath] = useState<string | null>(null);

  const requestMicPermission = async () => {
    if (Platform.OS !== 'android') return;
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
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      setMicStatus(granted ? 'granted' : 'denied');
      if (granted) {
        AudioRecord.init(audioOptions);
      }
    } catch (err) {
      console.warn(err);
    }
  };

  const startRecording = () => {
    if (micStatus !== 'granted') return;
    AudioRecord.start();
    setIsRecording(true);
    setLastFilePath(null);
  };

  const stopRecording = async () => {
    const filePath = await AudioRecord.stop();
    setIsRecording(false);
    setLastFilePath(filePath);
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

      <Pressable
        style={[styles.button, isRecording ? styles.recording : null]}
        onPress={isRecording ? stopRecording : startRecording}
        disabled={micStatus !== 'granted'}
      >
        <Text style={styles.buttonText}>{isRecording ? 'Stop Recording' : 'Start Recording'}</Text>
      </Pressable>

      {lastFilePath && (
        <Text style={styles.filePath}>Saved: {lastFilePath}</Text>
      )}

      <Pressable style={[styles.button, styles.backButton]} onPress={() => navigation.goBack()}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 20, marginBottom: 16 },
  status: { fontSize: 16, marginBottom: 24 },
  bold: { fontWeight: 'bold' },
  button: { backgroundColor: '#1F3864', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 8, marginBottom: 16 },
  recording: { backgroundColor: '#8B2635' },
  backButton: { backgroundColor: '#555' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  filePath: { fontSize: 12, color: '#555', marginBottom: 16, textAlign: 'center' },
});