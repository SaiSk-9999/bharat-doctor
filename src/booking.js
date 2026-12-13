// Patient-side booking (Part 0 §0.7): the same slot engine as the desk, plus
// - a walk-in share: online bookings (patient app, Sahayak voice) may fill at most (100 - walkin_pct)% of each session,
// - per-patient limits, an optional reason that reaches the desk and doctor,
// - Sahayak voice booking: proposes REAL free slots; booking happens only after the patient confirms.
import { db, one, all, run, nowISO, audit } from './db.js';
import * as S from './schedule.js';
import { todayISO, addDaysISO, weekdayOf, toMinutes } from './time.js';

const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
if (!hasCol('clinic', 'walkin_pct')) db.exec('ALTER TABLE clinic ADD COLUMN walkin_pct INTEGER NOT NULL DEFAULT 40');

export const HORIZON = 14;
export const MAX_OPEN_APP_BOOKINGS = 3;
export const walkinPct = (clinicId = 1) => { const v = one('SELECT walkin_pct FROM clinic WHERE id = ?', clinicId)?.walkin_pct; return Number.isInteger(v) ? v : 40; };
export function setWalkinPct(pct, actor) {
  const n = Number(pct);
  if (!Number.isInteger(n) || n < 0 || n > 80) throw new S.AppError('bad_walkin', 'The walk-in share must be between 0 and 80%.');
  const clinicId = actor?.clinic_id ?? 1;
  const before = walkinPct(clinicId);
  run('UPDATE clinic SET walkin_pct = ? WHERE id = ?', n, clinicId);
  audit(actor, 'clinic.walkin_pct', 'clinic', clinicId, { walkin_pct: before }, { walkin_pct: n });
  return n;
}

// Free slots a patient may book online on this day: free in the engine AND in a session whose online share isn't used up.
export function onlineFreeSlots(doctorId, date) {
  const { slots } = S.daySlots(doctorId, date);
  const sessions = all('SELECT start, "end" FROM sessions WHERE doctor_id = ? AND weekday = ? ORDER BY start', doctorId, weekdayOf(date));
  const online = all("SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND source = 'app' AND status != 'cancelled'", doctorId, date);
  const pct = walkinPct(one('SELECT clinic_id FROM doctors WHERE id = ?', doctorId)?.clinic_id);
  const open = sessions.map((s) => {
    const inS = (t) => t >= s.start && t < s.end;
    const total = slots.filter((x) => inS(x.time)).length;
    const cap = Math.floor((total * (100 - pct)) / 100);
    return { ...s, full: online.filter((a) => inS(a.time)).length >= cap };
  });
  return slots.filter((x) => x.state === 'free' && open.some((s) => !s.full && x.time >= s.start && x.time < s.end))
    .map((x) => ({ time: x.time, label: x.label }));
}

export function onlineDays(doctorId, days = HORIZON) {
  const out = [];
  for (let i = 0; i <= days; i++) {
    const date = addDaysISO(todayISO(), i);
    if (!S.isWorkingDay(doctorId, date)) { out.push({ date, working: false, free: [] }); continue; }
    out.push({ date, working: true, free: onlineFreeSlots(doctorId, date) });
  }
  return out;
}

// Book from the patient's phone (calendar tap or confirmed voice proposal).
export function bookFromApp(patientId, { doctorId, date, time, reason = '', via = 'calendar' }) {
  const p = one('SELECT name, lang, clinic_id FROM patients WHERE id = ?', patientId);
  const dId = Number(doctorId);
  if (!p || !one('SELECT 1 FROM doctors WHERE id = ? AND clinic_id = ? AND active = 1', dId, p.clinic_id)) throw new S.AppError('not_found', 'Doctor not found.', 404);
  const today = todayISO();
  if (all("SELECT id FROM appointments WHERE patient_id = ? AND date >= ? AND status IN ('registered','vitals','waiting') AND source = 'app'", patientId, today).length >= MAX_OPEN_APP_BOOKINGS) {
    throw new S.AppError('too_many_bookings', `You already have ${MAX_OPEN_APP_BOOKINGS} upcoming bookings. Cancel one first, or call the clinic.`, 409);
  }
  if (one("SELECT 1 FROM appointments WHERE patient_id = ? AND doctor_id = ? AND date = ? AND status NOT IN ('cancelled','done','no_show')", patientId, dId, date)) {
    throw new S.AppError('already_booked_day', 'You already have a visit with this doctor on that day.', 409);
  }
  if (!onlineFreeSlots(dId, date).some((s) => s.time === time)) {
    throw new S.AppError('slot_unavailable', 'That time is no longer available online. Please pick another time.', 409);
  }
  const a = S.book({ doctorId: dId, patientId, source: 'app', date, time }, { name: `${p.name} (patient app${via === 'voice' ? ', Sahayak voice' : ''})`, role: 'patient' });
  const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (why) run("INSERT INTO intakes (appointment_id, complaint, lang, source, created_at) VALUES (?,?,?, 'app', ?)", a.id, why, p.lang, nowISO());
  return S.getAppointment(a.id);
}

export function cancelFromApp(patientId, appointmentId) {
  const a = S.getAppointment(Number(appointmentId));
  if (!a || a.patient_id !== patientId) throw new S.AppError('not_found', 'Not found.', 404);
  if (a.checked_in_at || !['registered', 'vitals', 'waiting'].includes(a.status)) throw new S.AppError('cannot_cancel', 'This visit can’t be cancelled from the app now. Please tell the front desk.', 409);
  return S.cancel(a.id, 'Cancelled by the patient in the app', { name: `${a.patient} (patient app)`, role: 'patient', clinic_id: a.clinic_id });
}

// ---------- Sahayak voice booking: understand doctor / day / part of day, then propose real free slots ----------
const WEEKDAYS = [
  [/\bsun(day)?\b/, /ఆదివార/, /रविवार|इतवार/, /ಭಾನುವಾರ/],
  [/\bmon(day)?\b/, /సోమవార/, /सोमवार/, /ಸೋಮವಾರ/],
  [/\btue(s|sday)?\b/, /మంగళవార/, /मंगलवार/, /ಮಂಗಳವಾರ/],
  [/\bwed(nesday)?\b/, /బుధవార/, /बुधवार/, /ಬುಧವಾರ/],
  [/\bthu(rs|rsday)?\b/, /గురువార/, /गुरुवार|बृहस्पतिवार/, /ಗುರುವಾರ/],
  [/\bfri(day)?\b/, /శుక్రవార/, /शुक्रवार/, /ಶುಕ್ರವಾರ/],
  [/\bsat(urday)?\b/, /శనివార/, /शनिवार/, /ಶನಿವಾರ/],
];
const any = (res, s) => res.some((re) => re.test(s));
const DAY_AFTER = [/day after tomorrow/, /ఎల్లుండి/, /परसों/, /ನಾಡಿದ್ದು/];
const TOMORROW = [/tomorrow/, /రేపు/, /\bकल\b|कल/, /ನಾಳೆ/];
const TODAY = [/today|this evening|tonight/, /ఈ ?రోజు/, /आज/, /ಇಂದು|ಈ ದಿನ/];
const NEXT_WEEK = [/next week/, /వచ్చే వారం/, /अगले (हफ्ते|हफ़्ते|सप्ताह)/, /ಮುಂದಿನ ವಾರ/];
const PARTS = {
  m: [/morning|\bam\b/, /ఉదయం|పొద్దున/, /सुबह/, /ಬೆಳಿಗ್ಗೆ|ಬೆಳಗ್ಗೆ/],
  a: [/afternoon|noon/, /మధ్యాహ్నం/, /दोपहर/, /ಮಧ್ಯಾಹ್ನ/],
  e: [/evening|night|\bpm\b/, /సాయంత్రం|రాత్రి/, /शाम|रात/, /ಸಂಜೆ|ರಾತ್ರಿ/],
};
const inPart = (time, part) => { const m = toMinutes(time); return part === 'm' ? m < 12 * 60 : part === 'a' ? m >= 12 * 60 && m < 16 * 60 : part === 'e' ? m >= 16 * 60 : true; };

export function parseBookingRequest(text, patientId) {
  const s = String(text || '').toLowerCase();
  const today = todayISO();
  // Doctor: a word of an active doctor's name (not "Dr"), else the patient's last doctor, else the first active doctor.
  const clinicId = one('SELECT clinic_id FROM patients WHERE id = ?', patientId)?.clinic_id;
  const docs = clinicId ? S.activeDoctors(clinicId) : [];
  let doctor = docs.find((d) => d.name.toLowerCase().replace(/^dr\.?\s*/, '').split(/\s+/).filter((w) => w.length >= 3).some((w) => new RegExp(`\\b${w}\\b`).test(s)));
  let doctorFrom = doctor ? 'named' : null;
  if (!doctor) {
    const last = one("SELECT doctor_id FROM appointments WHERE patient_id = ? AND status = 'done' ORDER BY date DESC LIMIT 1", patientId);
    doctor = docs.find((d) => d.id === last?.doctor_id) || docs[0] || null;
    doctorFrom = last ? 'last' : 'first';
  }
  // Day.
  let date = null;
  if (any(DAY_AFTER, s)) date = addDaysISO(today, 2);
  else if (any(TOMORROW, s)) date = addDaysISO(today, 1);
  else if (any(TODAY, s)) date = today;
  else {
    const n = s.match(/(\d{1,2})\s*(days?|రోజుల|रोज़|दिन|ದಿನ)/);
    if (n) date = addDaysISO(today, Math.min(Number(n[1]), HORIZON));
    const wd = WEEKDAYS.findIndex((res) => any(res, s));
    if (!date && wd >= 0) {
      let d = addDaysISO(today, 1);
      while (weekdayOf(d) !== wd) d = addDaysISO(d, 1);
      if (any(NEXT_WEEK, s)) d = addDaysISO(d, 7);
      date = d;
    } else if (!date && any(NEXT_WEEK, s)) date = addDaysISO(today, 7);
  }
  const part = Object.keys(PARTS).find((k) => any(PARTS[k], s)) || null;
  return { doctor, doctorFrom, date, part };
}

// Up to 3 real free slots on the asked day (or the nearest day after it), in the asked part of the day if possible.
export function proposeSlots(patientId, text, previous) {
  const req = parseBookingRequest(text, patientId);
  if (!req.doctor) return { ...req, proposals: [], exact: false };
  if (previous) {
    if (req.doctorFrom !== 'named') {
      const clinicId = one('SELECT clinic_id FROM patients WHERE id = ?', patientId)?.clinic_id;
      const doctor = S.activeDoctors(clinicId).find((d) => d.id === previous.doctorId);
      if (doctor) req.doctor = doctor;
    }
    req.date ||= previous.date;
  }
  const start = req.date || todayISO();
  for (let i = 0; i <= HORIZON; i++) {
    const date = addDaysISO(start, i);
    if (date > addDaysISO(todayISO(), HORIZON)) break;
    const free = onlineFreeSlots(req.doctor.id, date);
    const fit = req.part ? free.filter((x) => inPart(x.time, req.part)) : free;
    const pick = (fit.length ? fit : i === 0 && req.part ? [] : free).slice(0, 3);
    if (pick.length) {
      return { ...req, exact: !!req.date && i === 0 && (!req.part || fit.length > 0), proposals: pick.map((x) => ({ doctorId: req.doctor.id, doctor: req.doctor.name, date, time: x.time, label: x.label })) };
    }
  }
  return { ...req, proposals: [], exact: false };
}
