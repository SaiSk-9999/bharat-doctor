// Clinic setup: profile, doctors, weekly schedules and staff (owner only).
import { one, all, run, tx, audit, json } from './db.js';
import { hashPin, validPin } from './auth.js';
import { AppError, slotTimes } from './schedule.js';
import { todayISO } from './time.js';
import { emit } from './events.js';

// 5.0 priority 1: clinic is now a real multi-row tenant registry (see db.js). clinicId is always
// the caller's own clinic (from their staff session) - never a client-supplied value - so every
// function below only ever reads or writes that one clinic's rows.
export const clinicRow = (clinicId = 1) => one('SELECT * FROM clinic WHERE id = ?', clinicId) || { name: 'Your Clinic', default_lang: 'te-IN', languages: '[]' };
export const clinicPublic = (clinicId = 1) => {
  const c = clinicRow(clinicId);
  return { name: c.name, address: c.address, logo: c.logo, languages: json(c.languages, []), defaultLang: c.default_lang, setupDone: !!c.setup_done, slug: c.slug };
};

// A unique, URL-safe handle for /clinic/:slug links (e.g. "rao-family") - routing/discovery only,
// never an authorization decision by itself (see src/routes/public.js).
function makeSlug(name) {
  const base = String(name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clinic';
  let slug = base; let n = 1;
  while (one('SELECT 1 FROM clinic WHERE slug = ?', slug)) slug = `${base}-${++n}`;
  return slug;
}
export const clinicBySlug = (slug) => (slug ? one('SELECT id FROM clinic WHERE slug = ? AND id NOT IN (SELECT clinic_id FROM experience_sessions)', String(slug).toLowerCase()) ?? null : null);

// Founder-only: creates a new clinic tenant. Nothing else in this file can call this - saveClinic
// below only ever updates an existing clinic, it never creates one out of thin air.
export function createClinic(name, actor) {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new AppError('name_required', 'Enter the clinic name.');
  const slug = makeSlug(trimmed);
  const id = Number(run("INSERT INTO clinic (name, default_lang, setup_done, slug) VALUES (?, 'te-IN', 0, ?)", trimmed, slug).lastInsertRowid);
  audit(actor, 'clinic.provision', 'clinic', id, null, { name: trimmed, slug });
  return { id, slug, ...clinicPublic(id) };
}

export function saveClinic({ name, address, logo, languages, defaultLang }, actor, clinicId = 1) {
  if (!String(name || '').trim()) throw new AppError('name_required', 'Enter the clinic name.');
  if (logo && (!/^data:image\/(png|jpeg|svg\+xml|webp);base64,/.test(logo) || logo.length > 400000)) {
    throw new AppError('bad_logo', 'The logo must be a PNG, JPG, SVG or WebP under 300 KB.');
  }
  const before = clinicRow(clinicId);
  run(`INSERT INTO clinic (id, name, address, logo, languages, default_lang, setup_done) VALUES (?,?,?,?,?,?,1)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, logo = excluded.logo,
       languages = excluded.languages, default_lang = excluded.default_lang, setup_done = 1`,
    clinicId, String(name).trim(), address || null, logo === undefined ? before.logo || null : logo || null,
    JSON.stringify(languages?.length ? languages : ['te-IN', 'hi-IN', 'kn-IN', 'en-IN']), defaultLang || 'te-IN');
  audit(actor, 'clinic.update', 'clinic', clinicId, { name: before.name, address: before.address }, { name, address });
  emit('setup', {}, { staff: true, clinicId });
  return clinicPublic(clinicId);
}

const DOC_COLORS = ['#076B66', '#6A4FB3', '#B4570F', '#1559A3', '#8A3B6E', '#3C6E2E'];

export function listDoctors(clinicId = 1) {
  return all('SELECT * FROM doctors WHERE clinic_id = ? ORDER BY active DESC, id', clinicId).map((d) => ({
    ...d, active: !!d.active,
    sessions: all('SELECT weekday, start, end FROM sessions WHERE doctor_id = ? ORDER BY weekday, start', d.id),
  }));
}

function validateSessions(sessions) {
  const list = (sessions || []).map((s) => ({ weekday: Number(s.weekday), start: String(s.start), end: String(s.end) }));
  for (const s of list) {
    if (!(s.weekday >= 0 && s.weekday <= 6)) throw new AppError('bad_day', 'Pick a valid day.');
    if (!/^\d{2}:\d{2}$/.test(s.start) || !/^\d{2}:\d{2}$/.test(s.end)) throw new AppError('bad_time', 'Times must be like 09:30.');
    if (s.start >= s.end) throw new AppError('bad_range', `A session on ${DAY[s.weekday]} ends before it starts.`);
  }
  for (let d = 0; d < 7; d++) {
    const day = list.filter((s) => s.weekday === d).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < day.length; i++) {
      if (day[i].start < day[i - 1].end) {
        throw new AppError('overlap', `Sessions overlap on ${DAY[d]}: ${day[i - 1].start}–${day[i - 1].end} and ${day[i].start}–${day[i].end}.`, 400, { weekday: d });
      }
    }
  }
  return list;
}
export const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Saving a schedule changes future FREE slots only; booked appointments keep their times.
export function saveDoctor(input, actor, clinicId = 1) {
  if (!String(input.name || '').trim()) throw new AppError('name_required', 'Enter the doctor’s name.');
  const slot = input.slot_minutes === undefined || input.slot_minutes === null || input.slot_minutes === '' ? 15 : Number(input.slot_minutes);
  if (![10, 15, 20].includes(slot)) throw new AppError('bad_slot', 'Slot length must be 10, 15 or 20 minutes.');
  const sessions = validateSessions(input.sessions);
  return tx(() => {
    let id = input.id ? Number(input.id) : null;
    // Scoped by clinic_id in the lookup itself - editing another clinic's doctor by guessing its id
    // reads as "not found", exactly like it would if that doctor truly didn't exist.
    const before = id ? one('SELECT * FROM doctors WHERE id = ? AND clinic_id = ?', id, clinicId) : null;
    if (id && !before) throw new AppError('not_found', 'Doctor not found.', 404);
    if (id) {
      run('UPDATE doctors SET name = ?, speciality = ?, reg_no = ?, slot_minutes = ?, active = ? WHERE id = ?',
        input.name.trim(), input.speciality || null, input.reg_no || null, slot, input.active === false ? 0 : 1, id);
    } else {
      const n = one('SELECT COUNT(*) AS n FROM doctors WHERE clinic_id = ?', clinicId).n;
      id = Number(run('INSERT INTO doctors (clinic_id, name, speciality, reg_no, slot_minutes, active, color) VALUES (?,?,?,?,?,?,?)',
        clinicId, input.name.trim(), input.speciality || null, input.reg_no || null, slot, input.active === false ? 0 : 1, DOC_COLORS[n % DOC_COLORS.length]).lastInsertRowid);
    }
    run('DELETE FROM sessions WHERE doctor_id = ?', id);
    for (const s of sessions) run('INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (?,?,?,?)', id, s.weekday, s.start, s.end);
    audit(actor, before ? 'doctor.update' : 'doctor.create', 'doctor', id, before, { ...input, sessions });
    emit('setup', {}, { staff: true, clinicId });
    // Never cancel silently: list upcoming bookings that no longer fit the new timings, for the desk to handle.
    const affected = before ? affectedBookings(id) : [];
    if (affected.length) audit(actor, 'doctor.schedule_conflicts', 'doctor', id, null, { count: affected.length, ids: affected.map((a) => a.id) });
    return { ...listDoctors(clinicId).find((d) => d.id === id), affected };
  });
}

// Optional staff mobile: blank, or a 10-digit Indian mobile (+91 / 0 prefixes allowed).
function staffMobile(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  let d = String(v).replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3); else if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) throw new AppError('bad_mobile', 'Enter a 10-digit mobile number, or leave it blank.');
  return d;
}

export function listStaff(clinicId = 1) {
  return all(`SELECT s.id, s.name, s.role, s.doctor_id, s.active, s.mobile, s.must_change_pin, d.name AS doctor FROM staff s LEFT JOIN doctors d ON d.id = s.doctor_id WHERE s.clinic_id = ? ORDER BY s.active DESC, s.id`, clinicId)
    .map((s) => ({ ...s, active: !!s.active, must_change_pin: !!s.must_change_pin }));
}

export function saveStaff(input, actor, clinicId = 1) {
  if (!String(input.name || '').trim()) throw new AppError('name_required', 'Enter a name.');
  if (!['owner', 'doctor', 'desk'].includes(input.role)) throw new AppError('bad_role', 'Pick a role.');
  if (input.role === 'doctor' && !input.doctor_id) throw new AppError('doctor_required', 'Link this login to a doctor profile.');
  if (input.doctor_id && !one('SELECT 1 FROM doctors WHERE id = ? AND clinic_id = ?', input.doctor_id, clinicId)) throw new AppError('no_doctor', 'Doctor not found.');
  if (input.doctor_id && one('SELECT 1 FROM staff WHERE doctor_id = ? AND clinic_id = ? AND id != ? AND active = 1', input.doctor_id, clinicId, input.id || 0)) {
    throw new AppError('doctor_taken', 'Another login is already linked to this doctor.');
  }
  if (!input.id && !validPin(input.pin)) throw new AppError('bad_pin', 'Set a 4-digit PIN.');
  if (input.pin && !validPin(input.pin)) throw new AppError('bad_pin', 'The PIN must be 4 digits.');
  const mobile = staffMobile(input.mobile);
  if (input.id) {
    // Scoped by clinic_id - editing another clinic's staff member by guessing their id reads as
    // "not found".
    const before = one('SELECT id, name, role, doctor_id, active FROM staff WHERE id = ? AND clinic_id = ?', input.id, clinicId);
    if (!before) throw new AppError('not_found', 'Staff member not found.', 404);
    if (before.role === 'owner' && (input.role !== 'owner' || input.active === false) && one("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner' AND active = 1 AND clinic_id = ?", clinicId).n <= 1) {
      throw new AppError('last_owner', 'The clinic needs at least one active owner.');
    }
    const keepMobile = input.mobile === undefined;
    run('UPDATE staff SET name = ?, role = ?, doctor_id = ?, active = ?, mobile = CASE WHEN ? THEN mobile ELSE ? END WHERE id = ?', input.name.trim(), input.role, input.doctor_id || null, input.active === false ? 0 : 1, keepMobile ? 1 : 0, mobile, input.id);
    if (input.pin) {
      // A PIN the owner sets for someone else must be changed by that person at their next sign-in.
      const mustChange = Number(actor?.id) === Number(input.id) ? 0 : 1;
      run('UPDATE staff SET pin_hash = ?, must_change_pin = ?, failed = 0, locked_until = 0 WHERE id = ?', hashPin(input.pin), mustChange, input.id);
      run('DELETE FROM staff_sessions WHERE staff_id = ?', input.id);
    }
    if (input.active === false) run('DELETE FROM staff_sessions WHERE staff_id = ?', input.id);
    audit(actor, input.active === false && before.active ? 'staff.deactivate' : 'staff.update', 'staff', input.id, before, { name: input.name, role: input.role, doctor_id: input.doctor_id, active: input.active !== false, pinReset: !!input.pin });
    return input.id;
  }
  const id = Number(run('INSERT INTO staff (clinic_id, name, role, doctor_id, pin_hash, mobile, must_change_pin) VALUES (?,?,?,?,?,?,1)', clinicId, input.name.trim(), input.role, input.doctor_id || null, hashPin(input.pin), mobile).lastInsertRowid);
  audit(actor, 'staff.create', 'staff', id, null, { name: input.name, role: input.role, doctor_id: input.doctor_id, mobile: !!mobile });
  return id;
}

// Upcoming booked/waiting appointments of a doctor whose time is no longer a slot (changed sessions,
// slot length or the doctor made inactive). Nothing is changed; the desk decides what to do.
export function affectedBookings(doctorId) {
  const doc = one('SELECT active FROM doctors WHERE id = ?', doctorId);
  const today = todayISO();
  const rows = all(`SELECT a.id, a.date, a.time, a.token_no, a.status, p.name AS patient FROM appointments a JOIN patients p ON p.id = a.patient_id
    WHERE a.doctor_id = ? AND a.date >= ? AND a.status IN ('booked','registered','vitals','waiting') ORDER BY a.date, a.time`, doctorId, today);
  const cache = new Map();
  return rows.filter((a) => {
    if (!doc?.active) return true;
    if (!cache.has(a.date)) cache.set(a.date, new Set(slotTimes(doctorId, a.date)));
    return !cache.get(a.date).has(a.time);
  });
}
