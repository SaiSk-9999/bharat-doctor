// Understanding what the patient said at each step.
// 1) An LLM (any OpenAI-compatible API) when a key is set.
// 2) A rules-based fallback when there is no key or the LLM fails/times out (6 s),
//    so registration never dies because one provider is down.
import { config, keys } from './config.js';
import { LANG_EN } from './lang.js';
import { allow } from './usage.js';

const STEP_HELP = {
  consent: 'Did the person agree to continue? intent "yes" or "no".',
  phone: 'value = the 10-digit Indian mobile number as digits only (numbers may be spoken as words in any language, "double nine" = 99). null if not 10 digits.',
  name: "value = the patient's name in Latin script (transliterate if needed); age = integer or null.",
  complaint: 'value = the chief complaint in short plain English in the patient\'s own terms (e.g. "fever with body aches"). If they also said how long, put it in updates.duration. If they also named medicines, put them in updates.medicines. Also set updates.complaint_native = the complaint restated briefly in the SAME language and script the person used (no new facts), and updates.duration_native likewise if a duration was said.',
  duration: 'value = how long, in short English, e.g. "3 days", "since last week". Also set updates.duration_native = the same duration in the language and script the person used.',
  medicines: 'value = comma-separated medicines in standard Latin-script brand spelling with the strength as digits, even if the transcript wrote them in Telugu/Hindi/Kannada script or spelled numbers in words (e.g. "डोलो छह सौ पचास" -> "Dolo 650", "టెల్మా నలభై" -> "Telma 40"), or "none". If a medicine name is unclear and could be 2-3 plausible Indian brands, put them in options (max 3) and set value null.',
  allergies: 'value = comma-separated allergies in English, or "none".',
  doctor: 'value = the id of the doctor the person chose from offered_doctors, or "any" if they said anyone/any doctor/whoever is free, or null if unclear.',
  person: 'value = the id of the person from offered_people they mean, or "new" if it is someone not listed, or null.',
  readback: 'Did the person confirm the details are correct? intent "yes" or "no". If "no" and they already said the correction, put it in updates.',
  correct: 'The person is correcting details. Put corrected fields in updates (any of: name, age, complaint, duration, medicines, allergies).',
  choice: 'The person is choosing between the offered options. value = the chosen option exactly as listed, or null.',
};

const SYSTEM = `You are the language-understanding module of a voice assistant at a small clinic in India.
Patients speak Telugu, Hindi, Kannada or English, often mixed in one sentence, and the speech-to-text may contain errors.
You NEVER give medical advice or a diagnosis. You only extract what the person said.
Return ONLY a JSON object with these keys:
- intent: "answer" | "yes" | "no" | "human" | "advice" | "red_flag" | "unclear"
  * "human": asks for a person/staff/help.
  * "advice": asks what medicine to take, what disease they have, or any treatment advice.
  * "red_flag": mentions chest pain, breathlessness, heavy bleeding, fainting/unconsciousness,
    stroke signs (face drooping, slurred speech, one-sided weakness), seizure, or thoughts of self-harm.
  * "unclear": empty, off-topic, or unintelligible.
- value: string or null
- age: integer or null
- options: array of strings (only for unclear medicine names), else []
- updates: object with any extra fields volunteered (name, age, complaint, duration, medicines, allergies), else {}
- red_flag: short English label if intent is "red_flag", else null`;

export async function llmJSON(system, user, timeoutMs = 6000) {
  if (!allow('llm')) throw new Error('LLM daily demo cap reached'); // callers fall back to rules
  const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.llmKey}` },
    body: JSON.stringify({
      model: config.llmModel,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '{}';
  return JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''));
}

const clean = (r) => ({
  intent: ['answer', 'yes', 'no', 'human', 'advice', 'red_flag', 'unclear'].includes(r.intent) ? r.intent : 'unclear',
  value: r.value == null ? null : String(r.value).trim() || null,
  age: Number.isInteger(r.age) ? r.age : null,
  options: Array.isArray(r.options) ? r.options.filter((o) => typeof o === 'string').slice(0, 3) : [],
  updates: r.updates && typeof r.updates === 'object' ? r.updates : {},
  redFlag: typeof r.red_flag === 'string' ? r.red_flag : null,
});

export async function understand(step, utterance, ctx = {}) {
  // Phone numbers: digits are deterministic; only ask the LLM if rules can't find 10 digits.
  if (step === 'phone') {
    const d = digitsFrom(utterance);
    if (d) return { ...BASE, value: d, via: 'rules' };
  }
  if ((step === 'consent' || step === 'readback') && words(utterance || '').length <= 4) {
    const quick = confirmIntent(utterance || '');
    if (quick !== 'unclear' || has(utterance || '', UNSURE)) return { ...BASE, intent: quick, via: 'rules' };
  }
  if (keys.llm) {
    try {
      const user = JSON.stringify({
        step,
        instructions: STEP_HELP[step],
        language: LANG_EN[ctx.lang] || 'unknown',
        offered_doctors: step === 'doctor' ? ctx.doctors : undefined,
        offered_people: step === 'person' ? ctx.people : undefined,
        offered_options: step === 'choice' ? ctx.options : undefined,
        utterance,
      });
      const out = { ...clean(await llmJSON(SYSTEM, user)), via: 'llm' };
      if (step === 'phone') out.value = digitsFrom(out.value || '') || null;
      return out;
    } catch (err) {
      console.warn(`[understand] LLM failed, using rules: ${err.message}`);
    }
  }
  return { ...rules(step, utterance, ctx), via: 'rules' };
}

// ---------- Rules-based fallback ----------
const BASE = { intent: 'answer', value: null, age: null, options: [], updates: {}, redFlag: null };
const YES = ['yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'sure', 'correct', 'right', 'exactly', 'confirm', 'confirmed', 'haa', 'haan', 'ha', 'ji', 'theek', 'thik', 'sahi', 'bilkul', 'start',
  'avunu', 'sare', 'saree', 'correcte', 'అవును', 'సరే', 'ఓకే', 'హా', 'కరెక్ట్', 'కరెక్టే', 'కరెక్ట్‌', 'సరైనదే', 'సరైనది', 'हाँ', 'हां', 'हा', 'जी', 'ठीक', 'सही', 'बिल्कुल', 'ಹೌದು', 'ಸರಿ', 'ಓಕೆ', 'ಕರೆಕ್ಟ್', 'houdu', 'sari'];
const NO = ['no', 'nope', 'wrong', 'not', 'nahi', 'nahin', 'kaadu', 'ledu', 'vaddu', 'కాదు', 'లేదు', 'వద్దు', 'नहीं', 'ना', 'गलत', 'ಇಲ್ಲ', 'ಬೇಡ', 'ತಪ್ಪು'];
// Uncertainty is never a yes or a no: the question is asked again.
const UNSURE = ['not sure', 'dont know', "don't know", 'do not know', 'maybe', 'i think', 'pata nahi', 'पता नहीं', 'मालूम नहीं', 'शायद', 'తెలియదు', 'ఏమో', 'ಗೊತ್ತಿಲ್ಲ', 'ಗೊತ್ತಿಲ್ಲಾ'];
// A reply that is only "yes"/"no" (any language) is never a complaint or a duration: ask again.
export const isBareYesNo = (t) => { const w = words(String(t || '')); return w.length > 0 && w.length <= 3 && w.every((x) => YES.includes(x) || NO.includes(x)); };
export const confirmIntent = (t) => (has(t, UNSURE) ? 'unclear' : has(t, NO) ? 'no' : has(t, YES) ? 'yes' : 'unclear');
const NONE = ['none', 'nothing', 'no', 'emi levu', 'emi ledu', 'ఏమీ లేవు', 'ఏమీ లేదు', 'లేవు', 'कोई नहीं', 'कुछ नहीं', 'नहीं', 'ಯಾವುದೂ ಇಲ್ಲ', 'ಇಲ್ಲ'];
const ANY = ['any', 'anyone', 'anybody', 'whoever', 'koi bhi', 'कोई भी', 'ఎవరైనా', 'ಯಾರಾದರೂ'];

const words = (t) => t.toLowerCase().split(/[\s,.!?।]+/).filter(Boolean);
const has = (t, list) => {
  const w = words(t);
  return list.some((x) => (x.includes(' ') ? t.toLowerCase().includes(x) : w.includes(x.toLowerCase())));
};

const DIGIT_WORDS = {
  zero: 0, oh: 0, o: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  'शून्य': 0, 'जीरो': 0, 'ज़ीरो': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9,
  'సున్నా': 0, 'ఒకటి': 1, 'రెండు': 2, 'మూడు': 3, 'నాలుగు': 4, 'ఐదు': 5, 'ఆరు': 6, 'ఏడు': 7, 'ఎనిమిది': 8, 'తొమ్మిది': 9,
  'ಸೊನ್ನೆ': 0, 'ಒಂದು': 1, 'ಎರಡು': 2, 'ಮೂರು': 3, 'ನಾಲ್ಕು': 4, 'ಐದು': 5, 'ಆರು': 6, 'ಏಳು': 7, 'ಎಂಟು': 8, 'ಒಂಬತ್ತು': 9,
};
const REPEAT = { double: 2, triple: 3, 'डबल': 2, 'ట్రిపుల్': 3, 'డబుల్': 2, 'ಡಬಲ್': 2 };

// A token is an explicit identifier. Normalize spelled-out digits and leave
// ambiguous alternatives to the caller for clarification.
export function spokenTokenNumber(text) {
  const match=/(?:\btoken\b|టోకెన్|टोकन|ಟೋಕನ್)\s*(?:#|number\b|no\b\.?)?\s*(.*)$/iu.exec(text);
  if (!match) return undefined;
  const value=match[1].toLowerCase().trim();
  const validTail=tail=>{
    const words=tail.trim().replace(/^[.!?,।]+\s*/u,'');
    return !words||/^(?:please|today|for|with|has|is|at)\b/iu.test(words);
  };
  const numeric=/^\d{1,4}/u.exec(value);
  if (numeric) return validTail(value.slice(numeric[0].length))?Number(numeric[0]):null;
  const pieces=value.split(/\s+/u);
  let digits='';
  for (const piece of pieces) {
    const word=piece.replace(/[,!.?।]$/u,'');
    if (!Object.hasOwn(DIGIT_WORDS,word)) break;
    digits+=DIGIT_WORDS[word];
    if (piece!==word) break;
  }
  if (!digits||digits.length>4) return null;
  const tail=pieces.slice(digits.length).join(' ');
  return validTail(tail)?Number(digits):null;
}

// Spoken number -> 10 digits (Indian mobile), or null.
export function digitsFrom(text) {
  let out = '';
  let repeat = 1;
  for (const tok of String(text || '').toLowerCase().split(/[\s,.\-]+/).filter(Boolean)) {
    if (REPEAT[tok]) { repeat = REPEAT[tok]; continue; }
    if (/^\d+$/.test(tok)) { out += tok.length === 1 ? tok.repeat(repeat) : tok; repeat = 1; continue; }
    if (DIGIT_WORDS[tok] != null) { out += String(DIGIT_WORDS[tok]).repeat(repeat); repeat = 1; }
  }
  if (out.length > 10 && out.startsWith('91')) out = out.slice(out.length - 10);
  if (out.length > 10 && out.startsWith('0')) out = out.slice(1);
  return /^[6-9]\d{9}$/.test(out) ? out : null;
}

// "BP 150 by 90, sugar 210, weight 68" -> numbers. Works for typed or spoken text.
export function parseVitals(text) {
  const t = String(text || '').toLowerCase();
  const out = {};
  const bp = t.match(/(\d{2,3})\s*(?:\/|by|over|బై|बाई|ಬೈ|ಓವರ್)\s*(\d{2,3})/);
  if (bp) { out.bp_sys = Number(bp[1]); out.bp_dia = Number(bp[2]); }
  const sugar = t.match(/(?:sugar|glucose|rbs|fbs|शुगर|షుగర్|ಶುಗರ್)\D{0,12}(\d{2,3})/);
  if (sugar) out.sugar = Number(sugar[1]);
  const weight = t.match(/(?:weight|wt|वजन|वज़न|బరువు|ತೂಕ)\D{0,12}(\d{2,3}(?:\.\d)?)/) || t.match(/(\d{2,3}(?:\.\d)?)\s*(?:kg|kgs|kilo)/);
  if (weight) out.weight = Number(weight[1]);
  const measurements = {
    pulse: /(?:\bpulse\b|heart rate|నాడి|नाड़ी|ನಾಡಿ)\s*(?:is|:)?\s*(\d{1,3})(?!\d)/u,
    spo2: /(?:oxygen saturation|spo\s*2|ఆక్సిజన్|ऑक्सीजन|ಆಮ್ಲಜನಕ)\s*(?:is|:)?\s*(\d{1,3}(?:\.\d+)?)(?!\d)/u,
    respiratory_rate: /(?:respiratory rate|respiration rate|breathing rate|శ్వాస రేటు|श्वसन दर|ಉಸಿರಾಟದ ದರ)\s*(?:is|:)?\s*(\d{1,3})(?!\d)/u,
    height_cm: /(?:\bheight\b|ఎత్తు|ऊंचाई|ಎತ್ತರ)\s*(?:is|:)?\s*(\d{2,3}(?:\.\d+)?)\s*(?:cm\b|centimet(?:re|er)s?\b|సెంటీమీట|सेंटीमीटर|ಸೆಂಟಿಮೀಟ)/u,
  };
  for (const [key,pattern] of Object.entries(measurements)) {
    const match=t.match(pattern);
    if (match) out[key]=Number(match[1]);
  }
  const temperature=t.match(/(?:temperature|temp\b|ఉష్ణోగ్రత|तापमान|ತಾಪಮಾನ)\s*(?:is|:)?\s*(\d{2,3}(?:\.\d+)?)\s*(?:degrees?\s*|°\s*)?(fahrenheit|celsius|f|c)\b/u);
  if (temperature) {
    const reading=Number(temperature[1]);
    out.temperature_c=temperature[2].startsWith('f')?Math.round((reading-32)*50/9)/10:reading;
  }
  return out;
}

// Plausible ranges: values outside are flagged for confirmation, never rejected.
export function vitalWarnings(v) {
  const w = [];
  if (v.bp_sys != null && (v.bp_sys < 70 || v.bp_sys > 250)) w.push('bp_sys');
  if (v.bp_dia != null && (v.bp_dia < 40 || v.bp_dia > 150)) w.push('bp_dia');
  if (v.bp_sys != null && v.bp_dia != null && v.bp_dia >= v.bp_sys) w.push('bp_order');
  if (v.sugar != null && (v.sugar < 40 || v.sugar > 500)) w.push('sugar');
  if (v.weight != null && (v.weight < 2 || v.weight > 250)) w.push('weight');
  return w;
}

// Common brand names and strengths spoken in Indian scripts → standard spelling. Used when AI is off.
const DRUG_WORDS = {
  'डोलो': 'Dolo', 'ಡೋಲೋ': 'Dolo', 'డోలో': 'Dolo', 'टेल्मा': 'Telma', 'టెల్మా': 'Telma', 'ಟೆಲ್ಮಾ': 'Telma', 'मेटफॉर्मिन': 'Metformin',
  'మెట్‌ఫార్మిన్': 'Metformin', 'మెట్ఫార్మిన్': 'Metformin', 'ಮೆಟ್‌ಫಾರ್ಮಿನ್': 'Metformin', 'थायरोनॉर्म': 'Thyronorm', 'థైరోనార్మ్': 'Thyronorm',
  'क्रोसिन': 'Crocin', 'క్రోసిన్': 'Crocin', 'पैन': 'Pan', 'ఆమ్లోడిపిన్': 'Amlodipine', 'एम्लोडिपिन': 'Amlodipine', 'ग्लाइकोमेट': 'Glycomet', 'గ్లైకోమెట్': 'Glycomet',
};
const STRENGTH_WORDS = [
  ['छह सौ पचास', '650'], ['छः सौ पचास', '650'], ['ఆరు వందల యాభై', '650'], ['ಆರುನೂರ ಐವತ್ತು', '650'], ['पाँच सौ', '500'], ['पांच सौ', '500'], ['ఐదు వందలు', '500'], ['ఐదు వందల', '500'], ['ಐನೂರು', '500'],
  ['हज़ार', '1000'], ['వెయ్యి', '1000'], ['चालीस', '40'], ['నలభై', '40'], ['ನಲವತ್ತು', '40'], ['पचास', '50'], ['యాభై', '50'], ['ಐವತ್ತು', '50'], ['पच्चीस', '25'], ['ఇరవై ఐదు', '25'],
];
export function normaliseMedicineText(text) {
  const out = [];
  for (const part of String(text || '').split(/,|और|మరియు|ಮತ್ತು|\band\b/)) {
    const hit = Object.keys(DRUG_WORDS).find((w) => part.includes(w)) || null;
    const latin = part.match(/\b(dolo|telma|metformin|thyronorm|crocin|amlodipine|glycomet|pan|paracetamol)\b\s*(\d+)?/i);
    let name = hit ? DRUG_WORDS[hit] : latin ? latin[1][0].toUpperCase() + latin[1].slice(1).toLowerCase() : null;
    if (!name) continue;
    let strength = latin?.[2] || (part.match(/\b(\d{2,4})\b/) || [])[1] || STRENGTH_WORDS.find(([w]) => part.includes(w))?.[1] || '';
    out.push(`${name}${strength ? ` ${strength}` : ''}`);
  }
  return out;
}

function rules(step, utterance, ctx) {
  const t = (utterance || '').trim();
  if (!t) return { ...BASE, intent: 'unclear' };
  if (step === 'consent' || step === 'readback') return { ...BASE, intent: confirmIntent(t) };
  if (step === 'phone') return { ...BASE, value: digitsFrom(t), intent: digitsFrom(t) ? 'answer' : 'unclear' };
  if (step === 'name') {
    const age = t.match(/\b(\d{1,3})\b/);
    const name = t.replace(/\d+/g, '')
      .replace(/(my name is|name is|naa peru|mera naam|years?|old|yrs|saal|ఏళ్ళు|సంవత్సరాలు|నా పేరు|मेरा नाम|साल|है|ನನ್ನ ಹೆಸರು|ವರ್ಷ)/gi, '')
      .replace(/[,.]/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ');
    return { ...BASE, value: name || null, age: age ? Number(age[1]) : null };
  }
  if (step === 'doctor') {
    if (has(t, ANY)) return { ...BASE, value: 'any' };
    const lower = t.toLowerCase();
    const hit = (ctx.doctors || []).find((d) => d.name.toLowerCase().split(/[\s.]+/).filter((w) => w.length > 2 && w !== 'dr').some((w) => lower.includes(w)));
    return hit ? { ...BASE, value: String(hit.id) } : { ...BASE, intent: 'unclear' };
  }
  if (step === 'person') {
    const lower = t.toLowerCase();
    const hit = (ctx.people || []).find((p) => lower.includes(p.name.toLowerCase().split(' ')[0]));
    return hit ? { ...BASE, value: String(hit.id) } : { ...BASE, intent: 'unclear' };
  }
  if (step === 'choice') {
    const pick = (ctx.options || []).find((o) => t.toLowerCase().includes(o.toLowerCase()));
    return pick ? { ...BASE, value: pick } : { ...BASE, intent: 'unclear' };
  }
  if ((step === 'medicines' || step === 'allergies') && has(t, NONE) && words(t).length <= 4) return { ...BASE, value: 'none' };
  if (step === 'medicines') {
    const meds = normaliseMedicineText(t);
    // Recognised names come back standardised; anything else is kept as said and flagged unsure.
    return meds.length ? { ...BASE, value: meds.join(', ') } : { ...BASE, value: t, unsure: true };
  }
  if (step === 'correct') return { ...BASE, updates: { complaint: t } };
  if (step === 'complaint') {
    // Without the AI, still pick up the common English pattern "fever for 3 days, taking Dolo 650",
    // so the patient isn't asked again for something they already said.
    const updates = {};
    let rest = t;
    const d = t.match(/\b(?:for|since)\s+(?:the\s+)?(?:last\s+|past\s+)?(\d+|a|one|two|three|four|five|six|seven|ten)\s+(days?|weeks?|months?)\b/i);
    if (d) { updates.duration = `${d[1].toLowerCase() === 'a' ? 1 : d[1]} ${d[2].toLowerCase()}`; rest = rest.replace(d[0], ' '); }
    const m = rest.match(/\b(?:i am taking|i'm taking|taking|i take|on medicine)\s+(.+)$/i);
    const meds = m ? normaliseMedicineText(m[1]) : [];
    if (meds.length) { updates.medicines = meds.join(', '); rest = rest.replace(m[0], ' '); }
    const complaint = rest.replace(/\s*[,.;]\s*(,|\.|;|\s)*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s+/g, ' ');
    return { ...BASE, value: complaint || t, updates };
  }
  return { ...BASE, value: t };
}
