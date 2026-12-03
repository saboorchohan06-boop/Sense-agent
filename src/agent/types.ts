// src/agent/types.ts
// The shapes the agent and the Speak screen share (moved from the old v1Session.ts on 3 Dec 2026,
// when the rule-based sessions were deleted: Bible v1.3).
import type { PhoneContact } from '../contacts/matchName';

export type Phase =
  | 'listening' // the mic is open for a new command
  | 'time' // "It is 4:30 PM."
  | 'answer' // an answer about SenseAgent itself, or help
  | 'ask' // a detail is missing ("What should the message say?")
  | 'contactsNeeded'
  | 'choose' // "Which one?"
  | 'confirm' // read-back, waits for a clear yes
  | 'notFound'
  | 'notUnderstood'
  | 'done'
  | 'cancelled'
  | 'nothingHeard'
  | 'problem'
  | 'closed'; // the user left the Speak screen

export type Problem =
  | 'mic'
  | 'speech'
  | 'slow'
  | 'planner'
  | 'contacts'
  | 'dial'
  | 'alarm'
  | 'app'
  | 'whatsapp'
  | 'whatsappNumber'
  | 'sms'
  | 'maps'
  | 'reminderDay';

// What "Yes" on the read-back does (a direct door, Module 4)
export type DoorAction =
  | { type: 'dial'; name: string; number: string }
  | { type: 'alarm'; time: string }
  | { type: 'openApp'; app: string }
  | { type: 'message'; app: 'whatsapp' | 'sms'; name: string; number: string; text: string }
  | { type: 'maps'; destination: string }
  | { type: 'reminder'; time: string; title: string };

export type DoorResult = 'ok' | 'failed' | 'badNumber' | 'notInstalled';

export type ConfirmInfo = { question: string; detail: string; action: DoorAction };
export type DoneInfo = { title: string; text: string; sub: string };

export type ScreenButton = 'yes' | 'no' | 'option' | 'answer' | 'tryAgain' | 'speakAgain' | 'cancel' | 'home' | 'ok' | 'allowContacts' | 'notNow';

// Which question an open mic answers (null = a new command)
export type ReplyKind = 'confirm' | 'choose' | 'ask' | 'again';

export type AgentView = {
  phase: Phase;
  say: string; // what SenseAgent says out loud for this screen
  micOpen: boolean;
  listeningFor: ReplyKind | null;
  buttons: ScreenButton[];
  heard: string;
  question?: string;
  options?: PhoneContact[];
  confirm?: ConfirmInfo;
  done?: DoneInfo;
  problem?: Problem;
  timeSentence?: string;
};

export const PROBLEM_TEXT: Record<Problem, string> = {
  mic: 'The microphone did not work. Nothing was done.',
  speech: 'I could not turn your voice into words. Nothing was done.',
  slow: 'This took too long, so I stopped. Nothing was done.',
  planner: 'I am having trouble understanding right now. Nothing was done. Please try again, or use the buttons.',
  contacts: 'I could not read your contacts. Nothing was done.',
  dial: 'I could not open the phone app. Nothing was done.',
  alarm: 'I could not set the alarm. Nothing was changed.',
  app: 'I could not open that app on this phone. Nothing was done.',
  whatsapp: 'I could not open WhatsApp. It may not be on this phone. Nothing was sent. You can say: send an SMS.',
  whatsappNumber: 'This contact’s number cannot be used for WhatsApp. Nothing was sent.',
  sms: 'I could not open the Messages app. Nothing was sent.',
  maps: 'I could not open Google Maps. Nothing was done.',
  reminderDay: 'Your phone’s Clock app can only ring within the next 24 hours, so I could not set it for that day. Nothing was set.',
};
