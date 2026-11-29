// In-app notices for patients, the staff "Call these patients" list, and staff alerts.
import { one, run, nowISO, json } from './db.js';
import { notice } from './lang.js';
import { emit } from './events.js';

// Creates a localized notice. `dedupe` makes reminders idempotent.
export function notify(patientId, type, key, vars, { data = {}, dedupe = null } = {}) {
  const p = one('SELECT lang FROM patients WHERE id = ?', patientId);
  if (!p) return null;
  const { title, body } = notice(key, p.lang, vars);
  const r = run(
    'INSERT OR IGNORE INTO notices (patient_id, type, title, body, data, dedupe, created_at) VALUES (?,?,?,?,?,?,?)',
    patientId, type, title, body, JSON.stringify(data), dedupe, nowISO(),
  );
  if (r.changes) emit('notice', { patientId }, { patientIds: [patientId] });
  return r.changes ? Number(r.lastInsertRowid) : null;
}

// Patients who have never opened the app can't see notices: the desk phones them.
export function needsCall(patientId) {
  const p = one('SELECT ph.first_login_at FROM patients p JOIN phones ph ON ph.phone = p.phone AND ph.clinic_id = p.clinic_id WHERE p.id = ?', patientId);
  return !!p && !p.first_login_at;
}

export function addCall(patientId, appointmentId, message) {
  run('INSERT INTO call_list (patient_id, appointment_id, message, created_at) VALUES (?,?,?,?)', patientId, appointmentId, message, nowISO());
  emit('calls', {}, { staff: true, clinicId: one('SELECT clinic_id FROM patients WHERE id = ?', patientId)?.clinic_id });
}

export function staffAlert(type, level, message, data = {}, doctorId, clinicId) {
  const r = run(
    'INSERT INTO staff_alerts (type, level, message, data, doctor_id, created_at, clinic_id) VALUES (?,?,?,?,?,?,?)',
    type, level, message, JSON.stringify(data), doctorId, nowISO(), clinicId,
  );
  emit('alert', { level, alertType: type, id: Number(r.lastInsertRowid), doctorId }, { staff: true, clinicId });
  return Number(r.lastInsertRowid);
}

export const alertRow = (a) => ({ ...a, data: json(a.data, {}) });
