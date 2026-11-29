// Staff PIN login, patient phone + PIN login, kiosk devices and one-time QR handoffs.
// Everything is enforced server-side; the UI only hides what a role can't use.
import crypto from 'node:crypto';
import { config } from './config.js';
import { one, all, run, nowISO, audit } from './db.js';
import { AppError } from './schedule.js';
import { otpStatus } from './otp.js';

const STAFF_LOCK_MS = 5 * 60 * 1000;
const PATIENT_LOCK_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;
const STAFF_SESSION_MS = 12 * 3600 * 1000;
const PATIENT_SESSION_MS = 90 * 24 * 3600 * 1000;
export const isExperienceGuest = (phone) => String(phone || '').startsWith('experience-guest:');
export const isDemoGuest = (phone) => String(phone || '').startsWith('demo-guest:') || isExperienceGuest(phone);
export const isExperienceClinic = (clinicId) => !!one('SELECT 1 FROM experience_sessions WHERE clinic_id = ?', clinicId);
export const experienceClinicActive = (clinicId) => config.demoMode && !!one('SELECT 1 FROM experience_sessions e JOIN clinic c ON c.id=e.clinic_id WHERE e.clinic_id=? AND e.expires_at>? AND c.real_data=0', clinicId, Date.now());
const guestAllowed = (phone, clinicId) => isExperienceGuest(phone) ? experienceClinicActive(clinicId) : demoGuestAllowed(clinicId);
export const demoGuestAllowed = (clinicId) => config.demoMode && Number(clinicId) === 1 && !!one("SELECT 1 FROM clinic WHERE id = ? AND name = 'Rao Family Clinic' AND real_data = 0", clinicId);
const HANDOFF_MS = 10 * 60 * 1000;

export function hashPin(pin) {
  const salt = crypto.randomBytes(8).toString('hex');
  return `${salt}:${crypto.scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export function checkPin(pin, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(pin), salt, 32);
  const expected = Buffer.from(hash || '', 'hex');
  return expected.length === test.length && crypto.timingSafeEqual(test, expected);
}
export const randomPin = () => String(crypto.randomInt(1000, 10000));
const token = (n = 24) => crypto.randomBytes(n).toString('base64url');
export const validPin = (pin) => /^\d{4}$/.test(String(pin || ''));

// ---------- cookies ----------
export function readCookie(req, name) {
  const c = req.headers.cookie || '';
  const m = c.split(/;\s*/).find((x) => x.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
export function setCookie(res, name, value, maxAgeMs) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs != null) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  if (process.env.COOKIE_SECURE === '1') parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
}
export const clearCookie = (res, name) => setCookie(res, name, '', 0);

// Which clinic an unauthenticated browser means, from the routing cookie /clinic/:slug and /c/:key
// set (see server.js). Routing/discovery only - which clinic's names and sign-in list to show -
// never an authorization decision; every real permission check below uses a signed-in session's
// own clinic_id instead, never this.
export const clinicIdFromReq = (req) => {
  const id = Number(readCookie(req, 'bd_clinic')) || 1;
  return isExperienceClinic(id) ? 1 : id; // no anonymous discovery or PIN/OTP login to private demo tenants
};

// ---------- staff ----------
export const staffList = (clinicId = 1) => all('SELECT id, name, role, doctor_id FROM staff WHERE active = 1 AND clinic_id = ? ORDER BY CASE role WHEN \'owner\' THEN 0 WHEN \'doctor\' THEN 1 ELSE 2 END, id', clinicId);

export function staffLogin(staffId, pin, clinicId = 1) {
  const s = one('SELECT * FROM staff WHERE id = ? AND active = 1 AND clinic_id = ?', staffId, clinicId);
  if (!s) throw new AppError('not_found', 'Staff member not found.', 404);
  const now = Date.now();
  if (s.locked_until > now) {
    throw new AppError('locked', 'Too many wrong PINs. Try again later.', 423, { retryInSec: Math.ceil((s.locked_until - now) / 1000) });
  }
  if (!checkPin(pin, s.pin_hash)) {
    const failed = s.failed + 1;
    const locked = failed >= MAX_TRIES ? now + STAFF_LOCK_MS : 0;
    run('UPDATE staff SET failed = ?, locked_until = ? WHERE id = ?', locked ? 0 : failed, locked, s.id);
    if (locked) throw new AppError('locked', 'Too many wrong PINs. Locked for 5 minutes.', 423, { retryInSec: STAFF_LOCK_MS / 1000 });
    throw new AppError('wrong_pin', `Wrong PIN. ${MAX_TRIES - failed} ${MAX_TRIES - failed === 1 ? 'try' : 'tries'} left.`, 401, { triesLeft: MAX_TRIES - failed });
  }
  run('UPDATE staff SET failed = 0, locked_until = 0 WHERE id = ?', s.id);
  const t = token();
  run('INSERT INTO staff_sessions (token, staff_id, created_at) VALUES (?,?,?)', t, s.id, now);
  audit({ name: s.name, role: s.role, clinic_id: s.clinic_id }, 'staff.login', 'staff', s.id);
  return t;
}

export function staffFromReq(req) {
  const t = readCookie(req, 'bd_staff');
  if (!t) return null;
  const s = one(`SELECT s.id, s.name, s.role, s.doctor_id, s.must_change_pin, s.clinic_id FROM staff_sessions ss JOIN staff s ON s.id = ss.staff_id
    WHERE ss.token = ? AND s.active = 1 AND ss.created_at > ?`, t, Date.now() - STAFF_SESSION_MS);
  if (!s) return null;
  s.must_change_pin = !!s.must_change_pin;
  return s;
}

// requireStaff('owner','desk') etc. Doctors are further limited to their own doctor_id in handlers.
export const requireStaff = (...roles) => (req, res, next) => {
  const s = staffFromReq(req);
  if (!s) return res.status(401).json({ error: 'Please sign in.', code: 'signin' });
  if (roles.length && !roles.includes(s.role)) {
    audit(s, 'denied.role', 'route', null, null, { method: req.method, path: req.originalUrl.split('?')[0] });
    return res.status(403).json({ error: 'Your role cannot do this.', code: 'forbidden' });
  }
  // Owner-set (or owner-reset) PIN: the user must choose their own PIN before using anything else.
  if (s.must_change_pin && !PIN_CHANGE_OK.has(req.originalUrl.split('?')[0])) {
    return res.status(403).json({ error: 'Choose your own PIN to continue.', code: 'pin_change_required' });
  }
  req.staff = s;
  next();
};
const PIN_CHANGE_OK = new Set(['/api/staff/me', '/api/staff/pin', '/api/staff/logout', '/api/staff/events']);

// A staff member changes their own PIN (required after the owner sets or resets it).
export function changeStaffPin(staffId, current, next) {
  const s = one('SELECT * FROM staff WHERE id = ? AND active = 1', staffId);
  if (!s) throw new AppError('not_found', 'Staff member not found.', 404);
  if (!checkPin(String(current || ''), s.pin_hash)) throw new AppError('wrong_pin', 'Your current PIN didn’t match.', 401);
  if (!validPin(next)) throw new AppError('bad_pin', 'The new PIN must be 4 digits.');
  if (next === current) throw new AppError('same_pin', 'Choose a PIN different from the one you were given.');
  if (/^(\d)\1{3}$/.test(next) || ['1234', '4321', '0123', '9876'].includes(next)) throw new AppError('weak_pin', 'That PIN is too easy to guess. Choose another.');
  run('UPDATE staff SET pin_hash = ?, must_change_pin = 0, failed = 0, locked_until = 0 WHERE id = ?', hashPin(next), staffId);
  audit({ name: s.name, role: s.role, clinic_id: s.clinic_id }, 'staff.pin_changed', 'staff', staffId);
  return true;
}

// May this staff member act on this doctor's schedule/patients?
export function canActForDoctor(staff, doctorId) {
  if (!one('SELECT 1 FROM doctors WHERE id = ? AND clinic_id = ?', doctorId, staff.clinic_id ?? 1)) return false;
  if (staff.role === 'owner' || staff.role === 'desk') return true;
  return staff.role === 'doctor' && Number(staff.doctor_id) === Number(doctorId);
}

// Doctors see only patients who have (had) an appointment with them.
export function canSeePatient(staff, patientId) {
  const clinicId = staff.clinic_id ?? 1;
  if (staff.role !== 'doctor') {
    return !!one('SELECT 1 FROM patients WHERE id = ? AND clinic_id = ?', patientId, clinicId);
  }
  return !!one(`SELECT 1 FROM appointments a JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
    WHERE a.patient_id = ? AND a.doctor_id = ? AND a.clinic_id = ? LIMIT 1`, patientId, staff.doctor_id, clinicId);
}

// ---------- kiosk ----------
// clinicId (from the routing cookie - see clinicIdFromReq) scopes which clinic's staff PINs can
// unlock this device, so a kiosk only ever matches its own clinic's staff, never another one's.
export function kioskUnlock(pin, clinicId = 1) {
  const s = all('SELECT * FROM staff WHERE active = 1 AND must_change_pin = 0 AND clinic_id = ?', clinicId).find((x) => x.locked_until < Date.now() && checkPin(pin, x.pin_hash));
  if (!s) throw new AppError('wrong_pin', 'That PIN didn’t match a staff member.', 401);
  const t = token();
  run('INSERT INTO kiosk_devices (token, created_by, created_at) VALUES (?,?,?)', t, s.id, Date.now());
  audit({ name: s.name, role: s.role, clinic_id: s.clinic_id }, 'kiosk.unlock', 'kiosk', null);
  return t;
}
// Joined to the unlocking staff member's own clinic, so a kiosk device always acts within the
// clinic of whoever unlocked it - never a client-supplied value, never a guess.
export const kioskFromReq = (req) => {
  const t = readCookie(req, 'bd_kiosk');
  if (!t) return null;
  return one('SELECT k.*, s.clinic_id FROM kiosk_devices k JOIN staff s ON s.id = k.created_by WHERE k.token = ? AND s.active = 1 AND s.must_change_pin = 0', t);
};
export const requireKiosk = (req, res, next) => {
  const k = kioskFromReq(req);
  if (!k) return res.status(401).json({ error: 'Check-in is locked on this device. A staff member must unlock it.', code: 'kiosk_locked' });
  req.kiosk = k;
  next();
};
export function kioskLock(req, pin) {
  const k = kioskFromReq(req);
  if (!k) throw new AppError('kiosk_locked', 'Device is locked.', 401);
  const s = all('SELECT * FROM staff WHERE active = 1 AND clinic_id = ?', k.clinic_id).find((x) => checkPin(pin, x.pin_hash));
  if (!s) throw new AppError('wrong_pin', 'That PIN didn’t match a staff member.', 401);
  const t = readCookie(req, 'bd_kiosk');
  if (t) run('DELETE FROM kiosk_devices WHERE token = ?', t);
  audit({ name: s.name, role: s.role, clinic_id: s.clinic_id }, 'kiosk.lock', 'kiosk', null);
}

// ---------- patients (phone + PIN; one PIN per phone, family shares it) ----------
// Starting PIN. Demo/fictional-data clinics: the last 4 digits of the mobile for everyone (founder decision,
// 29 Nov 2026); the family can change it in the app's profile. A real-data clinic keeps a random PIN that is
// printed once on the slip.
export function startingPin(phone, clinicId = 1) {
  const st = otpStatus(clinicId);
  if (st.demo && !st.realData) return { pin: String(phone).slice(-4), plainOnce: null };
  const pin = randomPin();
  return { pin, plainOnce: pin };
}
export const defaultPinIsLast4 = (clinicId = 1) => { const st = otpStatus(clinicId); return st.demo && !st.realData; };

export function ensurePhone(phone, clinicId = 1) {
  let row = one('SELECT * FROM phones WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  if (!row) {
    const { pin, plainOnce } = startingPin(phone, clinicId);
    run('INSERT INTO phones (phone, pin_hash, pin_plain_once, clinic_id) VALUES (?,?,?,?)', phone, hashPin(pin), plainOnce, clinicId);
    row = one('SELECT * FROM phones WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  }
  return row;
}

// The plain PIN is kept only until it has been printed/shown once at the desk.
export function takePrintablePin(phone, clinicId = 1) {
  const row = one('SELECT pin_plain_once FROM phones WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  return row?.pin_plain_once || null;
}

export function resetPhonePin(phone, actor) {
  const clinicId = actor?.clinic_id ?? 1;
  if (isDemoGuest(phone)) throw new AppError('demo_guest', 'Demo visitors use temporary access.');
  const { pin, plainOnce } = startingPin(phone, clinicId);
  run('UPDATE phones SET pin_hash = ?, pin_plain_once = ?, failed = 0, locked_until = 0 WHERE phone = ? AND clinic_id = ?', hashPin(pin), plainOnce, phone, clinicId);
  // A reset means the old PIN may be known to someone else: sign out every device on this number.
  run('DELETE FROM patient_sessions WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  audit(actor, 'patient.pin_reset', 'phone', null, null, { phone: phone.replace(/\d(?=\d{4})/g, '•') });
  return pin;
}

export function startPatientSession(res, phone, patientId = null, clinicId = 1) {
  if (!one('SELECT 1 FROM patients WHERE phone = ? AND clinic_id = ? AND (? IS NULL OR id = ?)', phone, clinicId, patientId, patientId)) throw new AppError('not_found', 'Patient not found.', 404);
  if (isDemoGuest(phone) && !guestAllowed(phone, clinicId)) throw new AppError('not_found', 'Demo unavailable.', 404);
  const ttl = isExperienceGuest(phone) ? Math.max(0, one('SELECT expires_at FROM experience_sessions WHERE clinic_id=?',clinicId).expires_at-Date.now()) : isDemoGuest(phone) ? 8 * 3600_000 : PATIENT_SESSION_MS;
  const t = token();
  run('INSERT INTO patient_sessions (token, phone, patient_id, created_at, expires_at, clinic_id) VALUES (?,?,?,?,?,?)', t, phone, patientId, Date.now(), Date.now() + ttl, clinicId);
  run('UPDATE phones SET first_login_at = COALESCE(first_login_at, ?) WHERE phone = ? AND clinic_id = ?', nowISO(), phone, clinicId);
  setCookie(res, 'bd_patient', t, ttl);
  setCookie(res, 'bd_clinic', clinicId, ttl);
  return t;
}

export function patientLogin(res, phone, pin, clinicId = 1) {
  const row = one('SELECT * FROM phones WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  const now = Date.now();
  if (!row || !one('SELECT 1 FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId)) {
    throw new AppError('unknown_phone', 'We couldn’t find this number. Please check it, or ask the front desk.', 404);
  }
  if (row.locked_until > now) {
    throw new AppError('locked', 'Too many wrong PINs. Please wait, or ask the front desk to reset your PIN.', 423, { retryInSec: Math.ceil((row.locked_until - now) / 1000) });
  }
  if (!checkPin(pin, row.pin_hash)) {
    const failed = row.failed + 1;
    const locked = failed >= MAX_TRIES ? now + PATIENT_LOCK_MS : 0;
    run('UPDATE phones SET failed = ?, locked_until = ? WHERE phone = ? AND clinic_id = ?', locked ? 0 : failed, locked, phone, clinicId);
    if (locked) throw new AppError('locked', 'Too many wrong PINs. Locked for 15 minutes. The front desk can reset your PIN.', 423, { retryInSec: PATIENT_LOCK_MS / 1000 });
    throw new AppError('wrong_pin', 'Wrong PIN.', 401, { triesLeft: MAX_TRIES - failed });
  }
  run('UPDATE phones SET failed = 0, locked_until = 0 WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  const people = all('SELECT id FROM patients WHERE phone = ? AND clinic_id = ?', phone, clinicId);
  return startPatientSession(res, phone, people.length === 1 ? people[0].id : null, clinicId);
}

export function patientSession(req) {
  const t = readCookie(req, 'bd_patient');
  if (!t) return null;
  const s = one('SELECT * FROM patient_sessions WHERE token = ? AND expires_at > ?', t, Date.now());
  if (!s || (isDemoGuest(s.phone) && !guestAllowed(s.phone,s.clinic_id))) return null;
  return { ...s, patientIds: all('SELECT id FROM patients WHERE phone = ? AND clinic_id = ?', s.phone, s.clinic_id).map((p) => p.id) };
}

export const requirePatient = (req, res, next) => {
  const s = patientSession(req);
  if (!s) return res.status(401).json({ error: 'Please sign in.', code: 'signin' });
  req.patientSession = s;
  next();
};

// The open patient must be selected and must belong to this phone.
export const requireSelectedPatient = (req, res, next) =>
  requirePatient(req, res, () => {
    const s = req.patientSession;
    if (!s.patient_id || !s.patientIds.includes(s.patient_id)) return res.status(409).json({ error: 'Choose who you are.', code: 'pick_patient' });
    req.patientId = s.patient_id;
    next();
  });

export function selectPatient(req, patientId) {
  const s = req.patientSession;
  if (!s.patientIds.includes(Number(patientId))) throw new AppError('forbidden', 'Not your record.', 403);
  run('UPDATE patient_sessions SET patient_id = ? WHERE token = ?', Number(patientId), s.token);
}

export function patientLogout(req, res) {
  const t = readCookie(req, 'bd_patient');
  if (t) run('DELETE FROM patient_sessions WHERE token = ?', t);
  clearCookie(res, 'bd_patient');
}

// ---------- one-time kiosk QR (valid 10 minutes, single use) ----------
export function createHandoff(patientId, appointmentId) {
  const t = token(18);
  run('INSERT INTO handoffs (token, patient_id, appointment_id, expires_at) VALUES (?,?,?,?)', t, patientId, appointmentId, Date.now() + HANDOFF_MS);
  return { token: t, expiresAt: Date.now() + HANDOFF_MS };
}

export function redeemHandoff(res, t) {
  const h = one('SELECT * FROM handoffs WHERE token = ?', t);
  if (!h) throw new AppError('invalid', 'This code isn’t valid. Please ask the front desk.', 404);
  if (h.used_at) throw new AppError('used', 'This code was already used. If that wasn’t you, tell the front desk.', 410);
  if (h.expires_at < Date.now()) throw new AppError('expired', 'This code has expired (10 minutes). The front desk can give you a slip.', 410);
  run('UPDATE handoffs SET used_at = ? WHERE token = ?', Date.now(), t);
  const p = one('SELECT phone, clinic_id FROM patients WHERE id = ?', h.patient_id);
  const phone = one('SELECT * FROM phones WHERE phone = ? AND clinic_id = ?', p.phone, p.clinic_id);
  const needsPin = !isDemoGuest(p.phone) && (!phone.first_login_at || !!phone.pin_plain_once);
  startPatientSession(res, p.phone, h.patient_id, p.clinic_id);
  return { patientId: h.patient_id, appointmentId: h.appointment_id, needsPin };
}

export function handoffStatus(t, clinicId) {
  const h = one(`SELECT h.used_at, h.expires_at FROM handoffs h JOIN patients p ON p.id = h.patient_id
    WHERE h.token = ? AND p.clinic_id = ?`, t, clinicId);
  if (!h) return 'invalid';
  if (h.used_at) return 'used';
  return h.expires_at < Date.now() ? 'expired' : 'waiting';
}

export function setPhonePin(phone, pin, keepToken = null, clinicId = 1) {
  if (isDemoGuest(phone)) throw new AppError('demo_guest', 'Demo visitors use temporary access.');
  if (!validPin(pin)) throw new AppError('bad_pin', 'Choose 4 digits.');
  run('UPDATE phones SET pin_hash = ?, pin_plain_once = NULL WHERE phone = ? AND clinic_id = ?', hashPin(pin), phone, clinicId);
  // New PIN: other devices signed in with the old PIN are signed out; this device stays in.
  run('DELETE FROM patient_sessions WHERE phone = ? AND clinic_id = ? AND token != ?', phone, clinicId, keepToken || '');
}
