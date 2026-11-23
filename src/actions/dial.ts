// src/actions/dial.ts
// Module 4, first "direct door" (Design_Rules §13): open the phone app with the number filled in.
// The user presses the green call button. Android needs NO extra permission for this,
// because SenseAgent does not start the call by itself (that would need CALL_PHONE).
// How: a "tel:" link. React Native opens it with Android's VIEW action, which the phone app answers.
import { Linking } from 'react-native';

export async function openDialer(number: string): Promise<void> {
  const clean = number.replace(/[^\d+]/g, '');
  if (!clean) throw new Error('This contact has no phone number');
  await Linking.openURL(`tel:${clean}`);
}
