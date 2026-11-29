// Clinic-funded speech allowance. Null = legacy/unmetered demo; a configured balance
// counts completed speech-to-text provider calls, not rupees or completed visits.
// Credits never control access to clinical records or manual workflows.
import { one, run, tx, nowISO, audit } from './db.js';
import { keys, providerState } from './config.js';
import { AppError } from './schedule.js';
import { emit } from './events.js';

export function voiceCredits(clinicId) {
  const c = one('SELECT voice_credits, voice_topup_requested_at FROM clinic WHERE id = ?', clinicId);
  if (!c) throw new AppError('not_found', 'Clinic not found.', 404);
  return { remaining: c.voice_credits, metered: c.voice_credits !== null, requestedAt: c.voice_topup_requested_at };
}
export function clinicVoice(clinicId, { owner = false } = {}) {
  const { remaining, metered, requestedAt } = voiceCredits(clinicId);
  const paused = metered && remaining === 0;
  const state = providerState();
  return {
    stt: !paused && keys.sarvam,
    tts: !paused && keys.sarvam,
    llm: !paused && keys.llm,
    status: paused ? 'credits_exhausted' : keys.sarvam ? 'ready' : state.sarvam === 'not_set' ? 'not_configured' : 'provider_unavailable',
    ...(owner ? { remaining, metered, requestedAt } : {}),
  };
}
export function requireAssistantCredit(clinicId) {
  if (voiceCredits(clinicId).remaining === 0)
    throw new AppError('voice_credits_exhausted', 'Bharat Doctor voice is paused. All manual clinic tools remain available.', 402);
}
// Reserve atomically BEFORE sending paid audio to the provider. Refund failed calls.
export function reserveVoiceCredit(clinicId) {
  return tx(() => {
    requireAssistantCredit(clinicId);
    if (!voiceCredits(clinicId).metered) return false;
    const result = run('UPDATE clinic SET voice_credits = voice_credits - 1 WHERE id = ? AND voice_credits > 0', clinicId);
    if (!result.changes) requireAssistantCredit(clinicId);
    return true;
  });
}
export function refundVoiceCredit(clinicId) {
  run('UPDATE clinic SET voice_credits = voice_credits + 1 WHERE id = ? AND voice_credits IS NOT NULL', clinicId);
}
export function grantVoiceCredits(clinicId, amount) {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000)
    throw new AppError('invalid_credits', 'Enter a whole number between 1 and 1,000,000.');
  const result = tx(() => {
    const before = voiceCredits(clinicId);
    if ((before.remaining ?? 0) + amount > 1000000) throw new AppError('invalid_credits', 'Maximum balance is 1,000,000.');
    run('UPDATE clinic SET voice_credits = COALESCE(voice_credits, 0) + ?, voice_topup_requested_at = NULL WHERE id = ?', amount, clinicId);
    const after = voiceCredits(clinicId);
    audit({ name: 'Founder', role: 'founder', clinic_id: clinicId }, 'voice.credits.grant', 'clinic', clinicId, before, after);
    return after;
  });
  emit('voiceCredits', {}, { staff: true, kiosk: true, clinicId });
  return result;
}
export function requestVoiceTopup(clinicId, actor) {
  const result = tx(() => {
    const before = voiceCredits(clinicId);
    if (!before.metered) throw new AppError('not_metered', 'This clinic is not on a metered voice plan.');
    if (before.requestedAt) return before;
    run('UPDATE clinic SET voice_topup_requested_at = ? WHERE id = ?', nowISO(), clinicId);
    const after = voiceCredits(clinicId);
    audit(actor, 'voice.credits.request', 'clinic', clinicId, before, after);
    return after;
  });
  return result;
}
