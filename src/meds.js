// Medicines at home: schedule from APPROVED prescriptions only, "Taken" logs,
// self-reported adherence, running-out maths, and the reminder ticker.
import { one, all, run, nowISO, json } from './db.js';
import { parsePattern, t } from './lang.js';
import { perDay } from './rx.js';
import { notify } from './notices.js';
import { emit } from './events.js';
import { todayISO, addDaysISO, daysBetween, nowMinutes, toMinutes } from './time.js';
import { AppError } from './schedule.js';

const SLOTS = ['m', 'a', 'n'];
const UNDO_MS = 10 * 60 * 1000;
const DUE_WINDOW_MIN = 180;

export const reminderTimes = (p) => ({ m: '08:00', a: '14:00', n: '21:00', ...json(p.reminder_times, {}) });

// Approved (not superseded) prescriptions for a patient, with each item's course window.
export function activeItems(patientId, date = todayISO()) {
  const rows = all("SELECT p.*, d.name AS doctor FROM prescriptions p JOIN doctors d ON d.id = p.doctor_id WHERE p.patient_id = ? AND p.status = 'approved' ORDER BY p.approved_at DESC", patientId);
  const out = [];
  // A doctor's newest approved prescription replaces that doctor's earlier ones from its start date
  // (so a monthly refill doesn't show the same medicine twice). Other doctors' courses are untouched.
  const latestStartByDoctor = new Map();
  for (const rx of rows) {
    const start = rx.start_date || rx.approved_at.slice(0, 10);
    const replacedFrom = latestStartByDoctor.get(rx.doctor_id);
    if (!replacedFrom) latestStartByDoctor.set(rx.doctor_id, start);
    json(rx.items, []).forEach((it, idx) => {
      let end = addDaysISO(start, it.days); // exclusive
      if (replacedFrom && replacedFrom < end) end = replacedFrom > start ? replacedFrom : start;
      out.push({ rxId: rx.id, idx, doctor: rx.doctor, start, end, replaced: !!replacedFrom, active: date >= start && date < end, ...it });
    });
  }
  return out;
}

// Running-out maths (US-8.3). Units = tablets (pattern counts per dose).
// remaining = base quantity − units taken since that base; base = the last "I bought more", else the prescribed quantity.
export function supply(item, date = todayISO()) {
  const counts = parsePattern(item.dose_pattern) || [0, 0, 0];
  const daily = perDay(item.dose_pattern);
  if (!daily) return null;
  const refill = one('SELECT * FROM refills WHERE rx_id = ? AND item = ? ORDER BY at DESC LIMIT 1', item.rxId, item.idx);
  const logs = all('SELECT slot, taken_at FROM dose_logs WHERE rx_id = ? AND item = ?', item.rxId, item.idx)
    .filter((l) => !refill || l.taken_at > refill.at);
  const used = logs.reduce((n, l) => n + counts[SLOTS.indexOf(l.slot)], 0);
  const base = refill ? refill.quantity : item.quantity;
  const remaining = Math.max(0, base - used);
  const daysLeft = Math.floor(remaining / daily);
  const courseDaysLeft = Math.max(0, daysBetween(date, item.end));
  const courseOver = courseDaysLeft <= 0;
  return {
    remaining, daysLeft, courseDaysLeft, refillId: refill?.id || 0,
    // No alert when the course ends before the tablets do.
    alert: !courseOver && daysLeft <= 3 && daysLeft < courseDaysLeft,
    lastsUntil: addDaysISO(date, daysLeft),
  };
}

export function medsToday(patientId) {
  const p = one('SELECT * FROM patients WHERE id = ?', patientId);
  const times = reminderTimes(p);
  const date = todayISO();
  const now = nowMinutes();
  const items = activeItems(patientId, date);
  const active = items.filter((i) => i.active);
  const logs = all(`SELECT * FROM dose_logs WHERE date = ? AND rx_id IN (${active.map(() => '?').join(',') || 'NULL'})`, date, ...active.map((i) => i.rxId));
  const groups = SLOTS.map((slot, si) => {
    const at = toMinutes(times[slot]);
    const meds = active.filter((i) => (parsePattern(i.dose_pattern) || [])[si] > 0).map((i) => {
      const log = logs.find((l) => l.rx_id === i.rxId && l.item === i.idx && l.slot === slot);
      const state = log ? 'taken' : now < at ? 'later' : now < at + DUE_WINDOW_MIN ? 'now' : 'not_marked';
      return {
        rxId: i.rxId, item: i.idx, drug: i.drug, strength: i.strength, form: i.form, count: parsePattern(i.dose_pattern)[si],
        food: i.food, state, takenAt: log?.taken_at || null, canUndo: !!log && Date.now() - log.taken_at < UNDO_MS,
        courseDay: daysBetween(i.start, date) + 1, days: i.days,
      };
    });
    return { slot, time: times[slot], meds };
  }).filter((g) => g.meds.length);
  const supplyList = active.map((i) => ({ rxId: i.rxId, item: i.idx, drug: i.drug, strength: i.strength, ends: i.end, ...supply(i, date) }));
  return { date, times, groups, supply: supplyList, adherence: adherence(patientId), finished: items.filter((i) => !i.active && i.end <= date).slice(0, 10) };
}

// Self-reported: taken ÷ scheduled doses whose time has passed, over approved courses.
export function adherence(patientId, sinceDays = 30) {
  const p = one('SELECT * FROM patients WHERE id = ?', patientId);
  if (!p) return null;
  const times = reminderTimes(p);
  const today = todayISO();
  const now = nowMinutes();
  let scheduled = 0;
  let taken = 0;
  for (const it of activeItems(patientId, today)) {
    const counts = parsePattern(it.dose_pattern) || [0, 0, 0];
    const from = it.start > addDaysISO(today, -sinceDays) ? it.start : addDaysISO(today, -sinceDays);
    for (let d = from; d <= today && d < it.end; d = addDaysISO(d, 1)) {
      SLOTS.forEach((slot, si) => {
        if (!counts[si]) return;
        if (d === today && now < toMinutes(times[slot])) return;
        scheduled++;
      });
    }
    taken += one('SELECT COUNT(*) AS n FROM dose_logs WHERE rx_id = ? AND item = ? AND date >= ? AND date <= ?', it.rxId, it.idx, from, today).n;
  }
  // No app use and nothing marked: we have no data, which is not the same as 0%.
  const usesApp = one('SELECT ph.first_login_at FROM phones ph JOIN patients p ON p.phone = ph.phone AND p.clinic_id = ph.clinic_id WHERE p.id = ?', patientId)?.first_login_at;
  if (!usesApp && !taken) return null;
  return scheduled ? { percent: Math.round((Math.min(taken, scheduled) / scheduled) * 100), taken, scheduled } : null;
}

function ownItem(patientId, rxId, idx) {
  const rx = one("SELECT * FROM prescriptions WHERE id = ? AND patient_id = ? AND status = 'approved'", rxId, patientId);
  if (!rx) throw new AppError('not_found', 'Medicine not found.', 404);
  const it = json(rx.items, [])[idx];
  if (!it) throw new AppError('not_found', 'Medicine not found.', 404);
  return it;
}

export function markTaken(patientId, { rxId, item, slot, date }) {
  ownItem(patientId, rxId, item);
  if (!SLOTS.includes(slot)) throw new AppError('bad_slot', 'Unknown time of day.');
  const d = date || todayISO();
  if (d !== todayISO()) throw new AppError('only_today', 'You can mark only today’s doses.');
  run('INSERT OR IGNORE INTO dose_logs (rx_id, item, date, slot, taken_at) VALUES (?,?,?,?,?)', rxId, item, d, slot, Date.now());
  emit('meds', { patientId }, { patientIds: [patientId] });
}

export function undoTaken(patientId, { rxId, item, slot, date }) {
  ownItem(patientId, rxId, item);
  const log = one('SELECT * FROM dose_logs WHERE rx_id = ? AND item = ? AND date = ? AND slot = ?', rxId, item, date || todayISO(), slot);
  if (!log) return;
  if (Date.now() - log.taken_at > UNDO_MS) throw new AppError('too_late', 'Undo is available for 10 minutes.', 409);
  run('DELETE FROM dose_logs WHERE id = ?', log.id);
  emit('meds', { patientId }, { patientIds: [patientId] });
}

export function boughtMore(patientId, { rxId, item, quantity }) {
  ownItem(patientId, rxId, item);
  const q = Number(quantity);
  if (!(q > 0 && q <= 1000)) throw new AppError('bad_quantity', 'Enter how many tablets you bought.');
  // The new count is what's in hand now: leftover + new purchase is up to the patient to enter.
  run('INSERT INTO refills (rx_id, item, quantity, at) VALUES (?,?,?,?)', rxId, item, q, Date.now());
  emit('meds', { patientId }, { patientIds: [patientId] });
}

export function setReminderTimes(patientId, times) {
  const ok = (x) => /^\d{2}:\d{2}$/.test(x);
  const cur = reminderTimes(one('SELECT reminder_times FROM patients WHERE id = ?', patientId));
  const next = { m: ok(times.m) ? times.m : cur.m, a: ok(times.a) ? times.a : cur.a, n: ok(times.n) ? times.n : cur.n };
  if (!(next.m < next.a && next.a < next.n)) throw new AppError('order', 'Morning must be before afternoon, and afternoon before night.');
  run('UPDATE patients SET reminder_times = ? WHERE id = ?', JSON.stringify(next), patientId);
  return next;
}

// ---------- Reminder ticker: medicine times, running out, follow-ups ----------
export function tick() {
  const date = todayISO();
  const now = nowMinutes();
  const patients = all("SELECT DISTINCT p.* FROM patients p JOIN prescriptions r ON r.patient_id = p.id WHERE r.status = 'approved'");
  for (const p of patients) {
    const times = reminderTimes(p);
    const items = activeItems(p.id, date).filter((i) => i.active);
    SLOTS.forEach((slot, si) => {
      const at = toMinutes(times[slot]);
      if (now < at || now > at + 30) return; // never fire a stale reminder much later
      const meds = items.filter((i) => (parsePattern(i.dose_pattern) || [])[si] > 0);
      if (!meds.length) return;
      notify(p.id, 'medicine', 'n_medTime', { slot: t(`slot_${slot}`, p.lang), list: meds.map((m) => [m.drug, m.strength].filter(Boolean).join(' ')).join(', ') },
        { data: { slot }, dedupe: `med:${p.id}:${date}:${slot}` });
    });
    for (const i of items) {
      const s = supply(i, date);
      if (s?.alert) {
        notify(p.id, 'running_out', 'n_runningOut', { drug: [i.drug, i.strength].filter(Boolean).join(' '), n: s.daysLeft },
          { data: { rxId: i.rxId, item: i.idx }, dedupe: `out:${i.rxId}:${i.idx}:${s.refillId}` });
      }
    }
  }
  // Follow-ups: the day before at 18:00 and on the day at 08:00 (IST).
  const follows = all(`SELECT r.id, r.patient_id, r.follow_up_date, d.name AS doctor FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id
    WHERE r.status = 'approved' AND r.follow_up_date IN (?, ?)`, date, addDaysISO(date, 1));
  for (const f of follows) {
    if (f.follow_up_date === addDaysISO(date, 1) && now >= toMinutes('18:00')) {
      notify(f.patient_id, 'followup', 'n_followupTomorrow', { doctor: f.doctor, date: f.follow_up_date }, { data: { rxId: f.id }, dedupe: `fu1:${f.id}` });
    }
    if (f.follow_up_date === date && now >= toMinutes('08:00')) {
      notify(f.patient_id, 'followup', 'n_followupToday', { doctor: f.doctor }, { data: { rxId: f.id }, dedupe: `fu0:${f.id}` });
    }
  }
}

export function startTicker() {
  const run1 = () => {
    try {
      tick();
    } catch (err) {
      console.warn('[ticker]', err.message);
    }
  };
  run1();
  return setInterval(run1, 60000).unref();
}

export const nowStamp = nowISO;
