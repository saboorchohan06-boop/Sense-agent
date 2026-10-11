import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, PermissionsAndroid, Platform, ScrollView } from 'react-native';
import AudioRecord from 'react-native-audio-record';
import { initWhisper } from 'whisper.rn';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'Speak'>;

// The type of the object initWhisper() gives back (the loaded model)
type WhisperCtx = Awaited<ReturnType<typeof initWhisper>>;

// Model is pushed to the phone with adb, not bundled in the APK.
// Keeps the app small and lets us swap models without rebuilding.
   const MODEL_PATH =
     'file:///data/user/0/com.senseagent/files/models/ggml-base.en-q8_0.bin';
     
const audioOptions = {
  sampleRate: 16000,      // Whisper expects 16kHz
  channels: 1,            // mono
  bitsPerSample: 16,
  audioSource: 6,         // VOICE_RECOGNITION source on Android
  wavFile: 'senseagent_recording.wav',
};

// Native errors can arrive as Error objects or plain objects.
// String(e) on a plain object gives "[object Object]", so pull out the real message.
const errorText = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    return String((e as { message: unknown }).message);
  }
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
};

export default function SpeakScreen({ navigation }: Props) {
  const [micStatus, setMicStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [isRecording, setIsRecording] = useState(false);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelLoadMs, setModelLoadMs] = useState<number | null>(null);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [transcribeMs, setTranscribeMs] = useState<number | null>(null);

  // useRef: holds the loaded model across re-renders without causing re-renders itself
  const whisperRef = useRef<WhisperCtx | null>(null);

  // Load the Whisper model once when the screen opens; free its memory when the screen closes
  useEffect(() => {
    let cancelled = false;

    const loadModel = async () => {
      const t0 = Date.now();
      try {
        const ctx = await initWhisper({ filePath: MODEL_PATH });
        if (cancelled) {
          await ctx.release();
          return;
        }
        whisperRef.current = ctx;
        setModelLoadMs(Date.now() - t0);
        setModelStatus('ready');
      } catch (e) {
        console.warn('Whisper model load failed:', e);
        if (!cancelled) {
          setModelStatus('error');
          setModelError(errorText(e));
        }
      }
    };

    loadModel();

    return () => {
      cancelled = true;
      whisperRef.current?.release();
      whisperRef.current = null;
    };
  }, []);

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
    setTranscript(null);
    setTranscribeMs(null);
  };

  const transcribeFile = async (filePath: string) => {
    const ctx = whisperRef.current;
    if (!ctx) return;

    setIsTranscribing(true);
    const t0 = Date.now();
    try {
      // whisper.rn expects a file:// URI
      const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
      const { promise } = ctx.transcribe(uri, { language: 'en' });
      const { result } = await promise;
      setTranscript(result.trim() || '(no speech detected)');
      setTranscribeMs(Date.now() - t0);
    } catch (e) {
      console.warn('Transcription failed:', e);
      setTranscript(`Transcription error: ${errorText(e)}`);
    } finally {
      setIsTranscribing(false);
    }
  };

  const stopRecording = async () => {
    const filePath = await AudioRecord.stop();
    setIsRecording(false);
    await transcribeFile(filePath);
  };

  const canRecord = micStatus === 'granted' && modelStatus === 'ready' && !isTranscribing;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Speak Screen</Text>

      <Text style={styles.status}>
        Mic permission: <Text style={styles.bold}>{micStatus}</Text>
      </Text>
      <Text style={styles.status}>
        Speech model: <Text style={styles.bold}>{modelStatus}</Text>
        {modelLoadMs !== null ? `  (loaded in ${modelLoadMs} ms)` : ''}
      </Text>
      {modelError && <Text style={styles.error}>{modelError}</Text>}

      <Pressable style={styles.button} onPress={requestMicPermission}>
        <Text style={styles.buttonText}>Request Mic Permission</Text>
      </Pressable>

      <Pressable
        style={[styles.button, isRecording ? styles.recording : null, !canRecord && !isRecording ? styles.disabled : null]}
        onPress={isRecording ? stopRecording : startRecording}
        disabled={!canRecord && !isRecording}
      >
        <Text style={styles.buttonText}>{isRecording ? 'Stop Recording' : 'Start Recording'}</Text>
      </Pressable>

      {isTranscribing && <Text style={styles.status}>Transcribing...</Text>}

      {transcript !== null && (
        <View style={styles.transcriptBox}>
          <Text style={styles.transcriptLabel}>You said:</Text>
          <Text style={styles.transcriptText}>{transcript}</Text>
          {transcribeMs !== null && (
            <Text style={styles.timing}>Transcribed in {transcribeMs} ms (debug build)</Text>
          )}
        </View>
      )}

      <Pressable style={[styles.button, styles.backButton]} onPress={() => navigation.goBack()}>
        <Text style={styles.buttonText}>Back</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 20, marginBottom: 16 },
  status: { fontSize: 16, marginBottom: 12, textAlign: 'center' },
  bold: { fontWeight: 'bold' },
  error: { fontSize: 12, color: '#8B2635', marginBottom: 12, textAlign: 'center' },
  button: { backgroundColor: '#1F3864', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 8, marginBottom: 16 },
  recording: { backgroundColor: '#8B2635' },
  disabled: { backgroundColor: '#9AA5B8' },
  backButton: { backgroundColor: '#555' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  transcriptBox: { width: '100%', backgroundColor: '#F1F3F7', borderRadius: 8, padding: 16, marginBottom: 16 },
  transcriptLabel: { fontSize: 14, color: '#555', marginBottom: 6 },
  transcriptText: { fontSize: 20, fontWeight: '600' },
  timing: { fontSize: 12, color: '#555', marginTop: 8 },
});