// src/actions/links.ts
// Module 4 "direct doors" (Design_Rules §13): the links Android uses to open another app
// with everything already filled in. The user still presses Send / Start (one more check).
//   WhatsApp → whatsapp://send?phone=…&text=…   (WhatsApp's own link for apps; opens the chat with the text typed)
//   SMS      → sms:…?body=…                     (the phone's Messages app, text typed)
//   Maps     → Google Maps URL, Directions       (developers.google.com/maps/documentation/urls)
// Pure text work (no phone), so it is unit-tested on the PC (__tests__/links.test.ts).

// Pakistan. A number saved as "0300 1234567" means "+92 300 1234567".
export const HOME_COUNTRY_CODE = '92';

// WhatsApp needs the full international number: digits only, no "+", no leading zero (WhatsApp FAQ).
//   "0300-1234567" → "923001234567"   "+92 300 1234567" → "923001234567"   "0092300…" → "92300…"
// Returns null for numbers WhatsApp can't use (too short, like 1122, or too long).
export function toInternational(number: string, countryCode = HOME_COUNTRY_CODE): string | null {
  const raw = number.trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2); // "00" = the international call prefix
  } else if (digits.startsWith('0')) {
    digits = countryCode + digits.slice(1); // "0" = a number inside the home country
  } else if (digits.length <= 10) {
    digits = countryCode + digits; // "300 1234567" saved without the 0
  }
  // International numbers have at most 15 digits (E.164); real ones have at least 8
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function whatsappLink(number: string, text: string): string | null {
  const phone = toInternational(number);
  if (!phone) return null;
  return `whatsapp://send?phone=${phone}&text=${encodeURIComponent(text)}`;
}

// The phone's own SMS app. Keeps the number as saved ("+92…" or "0300…"), the SIM knows the country.
export function smsLink(number: string, text: string): string | null {
  const clean = number.trim().replace(/[^\d+]/g, '');
  if (!clean.replace('+', '')) return null;
  return `sms:${clean}?body=${encodeURIComponent(text)}`;
}

// Google Maps directions from where the user is now. dir_action=navigate starts turn-by-turn
// directions (spoken by Maps), which suits users who cannot read the map.
export function mapsLink(destination: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination.trim())}&dir_action=navigate`;
}
