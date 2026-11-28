// Clinic setup: profile, doctors, weekly schedules and staff (owner only).
import { one, all, run, tx, audit, json } from './db.js';
import { hashPin, validPin } from './auth.js';
import { AppError } from './schedule.js';
import { emit } from './events.js';

export const clinicRow = () => one('SELECT * FROM clinic WHERE id = 1') || { name: 'Your Clinic', default_lang: 'te-IN', languages: '[]' };
export const clinicPublic = () => {
  const c = clinicRow();
  return { name: c.name, address: c.address, logo: c.logo, languages: json(c.languages, []), defaultLang: c.default_lang, setupDone: !!c.setup_done };
};

export function saveClinic({ name, address, logo, languages, defaultLang }, actor) {
  if (!String(name || '').trim()) throw new AppError('name_required', 'Enter the clinic name.');
  if (logo && (!/^data:image\/(png|jpeg|svg\+xml|webp);base64,/.test(logo) || logo.length > 400000)) {
    throw new AppError('bad_logo', 'The logo must be a PNG, JPG, SVG or WebP under 300 KB.');
  }
  const before = clinicRow();
  run(`INSERT INTO clinic (id, name, address, logo, languages, default_lang, setup_done) VALUES (1,?,?,?,?,?,1)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, logo = excluded.logo,
       languages = excluded.languages, default_lang = excluded.default_lang, setup_done = 1`,
    String(name).trim(), address || null, logo === undefined ? before.logo || null : logo || null,
    JSON.stringify(languages?.length ? languages : ['te-IN', 'hi-IN', 'kn-IN', 'en-IN']), defaultLang || 'te-IN');
  audit(actor, 'clinic.update', 'clinic', 1, { name: before.name, address: before.address }, { name, address });
  emit('setup');
  return clinicPublic();
}

const DOC_COLORS = ['#076B66', '#6A4FB3', '#B4570F', '#1559A3', '#8A3B6E', '#3C6E2E'];

export function listDoctors() {
  return all('SELECT * FROM doctors ORDER BY active DESC, id').map((d) => ({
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
export function saveDoctor(input, actor) {
  if (!String(input.name || '').trim()) throw new AppError('name_required', 'Enter the doctor’s name.');
  const slot = Number(input.slot_minutes);
  if (![10, 15, 20].includes(slot)) throw new AppError('bad_slot', 'Slot length must be 10, 15 or 20 minutes.');
  const sessions = validateSessions(input.sessions);
  return tx(() => {
    let id = input.id ? Number(input.id) : null;
    const before = id ? one('SELECT * FROM doctors WHERE id = ?', id) : null;
    if (id && !before) throw new AppError('not_found', 'Doctor not found.', 404);
    if (id) {
      run('UPDATE doctors SET name = ?, speciality = ?, reg_no = ?, slot_minutes = ?, active = ? WHERE id = ?',
        input.name.trim(), input.speciality || null, input.reg_no || null, slot, input.active === false ? 0 : 1, id);
    } else {
      const n = one('SELECT COUNT(*) AS n FROM doctors').n;
      id = Number(run('INSERT INTO doctors (name, speciality, reg_no, slot_minutes, active, color) VALUES (?,?,?,?,?,?)',
        input.name.trim(), input.speciality || null, input.reg_no || null, slot, input.active === false ? 0 : 1, DOC_COLORS[n % DOC_COLORS.length]).lastInsertRowid);
    }
    run('DELETE FROM sessions WHERE doctor_id = ?', id);
    for (const s of sessions) run('INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (?,?,?,?)', id, s.weekday, s.start, s.end);
    audit(actor, before ? 'doctor.update' : 'doctor.create', 'doctor', id, before, { ...input, sessions });
    emit('setup');
    return listDoctors().find((d) => d.id === id);
  });
}

export function listStaff() {
  return all(`SELECT s.id, s.name, s.role, s.doctor_id, s.active, d.name AS doctor FROM staff s LEFT JOIN doctors d ON d.id = s.doctor_id ORDER BY s.active DESC, s.id`)
    .map((s) => ({ ...s, active: !!s.active }));
}

export function saveStaff(input, actor) {
  if (!String(input.name || '').trim()) throw new AppError('name_required', 'Enter a name.');
  if (!['owner', 'doctor', 'desk'].includes(input.role)) throw new AppError('bad_role', 'Pick a role.');
  if (input.role === 'doctor' && !input.doctor_id) throw new AppError('doctor_required', 'Link this login to a doctor profile.');
  if (input.doctor_id && !one('SELECT 1 FROM doctors WHERE id = ?', input.doctor_id)) throw new AppError('no_doctor', 'Doctor not found.');
  if (input.doctor_id && one('SELECT 1 FROM staff WHERE doctor_id = ? AND id != ? AND active = 1', input.doctor_id, input.id || 0)) {
    throw new AppError('doctor_taken', 'Another login is already linked to this doctor.');
  }
  if (!input.id && !validPin(input.pin)) throw new AppError('bad_pin', 'Set a 4-digit PIN.');
  if (input.pin && !validPin(input.pin)) throw new AppError('bad_pin', 'The PIN must be 4 digits.');
  if (input.id) {
    const before = one('SELECT id, name, role, doctor_id, active FROM staff WHERE id = ?', input.id);
    if (!before) throw new AppError('not_found', 'Staff member not found.', 404);
    if (before.role === 'owner' && (input.role !== 'owner' || input.active === false) && one("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner' AND active = 1").n <= 1) {
      throw new AppError('last_owner', 'The clinic needs at least one active owner.');
    }
    run('UPDATE staff SET name = ?, role = ?, doctor_id = ?, active = ? WHERE id = ?', input.name.trim(), input.role, input.doctor_id || null, input.active === false ? 0 : 1, input.id);
    if (input.pin) run('UPDATE staff SET pin_hash = ?, failed = 0, locked_until = 0 WHERE id = ?', hashPin(input.pin), input.id);
    if (input.active === false) run('DELETE FROM staff_sessions WHERE staff_id = ?', input.id);
    audit(actor, 'staff.update', 'staff', input.id, before, { name: input.name, role: input.role, doctor_id: input.doctor_id, active: input.active !== false, pinChanged: !!input.pin });
    return input.id;
  }
  const id = Number(run('INSERT INTO staff (name, role, doctor_id, pin_hash) VALUES (?,?,?,?)', input.name.trim(), input.role, input.doctor_id || null, hashPin(input.pin)).lastInsertRowid);
  audit(actor, 'staff.create', 'staff', id, null, { name: input.name, role: input.role, doctor_id: input.doctor_id });
  return id;
}
