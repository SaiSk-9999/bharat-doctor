// Patient records and the single "register a visit" path used by the kiosk,
// the desk form and the desk's voice backup.
import { one, all, run, tx, nowISO, audit, json } from './db.js';
import { ensurePhone, takePrintablePin } from './auth.js';
import { book, AppError, getAppointment, checkIn, setStatus } from './schedule.js';
import { vitalWarnings } from './understand.js';
import { emit } from './events.js';
import { todayISO, label12 } from './time.js';

import { VITAL_FIELDS } from '../public/js/vital-fields.js';

export const validPhone = (p) => /^[6-9]\d{9}$/.test(String(p || ''));

// Family members on one phone: names only (no clinical details) for public identification.
// clinicId scopes this to the desk's own clinic - the same phone number used at two different
// clinics must not mix
// one clinic's family list into another's.
export const peopleOnPhone = (phone, clinicId = 1) => all('SELECT id, name, age FROM patients WHERE phone = ? AND clinic_id = ? ORDER BY id', phone, clinicId);

export function patientCard(id, clinicId = 1) {
  const p = one('SELECT * FROM patients WHERE id = ? AND clinic_id = ?', id, clinicId);
  if (!p) return null;
  const last = one(`SELECT a.date, d.name AS doctor FROM appointments a JOIN doctors d ON d.id = a.doctor_id
    WHERE a.patient_id = ? AND a.status = 'done' ORDER BY a.date DESC, a.time DESC LIMIT 1`, id);
  return {
    id: p.id, phone: p.phone, name: p.name, age: p.age, gender: p.gender, lang: p.lang,
    conditions: p.conditions, allergies: p.allergies, allergies_status: p.allergies_status,
    medicines: json(p.medicines, []), lastVisit: last || null,
    visits: one("SELECT COUNT(*) AS n FROM appointments WHERE patient_id = ? AND status = 'done'", id).n,
  };
}

// Normalise a list of medicines: [{name, unsure, options}] from strings or objects.
export function medList(input) {
  if (!input) return [];
  const arr = Array.isArray(input) ? input : String(input).split(/,|;|\n/);
  return arr
    .map((m) => (typeof m === 'string' ? { name: m.trim(), unsure: false } : { name: String(m.name || '').trim(), unsure: !!m.unsure, options: m.options || undefined }))
    .filter((m) => m.name && !/^(none|no|nil)$/i.test(m.name));
}

export function savePatient(f0, actor) {
  let f = f0;
  // clinicId is always the acting staff/kiosk's own clinic (actor.clinic_id), never a value from
  // the form itself - see src/intake.js and src/routes/staff.js for how actor carries it.
  const clinicId = actor?.clinic_id ?? 1;
  const withoutPhone = !String(f.phone ?? '').trim() && ['desk', 'owner'].includes(actor?.role);
  if (!withoutPhone && !validPhone(f.phone)) throw new AppError('bad_phone', 'Enter a 10-digit mobile number.');
  if (withoutPhone) f = { ...f, phone: null };
  if (!String(f.name || '').trim()) throw new AppError('name_required', 'Enter the patient’s name.');
  // Same phone + same name, in the SAME clinic, is the same person: never create a duplicate
  // record. The same phone+name at a different clinic has independent credentials and records.
  if (!f.id && f.phone) {
    const same = one('SELECT id FROM patients WHERE phone = ? AND lower(trim(name)) = lower(trim(?)) AND clinic_id = ?', f.phone, String(f.name), clinicId);
    if (same) f = { ...f, id: same.id };
  }
  const meds = f.medicines !== undefined ? JSON.stringify(medList(f.medicines)) : undefined;
  if (f.id) {
    // Scoped by clinic_id - updating another clinic's patient by guessing their id reads as "not found".
    const before = one('SELECT * FROM patients WHERE id = ? AND clinic_id = ?', f.id, clinicId);
    if (!before) throw new AppError('not_found', 'Patient not found.', 404);
    run(`UPDATE patients SET name = ?, age = ?, gender = ?, lang = ?, medicines = COALESCE(?, medicines),
         allergies = COALESCE(?, allergies), allergies_status = COALESCE(?, allergies_status) WHERE id = ?`,
      String(f.name).trim(), f.age ?? before.age, f.gender ?? before.gender, f.lang || before.lang, meds ?? null,
      f.allergies ?? null, f.allergies_status ?? null, f.id);
    return f.id;
  }
  if (f.phone) ensurePhone(f.phone, clinicId);
  const r = run(`INSERT INTO patients (phone, name, age, gender, lang, medicines, allergies, allergies_status, created_at, clinic_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    f.phone, String(f.name).trim(), f.age ?? null, f.gender || null, f.lang || 'en-IN', meds ?? '[]',
    f.allergies ?? null, f.allergies_status || 'unknown', nowISO(), clinicId);
  const id = Number(r.lastInsertRowid);
  audit(actor, 'patient.create', 'patient', id, null, { name: f.name, source: f.source });
  return id;
}

export function addVitals(patientId, appointmentId, v, source, actor) {
  const vals = Object.fromEntries(VITAL_FIELDS.map(([key]) => [key, num(v[key])]));
  if (Object.values(vals).some(value => value != null && value < 0) || vals.spo2 > 100) {
    throw new AppError('invalid_vitals', 'Check numeric readings and enter oxygen saturation from 0 to 100 percent.');
  }
  if (Object.values(vals).every((x) => x == null)) return null;
  if ((vals.bp_sys == null) !== (vals.bp_dia == null)) throw new AppError('bp_incomplete', 'Enter both blood pressure numbers (top and bottom), or leave both empty.');
  const clinicId = actor?.clinic_id ?? 1;
  const patient = one('SELECT 1 FROM patients WHERE id = ? AND clinic_id = ?', patientId, clinicId);
  const visit = appointmentId == null || one('SELECT 1 FROM appointments WHERE id = ? AND patient_id = ? AND clinic_id = ?', appointmentId, patientId, clinicId);
  if (!patient || !visit) throw new AppError('not_found', 'Visit or patient not found.', 404);
  const keys=Object.keys(vals);
  const r=run(`INSERT INTO vitals (patient_id, appointment_id, ${keys.join(',')}, source, created_by, created_at)
    VALUES (?,?,${keys.map(()=>'?').join(',')},?,?,?)`,
    patientId, appointmentId, ...Object.values(vals), source, actor?.name || source, nowISO());
  audit(actor, 'vitals.add', 'vitals', Number(r.lastInsertRowid), null, vals);
  emit('appointments', {}, { staff: true, clinicId });
  return { id:Number(r.lastInsertRowid), ...vals, warnings: vitalWarnings(vals) };
}
export function recordVisitVitals(id, values, actor) {
  return tx(() => {
    const visit=getAppointment(id, actor.clinic_id);
    if (!visit) throw new AppError('not_found','Appointment not found.',404);
    if (actor.role==='doctor' && visit.doctor_id!==actor.doctor_id) throw new AppError('forbidden','This visit is assigned to another doctor.',403);
    const saved=addVitals(visit.patient_id,id,values,'desk',actor);
    if (!saved) throw new AppError('empty','No measured readings were supplied.');
    if (!visit.checked_in_at) checkIn(id,actor);
    if (visit.status==='registered') setStatus(id,'vitals',actor);
    return saved;
  });
}

const num = (x) => (x === '' || x == null || !Number.isFinite(Number(x)) ? null : Number(x));

// One path for every registration. Returns the appointment, plus a printable PIN
// the first time a phone number is registered (for the desk slip).
export function registerVisit(input, actor) {
  const clinicId = actor?.clinic_id ?? 1;
  return tx(() => {
    const source = input.source || 'desk';
    if (input.patientId && !one('SELECT 1 FROM patients WHERE id = ? AND clinic_id = ?', input.patientId, clinicId)) throw new AppError('not_found', 'Patient not found.', 404);
    // One open visit per person per day: a repeated submit returns the existing token instead.
    if (!input.allowDuplicate && !input.redFlag && (input.patientId || validPhone(input.phone))) {
      const pidExisting = input.patientId || one('SELECT id FROM patients WHERE phone = ? AND lower(trim(name)) = lower(trim(?)) AND clinic_id = ?', input.phone, String(input.name || ''), clinicId)?.id;
      // A dated booking checks that day; an undated one ("earliest slot") checks any upcoming open visit
      // with the same doctor, because the earliest slot may fall on a later day.
      const today = todayISO();
      const byDoctor = Number(input.doctorId) > 0 ? Number(input.doctorId) : null;
      const open = pidExisting && (input.date
        ? one(`SELECT a.id, a.token_no, a.time, a.date, d.name AS doctor FROM appointments a JOIN doctors d ON d.id = a.doctor_id
            WHERE a.patient_id = ? AND a.clinic_id = ? AND a.date = ? AND (? IS NULL OR a.doctor_id = ?) AND a.status IN ('registered','vitals','waiting','with_doctor','rx_pending')`, pidExisting, clinicId, input.date, byDoctor, byDoctor)
        : one(`SELECT a.id, a.token_no, a.time, a.date, d.name AS doctor FROM appointments a JOIN doctors d ON d.id = a.doctor_id
            WHERE a.patient_id = ? AND a.clinic_id = ? AND a.date >= ? AND (? IS NULL OR a.doctor_id = ?) AND a.status IN ('registered','vitals','waiting','with_doctor','rx_pending')
            ORDER BY a.date, a.time`, pidExisting, clinicId, today, byDoctor, byDoctor));
      if (open) {
        const when = open.date === today ? 'today' : new Date(`${open.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
        throw new AppError('duplicate', `${input.name} already has token ${open.token_no} with ${open.doctor} at ${label12(open.time)} ${when === 'today' ? 'today' : `on ${when}`}. Open that appointment, or book again deliberately.`, 409, { existing: open });
      }
    }
    const allergiesStatus = input.allergies_status
      || (input.allergies == null || input.allergies === '' ? 'unknown' : /^(none|no|nil|nkda)$/i.test(String(input.allergies).trim()) ? 'none' : 'listed');
    const patientId = savePatient({
      id: input.patientId || null,
      phone: input.phone, name: input.name, age: input.age, gender: input.gender, lang: input.lang,
      medicines: input.medicines, allergies: allergiesStatus === 'listed' ? input.allergies : allergiesStatus === 'none' ? null : undefined,
      allergies_status: allergiesStatus === 'unknown' ? undefined : allergiesStatus, source,
    }, actor);
    const appt = book({
      doctorId: input.doctorId || 'any', patientId, source, date: input.date, time: input.time, redFlag: input.redFlag || null,
    }, actor);
    run(`INSERT INTO intakes (appointment_id, complaint, duration, medicines, allergies, allergies_status, transcript, lang, unsure, source, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      appt.id, input.complaint || null, input.duration || null, JSON.stringify(medList(input.medicines)),
      allergiesStatus === 'listed' ? input.allergies : null, allergiesStatus,
      JSON.stringify(input.transcript || []), input.lang || null, JSON.stringify(input.unsure || []), source, nowISO());
    let vitals = null;
    if (input.vitals) vitals = addVitals(patientId, appt.id, input.vitals, 'desk', actor);
    const phone = one('SELECT phone FROM patients WHERE id = ?', patientId).phone;
    return { appointment: appt, patientId, vitals, printablePin: phone ? takePrintablePin(phone, clinicId) : null };
  });
}
