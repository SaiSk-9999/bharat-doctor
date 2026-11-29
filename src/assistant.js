// The assistant receives its scope from the authenticated route. Each role keeps
// the existing domain validators, confirmation rules and clinical permissions.
import { requireAssistantCredit } from './voice-credits.js';
import { keys } from './config.js';
import { speechToText } from './sarvam.js';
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
