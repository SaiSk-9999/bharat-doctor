// Sarvam AI: speech-to-text (Saarika) and text-to-speech (Bulbul) for Indian languages.
import { config, keys, markProviderDown } from './config.js';
import { allow } from './usage.js';
import { reserveVoiceCredit, refundVoiceCredit } from './voice-credits.js';

const BASE = 'https://api.sarvam.ai';
const SUPPORTED = ['te-IN','hi-IN','kn-IN','en-IN','ta-IN','ml-IN','bn-IN','mr-IN','gu-IN','pa-IN','od-IN'];

// 401/402/403 mean the account can't be used (bad key, no credits): pause voice instead of retrying every turn.
function checkAccount(status, body) {
  if (status === 401 || status === 403) markProviderDown('sarvam', 'key rejected');
  else if (status === 402 || /insufficient_quota|no credits/i.test(body)) markProviderDown('sarvam', 'credits used up');
}

export async function speechToText(wavBuffer, clinicId) {
  if (!keys.sarvam) throw new Error('Voice is unavailable right now: please type instead');
  if (!allow('stt')) throw new Error('Daily voice limit reached for this demo: please type instead');
  const charged = clinicId===null?false:reserveVoiceCredit(clinicId);
  try {
    const form = new FormData();
    form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
    form.append('model', config.sarvamSttModel);
    form.append('language_code', 'unknown'); // auto-detect, handles code-mixing
    const res = await fetch(`${BASE}/speech-to-text`, {
      method: 'POST',
      headers: { 'api-subscription-key': config.sarvamKey },
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { const body = (await res.text()).slice(0, 200); checkAccount(res.status, body); throw new Error(`Sarvam STT failed (HTTP ${res.status})`); }
    const data = await res.json();
    const lang = SUPPORTED.includes(data.language_code) ? data.language_code : null;
    return { transcript: (data.transcript || '').trim(), language: lang };
  } catch (err) { if (charged) refundVoiceCredit(clinicId); throw err; }
}

// Returns base64 WAV, or null on failure (the browser then speaks it itself).
export async function textToSpeech(text, lang, speaker = config.sarvamSpeaker) {
  if (!keys.sarvam || !text) return null;
  if (!allow('tts')) return null; // daily demo cap: the browser speaks the line
  const attempt = async (model) => {
    const res = await fetch(`${BASE}/text-to-speech`, {
      method: 'POST',
      headers: { 'api-subscription-key': config.sarvamKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language_code: lang, speaker, model, pace: 0.96 }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) { const body = (await res.text()).slice(0, 200); checkAccount(res.status, body); throw new Error(`Sarvam TTS failed (HTTP ${res.status})`); }
    const data = await res.json();
    return data.audios?.[0] || null;
  };
  try {
    return await attempt(config.sarvamTtsModel);
  } catch (err) {
    console.warn(`[tts] ${err.message}`);
    return null; // the browser speaks the line instead
  }
}
