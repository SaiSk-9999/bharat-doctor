// Central configuration. Every value has a safe default, so the app starts with no .env file.
try {
  // Local runs without Docker: load .env if present (Node >= 20.12).
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile();
} catch {
  /* no .env file: fine */
}

const env = (name, fallback = '') => (process.env[name] ?? '').trim() || fallback;

export const config = {
  port: Number(env('PORT', '3000')),
  sarvamKey: env('SARVAM_API_KEY'),
  sarvamSttModel: env('SARVAM_STT_MODEL', 'saarika:v2.5'),
  sarvamTtsModel: env('SARVAM_TTS_MODEL', 'bulbul:v3'),
  sarvamSpeaker: env('SARVAM_SPEAKER', 'kavya'),
  llmKey: env('LLM_API_KEY'),
  llmBaseUrl: env('LLM_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
  llmModel: env('LLM_MODEL', 'gemini-3.5-flash-lite'),
  timeZone: 'Asia/Kolkata',
};

// Placeholder values copied from .env.example must never count as real keys.
const isRealKey = (k) => Boolean(k) && !/^your-.*-here$/.test(k);

export const keys = {
  sarvam: isRealKey(config.sarvamKey),
  llm: isRealKey(config.llmKey),
};
