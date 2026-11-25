// __tests__/links.test.ts
// Proof that Step 10c's "direct door" links are built right (WhatsApp, SMS, Google Maps).
// Run on the PC:  npx jest links
import { mapsLink, smsLink, toInternational, whatsappLink } from '../src/actions/links';

describe('phone numbers for WhatsApp (international, digits only)', () => {
  test('Pakistani numbers as people save them', () => {
    expect(toInternational('0300-1234567')).toBe('923001234567'); // leading 0 → 92
    expect(toInternational('+92 300 1234567')).toBe('923001234567'); // already international
    expect(toInternational('0092 300 1234567')).toBe('923001234567'); // 00 = international prefix
    expect(toInternational('300 1234567')).toBe('923001234567'); // saved without the 0
    expect(toInternational('(051) 1234567')).toBe('92511234567'); // landline
  });
  test('a foreign number with + stays as it is', () => {
    expect(toInternational('+44 20 7946 0000')).toBe('442079460000');
  });
  test('numbers WhatsApp cannot use → null (then the app says so, nothing is sent)', () => {
    expect(toInternational('1122')).toBe(null); // short emergency number
    expect(toInternational('')).toBe(null);
    expect(toInternational('+1234567890123456')).toBe(null); // 16 digits: too long
  });
});

describe('links', () => {
  test('WhatsApp: the chat opens with the message typed (spaces and Urdu letters encoded)', () => {
    expect(whatsappLink('0300 1234567', 'I will be late')).toBe('whatsapp://send?phone=923001234567&text=I%20will%20be%20late');
    expect(whatsappLink('0300 1234567', 'Ghar & dukaan?')).toBe('whatsapp://send?phone=923001234567&text=Ghar%20%26%20dukaan%3F');
    expect(whatsappLink('1122', 'hi')).toBe(null);
  });
  test('SMS: the number stays as saved, the text goes in body', () => {
    expect(smsLink('0300-1234567', 'Dinner is ready')).toBe('sms:03001234567?body=Dinner%20is%20ready');
    expect(smsLink('+92 300 1234567', 'ok')).toBe('sms:+923001234567?body=ok');
    expect(smsLink('', 'ok')).toBe(null);
  });
  test('Google Maps: directions from here, turn-by-turn', () => {
    expect(mapsLink('Faisal Mosque')).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=Faisal%20Mosque&dir_action=navigate',
    );
  });
});
