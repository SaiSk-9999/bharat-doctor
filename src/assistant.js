// The assistant receives its scope from the authenticated route. Each role keeps
// the existing domain validators, confirmation rules and clinical permissions.
import { requireAssistantCredit, clinicVoice } from './voice-credits.js';
import { keys } from './config.js';
import { speechToText, textToSpeech } from './sarvam.js';
import { AppError } from './schedule.js';
import { command, reply } from './actions.js';
import { ask } from './ask.js';
import { turn } from './intake.js';

export async function assistantInput(body, clinicId) {
  if (!Buffer.isBuffer(body)) return { text: body?.text, sttMs: null, providerDown: false };
  requireAssistantCredit(clinicId);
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
      return ask(scope.patientId, input.text);
    case 'intake':
      return turn(scope.session, input);
    default:
      throw new Error('Assistant requires an authenticated scope.');
  }
}

// The staff workspace's results are in English. Generate speech from the
// server-validated result, never from arbitrary client-supplied TTS text.
// Return the same action result even if speech synthesis is unavailable.
export async function staffVoiceResponse(out, staff, wantAudio) {
  if (!wantAudio || out.status === 'urgent' || out.providerDown) return out;
  const details = (out.items || []).slice(0, 6)
    .map(i => [i.label, i.value, i.sub].filter(Boolean).join(', ')).join('. ');
  const speechText = out.status === 'preview'
    ? [out.title || 'Please review the change.', details, (out.effects || []).join('. '), 'Say yes to confirm or no to cancel.'].filter(Boolean).join('. ')
    : out.question || out.message || [out.title, details].filter(Boolean).join('. ');
  if (!speechText) return out;
  const speechLang = 'en-IN';
  let audio = null;
  if (clinicVoice(staff.clinic_id).tts) {
    audio = await textToSpeech(speechText, speechLang).catch(() => null);
    if (audio) console.info('[staff voice] Sarvam TTS generated', staff.role, out.status);
  }
  return { ...out, speechText, speechLang, audio, speechProvider: audio ? 'sarvam' : 'browser-fallback' };
}
