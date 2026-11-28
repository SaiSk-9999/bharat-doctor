// Daily caps on paid provider calls, for a public demo link that carries real keys.
// Off by default (0 = unlimited). When a cap is reached the app degrades exactly as it does
// with no key: typing instead of speech-to-text, browser voice instead of TTS, rules instead of the LLM.
// Counters live in memory and reset at midnight IST (a restart also resets them).
import { todayISO } from './time.js';

const limit = (name) => Math.max(0, Number(process.env[name] || 0) || 0);
const LIMITS = { stt: limit('DAILY_STT_LIMIT'), tts: limit('DAILY_TTS_LIMIT'), llm: limit('DAILY_LLM_LIMIT') };

let day = null;
let used = { stt: 0, tts: 0, llm: 0 };
const warned = new Set();

// Counts one call and returns true, or returns false once today's cap is used up.
export function allow(kind) {
  const today = todayISO();
  if (today !== day) { day = today; used = { stt: 0, tts: 0, llm: 0 }; warned.clear(); }
  const cap = LIMITS[kind];
  if (cap && used[kind] >= cap) {
    if (!warned.has(kind)) { warned.add(kind); console.warn(`[usage] daily ${kind} cap of ${cap} reached: falling back until midnight IST`); }
    return false;
  }
  used[kind] += 1;
  return true;
}

export const usageToday = () => ({ day, used: { ...used }, limits: { ...LIMITS } });
