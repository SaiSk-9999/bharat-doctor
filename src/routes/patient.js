// Patient + family API (the installable app). Only APPROVED clinical content is ever returned.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { one, all, run, json, nowISO, DATA_DIR } from '../db.js';
import { keys } from '../config.js';
import * as A from '../auth.js';
import * as S from '../schedule.js';
import { medsToday, markTaken, undoTaken, boughtMore, setReminderTimes, adherence } from '../meds.js';
import { recordPlay, shape } from '../rx.js';
import * as RX from '../rx.js';
import { clinicPublic } from '../clinic.js';
import { subscribe, emit } from '../events.js';
import { speechToText } from '../sarvam.js';
import { detectRedFlag } from '../safety.js';
import { staffAlert } from '../notices.js';
import { todayISO, addDaysISO, label12 } from '../time.js';
import { LANGS } from '../lang.js';
import { ask, patientUpdates } from '../ask.js';
import { textToSpeech } from '../sarvam.js';

const r = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sel = A.requireSelectedPatient;

r.post('/handoff', wrap((req, res) => {
  const out = A.redeemHandoff(res, String(req.body.token || ''));
  emit('handoff', {}, { kiosk: true });
  res.json(out);
}));

r.post('/login', wrap((req, res) => {
  const phone = String(req.body.phone || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new S.AppError('bad_phone', 'Enter your 10-digit mobile number.');
  if (!A.validPin(req.body.pin)) throw new S.AppError('bad_pin', 'Enter your 4-digit PIN.');
  A.patientLogin(res, phone, String(req.body.pin));
  res.json({ ok: true });
}));
r.post('/logout', (req, res) => {
  A.patientLogout(req, res);
  res.json({ ok: true });
});

r.get('/me', A.requirePatient, (req, res) => {
  const s = req.patientSession;
  const people = all('SELECT id, name, age, lang FROM patients WHERE phone = ? ORDER BY id', s.phone);
  const phone = one('SELECT pin_plain_once FROM phones WHERE phone = ?', s.phone);
  res.json({
    clinic: clinicPublic(),
    phoneLast4: s.phone.slice(-4),
    people,
    current: people.find((p) => p.id === s.patient_id) || null,
    needsPin: !!phone?.pin_plain_once,
    voice: { tts: keys.sarvam },
  });
});
r.post('/select', A.requirePatient, wrap((req, res) => {
  A.selectPatient(req, req.body.patientId);
  res.json({ ok: true });
}));
r.post('/pin', A.requirePatient, wrap((req, res) => {
  A.setPhonePin(req.patientSession.phone, String(req.body.pin || ''), req.patientSession.token);
  res.json({ ok: true });
}));
r.post('/language', sel, wrap((req, res) => {
  if (!LANGS.includes(req.body.lang)) throw new S.AppError('bad_lang', 'Unknown language.');
  run('UPDATE patients SET lang = ? WHERE id = ?', req.body.lang, req.patientId);
  res.json({ ok: true });
}));
r.get('/events', A.requirePatient, (req, res) => subscribe(req, res, { kind: 'patient', patientIds: req.patientSession.patientIds }));

// ---------- Today ----------
r.get('/today', sel, (req, res) => {
  const today = todayISO();
  const rows = all(`SELECT a.id FROM appointments a WHERE a.patient_id = ? AND a.date >= ? AND a.status NOT IN ('done','no_show')
    ORDER BY a.date, a.time LIMIT 5`, req.patientId, today);
  const cancelled = all(`SELECT a.id FROM appointments a WHERE a.patient_id = ? AND a.date >= ? AND a.status = 'cancelled' ORDER BY a.date, a.time LIMIT 3`, req.patientId, today);
  const appts = rows.map((x) => S.getAppointment(x.id)).filter((a) => a.status !== 'cancelled').map((a) => ({
    id: a.id, date: a.date, time: a.time, label: a.label, token: a.token_no, doctor: a.doctor, doctorId: a.doctor_id, status: a.status,
    urgent: !!a.red_flag, needsConfirmation: !!a.needs_confirmation, movedFrom: a.moved_from, moveReason: a.move_reason,
    wait: a.date === today ? S.waitFor(a.id) : null,
  }));
  const latestRx = one(`SELECT r.id, r.approved_at, d.name AS doctor FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id
    WHERE r.patient_id = ? AND r.status = 'approved' ORDER BY r.approved_at DESC LIMIT 1`, req.patientId);
  const meds = medsToday(req.patientId);
  res.json({
    today, appointments: appts,
    cancelled: cancelled.map((x) => S.getAppointment(x.id)).map((a) => ({ id: a.id, date: a.date, label: a.label, doctor: a.doctor, reason: a.cancel_reason })),
    rxReadyToday: latestRx && new Date(latestRx.approved_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === today ? latestRx : null,
    nextMeds: meds.groups.find((g) => g.meds.some((m) => m.state === 'now')) || null,
    runningOut: meds.supply.filter((s) => s.alert),
    unread: one('SELECT COUNT(*) AS n FROM notices WHERE patient_id = ? AND read_at IS NULL', req.patientId).n,
  });
});

r.post('/appointments/:id/confirm', sel, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id));
  if (!a || a.patient_id !== req.patientId) throw new S.AppError('not_found', 'Not found.', 404);
  S.confirmMove(a.id, req.patientId);
  res.json({ ok: true });
}));

// Free slots for "Pick another time": same doctor, today + next 3 working days.
r.get('/appointments/:id/slots', sel, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id));
  if (!a || a.patient_id !== req.patientId) throw new S.AppError('not_found', 'Not found.', 404);
  res.json({ days: freeDays(a.doctor_id, 4) });
}));
function freeDays(doctorId, workingDays) {
  const days = [];
  for (let i = 0; i <= 14 && days.length < workingDays; i++) {
    const date = addDaysISO(todayISO(), i);
    if (!S.isWorkingDay(doctorId, date)) continue;
    const free = S.daySlots(doctorId, date).slots.filter((s) => s.state === 'free').map((s) => ({ time: s.time, label: s.label }));
    days.push({ date, free });
  }
  return days;
}
r.post('/appointments/:id/reschedule', sel, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id));
  if (!a || a.patient_id !== req.patientId) throw new S.AppError('not_found', 'Not found.', 404);
  const out = S.reschedule(a.id, { date: req.body.date, time: req.body.time }, { name: `${a.patient} (patient app)`, role: 'patient' }, { byPatient: true });
  res.json({ appointment: out });
}));

// US-7.5 (should): book a follow-up from the app with the same doctor.
r.get('/book/options', sel, (req, res) => {
  const last = one(`SELECT doctor_id FROM appointments WHERE patient_id = ? AND status = 'done' ORDER BY date DESC LIMIT 1`, req.patientId);
  const doctors = S.activeDoctors().map((d) => ({ id: d.id, name: d.name, speciality: d.speciality }));
  const doctorId = Number(req.query.doctor) || last?.doctor_id || doctors[0]?.id;
  res.json({ doctors, doctorId, days: doctorId ? freeDays(doctorId, 4) : [] });
});
r.post('/book', sel, wrap((req, res) => {
  const p = one('SELECT name FROM patients WHERE id = ?', req.patientId);
  const a = S.book({ doctorId: Number(req.body.doctorId), patientId: req.patientId, source: 'app', date: req.body.date, time: req.body.time }, { name: `${p.name} (patient app)`, role: 'patient' });
  res.json({ appointment: a });
}));

// ---------- Visits (approved content only; private doctor notes excluded) ----------
r.get('/visits', sel, (req, res) => {
  const rows = all(`SELECT a.id, a.date, a.time, a.token_no, d.name AS doctor, d.speciality, i.complaint, i.duration FROM appointments a
    JOIN doctors d ON d.id = a.doctor_id LEFT JOIN intakes i ON i.appointment_id = a.id
    WHERE a.patient_id = ? AND a.status = 'done' ORDER BY a.date DESC, a.time DESC LIMIT 30`, req.patientId);
  const visits = rows.map((v) => {
    const rx = one("SELECT * FROM prescriptions WHERE appointment_id = ? AND status = 'approved' ORDER BY version DESC LIMIT 1", v.id);
    const versions = one("SELECT COUNT(*) AS n FROM prescriptions WHERE appointment_id = ? AND status IN ('approved','superseded')", v.id).n;
    const shared = all('SELECT text, created_at FROM notes WHERE appointment_id = ? AND shared = 1', v.id);
    const sx = rx ? shape(rx) : null;
    return {
      ...v, label: label12(v.time), sharedNotes: shared, versions,
      rx: sx && {
        id: sx.id, version: sx.version, items: sx.items, advice: sx.advice, tests: sx.tests, follow_up_date: sx.follow_up_date, approved_at: sx.approved_at,
        voice: (() => { const vs = RX.voiceState(sx.id); return { status: vs.status, url: vs.status === 'ready' ? `/api/patient/rx/${sx.id}/audio?k=${vs.key}` : null, text: vs.text, lang: vs.lang }; })(),
      },
    };
  });
  const uploads = all('SELECT id, kind, title, mime, size, transcript, source, created_at FROM uploads WHERE patient_id = ? ORDER BY created_at DESC LIMIT 30', req.patientId);
  res.json({ visits, uploads });
});

function ownRx(req) {
  const rx = one("SELECT * FROM prescriptions WHERE id = ? AND status IN ('approved','superseded')", Number(req.params.id));
  if (!rx || rx.patient_id !== req.patientId) throw new S.AppError('not_found', 'Not found.', 404);
  return rx;
}
// Voice-note state for one approved prescription (the player polls this while it's being made).
r.get('/rx/:id/voice', sel, wrap((req, res) => {
  const rx = ownRx(req);
  const st = RX.prepareVoice(rx.id); // starts generation if needed; never duplicates it
  res.json({ ...st, url: st.status === 'ready' ? `/api/patient/rx/${rx.id}/audio?k=${st.key}` : null });
}));
r.post('/rx/:id/voice/retry', sel, wrap((req, res) => {
  const rx = ownRx(req);
  const st = RX.prepareVoice(rx.id, { force: true });
  res.json({ ...st, url: st.status === 'ready' ? `/api/patient/rx/${rx.id}/audio?k=${st.key}` : null });
}));
// Range requests are supported (iPhone Safari needs them to play audio at all).
r.get('/rx/:id/audio', sel, wrap((req, res) => {
  const rx = ownRx(req);
  const st = RX.voiceState(rx.id);
  if (st.status !== 'ready') throw new S.AppError('not_ready', 'The voice note is not ready yet.', 404);
  const cur = one('SELECT voice_file FROM prescriptions WHERE id = ?', rx.id);
  res.sendFile(cur.voice_file, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-cache' }, acceptRanges: true, lastModified: true });
}));
r.post('/rx/:id/played', sel, wrap((req, res) => {
  ownRx(req);
  recordPlay(Number(req.params.id), 'app');
  res.json({ ok: true });
}));

// ---------- Medicines ----------
r.get('/meds', sel, (req, res) => res.json(medsToday(req.patientId)));
r.post('/meds/taken', sel, wrap((req, res) => { markTaken(req.patientId, req.body); res.json(medsToday(req.patientId)); }));
r.post('/meds/undo', sel, wrap((req, res) => { undoTaken(req.patientId, req.body); res.json(medsToday(req.patientId)); }));
r.post('/meds/refill', sel, wrap((req, res) => { boughtMore(req.patientId, req.body); res.json(medsToday(req.patientId)); }));
r.post('/meds/times', sel, wrap((req, res) => { setReminderTimes(req.patientId, req.body); res.json(medsToday(req.patientId)); }));

// ---------- Ask (voice or text) ----------
r.post('/ask', sel, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  let text = req.body?.text;
  if (Buffer.isBuffer(req.body)) {
    if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
    try { text = (await speechToText(req.body)).transcript; } catch { return res.json({ status: 'unclear', providerDown: true }); }
  }
  const out = await ask(req.patientId, text);
  const p = one('SELECT lang FROM patients WHERE id = ?', req.patientId);
  let audio = null;
  if (keys.sarvam && out.text && req.query.voice !== '0') audio = await textToSpeech(out.text, p.lang).catch(() => null);
  res.json({ heard: text, ...out, lang: p.lang, audio });
}));
r.get('/updates', sel, (req, res) => res.json({ updates: patientUpdates(req.patientId) }));

// ---------- Notices ----------
r.get('/notices', sel, (req, res) => {
  res.json({ notices: all('SELECT * FROM notices WHERE patient_id = ? ORDER BY id DESC LIMIT 60', req.patientId).map((n) => ({ ...n, data: json(n.data, {}) })) });
});
r.post('/notices/read', sel, (req, res) => {
  run('UPDATE notices SET read_at = ? WHERE patient_id = ? AND read_at IS NULL', nowISO(), req.patientId);
  res.json({ ok: true });
});

// ---------- Uploads (JPG/PNG/PDF ≤ 10 MB; voice ≤ 60 s, transcribed then deleted) ----------
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
r.post('/uploads', sel, express.raw({ type: ['image/jpeg', 'image/png', 'application/pdf'], limit: '10mb' }), wrap((req, res) => {
  const mime = req.headers['content-type'];
  if (!MIME[mime]) throw new S.AppError('bad_type', 'Only photos (JPG, PNG) or PDF files.', 415);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new S.AppError('empty', 'The file is empty.');
  // Trust the bytes, not the label: JPEG FF D8 FF, PNG 89 50 4E 47, PDF %PDF.
  const b = req.body;
  const real = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'image/png' : b.subarray(0, 4).toString('ascii') === '%PDF' ? 'application/pdf' : null;
  if (real !== mime) throw new S.AppError('bad_file', 'This file looks damaged or isn’t really a photo or PDF. Please try another.', 415);
  const title = String(req.headers['x-title'] || 'Report').slice(0, 80);
  const file = path.join(DATA_DIR, 'uploads', `${crypto.randomUUID()}.${MIME[mime]}`);
  fs.writeFileSync(file, req.body);
  const p = one('SELECT name FROM patients WHERE id = ?', req.patientId);
  run(`INSERT INTO uploads (patient_id, kind, title, file, mime, size, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    req.patientId, mime === 'application/pdf' ? 'pdf' : 'image', decodeURIComponent(title), file, mime, req.body.length, 'patient', `${p.name} (app)`, nowISO());
  emit('uploads', { patientId: req.patientId });
  res.json({ ok: true });
}));
r.post('/uploads/voice', sel, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
  const rate = req.body.length > 44 ? req.body.readUInt32LE(28) : 0; // bytes per second from the WAV header
  if (rate && (req.body.length - 44) / rate > 62) throw new S.AppError('too_long', 'Voice notes can be up to 60 seconds.', 413);
  const stt = await speechToText(req.body); // audio is never written to disk
  const text = String(stt.transcript || '').trim();
  if (!text) throw new S.AppError('empty', 'We couldn’t hear anything. Please try again.');
  const p = one('SELECT name FROM patients WHERE id = ?', req.patientId);
  run(`INSERT INTO uploads (patient_id, kind, title, transcript, source, created_by, created_at) VALUES (?,?,?,?,?,?,?)`,
    req.patientId, 'voice', 'Voice note', text, 'patient', `${p.name} (app)`, nowISO());
  const flag = detectRedFlag(text);
  if (flag) {
    const todays = S.flagTodayUrgent(req.patientId, flag, `${p.name} (app)`);
    staffAlert('urgent_upload', 'critical', `Patient ${p.name} described a danger sign in a voice note (${flag}).${todays ? ` Today's token ${todays.token_no} is now marked URGENT.` : ''} Please call them.`, { patientId: req.patientId, appointmentId: todays?.id || null }, todays?.doctor_id || null);
  }
  emit('uploads', { patientId: req.patientId });
  res.json({ ok: true, transcript: text, redFlag: flag });
}));
r.get('/uploads/:id/file', sel, wrap((req, res) => {
  const u = one('SELECT * FROM uploads WHERE id = ? AND patient_id = ?', Number(req.params.id), req.patientId);
  if (!u?.file || !fs.existsSync(u.file)) throw new S.AppError('not_found', 'Not found.', 404);
  sendSafe(res, u);
}));

export function sendSafe(res, u) {
  res.setHeader('Content-Type', u.mime || 'application/octet-stream');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(u.file).pipe(res);
}

export { adherence };
export default r;
