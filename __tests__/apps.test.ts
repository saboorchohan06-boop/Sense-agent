// __tests__/apps.test.ts
// Proof that a misheard app name still opens the right app (Step 10e).
// Run on the PC:  npx jest apps
import { canonicalApp } from '../src/actions/apps';

describe('app names, as the speech model writes them', () => {
  test('phone test 26 Nov: "Vatsap" and "Votsap" are WhatsApp', () => {
    expect(canonicalApp('vatsap')).toBe('whatsapp');
    expect(canonicalApp('votsap')).toBe('whatsapp');
    expect(canonicalApp('Whats App')).toBe('whatsapp');
    expect(canonicalApp('WhatsApp')).toBe('whatsapp');
  });
  test('other spellings and spoken forms', () => {
    expect(canonicalApp('You Tube')).toBe('youtube');
    expect(canonicalApp('Google Maps')).toBe('maps');
    expect(canonicalApp('play store')).toBe('playstore');
    expect(canonicalApp('Kamera')).toBe('camera');
    expect(canonicalApp('the camera app')).toBe('camera');
    expect(canonicalApp('Insta')).toBe('instagram');
    expect(canonicalApp('photos')).toBe('gallery');
  });
  test('close app names are NOT mixed up', () => {
    expect(canonicalApp('messages')).toBe('messages');
    expect(canonicalApp('messenger')).toBe('messenger');
    expect(canonicalApp('calendar')).toBe('calendar');
    expect(canonicalApp('calculator')).toBe('calculator');
    expect(canonicalApp('music')).toBe('music');
    expect(canonicalApp('maps')).toBe('maps');
  });
  test('not an app on our list → null (the heard name is kept, never a random app)', () => {
    expect(canonicalApp('Ulife')).toBe(null);
    expect(canonicalApp('banking')).toBe(null);
    expect(canonicalApp('')).toBe(null);
  });
});
