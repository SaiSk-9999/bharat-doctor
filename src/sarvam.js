// Sarvam AI: speech-to-text (Saarika) and text-to-speech (Bulbul) for Indian languages.
import { config, keys } from './config.js';
import { allow } from './usage.js';

const BASE = 'https://api.sarvam.ai';
const SUPPORTED = ['te-IN', 'hi-IN', 'kn-IN', 'en-IN'];

export async function speechToText(wavBuffer) {
  if (!keys.sarvam) throw new Error('SARVAM_API_KEY not set');
  if (!allow('stt')) throw new Error('Daily voice limit reached for this demo: please type instead');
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
  if (!res.ok) throw new Error(`Sarvam STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const lang = SUPPORTED.includes(data.language_code) ? data.language_code : null;
  return { transcript: (data.transcript || '').trim(), language: lang };
}

// Returns base64 WAV, or null on failure (the browser then speaks it itself).
export async function textToSpeech(text, lang, speaker = config.sarvamSpeaker) {
  if (!keys.sarvam || !text) return null;
  if (!allow('tts')) return null; // daily demo cap: the browser speaks the line
  const attempt = async (model) => {
    const res = await fetch(`${BASE}/text-to-speech`, {
      method: 'POST',
      headers: { 'api-subscription-key': config.sarvamKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, target_language_code: lang, speaker, model }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Sarvam TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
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
