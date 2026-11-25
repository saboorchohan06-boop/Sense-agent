// src/actions/doors.ts
// Step 10c: open WhatsApp, Messages or Google Maps with everything filled in (Design_Rules §13,
// "direct doors first"). Like the dialer (dial.ts): React Native's Linking hands the link to
// Android (VIEW action), so no new permission and no rebuild are needed.
// SenseAgent never presses Send by itself here: the user presses it (pressing it for the user,
// after a spoken "yes", is Module 4's Accessibility Service, after the Initial Defense).
import { Linking } from 'react-native';
import { mapsLink, smsLink, whatsappLink } from './links';

export type WhatsAppResult = 'opened' | 'badNumber' | 'notInstalled';

export async function openWhatsAppChat(number: string, text: string): Promise<WhatsAppResult> {
  const link = whatsappLink(number, text);
  if (!link) return 'badNumber';
  try {
    await Linking.openURL(link); // fails if WhatsApp is not on the phone (no app answers the link)
    return 'opened';
  } catch {
    return 'notInstalled';
  }
}

export async function openSmsDraft(number: string, text: string): Promise<boolean> {
  const link = smsLink(number, text);
  if (!link) return false;
  try {
    await Linking.openURL(link);
    return true;
  } catch {
    return false;
  }
}

export async function openDirections(destination: string): Promise<boolean> {
  try {
    await Linking.openURL(mapsLink(destination)); // Maps app if installed, otherwise the browser (Google's docs)
    return true;
  } catch {
    return false;
  }
}
