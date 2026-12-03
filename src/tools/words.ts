// src/tools/words.ts
// How SenseAgent SAYS things (output only): times, names and app names in the read-back.
// Moved from the old planFlow.ts (3 Dec 2026). Nothing here reads what the user said.

// "19:30" → "7:30 PM": spoken times must be easy to check
export function speakTime(hhmm: string): string {
  const [hs, ms] = hhmm.split(':');
  const h = Number(hs);
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${ms} ${suffix}`;
}

export function clock(now: Date): string {
  return speakTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
}

// "today" / "tomorrow" / "on Saturday" for a day offset
export function dayWords(day: number, now: Date): string {
  if (day === 0) return 'today';
  if (day === 1) return 'tomorrow';
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day);
  return `on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]}`;
}

const APP_NAMES: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', youtube: 'YouTube' };
export const appName = (a: string) => APP_NAMES[a] ?? a.charAt(0).toUpperCase() + a.slice(1);
// "umer" → "Umer": names the model wrote in small letters look careless on the screen
export const nameCase = (n: string) => (n === n.toLowerCase() ? n.replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) : n);
// "Mama. Ji" → "Mama Ji" (a dot made the voice pause in the middle of a name)
export const spokenName = (n: string) => n.replace(/[._\-,;:]+/g, ' ').replace(/\s+/g, ' ').trim() || n;
export const capitalFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
