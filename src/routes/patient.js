// Patient + family API (the installable app). Only APPROVED clinical content is ever returned.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { one, all, run, json, nowISO, DATA_DIR } from '../db.js';
import { clinicVoice, requireAssistantCredit } from '../voice-credits.js';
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
import { patientUpdates } from '../ask.js';
import { tr } from '../../public/js/patient-i18n.js';
import { spokenBookingChoice } from '../../public/js/spoken-choice.js';
import { assistantInput, assistantTurn, issueSpeech, takeSpeech } from '../assistant.js';
import { speechLocale } from '../assistant-language.js';
import { writeReport, readReport, discardReport } from '../report-storage.js';
import { textToSpeech } from '../sarvam.js';
import * as OTP from '../otp.js';
import * as V from '../visits.js';
import * as B from '../booking.js';
import QRCode from 'qrcode';
import { tx } from '../db.js';

const r = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sel = A.requireSelectedPatient;
// The evaluator can use the real patient app, but never uploads private reports into a disposable demo.
r.use((req,res,next) => {
  const s = A.patientSession(req);
  if (s && A.isExperienceGuest(s.phone) && req.method === 'POST' && req.path.startsWith('/uploads'))
    return res.status(403).json({error:'This is a fictional experience. Do not upload real medical information.'});
  next();
});

// Create a new temporary fictional identity, never impersonate existing patients.
r.get('/demo/status', (req,res) => res.json({ enabled: A.demoGuestAllowed(A.clinicIdFromReq(req)) }));
r.post('/demo', wrap((req,res) => {
  const clinicId = A.clinicIdFromReq(req);
  if (!A.demoGuestAllowed(clinicId)) throw new S.AppError('not_found','Demo unavailable.',404);
  if (Object.keys(req.body || {}).length) throw new S.AppError('bad_request','Demo access does not accept patient details.',400);
  const current = A.patientSession(req);
  if (current) {
    if (current.clinic_id === clinicId && A.isDemoGuest(current.phone)) return res.json({ok:true});
    throw new S.AppError('signed_in','Please sign out before starting the fictional demo.',409);
  }
  limitGuesses(req);
  const phone = 'demo-guest:' + randomUUID();
  const name = 'Demo visitor ' + randomUUID().slice(0,4).toUpperCase();
  const id = tx(() => {
    run('INSERT INTO phones (phone,pin_hash,clinic_id) VALUES (?,?,?)', phone, A.hashPin(randomUUID()), clinicId);
    return Number(run('INSERT INTO patients (phone,name,lang,created_at,clinic_id) VALUES (?,?,?,?,?)',phone,name,'en-IN',nowISO(),clinicId).lastInsertRowid);
  });
  A.startPatientSession(res,phone,id,clinicId);
  emit('patient',{id},{staff:true,clinicId});
  res.json({ok:true});
}));

r.post('/handoff', wrap((req, res) => {
  const token=String(req.body.token||'');
  const h=one('SELECT p.phone FROM handoffs h JOIN patients p ON p.id=h.patient_id WHERE h.token=?',token);
  const current=A.patientSession(req);
  if (A.isExperienceGuest(h?.phone) && current && !A.isDemoGuest(current.phone))
    throw new S.AppError('signed_in','Sign out of your real patient account before opening a fictional experience.',409);
  const out = A.redeemHandoff(res, token);
  emit('handoff', {}, { kiosk: true, clinicId: one('SELECT clinic_id FROM patients WHERE id = ?', out.patientId)?.clinic_id });
  res.json(out);
}));

r.post('/login', wrap((req, res) => {
  limitGuesses(req);
  const phone = String(req.body.phone || '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new S.AppError('bad_phone', 'Enter your 10-digit mobile number.');
  if (!A.validPin(req.body.pin)) throw new S.AppError('bad_pin', 'Enter your 4-digit PIN.');
  A.patientLogin(res, phone, String(req.body.pin), A.clinicIdFromReq(req));
  res.json({ ok: true });
}));
r.post('/logout', (req, res) => {
  A.patientLogout(req, res);
  res.json({ ok: true });
});

r.get('/me', A.requirePatient, (req, res) => {
  const s = req.patientSession;
  const people = all('SELECT id, name, age, lang FROM patients WHERE phone = ? AND clinic_id = ? ORDER BY id', s.phone, s.clinic_id);
  const phone = one('SELECT pin_plain_once FROM phones WHERE phone = ? AND clinic_id = ?', s.phone, s.clinic_id);
  res.json({
    clinic: clinicPublic(s.clinic_id),
    phoneLast4: A.isDemoGuest(s.phone) ? null : s.phone.slice(-4),
    demoGuest: A.isDemoGuest(s.phone),
    demo: A.demoGuestAllowed(s.clinic_id),
    experienceGuest: A.isExperienceGuest(s.phone),
    people,
    current: people.find((p) => p.id === s.patient_id) || null,
    needsPin: !!phone?.pin_plain_once,
    defaultPinLast4: A.defaultPinIsLast4(s.clinic_id),
    otp: OTP.otpStatus(s.clinic_id),
    voice: clinicVoice(s.clinic_id),
  });
});
r.post('/select', A.requirePatient, wrap((req, res) => {
  A.selectPatient(req, req.body.patientId);
  res.json({ ok: true });
}));
r.post('/pin', A.requirePatient, wrap((req, res) => {
  A.setPhonePin(req.patientSession.phone, String(req.body.pin || ''), req.patientSession.token, req.patientSession.clinic_id);
  res.json({ ok: true });
}));
// ---------- Phone sign-up / new-device sign-in / PIN reset, verified by OTP (Part 0 §0.5) ----------
// Per-IP limit on guessing endpoints (code and PIN checks); per-phone lockouts also apply.
const guesses = new Map();
function limitGuesses(req) {
  const ip = req.ip || 'unknown'; const now = Date.now();
  const list = (guesses.get(ip) || []).filter((t) => now - t < 15 * 60_000);
  if (list.length >= 30) throw new S.AppError('too_many', 'Too many tries from this network. Please wait 15 minutes.', 429, { retryInSec: 900 });
  list.push(now); guesses.set(ip, list);
  if (guesses.size > 5000) guesses.clear();
}
export const resetGuessLimits = () => guesses.clear();
const cleanPhone = (v) => String(v || '').replace(/\D/g, '').replace(/^(91|0)(?=[6-9]\d{9}$)/, '');
const hasPeople = (phone, clinicId) => !!one('SELECT 1 FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId);
const GENDERS = ['female', 'male', 'other'];
function profileInput(b) {
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (name.length < 2) throw new S.AppError('bad_name', 'Enter the patient’s name.', 400, { issues: { name: true } });
  const age = Number(b.age);
  if (!Number.isInteger(age) || age < 0 || age > 120) throw new S.AppError('bad_age', 'Enter the age in years (0 to 120).', 400, { issues: { age: true } });
  const gender = GENDERS.includes(b.gender) ? b.gender : null;
  const lang = LANGS.includes(b.lang) ? b.lang : 'en-IN';
  return { name, age, gender, lang };
}

r.get('/otp/status', (req, res) => {
  const clinicId = A.clinicIdFromReq(req);
  res.json({ ...OTP.otpStatus(clinicId), defaultPinLast4: A.defaultPinIsLast4(clinicId) });
});

r.post('/otp/start', wrap((req, res) => {
  const purpose = req.body.purpose === 'reset' ? 'reset' : 'signin';
  // Signed in and resetting: use this session's phone, never one typed by the client.
  const s = A.patientSession(req);
  const phone = purpose === 'reset' && s ? s.phone : cleanPhone(req.body.phone);
  const clinicId = purpose === 'reset' && s ? s.clinic_id : A.clinicIdFromReq(req);
  if (purpose === 'reset' && s) A.setCookie(res, 'bd_clinic', clinicId, 90 * 86400000);
  res.json(OTP.startOtp(phone, purpose, req.ip, clinicId));
}));

r.post('/otp/verify', wrap((req, res) => {
  limitGuesses(req);
  const clinicId = A.clinicIdFromReq(req);
  const v = OTP.verifyOtp(req.body.challengeId, String(req.body.code || ''), clinicId);
  if (v.purpose === 'signin' && hasPeople(v.phone, clinicId)) {
    // Known number on a new device: the verified code signs in. Family members on this phone are listed next.
    OTP.consumeProof(v.proof, 'signin', clinicId);
    const people = all('SELECT id FROM patients WHERE phone = ? AND clinic_id = ?', v.phone, clinicId);
    A.startPatientSession(res, v.phone, people.length === 1 ? people[0].id : null, clinicId);
    OTP.logOtp('patient.otp_signin', v.phone);
    return res.json({ ok: true, signedIn: true });
  }
  if (v.purpose === 'reset' && !hasPeople(v.phone, clinicId)) {
    OTP.consumeProof(v.proof, 'reset', clinicId);
    throw new S.AppError('unknown_phone', 'There is no profile on this number yet. Please sign up instead.', 404);
  }
  res.json({ ok: true, proof: v.proof, purpose: v.purpose, isNew: v.purpose === 'signin' });
}));

// New phone: first profile. The PIN starts as the last 4 digits of the mobile (demo/fictional-data clinics),
// or a PIN the person chooses; it can be changed later in the profile.
r.post('/signup', wrap((req, res) => {
  const clinicId = A.clinicIdFromReq(req);
  const phone = OTP.proofPhone(req.body.proof, 'signin', clinicId);
  if (!phone) throw new S.AppError('otp_proof', 'Your phone check has expired. Please verify your number again.', 401);
  const p = profileInput(req.body);
  const start = A.startingPin(phone, clinicId);
  const pin = req.body.pin ? String(req.body.pin) : start.pin;
  if (!A.validPin(pin)) throw new S.AppError('bad_pin', 'Choose a 4-digit PIN.');
  if (hasPeople(phone, clinicId)) throw new S.AppError('phone_exists', 'This number already has a profile. Please sign in.', 409);
  const id = tx(() => {
    OTP.consumeProof(req.body.proof, 'signin', clinicId);
    // A real-data clinic (random starting PIN) shows it once via needsPin; demo clinics start on the last 4 digits.
    const plainOnce = req.body.pin ? null : start.plainOnce;
    if (one('SELECT 1 FROM phones WHERE phone = ? AND clinic_id = ?', phone, clinicId)) run('UPDATE phones SET pin_hash = ?, pin_plain_once = ?, failed = 0, locked_until = 0 WHERE phone = ? AND clinic_id = ?', A.hashPin(pin), plainOnce, phone, clinicId);
    else run('INSERT INTO phones (phone, pin_hash, pin_plain_once, clinic_id) VALUES (?,?,?,?)', phone, A.hashPin(pin), plainOnce, clinicId);
    return Number(run('INSERT INTO patients (phone, name, age, gender, lang, created_at, clinic_id) VALUES (?,?,?,?,?,?,?)', phone, p.name, p.age, p.gender, p.lang, nowISO(), clinicId).lastInsertRowid);
  });
  A.startPatientSession(res, phone, id, clinicId);
  OTP.logOtp('patient.signup', phone);
  emit('patient', { id }, { staff: true, clinicId });
  res.json({ ok: true, patientId: id });
}));

// "Reset PIN" without the old PIN, after re-verifying the phone with a code. Other devices are signed out.
r.post('/pin/reset', wrap((req, res) => {
  const pin = String(req.body.pin || '');
  if (!A.validPin(pin)) throw new S.AppError('bad_pin', 'Choose a 4-digit PIN.');
  const clinicId = A.clinicIdFromReq(req);
  const s = A.patientSession(req);
  const phone = OTP.consumeProof(req.body.proof, 'reset', clinicId);
  run('UPDATE phones SET failed = 0, locked_until = 0 WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  A.setPhonePin(phone, pin, null, clinicId);
  const people = all('SELECT id FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  A.startPatientSession(res, phone, s?.phone === phone && s.clinic_id === clinicId && s.patient_id ? s.patient_id : people.length === 1 ? people[0].id : null, clinicId);
  OTP.logOtp('patient.pin_reset_self', phone);
  res.json({ ok: true });
}));

// Family on one phone: add another person. The phone number never merges people; same name twice is refused.
r.post('/people', A.requirePatient, wrap((req, res) => {
  if (A.isDemoGuest(req.patientSession.phone)) throw new S.AppError('demo_guest','Demo visitors use a single fictional profile.',403);
  const p = profileInput(req.body);
  const phone = req.patientSession.phone;
  const clinicId = req.patientSession.clinic_id;
  const key = p.name.toLowerCase();
  if (all('SELECT name FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId).some((x) => x.name.trim().toLowerCase() === key)) {
    throw new S.AppError('person_exists', 'Someone with this name is already on this phone. Choose them from the list.', 409);
  }
  if (all('SELECT id FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId).length >= 8) throw new S.AppError('too_many_people', 'One phone can hold up to 8 people.', 400);
  const id = Number(run('INSERT INTO patients (phone, name, age, gender, lang, created_at, clinic_id) VALUES (?,?,?,?,?,?,?)', phone, p.name, p.age, p.gender, p.lang, nowISO(), clinicId).lastInsertRowid);
  run('UPDATE patient_sessions SET patient_id = ? WHERE token = ?', id, req.patientSession.token);
  emit('patient', { id }, { staff: true, clinicId });
  res.json({ ok: true, patientId: id });
}));

r.post('/language', sel, wrap((req, res) => {
  if (!LANGS.includes(req.body.lang)) throw new S.AppError('bad_lang', 'Unknown language.');
  run('UPDATE patients SET lang = ? WHERE id = ?', req.body.lang, req.patientId);
  res.json({ ok: true });
}));
r.get('/events', A.requirePatient, (req, res) => subscribe(req, res, {
  kind: 'patient', patientIds: req.patientSession.patientIds,
  authorized: () => {
    const current = A.patientSession(req);
    return current?.clinic_id === req.patientSession.clinic_id
      && req.patientSession.patientIds.every((id) => current.patientIds.includes(id));
  },
}));

// ---------- Today ----------
r.get('/today', sel, (req, res) => {
  const today = todayISO();
  const clinicId = req.patientSession.clinic_id;
  const rows = all(`SELECT a.id FROM appointments a WHERE a.clinic_id = ? AND a.patient_id = ? AND a.date >= ? AND a.status NOT IN ('done','no_show')
    ORDER BY a.date, a.time LIMIT 5`, clinicId, req.patientId, today);
  const cancelled = all(`SELECT a.id FROM appointments a WHERE a.clinic_id = ? AND a.patient_id = ? AND a.date >= ? AND a.status = 'cancelled' ORDER BY a.date, a.time LIMIT 3`, clinicId, req.patientId, today);
  const appts = rows.map((x) => S.getAppointment(x.id, clinicId)).filter((a) => a && a.status !== 'cancelled').map((a) => ({
    id: a.id, date: a.date, time: a.time, label: a.label, token: a.token_no, doctor: a.doctor, doctorId: a.doctor_id, status: a.status, checkedIn: !!a.checked_in_at, canCancel: !a.checked_in_at && ['registered', 'vitals', 'waiting'].includes(a.status),
    urgent: !!a.red_flag, needsConfirmation: !!a.needs_confirmation, movedFrom: a.moved_from, moveReason: a.move_reason,
    wait: a.date === today ? S.waitFor(a.id) : null,
  }));
  const latestRx = one(`SELECT r.id, r.approved_at, d.name AS doctor FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id
    WHERE r.patient_id = ? AND r.status = 'approved' ORDER BY r.approved_at DESC LIMIT 1`, req.patientId);
  const meds = medsToday(req.patientId);
  res.json({
    today, appointments: appts,
    cancelled: cancelled.map((x) => S.getAppointment(x.id, clinicId)).filter(Boolean).map((a) => ({ id: a.id, date: a.date, label: a.label, doctor: a.doctor, reason: a.cancel_reason })),
    rxReadyToday: latestRx && new Date(latestRx.approved_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === today ? latestRx : null,
    nextMeds: meds.groups.find((g) => g.meds.some((m) => m.state === 'now')) || null,
    runningOut: meds.supply.filter((s) => s.alert),
    unread: one('SELECT COUNT(*) AS n FROM notices WHERE patient_id = ? AND read_at IS NULL', req.patientId).n,
  });
});

// "Show my QR": the visit QR the desk scans. Opaque code only.
r.get('/appointments/:id/qr', sel, wrap(async (req, res) => {
  const v = V.visitCodeFor(Number(req.params.id), req.patientId);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...v, svg: await QRCode.toString(v.payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
}));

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
  const out = S.reschedule(a.id, { date: req.body.date, time: req.body.time }, { name: `${a.patient} (patient app)`, role: 'patient', clinic_id: a.clinic_id }, { byPatient: true });
  res.json({ appointment: out });
}));

// US-7.5 (should): book a follow-up from the app with the same doctor.
// Calendar booking: today + 14 days, free slots only (the clinic's walk-in share is kept back).
r.get('/book/options', sel, (req, res) => {
  const last = one(`SELECT doctor_id FROM appointments WHERE patient_id = ? AND status = 'done' ORDER BY date DESC LIMIT 1`, req.patientId);
  const doctors = S.activeDoctors(req.patientSession.clinic_id).map((d) => ({ id: d.id, name: d.name, speciality: d.speciality }));
  const asked = Number(req.query.doctor);
  const doctorId = doctors.some((d) => d.id === asked) ? asked : (doctors.find((d) => d.id === last?.doctor_id)?.id || doctors[0]?.id);
  res.json({ doctors, doctorId, days: doctorId ? B.onlineDays(doctorId) : [] });
});
// One booking path for the calendar and for a confirmed Sahayak voice proposal.
const patientSpeechScope = (req) => ({
  actor: 'patient:' + req.patientId, clinicId: req.patientSession.clinic_id,
  sessionToken: req.patientSession.token,
});
const spokenSlot = (slot, lang) => {
  const date = new Date(slot.date + 'T' + slot.time + ':00+05:30');
  return new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long',
    hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(date);
};
const patientSpeech = (req, text, lang) => req.query.audio === 'deferred'
  ? { speechText: text, ...issueSpeech(text, lang, patientSpeechScope(req)) } : {};
r.post('/voice/speech/:ticket', sel, wrap(async (req, res) => {
  res.json(await takeSpeech(req.params.ticket, patientSpeechScope(req)));
}));
r.post('/book', sel, wrap((req, res) => {
  const doctorId = Number(req.body.doctorId);
  const date = String(req.body.date || '');
  const time = String(req.body.time || '');
  if (req.body.offerId && !req.body.recover) {
    const entry = patientOffers.get(req.patientSession.token);
    if (entry?.id !== req.body.offerId || entry.patientId !== req.patientId || entry.until < Date.now() ||
        !entry.proposals.some((slot) => slot.doctorId === doctorId && slot.date === date && slot.time === time)) {
      throw new S.AppError('booking_offer_expired', 'That offer changed. Ask for current times before confirming.', 409);
    }
  }
  // On an explicit recovery request, return the exact existing booking for this patient.
  // Never treat a different time or another patient's booking as confirmation.
  const recovered = req.body.via === 'voice' && req.body.recover === true && one(
    `SELECT id FROM appointments WHERE clinic_id = ? AND patient_id = ? AND doctor_id = ?
      AND date = ? AND time = ? AND source = 'app' AND status NOT IN ('cancelled','no_show')`,
    req.patientSession.clinic_id, req.patientId, doctorId, date, time);
  if (req.body.recover === true && !recovered) throw new S.AppError('booking_unconfirmed', 'The selected booking could not be verified. Check your appointments before trying again.', 409);
  const a = recovered ? S.getAppointment(recovered.id, req.patientSession.clinic_id) :
    B.bookFromApp(req.patientId, { doctorId, date, time, reason: req.body.reason, via: req.body.via === 'voice' ? 'voice' : 'calendar' });
  const lang = speechLocale('', null, req.query.lang);
  const text = tr(lang, 'bookedTitle') + '. ' + a.doctor + '. ' + spokenSlot(a, lang) + '.';
  res.json({ appointment: { id: a.id, token: a.token_no, doctor: a.doctor, date: a.date, time: a.time, label: a.label },
    ...(recovered ? { recovered: true } : {}), ...patientSpeech(req, text, lang) });
}));
r.post('/appointments/:id/cancel', sel, wrap((req, res) => {
  B.cancelFromApp(req.patientId, Number(req.params.id));
  res.json({ ok: true });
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
        id: sx.id, version: sx.version,
        items: sx.items.map(({ drug, strength, form, dose_pattern, food, days, quantity }) => ({ drug, strength, form, dose_pattern, food, days, quantity })),
        advice: sx.advice, tests: sx.tests, follow_up_date: sx.follow_up_date, approved_at: sx.approved_at,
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
  res.sendFile(cur.voice_file, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' }, acceptRanges: true, lastModified: true });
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

// Short-lived proposals are bound to the selected patient and login session.
const patientOffers = new Map();
function offer(req, proposals) {
  const now = Date.now();
  for (const [token, entry] of patientOffers) if (entry.until < now) patientOffers.delete(token);
  if (patientOffers.size >= 128 && !patientOffers.has(req.patientSession.token)) return null;
  const id = randomUUID();
  patientOffers.set(req.patientSession.token, { id, patientId: req.patientId, proposals, until: now + 300_000 });
  return id;
}
function offerSpeech(proposals, lang) {
  const sameDay = proposals.every((slot) => slot.date === proposals[0].date);
  const time = new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const when = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const instant = (slot) => new Date(slot.date + 'T' + slot.time + ':00+05:30');
  const options = proposals.map((slot, i) => (i + 1) + '. ' + (sameDay ? time.format(instant(slot)) : spokenSlot(slot, lang)));
  return (sameDay ? when.format(instant(proposals[0])) + '. ' : '') + options.join('. ') + '. ' + tr(lang, 'assistantSelect');
}
// ---------- Ask (voice or text) ----------
r.post('/ask', sel, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  if (Buffer.isBuffer(req.body) || !A.demoGuestAllowed(req.patientSession.clinic_id)) requireAssistantCredit(req.patientSession.clinic_id);
  const input = await assistantInput(req.body, req.patientSession.clinic_id);
  if (input.providerDown) return res.json({ status: 'unclear', providerDown: true });
  const p = one('SELECT lang FROM patients WHERE id = ?', req.patientId);
  input.replyLang = speechLocale(input.text, input.sttLang, req.query.lang || p.lang);
  const out = await assistantTurn({ kind: 'patient', patientId: req.patientId }, input);
  const proposals = out.proposals || [];
  const offerId = proposals.length ? offer(req, proposals) : null;
  if (!offerId) patientOffers.delete(req.patientSession.token);
  const speechText = proposals.length ? [proposals[0].doctor + '.', offerSpeech(proposals, input.replyLang)].join(' ') : out.text;
  const deferred = req.query.audio === 'deferred';
  const audio = !deferred && clinicVoice(req.patientSession.clinic_id).tts && speechText && req.query.voice !== '0'
    ? await textToSpeech(speechText, input.replyLang) : null;
  res.json({ heard: input.text, ...out, offerId, lang: input.replyLang, sttMs: input.sttMs, audio,
    ...(deferred ? patientSpeech(req, speechText, input.replyLang) : { text: speechText }) });
}));
r.get('/voice/status', A.requirePatient, (req, res) => res.json(clinicVoice(req.patientSession.clinic_id)));
r.post('/ask/reply', sel, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  if (Buffer.isBuffer(req.body) || !A.demoGuestAllowed(req.patientSession.clinic_id)) requireAssistantCredit(req.patientSession.clinic_id);
  const input = await assistantInput(req.body, req.patientSession.clinic_id);
  const p = one('SELECT lang FROM patients WHERE id = ?', req.patientId);
  input.replyLang = speechLocale(input.text, input.sttLang, req.query.lang || p.lang);
  if (detectRedFlag(input.text)) {
    const answer = await assistantTurn({ kind: 'patient', patientId: req.patientId }, input);
    return res.json({ heard: input.text, answer: { ...answer, lang: input.replyLang }, ...patientSpeech(req, answer.text, input.replyLang) });
  }
  const heard = { heard: input.text, providerDown: input.providerDown, lang: input.replyLang, sttMs: input.sttMs };
  if (!input.providerDown && req.query.offer) {
    const entry = patientOffers.get(req.patientSession.token);
    if (entry?.id !== req.query.offer || entry.patientId !== req.patientId || entry.until < Date.now()) {
      throw new S.AppError('booking_offer_expired', 'Those times have expired. Ask for new times.', 409);
    }
    const selected = /^\d$/.test(req.query.selected ?? '') ? Number(req.query.selected) : null;
    const choice = spokenBookingChoice(input.text, { count: entry.proposals.length, selected });
    if (choice.kind === 'select') {
      const slot = entry.proposals[choice.index];
      const line = slot.doctor + '. ' + spokenSlot(slot, input.replyLang) + '. ' + tr(input.replyLang, 'assistantConfirm');
      return res.json({ ...heard, choice, ...patientSpeech(req, line, input.replyLang) });
    }
    if (choice.kind === 'cancel') patientOffers.delete(req.patientSession.token);
    if (choice.kind === 'unclear') {
      const requested = B.parseBookingRequest(input.text, req.patientId);
      if ((requested.date || requested.part || requested.doctorFrom === 'named') &&
          !/\b(?:not|don.t|never|unless|if|but)\b|వద్దు|नहीं|ಬೇಡ/iu.test(input.text)) {
        const previous = entry.proposals[selected] || entry.proposals[0];
        const { proposals } = B.proposeSlots(req.patientId, input.text, previous);
        if (proposals.length) {
          const id = offer(req, proposals);
          const text = offerSpeech(proposals, input.replyLang);
          return res.json({ ...heard, replacement: { intent: 'book', status: 'answer', proposals,
            offerId: id, text: tr(input.replyLang, 'assistantSelect'), lang: input.replyLang, action: { type: 'book' } },
            ...patientSpeech(req, text, input.replyLang) });
        }
      }
      return res.json({ ...heard, choice, ...patientSpeech(req, tr(input.replyLang, selected == null ? 'assistantSelect' : 'assistantConfirm'), input.replyLang) });
    }
    return res.json({ ...heard, choice });
  }
  res.json({ heard: input.text, providerDown: input.providerDown, lang: input.replyLang });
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
const reportDir = path.join(DATA_DIR, 'uploads');
const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
r.post('/uploads', sel, express.raw({ type: ['image/jpeg', 'image/png', 'application/pdf'], limit: '10mb' }), wrap(async (req, res) => {
  const mime = req.headers['content-type'];
  if (!MIME[mime]) throw new S.AppError('bad_type', 'Only photos (JPG, PNG) or PDF files.', 415);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new S.AppError('empty', 'The file is empty.');
  // Trust the bytes, not the label: JPEG FF D8 FF, PNG 89 50 4E 47, PDF %PDF.
  const b = req.body;
  const real = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'image/png' : b.subarray(0, 4).toString('ascii') === '%PDF' ? 'application/pdf' : null;
  if (real !== mime) throw new S.AppError('bad_file', 'This file looks damaged or isn’t really a photo or PDF. Please try another.', 415);
  let title;
  try {
    title = decodeURIComponent(String(req.headers['x-title'] || 'Report')).slice(0, 80);
  } catch {
    throw new S.AppError('bad_title', 'Enter a valid title for the report.');
  }
  const p = one('SELECT name FROM patients WHERE id = ?', req.patientId);
  const owner = { clinicId: req.patientSession.clinic_id, patientId: req.patientId };
  const file = await writeReport(req.body, { ...owner, directory: reportDir, extension: MIME[mime] });
  try {
    run(`INSERT INTO uploads (patient_id, kind, title, file, mime, size, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      req.patientId, mime === 'application/pdf' ? 'pdf' : 'image', title, file, mime, req.body.length, 'patient', `${p.name} (app)`, nowISO());
  } catch (error) {
    await discardReport(file, owner).catch(() => console.warn('Unable to discard an unlinked report.'));
    throw error;
  }
  emit('uploads', { patientId: req.patientId }, { staff: true, clinicId: req.patientSession.clinic_id });
  res.json({ ok: true });
}));
r.post('/uploads/voice', sel, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  requireAssistantCredit(req.patientSession.clinic_id);
  if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
  const rate = req.body.length > 44 ? req.body.readUInt32LE(28) : 0; // bytes per second from the WAV header
  if (rate && (req.body.length - 44) / rate > 62) throw new S.AppError('too_long', 'Voice notes can be up to 60 seconds.', 413);
  const stt = await speechToText(req.body, req.patientSession.clinic_id); // audio is never written to disk
  const text = String(stt.transcript || '').trim();
  if (!text) throw new S.AppError('empty', 'We couldn’t hear anything. Please try again.');
  const p = one('SELECT name FROM patients WHERE id = ?', req.patientId);
  run(`INSERT INTO uploads (patient_id, kind, title, transcript, source, created_by, created_at) VALUES (?,?,?,?,?,?,?)`,
    req.patientId, 'voice', 'Voice note', text, 'patient', `${p.name} (app)`, nowISO());
  const flag = detectRedFlag(text);
  if (flag) {
    const todays = S.flagTodayUrgent(req.patientId, flag, `${p.name} (app)`);
    staffAlert('urgent_upload', 'critical', `Patient ${p.name} described a danger sign in a voice note (${flag}).${todays ? ` Today's token ${todays.token_no} is now marked URGENT.` : ''} Please call them.`, { patientId: req.patientId, appointmentId: todays?.id || null }, todays?.doctor_id || null, req.patientSession.clinic_id);
  }
  emit('uploads', { patientId: req.patientId }, { staff: true, clinicId: req.patientSession.clinic_id });
  res.json({ ok: true, transcript: text, redFlag: flag });
}));
r.get('/uploads/:id/file', sel, wrap(async (req, res) => {
  const upload = one('SELECT * FROM uploads WHERE id = ? AND patient_id = ?', Number(req.params.id), req.patientId);
  if (!upload?.file || !(await sendSafe(res, upload, req.patientSession.clinic_id))) throw new S.AppError('not_found', 'Not found.', 404);
}));

export async function sendSafe(res, upload, clinicId) {
  const data = await readReport(upload.file, { clinicId, patientId: upload.patient_id, directory: reportDir });
  if (!data) return false;
  res.setHeader('Content-Type', upload.mime || 'application/octet-stream');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
  return true;
}

export { adherence };
export default r;
