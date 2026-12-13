// Staff API: owner, doctor, desk. Every route checks the role server-side.
import express from 'express';
import { directory, directoryDetail } from '../patient-directory.js';
import { otpStatus } from '../otp.js';
import * as V from '../visits.js';
import { walkinPct, setWalkinPct } from '../booking.js';
import QRCode from 'qrcode';
import { one, all, run, json, audit, nowISO, track } from '../db.js';
import { clinicVoice, requireAssistantCredit, requestVoiceTopup } from '../voice-credits.js';
import { keys, config } from '../config.js';
import * as S from '../schedule.js';
import { requireStaff, staffFromReq, staffLogin, setCookie, clearCookie, readCookie, canActForDoctor, canSeePatient, staffList, resetPhonePin, changeStaffPin, clinicIdFromReq, demoGuestAllowed } from '../auth.js';
import { clinicPublic, saveClinic, listDoctors, saveDoctor, listStaff, saveStaff } from '../clinic.js';
import { registerVisit, peopleOnPhone, patientCard, addVitals, validPhone } from '../patients.js';
import { parseVitals, vitalWarnings } from '../understand.js';
import * as RX from '../rx.js';
import * as CS from '../consult.js';
import * as BILL from '../billing.js';
import { adherence, activeItems } from '../meds.js';
import { subscribe, emit } from '../events.js';
import { alertRow, staffAlert } from '../notices.js';
import { detectRedFlag } from '../safety.js';
import { speechToText } from '../sarvam.js';
import { assistantInput, assistantTurn, staffVoiceResponse, takeStaffSpeech } from '../assistant.js';
import { speechLocale } from '../assistant-language.js';
import { seed } from '../seed.js';
import { todayISO, addDaysISO, label12, dayLabel } from '../time.js';
import { LANG_EN, PENDING_REVIEW } from '../lang.js';
import * as VA from '../actions.js';
import { patientUpdates } from '../ask.js';

const r = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const staffAny = requireStaff();
const deskOrOwner = requireStaff('owner', 'desk');
const ownerOnly = requireStaff('owner');
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateParam = (d) => (ISO_DATE.test(d || '') ? d : todayISO());

function forbidUnlessDoctor(staff, doctorId) {
  if (!canActForDoctor(staff, doctorId)) throw new S.AppError('forbidden', 'You can only manage your own schedule.', 403);
}
const visibleDoctorIds = (staff, requested) => {
  if (staff.role === 'doctor') return [staff.doctor_id];
  const ids = requested ? String(requested).split(',').map(Number).filter(Boolean) : S.activeDoctors(staff.clinic_id).map((d) => d.id);
  return ids.filter((id) => canActForDoctor(staff, id));
};

// ---------- public bits for the sign-in screen ----------
// Which clinic to show on the sign-in screen: from the /clinic/:slug or /c/:key routing cookie
// (see server.js), default clinic 1 if absent - routing only, never an authorization decision.
r.get('/public/clinic', (req, res) => {
  const clinicId = clinicIdFromReq(req);
  res.json({ clinic: clinicPublic(clinicId), staff: staffList(clinicId), voice: { stt: keys.sarvam, tts: keys.sarvam, llm: keys.llm }, demo: demoGuestAllowed(clinicId), today: todayISO() });
});

// ---------- auth ----------
r.post('/staff/login', wrap((req, res) => {
  const t = staffLogin(Number(req.body.staffId), String(req.body.pin || ''), clinicIdFromReq(req));
  setCookie(res, 'bd_staff', t, 12 * 3600 * 1000);
  const me = one('SELECT id, name, role, doctor_id, must_change_pin FROM staff WHERE id = ?', Number(req.body.staffId));
  res.json({ ok: true, me: { ...me, must_change_pin: !!me.must_change_pin } });
}));
r.post('/staff/pin', staffAny, wrap((req, res) => {
  changeStaffPin(req.staff.id, String(req.body.current || ''), String(req.body.pin || ''));
  // Sign out this user's other devices; keep the current one.
  run('DELETE FROM staff_sessions WHERE staff_id = ? AND token != ?', req.staff.id, readCookie(req, 'bd_staff') || '');
  res.json({ ok: true });
}));
r.post('/staff/logout', (req, res) => {
  const t = readCookie(req, 'bd_staff');
  if (t) run('DELETE FROM staff_sessions WHERE token = ?', t);
  clearCookie(res, 'bd_staff');
  res.json({ ok: true });
});
r.get('/staff/me', staffAny, (req, res) => res.json({ me: req.staff, clinic: clinicPublic(req.staff.clinic_id), voice: clinicVoice(req.staff.clinic_id, { owner: req.staff.role === 'owner' }), demo: demoGuestAllowed(req.staff.clinic_id), today: todayISO() }));
r.get('/staff/events', staffAny, (req, res) => subscribe(req, res, {
  kind: 'staff', clinicId: req.staff.clinic_id,
  authorized: () => {
    const current = staffFromReq(req);
    return current?.clinic_id === req.staff.clinic_id && !current.must_change_pin;
  },
}));

// ---------- doctors, calendar, slots ----------
r.get('/doctors', staffAny, (req, res) => {
  const today = todayISO();
  res.json({ doctors: listDoctors(req.staff.clinic_id).map((d) => ({ ...d, status: S.doctorStatus(d.id, today), workingToday: S.isWorkingDay(d.id, today) })) });
});

r.get('/calendar', staffAny, (req, res) => {
  const date = dateParam(req.query.date);
  res.json({ date, today: todayISO(), label: dayLabel(date), columns: S.calendar(date, visibleDoctorIds(req.staff, req.query.doctors)) });
});

r.get('/calendar/week', staffAny, wrap((req, res) => {
  const doctorId = req.staff.role === 'doctor' ? req.staff.doctor_id : Number(req.query.doctor) || S.activeDoctors(req.staff.clinic_id)[0]?.id;
  forbidUnlessDoctor(req.staff, doctorId);
  const start = dateParam(req.query.start);
  res.json({ doctorId, start, days: S.weekCounts(doctorId, start).map((d) => ({ ...d, label: dayLabel(d.date) })) });
}));

r.get('/slots', staffAny, (req, res) => {
  const doctorId = Number(req.query.doctor);
  const date = dateParam(req.query.date);
  forbidUnlessDoctor(req.staff, doctorId);
  const { slots } = S.daySlots(doctorId, date);
  res.json({ date, slots: slots.filter((s) => s.state === 'free').map((s) => ({ time: s.time, label: s.label })) });
});

// ---------- blocks ----------
r.post('/blocks/preview', staffAny, wrap((req, res) => {
  const { doctorId, date, start, end } = req.body;
  forbidUnlessDoctor(req.staff, doctorId);
  const affected = all(`SELECT a.id, a.time, a.token_no, a.red_flag, p.name AS patient FROM appointments a JOIN patients p ON p.id = a.patient_id
    WHERE a.doctor_id = ? AND a.date = ? AND a.time >= ? AND a.time < ? AND a.status IN ('registered','vitals','waiting') ORDER BY a.time`, doctorId, date, start, end);
  res.json({ affected: affected.map((a) => ({ ...a, label: label12(a.time) })) });
}));
r.post('/blocks', staffAny, wrap((req, res) => {
  forbidUnlessDoctor(req.staff, req.body.doctorId);
  res.json(S.blockRange({ ...req.body, doctorId: Number(req.body.doctorId) }, req.staff));
}));
r.delete('/blocks/:id', staffAny, wrap((req, res) => {
  const b = one(`SELECT b.* FROM blocks b JOIN doctors d ON d.id = b.doctor_id
    WHERE b.id = ? AND d.clinic_id = ?`, Number(req.params.id), req.staff.clinic_id);
  if (!b) throw new S.AppError('not_found', 'Block not found.', 404);
  forbidUnlessDoctor(req.staff, b.doctor_id);
  S.unblock(b.id, req.staff);
  res.json({ ok: true });
}));

// "Done for today" with patients still waiting: block the rest of the day (moves them, in order).
r.post('/doctors/:id/status', staffAny, wrap((req, res) => {
  const id = Number(req.params.id);
  forbidUnlessDoctor(req.staff, id);
  res.json(S.setDoctorStatus(id, req.body.status, req.body.delay, req.staff));
}));

// ---------- queue ----------
r.get('/queue', staffAny, wrap((req, res) => {
  const date = dateParam(req.query.date);
  res.json({ date, queues: visibleDoctorIds(req.staff, req.query.doctors).map((id) => S.queue(id, date)) });
}));

// ---------- registration + appointments ----------
r.get('/patients/lookup', deskOrOwner, (req, res) => {
  const phone = String(req.query.phone || '').replace(/\D/g, '');
  if (!validPhone(phone)) return res.json({ people: [] });
  res.json({
    people: peopleOnPhone(phone, req.staff.clinic_id).map((p) => {
      const c = patientCard(p.id, req.staff.clinic_id);
      return { id: c.id, name: c.name, age: c.age, gender: c.gender, lang: c.lang, lastVisit: c.lastVisit, visits: c.visits, medicines: c.medicines, allergies: c.allergies, allergies_status: c.allergies_status };
    }),
  });
});

r.get('/patients/directory', deskOrOwner, wrap((req, res) => res.json(directory(req.staff.clinic_id, req.query))));
r.get('/patients/directory/:id', deskOrOwner, wrap((req, res) => res.json(directoryDetail(req.staff.clinic_id, Number(req.params.id), req.query.page))));

r.get('/patients/search', deskOrOwner, (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 80);
  if (query.length < 2) return res.json({ people: [] });
  const digits = query.replace(/\D/g, '');
  const clinicId = req.staff.clinic_id;
  const people = all(`SELECT id, name, age, substr(phone, -4) AS phoneLast4 FROM patients
    WHERE clinic_id = ? AND (${validPhone(digits) ? 'phone = ?' : 'instr(lower(name), lower(?)) > 0'})
    ORDER BY name, id LIMIT 20`, clinicId, validPhone(digits) ? digits : query);
  for (const person of people) {
    person.visits = all(`SELECT a.id, a.date, a.time, a.status, a.token_no, d.name AS doctor
      FROM appointments a JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id
      WHERE a.clinic_id = ? AND a.patient_id = ? ORDER BY a.date DESC, a.time DESC LIMIT 5`, clinicId, person.id);
  }
  res.json({ people });
});

// Typed registrations get the same danger-sign rules as voice (US-3.7 AC3).
r.get('/safety/check', staffAny, (req, res) => res.json({ flag: detectRedFlag(String(req.query.text || '')) }));

r.post('/appointments', deskOrOwner, wrap((req, res) => {
  const b = req.body;
  const v = b.vitalsText ? { ...parseVitals(b.vitalsText), ...(b.vitals || {}) } : b.vitals;
  const flag = detectRedFlag([b.complaint, b.duration, b.notes].filter(Boolean).join(' ')) || (b.redFlag ? String(b.redFlag) : null);
  const out = registerVisit({ ...b, vitals: v, redFlag: flag, source: 'desk' }, req.staff);
  if (flag) {
    staffAlert('urgent', 'critical', `URGENT at the desk: ${flag}. Patient: ${b.name}. Token ${out.appointment.token_no} is at the top of ${out.appointment.doctor}'s queue.`,
      { appointmentId: out.appointment.id, flag }, out.appointment.doctor_id, req.staff.clinic_id);
  }
  res.json(out);
}));

function apptDetail(id, staff) {
  const a = S.getAppointment(id, staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  if (staff.role === 'doctor' && a.doctor_id !== staff.doctor_id) throw new S.AppError('forbidden', 'Not your patient.', 403);
  const intake = one('SELECT * FROM intakes WHERE appointment_id = ?', id);
  const vitals = all('SELECT * FROM vitals WHERE appointment_id = ? ORDER BY created_at DESC', id);
  const rx = RX.currentRx(id);
  const ph = one('SELECT first_login_at, pin_plain_once FROM phones WHERE phone = ? AND clinic_id = ?', a.phone, staff.clinic_id);
  return {
    appointment: { ...a, wait: S.waitFor(id) },
    intake: intake && { ...intake, medicines: json(intake.medicines, []), transcript: json(intake.transcript, []), unsure: json(intake.unsure, []) },
    vitals: vitals.map((v) => ({ ...v, warnings: vitalWarnings(v) })),
    approvedRx: rx.approved ? (() => { const vs = RX.prepareVoice(rx.approved.id); return { id: rx.approved.id, version: rx.approved.version, voice_status: vs.status, voice_url: vs.status === 'ready' ? `/media/rx/${rx.approved.id}.wav?k=${vs.key}` : null, voice_text: vs.text, voice_lang: vs.lang }; })() : null,
    app: { loggedIn: !!ph?.first_login_at, printablePin: staff.role === 'doctor' ? null : ph?.pin_plain_once || null },
  };
}
r.get('/appointments/:id', staffAny, wrap((req, res) => res.json(apptDetail(Number(req.params.id), req.staff))));

r.post('/appointments/:id/status', staffAny, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  res.json(S.setStatus(a.id, req.body.status, req.staff));
}));
r.post('/appointments/:id/cancel', deskOrOwner, wrap((req, res) => {
  if (!String(req.body.reason || '').trim()) throw new S.AppError('reason_required', 'Give a reason for cancelling.');
  res.json(S.cancel(Number(req.params.id), String(req.body.reason).trim(), req.staff));
}));
r.post('/appointments/:id/reschedule', deskOrOwner, wrap((req, res) => res.json(S.reschedule(Number(req.params.id), req.body, req.staff))));
r.post('/appointments/:id/vitals', staffAny, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  const v = req.body.text ? { ...parseVitals(req.body.text), ...clean(req.body) } : clean(req.body);
  const saved = addVitals(a.patient_id, a.id, v, 'desk', req.staff);
  if (!saved) throw new S.AppError('empty', 'No vitals found. Try “BP 130 by 80, sugar 140, weight 65”.');
  track('vitals', { role: req.staff.role, clinicId: req.staff.clinic_id, outcome: req.body.via === 'voice' ? 'voice' : 'manual' });
  if (!a.checked_in_at) S.checkIn(a.id, req.staff);
  if (a.status === 'registered') S.setStatus(a.id, 'vitals', req.staff);
  res.json({ vitals: saved });
}));
const clean = (b) => Object.fromEntries(['bp_sys', 'bp_dia', 'sugar', 'weight'].filter((k) => b[k] !== undefined && b[k] !== '').map((k) => [k, b[k]]));
r.post('/appointments/:id/reset-pin', deskOrOwner, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Not found.', 404);
  if (!a.phone) throw new S.AppError('no_phone', 'This patient has no mobile number on file.', 409);
  res.json({ pin: resetPhonePin(a.phone, req.staff) });
}));

// ---------- doctor workspace ----------
function consultData(id, staff, markGlance = true) {
  const a = S.getAppointment(id, staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  if (staff.role === 'desk') throw new S.AppError('forbidden', 'Clinical details are for doctors.', 403);
  if (staff.role === 'doctor' && a.doctor_id !== staff.doctor_id) throw new S.AppError('forbidden', 'Not your patient.', 403);
  if (markGlance && !a.glance_opened_at && staff.doctor_id === a.doctor_id) run('UPDATE appointments SET glance_opened_at = ? WHERE id = ?', nowISO(), id);
  const p = one('SELECT * FROM patients WHERE id = ?', a.patient_id);
  const intake = one('SELECT * FROM intakes WHERE appointment_id = ?', id);
  const today = all('SELECT * FROM vitals WHERE appointment_id = ? ORDER BY created_at DESC', id)[0] || null;
  const trend = all(`SELECT v.*, a.date FROM vitals v LEFT JOIN appointments a ON a.id = v.appointment_id WHERE v.patient_id = ? ORDER BY v.created_at DESC LIMIT 6`, a.patient_id).reverse();
  const history = all(`SELECT a.id, a.date, a.time, a.status, d.name AS doctor, i.complaint, i.duration,
      (SELECT diagnosis_note FROM prescriptions r WHERE r.appointment_id = a.id AND r.status = 'approved' ORDER BY version DESC LIMIT 1) AS diagnosis_note,
      (SELECT items FROM prescriptions r WHERE r.appointment_id = a.id AND r.status = 'approved' ORDER BY version DESC LIMIT 1) AS rx_items,
      (SELECT advice FROM prescriptions r WHERE r.appointment_id = a.id AND r.status = 'approved' ORDER BY version DESC LIMIT 1) AS advice,
      (SELECT follow_up_date FROM prescriptions r WHERE r.appointment_id = a.id AND r.status = 'approved' ORDER BY version DESC LIMIT 1) AS follow_up_date
    FROM appointments a JOIN doctors d ON d.id = a.doctor_id LEFT JOIN intakes i ON i.appointment_id = a.id
    WHERE a.patient_id = ? AND a.id != ? AND a.status = 'done' ORDER BY a.date DESC, a.time DESC LIMIT 12`, a.patient_id, id)
    .map((h) => ({ ...h, rx_items: json(h.rx_items, []) }));
  // Follow-up compliance: did they come back by the follow-up date the doctor set?
  const followUps = history.filter((h) => h.follow_up_date).map((h) => {
    const nextVisit = all("SELECT date FROM appointments WHERE patient_id = ? AND date > ? AND status IN ('done','registered','vitals','waiting','with_doctor','rx_pending') ORDER BY date LIMIT 1", a.patient_id, h.date)[0];
    const state = !nextVisit ? (h.follow_up_date < todayISO() ? 'missed' : 'upcoming') : nextVisit.date <= addDaysISO(h.follow_up_date, 3) ? 'on_time' : 'late';
    return { from: h.date, due: h.follow_up_date, came: nextVisit?.date || null, state };
  });
  const notes = all('SELECT n.*, s.name AS author FROM notes n LEFT JOIN staff s ON s.id = n.author_id WHERE n.patient_id = ? ORDER BY n.created_at DESC LIMIT 10', a.patient_id);
  const uploads = all('SELECT id, kind, title, mime, size, transcript, source, created_by, created_at, opened_at FROM uploads WHERE patient_id = ? ORDER BY created_at DESC', a.patient_id);
  const lastRx = one(`SELECT * FROM prescriptions WHERE patient_id = ? AND status IN ('approved','superseded') AND appointment_id != ? ORDER BY approved_at DESC LIMIT 1`, a.patient_id, id);
  const canPrescribe = staff.doctor_id === a.doctor_id;
  const rx = RX.currentRx(id);
  return {
    appointment: { ...a, wait: S.waitFor(id) },
    patient: { id: p.id, name: p.name, age: p.age, gender: p.gender, lang: p.lang, langName: LANG_EN[p.lang], phoneLast4: p.phone?.slice(-4), conditions: p.conditions, allergies: p.allergies, allergies_status: p.allergies_status, medicines: json(p.medicines, []), langPendingReview: !!PENDING_REVIEW[p.lang] },
    intake: intake && { ...intake, medicines: json(intake.medicines, []), transcript: json(intake.transcript, []), unsure: json(intake.unsure, []) },
    vitalsToday: today && { ...today, warnings: vitalWarnings(today) },
    trend,
    history,
    followUps,
    adherence: adherence(a.patient_id),
    notes,
    uploads,
    lastRx: lastRx ? { ...RX.shape(lastRx), doctor: one('SELECT name FROM doctors WHERE id = ?', lastRx.doctor_id).name } : null,
    rx: canPrescribe ? rx : { ...rx, draft: null, versions: rx.versions.filter((version) => version.status !== 'draft') },
    canPrescribe,
    updates: patientUpdates(a.patient_id, history[0] ? `${history[0].date}T00:00:00` : null),
    recording: CS.current(a.id),
  };
}
r.get('/consult/:id', requireStaff('doctor', 'owner'), wrap((req, res) => res.json(consultData(Number(req.params.id), req.staff))));

r.post('/consult/:id/call', requireStaff('doctor', 'owner'), wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  S.setStatus(a.id, 'with_doctor', req.staff);
  res.json(consultData(a.id, req.staff));
}));
r.post('/consult/:id/rx/draft', requireStaff('doctor', 'owner'), wrap((req, res) => res.json({ rx: RX.ensureDraft(Number(req.params.id), req.staff) })));
r.post('/consult/:id/rx/same', requireStaff('doctor', 'owner'), wrap((req, res) => res.json(RX.sameAsLast(Number(req.params.id), req.staff))));
r.post('/consult/:id/rx/dictate', requireStaff('doctor', 'owner'), express.raw({ type: 'audio/*', limit: '6mb' }), wrap(async (req, res) => {
  RX.prescribingVisit(Number(req.params.id), req.staff);
  let text = req.body?.text;
  let stt = null;
  if (Buffer.isBuffer(req.body)) {
    requireAssistantCredit(req.staff.clinic_id);
    if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
    const t0 = Date.now();
    stt = await speechToText(req.body, req.staff.clinic_id);
    stt.ms = Date.now() - t0;
    text = stt.transcript;
  }
  if (!String(text || '').trim()) throw new S.AppError('empty', 'I didn’t catch that. Please dictate again, or add the medicine by typing.');
  const out = await RX.dictate(Number(req.params.id), text, req.staff);
  res.json({ ...out, heard: text, sttMs: stt?.ms ?? null });
}));
r.put('/rx/:id', requireStaff('doctor', 'owner'), wrap((req, res) => res.json({ rx: RX.saveDraft(Number(req.params.id), req.body, req.staff) })));
r.post('/rx/:id/approve', requireStaff('doctor', 'owner'), wrap((req, res) => res.json({ rx: RX.approve(Number(req.params.id), req.staff, { revision: req.body?.revision }) })));
r.get('/rx/:id/issues', requireStaff('doctor', 'owner'), wrap((req, res) => res.json({ issues: RX.approvalIssues(RX.staffPrescription(Number(req.params.id), req.staff)) })));
r.post('/rx/:id/play', staffAny, wrap((req, res) => {
  RX.staffPrescription(Number(req.params.id), req.staff);
  RX.recordPlay(Number(req.params.id), 'desk');
  res.json({ ok: true });
}));
r.get('/drugs', staffAny, (req, res) => res.json({ drugs: RX.drugSuggestions(req.query.q, req.staff.clinic_id) }));

// ---------- Consented consultation recording → reviewed draft (doctor only, own patient) ----------
const docOnly = requireStaff('doctor', 'owner');
r.post('/consult/:id/recording', docOnly, wrap((req, res) => res.json(CS.start(Number(req.params.id), req.staff, { patientConsent: req.body.patientConsent === true }))));
r.post('/consult/:id/recording/:sid/segment', docOnly, express.raw({ type: 'audio/*', limit: '3mb' }), wrap(async (req, res) => {
  const seq = Number(req.query.seq);
  if (!Number.isInteger(seq) || seq < 0) throw new S.AppError('bad_seq', 'Missing segment number.');
  let text = req.body?.text;
  let lang = null;
  if (Buffer.isBuffer(req.body)) {
    requireAssistantCredit(req.staff.clinic_id);
    if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
    const stt = await speechToText(req.body, req.staff.clinic_id); // the audio is transcribed in memory and never stored
    text = stt.transcript;
    lang = stt.language;
  }
  res.json(CS.addSegment(req.params.sid, req.params.id, req.staff, seq, text, { lang }));
}));
r.post('/consult/:id/recording/:sid/stop', docOnly, wrap((req, res) => res.json(CS.stop(req.params.sid, req.params.id, req.staff))));
r.post('/consult/:id/recording/:sid/generate', docOnly, wrap(async (req, res) => res.json(await CS.generate(req.params.sid, req.params.id, req.staff))));
r.post('/consult/:id/recording/:sid/save', docOnly, wrap((req, res) => res.json(CS.saveNote(req.params.sid, req.params.id, req.staff, req.body))));
r.post('/consult/:id/recording/:sid/to-rx', docOnly, wrap((req, res) => res.json(CS.addToRx(req.params.sid, req.params.id, req.staff, req.body))));
r.post('/consult/:id/recording/:sid/discard', docOnly, wrap((req, res) => res.json(CS.discard(req.params.sid, req.params.id, req.staff))));

r.post('/consult/:id/notes', requireStaff('doctor', 'owner'), wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  const text = String(req.body.text || '').trim();
  if (!text) throw new S.AppError('empty', 'Write a note first.');
  const id = Number(run('INSERT INTO notes (patient_id, appointment_id, author_id, text, shared, created_at) VALUES (?,?,?,?,?,?)', a.patient_id, a.id, req.staff.id, text, req.body.shared ? 1 : 0, nowISO()).lastInsertRowid);
  audit(req.staff, 'note.add', 'note', id, null, { shared: !!req.body.shared });
  if (req.body.shared) emit('visits', {}, { patientIds: [a.patient_id] });
  res.json({ ok: true });
}));
// ---------- Billing (5.0 priority 4): desk/owner only - never a clinical decision ----------
function billForAppt(req) {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Visit not found.', 404);
  if (!canSeePatient(req.staff, a.patient_id)) throw new S.AppError('forbidden', 'Not your patient.', 403);
  return a;
}
// clinicId is always req.staff.clinic_id - the caller's own clinic from their session, never a
// value taken from the URL or body. That's what makes every billing lookup below tenant-safe.
r.get('/appointments/:id/bill', deskOrOwner, wrap((req, res) => { billForAppt(req); res.json({ bill: BILL.billForAppointment(Number(req.params.id), req.staff.clinic_id) }); }));
r.post('/appointments/:id/bill', deskOrOwner, wrap((req, res) => { billForAppt(req); res.json({ bill: BILL.ensureDraft(Number(req.params.id), req.staff.clinic_id, req.staff) }); }));
r.put('/bills/:id/items', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.setItems(Number(req.params.id), req.staff.clinic_id, req.body.items, req.staff) })));
r.post('/bills/:id/issue', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.issueBill(Number(req.params.id), req.staff.clinic_id, req.staff) })));
r.post('/bills/:id/void', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.voidBill(Number(req.params.id), req.staff.clinic_id, req.body.reason, req.staff) })));
r.post('/bills/:id/payments', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.recordPayment(Number(req.params.id), req.staff.clinic_id, req.body, req.staff) })));
r.post('/payments/:id/verify', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.verifyPayment(Number(req.params.id), req.staff.clinic_id, req.staff) })));
r.post('/payments/:id/void', deskOrOwner, wrap((req, res) => res.json({ bill: BILL.voidPayment(Number(req.params.id), req.staff.clinic_id, req.body.reason, req.staff, { pendingOnly: req.body.pendingOnly === true }) })));
r.get('/bills/:id/receipt', deskOrOwner, wrap((req, res) => res.json({ receipt: BILL.receiptText(Number(req.params.id), req.staff.clinic_id) })));
r.get('/billing/visits', deskOrOwner, (req, res) => {
  const date = dateParam(req.query.date);
  res.json({ date, visits: BILL.billingVisits(date, req.staff.clinic_id) });
});
r.get('/billing/today', deskOrOwner, (req, res) => res.json(BILL.dailyTotals(req.query.date && ISO_DATE.test(req.query.date) ? req.query.date : todayISO(), req.staff.clinic_id)));

r.post('/uploads/:id/open', requireStaff('doctor', 'owner'), wrap((req, res) => {
  const u = one('SELECT * FROM uploads WHERE id = ?', Number(req.params.id));
  if (!u || !canSeePatient(req.staff, u.patient_id)) throw new S.AppError('not_found', 'Not found.', 404);
  run('UPDATE uploads SET opened_at = COALESCE(opened_at, ?) WHERE id = ?', nowISO(), u.id);
  res.json({ ok: true });
}));

// ---------- calls + alerts ----------
r.get('/calls', deskOrOwner, (req, res) => {
  res.json({
    calls: all(`SELECT c.*, p.name AS patient, p.phone, p.lang FROM call_list c JOIN patients p ON p.id = c.patient_id
      WHERE p.clinic_id = ? AND c.called_at IS NULL ORDER BY c.created_at DESC`, req.staff.clinic_id),
  });
});
r.post('/calls/:id/done', deskOrOwner, wrap((req, res) => {
  const result = run(`UPDATE call_list SET called_at = ?, called_by = ? WHERE id = ?
    AND EXISTS (SELECT 1 FROM patients p WHERE p.id = call_list.patient_id AND p.clinic_id = ?)`,
    nowISO(), req.staff.id, Number(req.params.id), req.staff.clinic_id);
  if (!result.changes) throw new S.AppError('not_found', 'Call not found.', 404);
  audit(req.staff, 'call.done', 'call', Number(req.params.id));
  emit('calls', {}, { staff: true, clinicId: req.staff.clinic_id });
  res.json({ ok: true });
}));
r.get('/alerts', staffAny, (req, res) => {
  const { role, doctor_id, clinic_id } = req.staff;
  const rows = all(`SELECT * FROM staff_alerts WHERE clinic_id = ? AND ack_at IS NULL
    AND (? <> 'doctor' OR doctor_id IS NULL OR doctor_id = ? OR level = 'critical')
    ORDER BY id DESC LIMIT 30`, clinic_id, role, doctor_id).map(alertRow);
  res.json({ alerts: rows });
});
r.post('/alerts/:id/ack', staffAny, wrap((req, res) => {
  const { id, role, doctor_id, clinic_id } = req.staff;
  const result = run(`UPDATE staff_alerts SET ack_at = ?, ack_by = ? WHERE id = ? AND clinic_id = ?
    AND (? <> 'doctor' OR doctor_id IS NULL OR doctor_id = ? OR level = 'critical')`,
    nowISO(), id, Number(req.params.id), clinic_id, role, doctor_id);
  if (!result.changes) throw new S.AppError('not_found', 'Alert not found.', 404);
  audit(req.staff, 'alert.ack', 'alert', Number(req.params.id));
  emit('alert', { acked: true }, { staff: true, clinicId: clinic_id });
  res.json({ ok: true });
}));

// ---------- owner: today + day summary ----------
r.get('/owner/overview', requireStaff('owner', 'desk'), (req, res) => {
  const date = dateParam(req.query.date);
  const docs = S.activeDoctors(req.staff.clinic_id);
  const perDoctor = docs.map((d) => {
    const rows = all('SELECT status, red_flag, checked_in_at, started_at FROM appointments WHERE doctor_id = ? AND date = ?', d.id, date);
    const c = (s) => rows.filter((x) => x.status === s).length;
    const waits = rows.filter((x) => x.checked_in_at && x.started_at).map((x) => (new Date(x.started_at) - new Date(x.checked_in_at)) / 60000).filter((m) => m >= 0);
    return {
      doctor: { id: d.id, name: d.name, speciality: d.speciality, color: d.color },
      status: S.doctorStatus(d.id, date),
      working: S.isWorkingDay(d.id, date),
      registered: c('registered') + c('vitals'), waiting: c('waiting'), withDoctor: c('with_doctor') + c('rx_pending'), seen: c('done'),
      urgent: rows.filter((x) => x.red_flag && x.status !== 'done' && x.status !== 'cancelled').length, noShow: c('no_show'),
      avgWait: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
      avgConsult: S.avgConsultMinutes(d.id, date) != null ? Math.round(S.avgConsultMinutes(d.id, date)) : null,
      queue: S.queue(d.id, date).active.slice(0, 4).map((q) => ({ id: q.id, token: q.token_no, patient: q.patient, status: q.status, red_flag: q.red_flag, wait_min: q.wait_min })),
    };
  });
  res.json({ date, updatedAt: nowISO(), perDoctor, summary: daySummary(date, req.staff.clinic_id) });
});

function daySummary(date, clinicId) {
  const appts = all("SELECT * FROM appointments WHERE clinic_id = ? AND date = ? AND status != 'cancelled'", clinicId, date);
  const seen = appts.filter((a) => a.status === 'done');
  const isNew = (a) => !one("SELECT 1 FROM appointments WHERE clinic_id = ? AND patient_id = ? AND status = 'done' AND (date < ? OR (date = ? AND time < ?)) LIMIT 1", clinicId, a.patient_id, date, date, a.time);
  const consults = appts.filter((a) => a.started_at);
  const glanced = consults.filter((a) => a.glance_opened_at && a.glance_opened_at <= a.started_at).length;
  const rxToday = all(`SELECT r.id, r.created_at, r.approved_at FROM prescriptions r JOIN appointments a ON a.id = r.appointment_id
    WHERE a.clinic_id = ? AND r.status IN ('approved','superseded') AND r.approved_at IS NOT NULL`, clinicId).filter((x) => new Date(x.approved_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === date);
  const played = (rxId) => !!one('SELECT 1 FROM voice_plays WHERE rx_id = ? LIMIT 1', rxId);
  const recent = all("SELECT DISTINCT patient_id FROM appointments WHERE clinic_id = ? AND status = 'done' AND date >= ?", clinicId, addDaysISO(date, -30)).map((x) => adherence(x.patient_id)).filter(Boolean);
  const tomorrow = addDaysISO(date, 1);
  const ev = (kind) => all(`SELECT * FROM events WHERE clinic_id = ? AND kind = ? AND substr(at,1,10) >= ?`, clinicId, kind, addDaysISO(date, -1))
    .filter((e) => new Date(e.at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === date);
  const median = (xs) => { const a = xs.filter((x) => x != null).sort((p, q) => p - q); return a.length ? a[Math.floor((a.length - 1) / 2)] : null; };
  const voice = ev('voice');
  const intake = ev('intake').map((e) => ({ ...e, meta: json(e.meta, {}) }));
  const rxTimes = rxToday.map((x) => (new Date(x.approved_at) - new Date(x.created_at)) / 1000);
  const roi = {
    kioskCompleted: intake.filter((e) => e.outcome === 'booked').length,
    kioskMedianSecReturning: median(intake.filter((e) => e.outcome === 'booked' && e.meta.returning).map((e) => Math.round(e.ms / 1000))),
    kioskMedianSecNew: median(intake.filter((e) => e.outcome === 'booked' && !e.meta.returning).map((e) => Math.round(e.ms / 1000))),
    kioskUnassisted: intake.filter((e) => e.outcome === 'booked' && !e.meta.helped).length,
    voiceCommands: voice.filter((e) => !['executed', 'failed', 'cancelled'].includes(e.outcome)).length,
    voiceExecuted: voice.filter((e) => e.outcome === 'executed').length,
    voiceAnswered: voice.filter((e) => e.outcome === 'answer' || e.outcome === 'navigate').length,
    voiceClarified: voice.filter((e) => e.outcome === 'clarify').length,
    voiceRejected: voice.filter((e) => e.outcome === 'rejected').length,
    vitalsByVoice: ev('vitals').filter((e) => e.outcome === 'voice').length,
    vitalsManual: ev('vitals').filter((e) => e.outcome === 'manual').length,
    rxMedianSec: median(rxTimes.map(Math.round)),
  };
  return {
    roi,
    total: appts.length,
    seen: seen.length,
    newPatients: appts.filter(isNew).length,
    repeatPatients: appts.length - appts.filter(isNew).length,
    noShows: appts.filter((a) => a.status === 'no_show').length,
    urgent: appts.filter((a) => a.red_flag).length,
    viaKiosk: appts.filter((a) => a.source === 'kiosk').length,
    followUpsTomorrow: all(`SELECT r.id, p.name, d.name AS doctor FROM prescriptions r JOIN patients p ON p.id = r.patient_id JOIN doctors d ON d.id = r.doctor_id
      JOIN appointments a ON a.id = r.appointment_id
      WHERE a.clinic_id = ? AND p.clinic_id = a.clinic_id AND d.clinic_id = a.clinic_id
        AND r.status = 'approved' AND r.follow_up_date = ?`, clinicId, tomorrow),
    rxApproved: rxToday.length,
    voiceNotesPlayed: rxToday.filter((x) => played(x.id)).length,
    glanceBeforeConsult: consults.length ? { percent: Math.round((glanced / consults.length) * 100), of: consults.length } : null,
    adherenceAvg: recent.length ? { percent: Math.round(recent.reduce((s, x) => s + x.percent, 0) / recent.length), patients: recent.length } : null,
  };
}

// ---------- export ----------
r.get('/export.csv', requireStaff('owner', 'desk'), wrap((req, res) => {
  const from = dateParam(req.query.from);
  const to = dateParam(req.query.to || from);
  if (to < from) throw new S.AppError('bad_range', 'The end date is before the start date.');
  const rows = exportRows(from, to, req.staff.clinic_id);
  audit(req.staff, 'export.csv', 'export', null, null, { from, to, rows: rows.length });
  const head = ['Date', 'Token', 'Doctor', 'Patient', 'Age', 'Phone', 'Complaint', 'Vitals', 'Prescription', 'Status'];
  // Neutralise spreadsheet formulas (= + - @ at the start of a cell).
  const esc = (v) => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`; return `"${x.replace(/"/g, '""')}"`; };
  const csv = [head, ...rows.map((x) => [x.date, x.token, x.doctor, x.patient, x.age, x.phone, x.complaint, x.vitals, x.rx, x.status])].map((l) => l.map(esc).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="opd-${from}${to !== from ? `-to-${to}` : ''}.csv"`);
  res.send(`﻿${csv}`);
}));
r.get('/export', requireStaff('owner', 'desk'), wrap((req, res) => {
  const from = dateParam(req.query.from);
  const to = dateParam(req.query.to || from);
  if (to < from) throw new S.AppError('bad_range', 'The end date is before the start date.');
  res.json({ from, to, rows: exportRows(from, to, req.staff.clinic_id) });
}));
export function exportRows(from, to, clinicId) {
  return all(`SELECT a.*, p.name AS patient, p.age, p.phone, d.name AS doctor, i.complaint FROM appointments a
     JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
     JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id LEFT JOIN intakes i ON i.appointment_id = a.id
     WHERE a.clinic_id = ? AND a.date >= ? AND a.date <= ? ORDER BY a.date, d.id, a.time`, clinicId, from, to).map((a) => {
    const v = one('SELECT * FROM vitals WHERE appointment_id = ? ORDER BY created_at DESC LIMIT 1', a.id);
    const rx = one("SELECT items FROM prescriptions WHERE appointment_id = ? AND status = 'approved' ORDER BY version DESC LIMIT 1", a.id);
    return {
      date: a.date, time: label12(a.time), token: a.token_no, doctor: a.doctor, patient: a.patient, age: a.age ?? '', phone: a.phone,
      complaint: a.complaint || '',
      vitals: v ? [v.bp_sys && `BP ${v.bp_sys}/${v.bp_dia}`, v.sugar && `Sugar ${v.sugar}`, v.weight && `Wt ${v.weight} kg`].filter(Boolean).join('; ') : '',
      rx: rx ? json(rx.items, []).map((i) => `${i.drug} ${i.strength} ${i.dose_pattern} x${i.days}d`).join('; ') : '',
      status: a.status.replace('_', ' '),
    };
  });
}

// ---------- audit ----------
r.get('/audit', ownerOnly, (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = all('SELECT * FROM audit WHERE clinic_id = ? ORDER BY id DESC LIMIT 400', req.staff.clinic_id)
    .filter((a) => !q || `${a.actor} ${a.action} ${a.entity}`.toLowerCase().includes(q))
    .slice(0, 200)
    .map((a) => ({ ...a, before: json(a.before), after: json(a.after) }));
  res.json({ rows });
});

// ---------- setup ----------
r.get('/setup', ownerOnly, (req, res) => res.json({ clinic: clinicPublic(req.staff.clinic_id), doctors: listDoctors(req.staff.clinic_id), staff: listStaff(req.staff.clinic_id), otp: otpStatus(req.staff.clinic_id), walkinPct: walkinPct(req.staff.clinic_id) }));
// One-way safety switch: once a clinic holds real patient data, the demo OTP and last-4-digit PINs are refused.
// Turning it back off is not possible from the app.
r.post('/setup/real-data', ownerOnly, wrap((req, res) => {
  if (req.body.confirm !== 'REAL DATA') throw new S.AppError('confirm', 'Type REAL DATA to confirm.');
  run('UPDATE clinic SET real_data = 1 WHERE id = ?', req.staff.clinic_id);
  audit(req.staff, 'clinic.real_data_on', 'clinic', req.staff.clinic_id, null, { real_data: true });
  res.json({ ok: true, otp: otpStatus(req.staff.clinic_id) });
}));
r.put('/setup/clinic', ownerOnly, wrap((req, res) => res.json({ clinic: saveClinic(req.body, req.staff, req.staff.clinic_id) })));
r.post('/setup/doctors', ownerOnly, wrap((req, res) => res.json({ doctor: saveDoctor(req.body, req.staff, req.staff.clinic_id) })));
r.post('/setup/staff', ownerOnly, wrap((req, res) => res.json({ id: saveStaff(req.body, req.staff, req.staff.clinic_id), staff: listStaff(req.staff.clinic_id) })));
r.post('/demo/reset', ownerOnly, wrap((req, res) => {
  if (req.body.confirm !== 'RESET') throw new S.AppError('confirm', 'Type RESET to confirm.');
  if (process.env.ALLOW_DEMO_RESET === '0') throw new S.AppError('disabled', 'Demo reset is turned off on this server.', 403);
  if (req.staff.clinic_id !== 1 || one('SELECT COUNT(*) AS n FROM clinic').n !== 1) throw new S.AppError('disabled', 'Demo reset is not available on a multi-clinic server.', 403);
  if (otpStatus(req.staff.clinic_id).realData) throw new S.AppError('real_data', 'This clinic holds real patient data, so demo reset is not allowed.', 403);
  seed();
  emit('reset', {}, { staff: true, clinicId: req.staff.clinic_id });
  res.json({ ok: true });
}));

// ---------- Voice-to-Action (Speak to Bharat Doctor) ----------
r.get('/voice/status', staffAny, (req, res) => res.json(clinicVoice(req.staff.clinic_id, { owner: req.staff.role === 'owner' })));
r.post('/voice/topup-request', ownerOnly, wrap((req, res) => {
  requestVoiceTopup(req.staff.clinic_id, req.staff);
  res.json(clinicVoice(req.staff.clinic_id, { owner: true }));
}));
const speechSession = (req) => req.query.audio === 'deferred' ? readCookie(req, 'bd_staff') : null;
r.post('/voice/speech/:ticket', staffAny, wrap(async (req, res) => {
  res.json(await takeStaffSpeech(req.params.ticket, req.staff, readCookie(req, 'bd_staff')));
}));
r.get('/voice/examples', staffAny, (req, res) => res.json({ examples: VA.examplesFor(req.staff.role, !!req.staff.doctor_id) }));
r.post('/voice/command', staffAny, express.raw({ type: 'audio/*', limit: '6mb' }), wrap(async (req, res) => {
  if (Buffer.isBuffer(req.body) || !demoGuestAllowed(req.staff.clinic_id)) requireAssistantCredit(req.staff.clinic_id);
  const input = await assistantInput(req.body, req.staff.clinic_id);
  input.speechSession = speechSession(req);
  let context = req.body?.ctx || {};
  if (Buffer.isBuffer(req.body)) {
    if (input.providerDown) return res.json({ status: 'unclear', message: 'Speech service unavailable. Please type it.', providerDown: true });
    if (!input.text) return res.json({ status: 'unclear', message: 'I didn’t catch that. Try again, or type it.' });
    try { context = JSON.parse(decodeURIComponent(req.headers['x-ctx'] || '%7B%7D')) || {}; } catch { context = {}; }
  }
  const out = await assistantTurn({ kind: 'staff', staff: req.staff, context }, input);
  input.previousLang = req.query.lang;
  const locale = speechLocale(input.text, input.sttLang, input.previousLang);
  if (out.id) VA.commandLanguage(req.staff, out.id, locale);
  res.json(await staffVoiceResponse({ ...out, sttMs: input.sttMs }, req.staff, Buffer.isBuffer(req.body) || req.query.voice === '1', input));
}));
r.post('/voice/command/:id/choose', staffAny, wrap(async (req, res) => res.json(await staffVoiceResponse(await VA.choose(req.staff, req.params.id, req.body.slot, req.body.value), req.staff, req.query.voice === '1', { previousLang: VA.commandLanguage(req.staff, req.params.id), speechSession: speechSession(req) }))));
r.post('/voice/command/:id/reply', staffAny, express.raw({ type: 'audio/*', limit: '4mb' }), wrap(async (req, res) => {
  if (Buffer.isBuffer(req.body) || !demoGuestAllowed(req.staff.clinic_id)) requireAssistantCredit(req.staff.clinic_id);
  const input = await assistantInput(req.body, req.staff.clinic_id);
  input.speechSession = speechSession(req);
  if (input.providerDown) return res.json({ status: 'unclear', message: 'Speech service unavailable. Please type it.', providerDown: true });
  input.previousLang = VA.commandLanguage(req.staff, req.params.id);
  const out = await assistantTurn({ kind: 'staff', staff: req.staff, jobId: req.params.id }, input);
  const locale = speechLocale(input.text, input.sttLang, input.previousLang);
  VA.commandLanguage(req.staff, out.id || req.params.id, locale);
  res.json(await staffVoiceResponse({ ...out, sttMs: input.sttMs }, req.staff, Buffer.isBuffer(req.body) || req.query.voice === '1', input));
}));
r.post('/voice/command/:id/confirm', staffAny, wrap(async (req, res) => res.json(await staffVoiceResponse(await VA.confirm(req.staff, req.params.id), req.staff, req.query.voice === '1', { previousLang: VA.commandLanguage(req.staff, req.params.id), speechSession: speechSession(req) }))));
r.post('/voice/command/:id/cancel', staffAny, (req, res) => res.json(VA.cancel(req.staff, req.params.id)));

// ---------- Check-in (booked vs physically present) ----------
r.post('/appointments/:id/urgent', staffAny, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  const flag = String(req.body.flag || '').trim();
  if (!flag) throw new S.AppError('flag_required', 'Say what the danger sign is (e.g. chest pain).');
  res.json(S.markUrgent(a.id, flag, req.staff));
}));
r.post('/appointments/:id/urgent/clear', staffAny, wrap((req, res) => {
  const a = S.getAppointment(Number(req.params.id), req.staff.clinic_id);
  if (!a) throw new S.AppError('not_found', 'Appointment not found.', 404);
  forbidUnlessDoctor(req.staff, a.doctor_id);
  res.json(S.clearUrgent(a.id, req.staff));
}));
r.post('/appointments/:id/checkin', deskOrOwner, wrap((req, res) => res.json(S.checkIn(Number(req.params.id), req.staff))));
// Check in by token number (patient says "token 4") or by scanning the visit QR on the patient's phone.
r.post('/checkin/find', deskOrOwner, wrap((req, res) => {
  const q = String(req.body.query || '').trim();
  if (q.startsWith(V.VISIT_PREFIX)) return res.json({ checkedIn: V.checkInByCode(q, req.staff) });
  res.json({ matches: V.findByToken(q, req.body.doctorId, req.staff.clinic_id) });
}));
// Clinic QR for the desk screen and the poster: opens the patient app for this clinic.
r.get('/clinic-qr', deskOrOwner, wrap(async (req, res) => {
  const url = `${req.protocol}://${req.get('host')}/c/${V.clinicQrKey(req.staff.clinic_id)}`;
  res.json({ url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
}));
r.put('/setup/walkin', ownerOnly, wrap((req, res) => res.json({ walkinPct: setWalkinPct(req.body.pct, req.staff) })));
r.post('/setup/clinic-qr/regenerate', ownerOnly, wrap((req, res) => { V.regenerateClinicQr(req.staff, req.staff.clinic_id); res.json({ ok: true }); }));

// ---------- OPD Command Center: tasks that need a person ----------
r.get('/opd/tasks', deskOrOwner, (req, res) => {
  const today = todayISO();
  const clinicId = req.staff.clinic_id;
  res.json({
    needsConfirmation: all(`SELECT a.id, a.date, a.time, a.token_no, a.moved_from, p.name, d.name AS doctor FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN doctors d ON d.id = a.doctor_id
      WHERE a.clinic_id = ? AND a.needs_confirmation = 1 AND a.date >= ? AND a.status NOT IN ('cancelled','done') ORDER BY a.date, a.time`, clinicId, today).map((x) => ({ ...x, label: label12(x.time), moved_from: json(x.moved_from) })),
    calls: one(`SELECT COUNT(*) AS n FROM call_list c JOIN patients p ON p.id = c.patient_id
      WHERE p.clinic_id = ? AND c.called_at IS NULL`, clinicId).n,
    followUpsTomorrow: one(`SELECT COUNT(*) AS n FROM prescriptions r JOIN appointments a ON a.id = r.appointment_id
      WHERE a.clinic_id = ? AND r.status = 'approved' AND r.follow_up_date = ?`, clinicId, addDaysISO(today, 1)).n,
    updates: all(`SELECT u.id, u.kind, u.text, u.created_at, u.red_flag, p.name FROM patient_updates u JOIN patients p ON p.id = u.patient_id WHERE p.clinic_id = ? AND u.created_at >= ? ORDER BY u.created_at DESC LIMIT 5`, clinicId, addDaysISO(today, -2)),
  });
});

// Vitals Mode: parse a spoken or typed line ("Token 14. BP 150 by 90, sugar 210, weight 68").
r.post('/vitals/parse', deskOrOwner, (req, res) => {
  const text = String(req.body.text || '');
  const vitals = parseVitals(text);
  const tk = text.match(/\btoken\s*(?:no\.?|number|#)?\s*(\d{1,3})\b/i);
  res.json({ vitals, warnings: vitalWarnings(vitals), token: tk ? Number(tk[1]) : null });
});

// ---------- Vitals Mode: who needs vitals now ----------
r.get('/vitals/next', deskOrOwner, (req, res) => {
  const today = todayISO();
  const rows = all(`SELECT a.id, a.token_no, a.time, a.status, a.red_flag, a.checked_in_at, p.name, p.age, p.gender, d.name AS doctor, d.id AS doctor_id,
      (SELECT COUNT(*) FROM vitals v WHERE v.appointment_id = a.id) AS has_vitals
    FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN doctors d ON d.id = a.doctor_id
    WHERE a.clinic_id = ? AND a.date = ? AND a.status IN ('registered','vitals','waiting') AND a.checked_in_at IS NOT NULL ORDER BY a.red_flag IS NULL, a.checked_in_at`, req.staff.clinic_id, today);
  res.json({
    pending: rows.filter((r) => !r.has_vitals).map((r) => ({ ...r, label: label12(r.time) })),
    done: rows.filter((r) => r.has_vitals).map((r) => ({ ...r, label: label12(r.time), vitals: one('SELECT bp_sys, bp_dia, sugar, weight, created_at FROM vitals WHERE appointment_id = ? ORDER BY created_at DESC LIMIT 1', r.id) })),
  });
});

// ---------- voice for staff screens (doctor dictation, desk vitals) ----------
r.post('/voice/stt', staffAny, express.raw({ type: 'audio/*', limit: '6mb' }), wrap(async (req, res) => {
  requireAssistantCredit(req.staff.clinic_id);
  if (!keys.sarvam) return res.status(503).json({ error: 'key not set', code: 'key_not_set' });
  const t0 = Date.now();
  const out = await speechToText(req.body, req.staff.clinic_id);
  res.json({ ...out, ms: Date.now() - t0 });
}));

export default r;
export { daySummary, activeItems };
