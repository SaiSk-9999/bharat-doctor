// The assistant receives its scope from the authenticated route. Each role keeps
// the existing domain validators, confirmation rules and clinical permissions.
import { randomUUID } from 'node:crypto';
import { requireAssistantCredit, clinicVoice } from './voice-credits.js';
import { keys } from './config.js';
import { speechToText, textToSpeech } from './sarvam.js';
import { AppError } from './schedule.js';
import { command, reply } from './actions.js';
import { ask } from './ask.js';
import { turn } from './intake.js';
import { speechLocale, localizedStaffSpeech } from './assistant-language.js';

export async function assistantInput(body, clinicId) {
  if (!Buffer.isBuffer(body)) return { text: body?.text, sttMs: null, providerDown: false };
  if (clinicId!==null) requireAssistantCredit(clinicId);
  if (!keys.sarvam) throw new AppError('key_not_set', 'Speech is unavailable. You can type instead.', 503);
  const start = Date.now();
  try {
    const result = await speechToText(body, clinicId);
    return { text: result.transcript, sttLang: result.language, sttMs: Date.now() - start, providerDown: false };
  } catch (err) {
    if (err.code === 'voice_credits_exhausted') throw err;
    return { text: '', sttMs: Date.now() - start, providerDown: true };
  }
}

export function assistantTurn(scope, input) {
  switch (scope.kind) {
    case 'staff':
      return scope.jobId ? reply(scope.staff, scope.jobId, input.text) : command(scope.staff, input.text, scope.context);
    case 'patient':
      return ask(scope.patientId, input.text, input.replyLang);
    case 'intake':
      return turn(scope.session, input);
    default:
      throw new Error('Assistant requires an authenticated scope.');
  }
}

// Single-use tickets hold only server-generated speech, scoped to the staff session.
const speechTickets = new Map();
const ticketLifetimeMs = 30_000;
const ticketLimit = 128;
const canSpeak = scope => scope.role==='founder'?keys.sarvam:clinicVoice(scope.clinicId).tts;

export function issueSpeech(text, lang, scope) {
  if (!text || !scope.sessionToken || !canSpeak(scope)) return {};
  const now = Date.now();
  for (const [ticket, entry] of speechTickets) if (entry.until < now) speechTickets.delete(ticket);
  if (speechTickets.size >= ticketLimit) return {};
  const speechTicket = randomUUID();
  speechTickets.set(speechTicket, { ...scope, text, lang, until: now + ticketLifetimeMs });
  return { speechTicket };
}

export async function takeSpeech(ticket, scope) {
  const entry = speechTickets.get(ticket);
  if (!entry || entry.until < Date.now() || entry.actor !== scope.actor ||
      entry.clinicId !== scope.clinicId || entry.sessionToken !== scope.sessionToken) return { audio: null };
  speechTickets.delete(ticket);
  const started = performance.now();
  const audio = canSpeak(scope) ? await textToSpeech(entry.text, entry.lang) : null;
  return { audio, speechProvider: audio ? 'sarvam' : null, ttsMs: Math.round(performance.now() - started) };
}

export function takeStaffSpeech(ticket, staff, sessionToken) {
  return takeSpeech(ticket, { actor: 'staff:' + staff.id, clinicId: staff.clinic_id, sessionToken });
}

// Keep the validated workspace result intact. Generate localized speech from the
// server-validated result, never from arbitrary client-supplied TTS text.
// Return the same action result even if speech synthesis is unavailable.
export async function staffVoiceResponse(out, staff, wantAudio, input = {}) {
  const locale = speechLocale(input.text ?? out.heard, input.sttLang, input.previousLang);
  if ((!wantAudio && locale === 'en-IN') || out.status === 'urgent' || out.providerDown) return { ...out, speechLang: locale };
  const details = (out.items || []).slice(0, 6)
    .map(i => [i.label, i.value, i.sub].filter(Boolean).join(', ')).join('. ');
  const english = out.status === 'preview'
    ? [out.title || 'Please review the change.', details, (out.effects || []).join('. '), 'Say yes to confirm or no to cancel.'].filter(Boolean).join('. ')
    : out.question || out.message || [out.title, details].filter(Boolean).join('. ');
  if (!english) return { ...out, speechLang: locale };
  const localizationStarted = performance.now();
  const { text: speechText, lang: speechLang } = await localizedStaffSpeech(out, english, locale);
  const localizationMs = Math.round(performance.now() - localizationStarted);
  if (!wantAudio) return { ...out, speechText, speechLang };
  let audio = null;
  if (clinicVoice(staff.clinic_id).tts) {
    if (input.speechSession) {
      return { ...out, speechText, speechLang, localizationMs,
        ...issueSpeech(speechText, speechLang, { actor: 'staff:' + staff.id, clinicId: staff.clinic_id, sessionToken: input.speechSession }) };
    }
    const started = performance.now();
    audio = await textToSpeech(speechText, speechLang).catch(() => null);
    out = { ...out, ttsMs: Math.round(performance.now() - started) };
    if (audio) console.info('[staff voice] Sarvam TTS generated', staff.role, out.status);
  }
  return { ...out, speechText, speechLang, localizationMs, audio, speechProvider: audio ? 'sarvam' : 'browser-fallback' };
}
