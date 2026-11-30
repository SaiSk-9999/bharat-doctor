// Intake API for the waiting-room kiosk and the desk's voice backup.
// Kiosk: locked device (staff PIN to unlock/lock). Desk: signed-in desk/owner staff.
import express from 'express';
import QRCode from 'qrcode';
import { clinicVoice } from '../voice-credits.js';
import { kioskUnlock, kioskLock, kioskFromReq, staffFromReq, setCookie, clearCookie, handoffStatus, clinicIdFromReq, demoGuestAllowed } from '../auth.js';
import { startSession, getSession, endSession, view, submitForm, doctorChoices } from '../intake.js';
import { textToSpeech } from '../sarvam.js';
import { assistantInput, assistantTurn } from '../assistant.js';
import { clinicPublic } from '../clinic.js';
import { staffAlert } from '../notices.js';
import { subscribe } from '../events.js';
import { AppError, earliestAny } from '../schedule.js';
import { LANGS, LANG_NAMES, PENDING_REVIEW } from '../lang.js';

const r = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Who owns an intake session: the kiosk device, or a desk/owner staff member. Either way, also
// resolves which clinic they actually belong to (never the routing cookie) - a kiosk always acts
// within its unlocking staff member's own clinic, same for signed-in desk/owner staff.
function owner(req) {
  const k = kioskFromReq(req);
  if (k) return { label: `kiosk:${k.token}`, clinicId: k.clinic_id };
  const s = staffFromReq(req);
  if (s && !s.must_change_pin && (s.role === 'desk' || s.role === 'owner')) return { label: `staff:${s.id}`, clinicId: s.clinic_id };
  return null;
}
const requireOwner = (req, res, next) => {
  const o = owner(req);
  if (!o) return res.status(401).json({ error: 'Check-in is locked on this device. A staff member must unlock it.', code: 'kiosk_locked' });
  req.owner = o.label;
  req.clinicId = o.clinicId;
  next();
};
const own = (req) => {
  const s = getSession(req.params.id);
  if (!s || s.owner !== req.owner || s.clinicId !== req.clinicId) throw new AppError('gone', 'This conversation has ended. Please start again.', 410);
  return s;
};

// ---------- kiosk device ----------
r.get('/kiosk/status', (req, res) => {
  const k = kioskFromReq(req);
  const clinicId = k?.clinic_id ?? clinicIdFromReq(req);
  res.json({
    unlocked: !!k, clinic: clinicPublic(clinicId), demo: demoGuestAllowed(clinicId),
    voice: clinicVoice(clinicId),
    languages: LANGS.map((l) => ({ code: l, name: LANG_NAMES[l], pendingReview: !!PENDING_REVIEW[l] })),
    doctors: doctorChoices(clinicId),
    bookingAvailable: !!earliestAny(undefined, clinicId),
  });
});
r.post('/kiosk/unlock', wrap((req, res) => {
  const t = kioskUnlock(String(req.body.pin || ''), clinicIdFromReq(req));
  setCookie(res, 'bd_kiosk', t, 365 * 24 * 3600 * 1000);
  res.json({ ok: true });
}));
r.post('/kiosk/lock', wrap((req, res) => {
  kioskLock(req, String(req.body.pin || ''));
  clearCookie(res, 'bd_kiosk');
  res.json({ ok: true });
}));
r.post('/kiosk/help', requireOwner, (req, res) => {
  staffAlert('kiosk_help', 'warning', 'Bharat Doctor (waiting room): a patient tapped “Need help”. Please go to them.', {}, null, req.clinicId);
  res.json({ ok: true });
});
r.get('/kiosk/events', requireOwner, (req, res) => subscribe(req, res, {
  kind: 'kiosk', clinicId: req.clinicId,
  authorized: () => {
    const current = owner(req);
    return current?.label === req.owner && current.clinicId === req.clinicId;
  },
}));

// ---------- intake conversation ----------
async function withVoice(out, wantAudio, clinicId) {
  if (!wantAudio || !out.reply?.text || !clinicVoice(clinicId).tts) return out;
  const t0 = Date.now();
  const audio = await textToSpeech(out.reply.text, out.reply.lang).catch(() => null);
  return { ...out, reply: { ...out.reply, audio }, timings: { ...(out.timings || {}), ttsMs: Date.now() - t0 } };
}

async function withQR(out) {
  if (!out.booking?.handoff) return out;
  const url = `${out.origin}/app/#/h/${out.booking.handoff}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#172B2A', light: '#FFFFFF' } });
  return { ...out, booking: { ...out.booking, qr: svg, url } };
}
const origin = (req) => `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;

r.post('/intake', requireOwner, wrap(async (req, res) => {
  const mode = req.owner.startsWith('kiosk:') ? 'kiosk' : 'desk';
  const { session, reply } = startSession(mode, req.body.lang, req.clinicId);
  session.owner = req.owner;
  if (req.body.phone && mode === 'desk') session.fields.phone = String(req.body.phone).replace(/\D/g, '');
  res.json(await withVoice(view(session, reply), req.body.voice !== false, req.clinicId));
}));

// A turn: raw audio (Content-Type audio/wav) or JSON { text | value | silent }.
r.post('/intake/:id/turn', requireOwner, express.raw({ type: 'audio/*', limit: '6mb' }), wrap(async (req, res) => {
  const s = own(req);
  // One turn at a time, and a repeated turn (double event, network retry) returns the same answer.
  const seq = req.query.seq ? Number(req.query.seq) : null;
  if (seq && s.lastSeq === seq && s.lastOut) return res.json(s.lastOut);
  if (s.busy) return res.status(409).json({ error: 'Still working on your last answer.', code: 'busy' });
  s.busy = true;
  try {
  const decoded = await assistantInput(req.body, req.clinicId);
  const timings = decoded.sttMs == null ? {} : decoded.providerDown ? { sttError: true } : { sttMs: decoded.sttMs };
  const input = Buffer.isBuffer(req.body)
    ? { text: decoded.text, sttLang: decoded.sttLang, silent: !decoded.text }
    : { text: decoded.text, value: req.body?.value, silent: !!req.body?.silent };
  const t1 = Date.now();
  let out = await assistantTurn({ kind: 'intake', session: s }, input);
  timings.thinkMs = Date.now() - t1;
  out = { ...out, heard: input.text || null, timings, origin: origin(req) };
  out = await withQR(await withVoice(out, req.query.voice !== '0', req.clinicId));
  delete out.origin;
  if (s.done && s.outcome !== 'booked') setTimeout(() => endSession(s.id), 120000).unref();
  if (seq) { s.lastSeq = seq; s.lastOut = out; }
  res.json(out);
  } finally { s.busy = false; }
}));

r.post('/intake/:id/form', requireOwner, wrap(async (req, res) => {
  const s = own(req);
  let out = submitForm(s, req.body || {});
  out = await withQR({ ...out, origin: origin(req) });
  delete out.origin;
  res.json(await withVoice(out, req.query.voice !== '0', req.clinicId));
}));

// Privacy: the kiosk clears everything when it resets.
r.delete('/intake/:id', requireOwner, (req, res) => {
  const s = getSession(req.params.id);
  if (s && s.owner === req.owner && s.clinicId === req.clinicId) endSession(s.id);
  res.json({ ok: true });
});

r.get('/handoff/:token/status', requireOwner, (req, res) => res.json({ status: handoffStatus(req.params.token, req.clinicId) }));

export default r;
