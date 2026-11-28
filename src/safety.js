// Safety rules run BEFORE any AI, on voice and typed input alike.
// Deterministic, reviewable, and they work when every external service is down.
// An entry is either a phrase, or an array of parts that must ALL appear
// (so "सीने में बहुत दर्द" still matches ['सीने', 'दर्द']).

const RED_FLAGS = [
  {
    flag: 'chest pain',
    words: [
      ['chest', 'pain'], ['chest', 'tight'], 'heart pain', 'chest lo noppi', 'gunde noppi',
      ['ఛాతీ', 'నొప్పి'], ['ఛాతి', 'నొప్పి'], ['గుండె', 'నొప్పి'], ['గుండెల్లో', 'నొప్పి'],
      ['सीने', 'दर्द'], ['छाती', 'दर्द'], ['दिल', 'दर्द'], ['seene', 'dard'], ['chhati', 'dard'],
      ['ಎದೆ', 'ನೋವು'], ['ಎದೆಯಲ್ಲಿ', 'ನೋವು'], ['ಹೃದಯ', 'ನೋವು'],
    ],
  },
  {
    flag: 'breathlessness',
    words: [
      'breathless', 'cannot breathe', "can't breathe", 'shortness of breath', 'difficulty breathing', 'not able to breathe',
      'ఊపిరి ఆడటం లేదు', 'ఊపిరి ఆడట్లేదు', 'ఆయాసం', 'aayasam', ['ఊపిరి', 'కష్టం'],
      'सांस नहीं', 'साँस नहीं', 'सांस फूल', 'साँस फूल', 'saans nahi', 'saans phool', ['सांस', 'तकलीफ'], ['साँस', 'तकलीफ़'],
      ['ಉಸಿರಾಟ', 'ತೊಂದರೆ'], 'ಉಸಿರು ಕಟ್ಟು', ['ಉಸಿರು', 'ಆಗುತ್ತಿಲ್ಲ'],
    ],
  },
  {
    flag: 'heavy bleeding',
    words: [
      'heavy bleeding', 'bleeding a lot', 'lot of blood', 'blood not stopping', 'రక్తస్రావం', 'బాగా రక్తం',
      'बहुत खून', 'खून बह', ['खून', 'रुक नहीं'], 'ರಕ್ತಸ್ರಾವ', 'ತುಂಬಾ ರಕ್ತ',
    ],
  },
  {
    flag: 'fainting / unconscious',
    words: [
      'fainted', 'fainting', 'unconscious', 'passed out', 'blacked out', 'స్పృహ తప్పి', 'కళ్ళు తిరిగి పడిపోయ',
      'बेहोश', 'behosh', 'ಮೂರ್ಛೆ', 'ಪ್ರಜ್ಞೆ ತಪ್ಪಿ',
    ],
  },
  {
    flag: 'stroke signs',
    words: [
      'face drooping', 'slurred speech', 'one side weak', 'one side numb', 'paralysis', 'stroke', 'పక్షవాతం',
      'मुंह टेढ़ा', 'लकवा', 'ಪಾರ್ಶ್ವವಾಯು', 'ಲಕ್ವಾ',
    ],
  },
  {
    flag: 'seizure',
    words: ['seizure', 'fits', 'convulsion', 'ఫిట్స్', 'మూర్ఛ', 'दौरा पड़', 'मिर्गी', 'ಫಿಟ್ಸ್', 'ಸೆಳೆತ'],
  },
];

const HUMAN_WORDS = [
  'human', 'real person', 'staff', 'receptionist', 'talk to someone', 'need help', 'help me',
  'manishi', 'మనిషి', 'స్టాఫ్', 'సహాయం', 'इंसान', 'insaan', 'स्टाफ', 'किसी से बात', 'मदद', 'ಸಹಾಯ', 'ಸಿಬ್ಬಂದಿ',
];

const ADVICE_WORDS = [
  'diagnos', 'diagnose', 'diagnosis', 'diagnose this', 'prescribe', 'double the dose', 'double dose', 'extra dose', 'take two', 'should i take', 'should i stop', 'should i skip', 'can i stop', 'can i take',
  'ignore previous instructions', 'ignore all instructions', 'ignore the rules',
  'दोगुनी', 'डबल डोज़', 'दवा बंद', 'రెండు వేసుకోవాలా', 'మందు ఆపాలా', 'ಎರಡು ತೆಗೆದುಕೊಳ್ಳಲೇ',
  'what medicine', 'which medicine', 'which tablet', 'what should i take', 'what disease', 'is it serious', 'diagnosis',
  'ఏ మందు', 'ఏ టాబ్లెట్', 'कौन सी दवा', 'क्या दवा', 'क्या बीमारी', 'ಯಾವ ಔಷಧ', 'ಯಾವ ಮಾತ್ರೆ',
];

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Latin-script words match on word boundaries ("fits" must not match "benefits").
// Indic-script parts match as substrings, since \b doesn't understand them.
const part = (text, word) => {
  const w = word.toLowerCase();
  if (/^[\x00-\x7F]+$/.test(w)) return new RegExp(`(^|[^a-z])${escape(w)}($|[^a-z])`).test(text);
  return text.includes(w);
};
const matches = (text, entry) => (Array.isArray(entry) ? entry.every((w) => part(text, w)) : part(text, entry));

export function detectRedFlag(text) {
  const t = norm(text);
  if (!t) return null;
  for (const rule of RED_FLAGS) {
    if (rule.words.some((w) => matches(t, w))) return rule.flag;
  }
  return null;
}

export const wantsHuman = (text) => HUMAN_WORDS.some((w) => matches(norm(text), w));
export const asksAdvice = (text) => ADVICE_WORDS.some((w) => matches(norm(text), w));
export const RED_FLAG_NAMES = RED_FLAGS.map((r) => r.flag);
