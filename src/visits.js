// Clinic QR (one per clinic, regeneratable) and visit QR codes (one per visit, opaque, short-lived, single use),
// plus front-desk check-in by token number or by scanning a visit QR (Part 0 §0.6).
import crypto from 'node:crypto';
import { db, one, all, run, audit, tx } from './db.js';
import { AppError, checkIn, getAppointment } from './schedule.js';
import { todayISO } from './time.js';

db.exec(`CREATE TABLE IF NOT EXISTS visit_codes (
  code TEXT PRIMARY KEY, appointment_id INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE INDEX IF NOT EXISTS visit_codes_appt ON visit_codes(appointment_id);`);
const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
if (!hasCol('clinic', 'qr_key')) db.exec('ALTER TABLE clinic ADD COLUMN qr_key TEXT');

const rand = (n) => crypto.randomBytes(n).toString('base64url');
export const VISIT_PREFIX = 'BDV1.';

// ---------- Clinic QR ----------
// clinicId is always the caller's own clinic (from their staff session) - every function here
// only ever reads or writes that one clinic's own key.
export function clinicQrKey(clinicId = 1) {
  const c = one('SELECT qr_key FROM clinic WHERE id = ?', clinicId);
  if (!c) return null;
  if (c.qr_key) return c.qr_key;
  const key = rand(9);
  run('UPDATE clinic SET qr_key = ? WHERE id = ?', key, clinicId);
  return key;
}
export function regenerateClinicQr(actor, clinicId = 1) {
  const key = rand(9);
  run('UPDATE clinic SET qr_key = ? WHERE id = ?', key, clinicId);
  audit(actor, 'clinic.qr_regenerated', 'clinic', clinicId);
  return key;
}
// A physical QR code carries only the opaque key, not which clinic it belongs to - so resolving
// it searches across clinics and returns which one matched (or null). This is routing/discovery
// only, exactly like the new /clinic/:slug links: it decides which clinic's public pages to show,
// never an authorization decision by itself.
export const clinicQrValid = (key) => !!key && !!one('SELECT id FROM clinic WHERE qr_key = ?', key);
export const clinicIdForQrKey = (key) => (key ? one('SELECT id FROM clinic WHERE qr_key = ?', key)?.id ?? null : null);

// ---------- Visit QR ----------
// Valid until the end of the visit day (IST). Contains only an opaque random code: no name, phone or health data.
function endOfDayMs(date) { return new Date(`${date}T23:59:59+05:30`).getTime(); }

export function visitCodeFor(appointmentId, patientId) {
  const a = getAppointment(appointmentId);
  if (!a || a.patient_id !== patientId) throw new AppError('not_found', 'Not found.', 404);
  if (['cancelled', 'done', 'no_show'].includes(a.status)) throw new AppError('closed', 'This visit is closed.', 409);
  const now = Date.now();
  const existing = one('SELECT code, expires_at FROM visit_codes WHERE appointment_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1', a.id, now);
  if (existing) return { payload: VISIT_PREFIX + existing.code, expiresAt: existing.expires_at, checkedIn: !!a.checked_in_at };
  const code = rand(12);
  run('INSERT INTO visit_codes (code, appointment_id, created_at, expires_at) VALUES (?,?,?,?)', code, a.id, now, endOfDayMs(a.date));
  return { payload: VISIT_PREFIX + code, expiresAt: endOfDayMs(a.date), checkedIn: !!a.checked_in_at };
}

// Desk scanned a visit QR: check in exactly once. Unknown (other clinic), expired or reused codes are refused.
export function checkInByCode(payload, actor) {
  const raw = String(payload || '').trim();
  if (!raw.startsWith(VISIT_PREFIX)) throw new AppError('bad_code', 'This is not a Bharat Doctor visit QR code.', 400);
  const clinicId = actor?.clinic_id ?? 1;
  return tx(() => {
    const v = one(`SELECT v.* FROM visit_codes v JOIN appointments a ON a.id = v.appointment_id
      WHERE v.code = ? AND a.clinic_id = ?`, raw.slice(VISIT_PREFIX.length), clinicId);
    if (!v) throw new AppError('unknown_code', 'This QR code is not from this clinic, or it was replaced. Type the token number instead.', 404);
    const a = getAppointment(v.appointment_id, clinicId);
    if (v.used_at) throw new AppError('used_code', `This QR code was already used${a?.checked_in_at ? ` (token ${a.token_no} is checked in)` : ''}.`, 409);
    const now = Date.now();
    if (v.expires_at < now) throw new AppError('expired_code', 'This QR code has expired. Type the token number instead.', 410);
    if (!a || a.date !== todayISO()) throw new AppError('not_today', 'This visit is not today.', 409);
    const out = checkIn(a.id, actor);
    run('UPDATE visit_codes SET used_at = ? WHERE code = ?', now, v.code);
    audit(actor, 'appointment.checkin_qr', 'appointment', a.id);
    return out;
  });
}

// Desk typed a token number: today's open visits with that token (one per doctor at most).
export function findByToken(token, doctorId = null, clinicId = 1) {
  const n = Number(String(token).replace(/\D/g, ''));
  if (!Number.isInteger(n) || n < 1) throw new AppError('bad_token', 'Type a token number.', 400);
  const rows = all(`SELECT a.id FROM appointments a
    JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
    JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id
    WHERE a.clinic_id = ? AND a.date = ? AND a.token_no = ? AND a.status NOT IN ('cancelled','done','no_show')
    ${doctorId ? 'AND a.doctor_id = ?' : ''} ORDER BY a.doctor_id`, clinicId, todayISO(), n, ...(doctorId ? [Number(doctorId)] : []));
  return rows.map((r) => {
    const a = getAppointment(r.id, clinicId);
    return { id: a.id, token_no: a.token_no, patient: a.patient, doctor: a.doctor, doctor_id: a.doctor_id, time: a.time, label: a.label, checkedIn: !!a.checked_in_at, status: a.status };
  });
}
