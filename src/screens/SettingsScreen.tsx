// src/screens/SettingsScreen.tsx
// Settings, first version: a Back button and a note. The real rows (text size,
// theme, speech speed) come later, each one working (Design_Rules.md, screen 8).
import React from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { themes, defaultTheme, size, font } from '../theme/theme';
import PillButton from '../components/PillButton';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

const c = themes[defaultTheme];

export default function SettingsScreen({ navigation }: Props) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.back}>
          <PillButton
            label="Back"
            variant="outline"
            height="small"
            onPress={() => navigation.goBack()}
          />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          Settings
        </Text>
        <Text style={styles.body}>
          Text size, light or dark theme, and speech speed will be here soon.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background },
  page: { flexGrow: 1, padding: size.screenPadding, paddingTop: 32, gap: 28 },
  back: { width: 160 },
  title: { fontFamily: font.bold, fontSize: font.title, color: c.text },
  body: { fontFamily: font.regular, fontSize: font.body, color: c.textSecondary },
});