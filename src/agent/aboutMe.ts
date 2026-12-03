// src/agent/aboutMe.ts
// S9 Part 1.5: SenseAgent's "About me" dictionary. Fixed, reviewed answers to questions about
// SenseAgent itself. Google's conversation design says a clear "system persona" keeps the experience
// consistent and builds trust; Siri, Google and Alexa answer "Who are you?" with fixed answers too.
// These answers are NEVER written by the language model, so they can't be made up.
// Persona (4 words): friendly, patient, honest, simple.
// Approved by Abdul (27 Nov 2026): makers = both students + Bahria University + the supervisor.
// Pure text work: unit-tested on the PC (__tests__/aboutMe.test.ts).
import { CAN_DO_SENTENCE } from './sayings';

export type AboutTopic =
  | 'who'
  | 'makers'
  | 'purpose'
  | 'canDo'
  | 'cannotDo'
  | 'why'
  | 'privacy'
  | 'internet'
  | 'human'
  | 'otherAssistant'
  | 'language'
  | 'age'
  | 'safety'
  | 'help';

export const ABOUT: Record<AboutTopic, string> = {
  who: 'I am SenseAgent, a voice helper on your phone. You talk, and I do things on your phone for you.',
  makers:
    'I was made by Abdul Saboor and Muhammad Umar, computer science students at Bahria University Islamabad, as their final year project. Their supervisor is Aliya Amir.',
  purpose:
    'I was made for older people and for people who cannot see the screen well, so they can use their phone just by talking, without reading or typing.',
  canDo: `${CAN_DO_SENTENCE} For example, say: call Abbu, or set an alarm for 7 AM.`,
  cannotDo:
    'I can’t search the internet, so I can’t tell the weather or the news, play music, or pay for things. I also understand only English for now. Urdu names like Ammi and Abbu are fine.',
  why:
    'I work fully on this phone, without the internet. That keeps your voice, your contacts and your messages private, and it means I work even with no signal. The other side is that I can’t look things up online.',
  privacy:
    'Everything stays on this phone. I don’t send your voice, your contacts or your messages to the internet, and I don’t keep recordings.',
  internet: 'No, I don’t need the internet. I work fully on this phone.',
  human: 'I’m not a person. I’m a computer helper, an AI, that runs on your phone.',
  otherAssistant: 'No, I’m SenseAgent. I’m a different helper that works fully on your phone, without the internet.',
  language: 'I understand English for now. You can use Urdu names like Ammi, Abbu or Baji. Urdu sentences will come later.',
  age: 'I was made in 2026.',
  safety:
    'I always tell you what I am going to do, and I only do it when you clearly say yes. You can say stop, cancel or no at any time.',
  help:
    'Just tell me what you want in a short sentence. For example: call Ammi, send a message to Bilal, remind me to take my medicine at 9 PM, or what time is it. I always ask before I do anything, and you can change or stop it at any time.',
};

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Words around the question that change nothing ("Hey SenseAgent, can you please tell me who made you?")
const LEAD =
  /^(?:(?:hey|hi|hello|ok|okay|so|and|excuse me|sorry)\s+)*(?:(?:sense ?agent|sensagent|sense)\s+)?(?:(?:please|can you|could you|will you|would you|tell me|please tell me|i want to know|i would like to know|do you know|may i know|let me know)\s+)*/;
const TAIL = /\s+(?:please|sense ?agent|now|again)$/;

// Each topic: whole-sentence patterns only, so commands ("help me call Ali") never match.
const PATTERNS: [AboutTopic, RegExp][] = [
  ['makers', /^(?:who (?:made|created|built|developed|designed|programmed|invented|makes) you|who (?:is|are) your (?:maker|makers|creator|creators|developer|developers|owner|boss)|who owns you|where (?:are|do) you (?:from|come from)|which (?:company|university) made you)$/],
  ['who', /^(?:who are you|what are you|what is your name|whats your name|your name|introduce yourself|tell me about yourself|what is sense ?agent|whats sense ?agent|who is sense ?agent)$/],
  ['purpose', /^(?:what is your (?:purpose|job|goal|aim|use)|why (?:were you made|did they make you|do you exist)|what are you for|what is the purpose of (?:this app|sense ?agent|you))$/],
  ['why', /^(?:why (?:cant|can not|cannot|dont|do not|wont|will not) you .+|why (?:no|not the) (?:internet|weather|music|news))$/],
  ['cannotDo', /^(?:what (?:cant|can not|cannot) you do|what are you not able to do|what (?:are|is) your (?:limit|limits|limitation|limitations)|what dont you do)$/],
  ['canDo', /^(?:what (?:can|do|else can) you do|what (?:things|all) can you do|how can you help(?: me)?|what are your (?:features|skills|powers)|what can i (?:say|ask)|what should i say|what do you know)$/],
  ['help', /^(?:help|help me|i need help|how do i use you|how to use you|how does this work|how do you work|what do i do now|what do i do|how do i start)$/],
  ['privacy', /^(?:is my (?:data|information|info|voice|privacy|phone) (?:safe|private|secure)|are you (?:safe|private|secure|spying(?: on me)?|recording(?: me)?|listening to me)|do you (?:record|save|keep|store|send|share) (?:my )?(?:voice|data|messages|contacts|anything|me)|what about (?:my )?privacy|privacy)$/],
  ['internet', /^(?:do you (?:need|use|work without) (?:the )?internet|are you online|are you offline|do you work offline|do you need (?:wifi|data|signal)|can you work without (?:the )?internet)$/],
  ['human', /^(?:are you (?:a )?(?:human|person|robot|real|real person|machine|computer|ai|bot|man|woman|girl|boy))$/],
  ['otherAssistant', /^(?:are you (?:siri|google|alexa|gemini|chatgpt|chat gpt|google assistant|cortana|bixby))$/],
  ['language', /^(?:do you (?:speak|understand|know) (?:urdu|punjabi|english|pashto|sindhi)|can you (?:speak|understand) (?:urdu|punjabi)|which languages? do you (?:speak|understand)|what languages? do you (?:speak|understand))$/],
  ['age', /^(?:how old are you|when were you (?:made|born|created)|what is your age)$/],
  ['safety', /^(?:will you (?:call|message|send) (?:anyone|someone|somebody)(?: by mistake)?|can you make (?:a )?mistakes?|are you (?:safe to use|dangerous))$/],
];

// The question about SenseAgent, or null (then the text is planned as a normal command)
export function aboutTopic(text: string): AboutTopic | null {
  const t = plain(text).replace(LEAD, '').replace(TAIL, '').trim();
  if (!t || t.split(' ').length > 12) return null;
  for (const [topic, re] of PATTERNS) if (re.test(t)) return topic;
  return null;
}

export function aboutAnswer(text: string): { topic: AboutTopic; say: string } | null {
  const topic = aboutTopic(text);
  return topic ? { topic, say: ABOUT[topic] } : null;
}
