// src/eval/asrTestset.ts
// The Module 1 speech test set.
// 1) OWN: 20 commands that we record ourselves in the Speech Test screen
//    (several speakers: S1 = you, S2…S5 = family members).
// 2) PUBLIC: clips from public datasets (Common Voice, Svarah), copied to the phone
//    with adb together with a small manifest.json (see Building Lesson B5).
// Every speech model is tested on exactly the same recordings.
import { DocumentDirectoryPath, exists, mkdir, readDir, readFile } from '@dr.pogodin/react-native-fs';

export type AsrItem = {
  key: string; // unique: "S1_R04" or "P07"
  id: string; // sentence id: "R04" or "P07"
  text: string; // what was really said (the correct text)
  group: 'own' | 'public';
  speaker: string; // "S1"… for own, dataset name for public
  path: string; // where the .wav file is on the phone
  audioSec: number; // length of the recording in seconds
};

// Our recorder (and the PC script for public clips) writes 16 kHz, mono, 16-bit WAV:
// 16000 samples × 2 bytes = 32000 bytes per second, after a 44-byte header.
export const wavSeconds = (bytes: number) => Math.max(0, bytes - 44) / 32000;

// Real SenseAgent commands (in-domain, like the SLURP and Timers-and-Such test sets), with:
//  - Pakistani names and Urdu family words (Ammi, Abbu) that English models rarely heard
//  - numbers, times and days (alarms and reminders depend on them)
//  - sounds Pakistani English speakers say differently: v/w (WhatsApp, seven, evening),
//    th (three, thirty, Thursday, the), extra vowel before s + consonant (school)
export const OWN_COMMANDS: { id: string; text: string }[] = [
  { id: 'R01', text: 'What is the time?' },
  { id: 'R02', text: 'Call my son.' },
  { id: 'R03', text: 'Call Dr. Rana.' },
  { id: 'R04', text: 'Call Ammi.' },
  { id: 'R05', text: 'Call Abbu.' },
  { id: 'R06', text: 'Call Bilal Khan.' },
  { id: 'R07', text: 'Call my daughter Fatima.' },
  { id: 'R08', text: 'Send a WhatsApp message to Ali saying I will be ten minutes late.' },
  { id: 'R09', text: 'Tell Ahmed I am waiting outside the school.' }, // s-cluster (school), w, th
  { id: 'R10', text: 'Send an SMS to Ayesha saying dinner is ready.' },
  { id: 'R11', text: 'Set an alarm for seven a.m.' },
  { id: 'R12', text: 'Wake me up at six in the morning.' },
  { id: 'R13', text: 'Remind me to take my medicine at nine p.m.' },
  { id: 'R14', text: 'Remind me tomorrow at eight to call Dr. Saleem.' },
  { id: 'R15', text: 'Remind me to take my eye drops at seven thirty in the evening.' },
  { id: 'R16', text: 'Take me to the nearest hospital.' },
  { id: 'R17', text: 'Navigate to Faisal Mosque.' },
  { id: 'R18', text: 'Open WhatsApp.' },
  { id: 'R19', text: 'Remind me every Thursday at three thirty to pay the electricity bill.' }, // th sounds, day, time
  { id: 'R20', text: 'What is the weather today?' },
];

export const SPEAKERS = ['S1', 'S2', 'S3', 'S4', 'S5'];

export const ASR_DIR = `${DocumentDirectoryPath}/asr`;
export const OWN_DIR = `${ASR_DIR}/own`;
export const PUBLIC_DIR = `${ASR_DIR}/public`;

export const ownPath = (speaker: string, id: string) => `${OWN_DIR}/${speaker}_${id}.wav`;

// All own recordings that exist on the phone, for every speaker
export async function listOwnRecordings(): Promise<AsrItem[]> {
  if (!(await exists(OWN_DIR))) return [];
  const files = await readDir(OWN_DIR);
  const byId = new Map(OWN_COMMANDS.map((c) => [c.id, c.text]));
  const items: AsrItem[] = [];
  for (const f of files) {
    const m = /^(S\d)_(R\d\d)\.wav$/.exec(f.name);
    if (!m || !byId.has(m[2]) || f.size < 2000) continue; // skip empty/broken files
    items.push({
      key: `${m[1]}_${m[2]}`,
      id: m[2],
      text: byId.get(m[2]) as string,
      group: 'own',
      speaker: m[1],
      path: f.path,
      audioSec: wavSeconds(f.size),
    });
  }
  return items.sort((a, b) => a.key.localeCompare(b.key));
}

// Public clips: PUBLIC_DIR/manifest.json = [{ "id": "P01", "file": "P01.wav", "text": "...", "source": "svarah" }]
export async function listPublicClips(): Promise<{ items: AsrItem[]; problem: string | null }> {
  const manifest = `${PUBLIC_DIR}/manifest.json`;
  if (!(await exists(manifest))) return { items: [], problem: null };
  try {
    const list = JSON.parse(await readFile(manifest, 'utf8')) as { id: string; file: string; text: string; source?: string }[];
    const sizes = new Map((await readDir(PUBLIC_DIR)).map((f) => [f.name, f.size]));
    const items: AsrItem[] = [];
    for (const c of list) {
      const bytes = sizes.get(c.file);
      if (bytes === undefined || bytes < 2000) continue; // missing or empty file
      items.push({
        key: c.id,
        id: c.id,
        text: c.text,
        group: 'public',
        speaker: c.source ?? 'public',
        path: `${PUBLIC_DIR}/${c.file}`,
        audioSec: wavSeconds(bytes),
      });
    }
    return { items, problem: items.length < list.length ? `${list.length - items.length} file(s) in manifest.json are missing` : null };
  } catch {
    return { items: [], problem: 'manifest.json could not be read' };
  }
}

export async function ensureAsrFolders() {
  await mkdir(OWN_DIR);
  await mkdir(PUBLIC_DIR);
}
