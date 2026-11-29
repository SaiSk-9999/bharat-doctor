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
  // Demo mode shows the fictional clinic's sign-in PINs on public entry pages. Set DEMO_MODE=0 for a real clinic.
  demoMode: env('DEMO_MODE', '1') !== '0',
};
// Patient OTP provider: 'demo' (code = last 4 digits of the mobile, fictional-data clinics only), later 'sms' or 'whatsapp'.
// Read at call time so it can be switched without touching the screens.
export const otpMode = () => env('OTP_MODE', 'demo').toLowerCase();

// Placeholder values copied from .env.example must never count as real keys.
const isRealKey = (k) => Boolean(k) && !/^your-.*-here$/.test(k);

// A configured provider can still be unusable (credits used up, key revoked). When it says so, the app
// treats voice as unavailable for a while, so every surface falls back to typing and the device's own
// voice instead of failing on each turn. It checks again after the pause (e.g. after a top-up).
const realSarvam = isRealKey(config.sarvamKey);
const down = { sarvam: { until: 0, reason: null } };
export function markProviderDown(name, reason, ms = 10 * 60 * 1000) {
  if (!down[name]) return;
  if (Date.now() >= down[name].until) console.warn(`[provider] ${name} unavailable (${reason}); falling back for ${Math.round(ms / 60000)} min`);
  down[name] = { until: Date.now() + ms, reason };
}
export const providerState = () => ({
  sarvam: !realSarvam ? 'not_set' : Date.now() < down.sarvam.until ? 'unavailable' : 'ok',
  sarvamReason: Date.now() < down.sarvam.until ? down.sarvam.reason : null,
});

export const keys = {
  get sarvam() { return realSarvam && Date.now() >= down.sarvam.until; },
  llm: isRealKey(config.llmKey),
};
