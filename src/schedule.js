// Scheduling engine: slots, booking, blocking + automatic rescheduling,
// doctor status, queue order and wait time. Pure software, no AI.
import { one, all, run, tx, nowISO, audit, json } from './db.js';
import { todayISO, addDaysISO, nowMinutes, toMinutes, fromMinutes, weekdayOf, label12, dayLabel } from './time.js';
import { emitBoth, emit } from './events.js';
import { notify, needsCall, addCall, staffAlert } from './notices.js';
import { t, whenSpoken } from './lang.js';

export const HORIZON_DAYS = 14;
export const FLOW = ['registered', 'vitals', 'waiting', 'with_doctor', 'rx_pending', 'done'];
export const IN_QUEUE = ['registered', 'vitals', 'waiting', 'with_doctor', 'rx_pending'];
export const MOVABLE = ['registered', 'vitals', 'waiting'];
export const REASONS = ['emergency', 'surgery', 'break', 'leave', 'other'];
export const DOCTOR_STATUSES = ['not_arrived', 'arrived', 'running_late', 'break', 'emergency', 'done_for_today'];

export class AppError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

const doctorRow = (id) => one('SELECT * FROM doctors WHERE id = ?', id);

// ---------- Slots ----------
export function slotTimes(doctorId, date) {
  const doc = doctorRow(doctorId);
  if (!doc) return [];
  const step = doc.slot_minutes;
  const sessions = all('SELECT start, end FROM sessions WHERE doctor_id = ? AND weekday = ? ORDER BY start', doctorId, weekdayOf(date));
  const out = [];
  for (const s of sessions) {
    for (let m = toMinutes(s.start); m + step <= toMinutes(s.end); m += step) out.push(fromMinutes(m));
  }
  return out;
}

export const activeBlocks = (doctorId, date) =>
  all('SELECT * FROM blocks WHERE doctor_id = ? AND date = ? AND removed_at IS NULL ORDER BY start', doctorId, date);

const inBlock = (time, blocks) => blocks.find((b) => time >= b.start && time < b.end);

// Every slot of a doctor's day with its state: free / booked / blocked / past.
export function daySlots(doctorId, date) {
  const blocks = activeBlocks(doctorId, date);
  const appts = all(
    `SELECT a.id, a.time, a.status, a.token_no, a.source, a.red_flag, a.needs_confirmation, p.name AS patient
     FROM appointments a JOIN patients p ON p.id = a.patient_id
     WHERE a.doctor_id = ? AND a.date = ? AND a.status != 'cancelled'`, doctorId, date);
  const today = todayISO();
  const now = nowMinutes();
  const times = slotTimes(doctorId, date);
  const slots = times.map((time) => {
    const here = appts.filter((a) => a.time === time);
    const block = inBlock(time, blocks);
    const past = date < today || (date === today && toMinutes(time) < now);
    let state = 'free';
    if (here.length) state = 'booked';
    else if (block) state = 'blocked';
    else if (past) state = 'past';
    return { time, label: label12(time), state, past, appointments: here, block: block ? { id: block.id, reason: block.reason } : null };
  });
  // Bookings outside the current schedule (schedule changed later, or urgent walk-ins) stay visible.
  const extra = appts.filter((a) => !times.includes(a.time));
  return { slots, extra, blocks };
}

export function isWorkingDay(doctorId, date) {
  return slotTimes(doctorId, date).length > 0;
}

// Next free slot at or after (date, fromTime). Skips past times today.
export function nextFree(doctorId, date = todayISO(), fromTime = null, days = HORIZON_DAYS) {
  const today = todayISO();
  for (let i = 0; i <= days; i++) {
    const d = addDaysISO(date, i);
    if (d === today && doctorStatus(doctorId, d).status === 'done_for_today') continue;
    const { slots } = daySlots(doctorId, d);
    const hit = slots.find((s) => s.state === 'free' && (i > 0 || !fromTime || s.time >= fromTime));
    if (hit) return { date: d, time: hit.time };
  }
  return null;
}

export const activeDoctors = (clinicId = 1) => all('SELECT * FROM doctors WHERE active = 1 AND clinic_id = ? ORDER BY id', clinicId);

// "Any doctor": the earliest free slot across active doctors.
export function earliestAny(date = todayISO(), clinicId = 1) {
  let best = null;
  for (const d of activeDoctors(clinicId)) {
    const s = nextFree(d.id, date);
    if (s && (!best || s.date < best.date || (s.date === best.date && s.time < best.time))) best = { ...s, doctorId: d.id };
  }
  return best;
}

const nextToken = (doctorId, date) =>
  (one('SELECT MAX(token_no) AS m FROM appointments WHERE doctor_id = ? AND date = ?', doctorId, date).m || 0) + 1;

// ---------- Booking ----------
// Books a slot. Without date/time it takes the next free slot (or earliest doctor for 'any').
// Urgent walk-ins are booked "now", outside the slot grid, and pinned to the top of the queue.
export function book({ doctorId, patientId, source, date, time, redFlag = null, status = 'registered' }, actor) {
  return tx(() => {
    const today = todayISO();
    const patient = one('SELECT clinic_id FROM patients WHERE id = ?', patientId);
    if (!patient || (actor?.clinic_id != null && actor.clinic_id !== patient.clinic_id)) throw new AppError('not_found', 'Patient not found.', 404);
    const clinicId = patient.clinic_id;
    let dId = doctorId === 'any' || !doctorId ? null : Number(doctorId);
    if (dId && !one('SELECT 1 FROM doctors WHERE id = ? AND clinic_id = ?', dId, clinicId)) throw new AppError('not_found', 'Doctor not found.', 404);
    let slot = null;
    if (redFlag) {
      dId = dId || urgentDoctor(clinicId);
      slot = { date: today, time: fromMinutes(nowMinutes()) };
    } else if (date && time) {
      if (!dId) throw new AppError('doctor_required', 'Choose a doctor for this slot.');
      checkBookable(dId, date, time);
      slot = { date, time };
    } else if (dId) {
      slot = nextFree(dId, today, fromMinutes(nowMinutes()));
    } else {
      const best = earliestAny(today, clinicId);
      if (best) {
        dId = best.doctorId;
        slot = best;
      }
    }
    if (!dId) throw new AppError('no_doctor', 'No active doctor is available. Add or activate a doctor in Setup.', 409);
    if (!slot) throw new AppError('no_slot', 'No free slot in the next 14 days for this doctor.', 409);
    const doc = doctorRow(dId);
    if (!doc?.active) throw new AppError('doctor_inactive', 'This doctor is deactivated and cannot take bookings.', 409);
    const token = nextToken(dId, slot.date);
    // clinic_id always comes from the doctor's own row, never a client-supplied value - this is
    // the invariant canActForDoctor()'s tenant check in auth.js relies on: a doctor can only ever
    // have appointments in their own clinic.
    const r = run(
      `INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, red_flag, created_at, checked_in_at, clinic_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      dId, patientId, slot.date, slot.time, token, status, source, redFlag, nowISO(), slot.date === today && source !== 'app' ? nowISO() : null, doc.clinic_id,
    );
    const id = Number(r.lastInsertRowid);
    audit(actor, 'appointment.book', 'appointment', id, null, { doctorId: dId, patientId, ...slot, token, source, redFlag });
    const p = one('SELECT lang FROM patients WHERE id = ?', patientId);
    notify(patientId, 'booked', 'n_booked', {
      token, doctor: doc.name, when: whenSpoken(slot.date, slot.time, p?.lang || 'en-IN', today, addDaysISO(today, 1)),
    }, { data: { appointmentId: id } });
    emitBoth('appointments', { doctorId: dId, date: slot.date }, [patientId], doc.clinic_id);
    return getAppointment(id);
  });
}

// For a danger sign with no doctor chosen: the doctor who is in today, else the first active one.
function urgentDoctor(clinicId) {
  const today = todayISO();
  const docs = activeDoctors(clinicId);
  return (docs.find((d) => isWorkingDay(d.id, today) && doctorStatus(d.id, today).status !== 'done_for_today') || docs[0])?.id;
}

function checkBookable(doctorId, date, time) {
  const today = todayISO();
  if (date < today || date > addDaysISO(today, HORIZON_DAYS)) throw new AppError('out_of_range', 'Bookings are open for today and the next 14 days.');
  const { slots } = daySlots(doctorId, date);
  const s = slots.find((x) => x.time === time);
  if (!s) throw new AppError('not_a_slot', 'That time is not in the doctor’s schedule.');
  if (s.state === 'booked') throw new AppError('slot_taken', 'Someone just booked this slot. Please pick another.', 409);
  if (s.state === 'blocked') throw new AppError('slot_blocked', 'This slot is blocked.', 409);
  if (s.state === 'past') throw new AppError('slot_past', 'This time has already passed.', 409);
}

export function getAppointment(id, clinicId = null) {
  const a = one(
    `SELECT a.*, p.name AS patient, p.phone, p.age, p.gender, p.lang, d.name AS doctor
     FROM appointments a JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
     JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id WHERE a.id = ? AND (? IS NULL OR a.clinic_id = ?)`, id, clinicId, clinicId);
  if (!a) return null;
  return { ...a, moved_from: json(a.moved_from), label: label12(a.time) };
}

// ---------- Blocking + automatic rescheduling (US-2.2, US-2.3) ----------
export function previewBlock({ doctorId, date, start, end }, actor) {
  const doc = doctorRow(doctorId);
  if (!doc || doc.clinic_id !== (actor?.clinic_id ?? 1)) throw new AppError('no_doctor', 'Doctor not found.', 404);
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || start >= end) throw new AppError('bad_range', 'The end time must be after the start time.');
  const affected = all(
    `SELECT a.*, p.name AS patient, p.lang FROM appointments a JOIN patients p ON p.id = a.patient_id
     WHERE a.clinic_id = ? AND p.clinic_id = a.clinic_id AND a.doctor_id = ? AND a.date = ? AND a.time >= ? AND a.time < ? AND a.status IN (${MOVABLE.map(() => '?').join(',')})
     ORDER BY a.time, a.token_no`, doc.clinic_id, doctorId, date, start, end, ...MOVABLE);
  const urgentKept = affected.filter((a) => a.red_flag);
  const toMove = affected.filter((a) => !a.red_flag);

  // Free slots after the block on the same day (not in the past), in order.
  const today = todayISO();
  const now = nowMinutes();
  const sameDay = daySlots(doctorId, date).slots
    .filter((s) => s.state === 'free' && s.time >= end && (date !== today || toMinutes(s.time) >= now))
    .map((s) => ({ date, time: s.time }));
  const nextDays = [];
  const needed = Math.max(0, toMove.length - sameDay.length);
  const lastDay = addDaysISO(today, HORIZON_DAYS);
  for (let i = 1; i <= HORIZON_DAYS && nextDays.length < needed; i++) {
    const d = addDaysISO(date, i);
    if (d > lastDay) break;
    for (const s of daySlots(doctorId, d).slots) {
      if (s.state === 'free') nextDays.push({ date: d, time: s.time });
      if (nextDays.length >= needed) break;
    }
  }
  const targets = [...sameDay, ...nextDays];
  if (targets.length < toMove.length) {
    throw new AppError('no_room', `Not enough free slots in the next ${HORIZON_DAYS} days to move ${toMove.length} patients. Nothing was changed.`, 409);
  }

  return { reviewed: affected.length, moves: toMove.map((a,i)=>({ id:a.id, patient:a.patient, from:{date:a.date,time:a.time}, to:targets[i], nextDay:targets[i].date!==a.date, call:needsCall(a.patient_id) })), urgentKept:urgentKept.map(a=>({id:a.id,patient:a.patient,time:a.time})) };
}
export function blockRange({ doctorId, date, start, end, reason, expected }, actor) {
  if (!REASONS.includes(reason)) throw new AppError('bad_reason', 'Pick a reason.');
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || start >= end) throw new AppError('bad_range', 'The end time must be after the start time.');
  const doc = doctorRow(doctorId);
  if (!doc || doc.clinic_id !== (actor?.clinic_id ?? 1)) throw new AppError('no_doctor', 'Doctor not found.', 404);
  return tx(() => {
    const r = run('INSERT INTO blocks (doctor_id, date, start, end, reason, created_by, created_at) VALUES (?,?,?,?,?,?,?)',
      doctorId, date, start, end, reason, actor?.id ?? null, nowISO());
    const blockId = Number(r.lastInsertRowid);
    const plan = previewBlock({doctorId,date,start,end},actor);
    if (expected && JSON.stringify(plan) !== JSON.stringify(expected)) throw new AppError('schedule_changed','The schedule changed. Preview it again before confirming.',409);
    const toMove = plan.moves.map(m=>one('SELECT a.*,p.name AS patient,p.lang FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE a.id=? AND a.clinic_id=?',m.id,doc.clinic_id));
    const targets = plan.moves.map(m=>m.to);
    const urgentKept = plan.urgentKept;
    const today = todayISO();
    const moved = toMove.map((a, i) => {
      const to = targets[i];
      const nextDay = to.date !== a.date;
      const token = nextDay ? nextToken(doctorId, to.date) : a.token_no;
      run('UPDATE appointments SET date = ?, time = ?, token_no = ?, moved_from = ?, move_reason = ?, needs_confirmation = ? WHERE id = ?',
        to.date, to.time, token, JSON.stringify({ date: a.date, time: a.time }), reason, nextDay ? 1 : 0, a.id);
      const tomorrow = addDaysISO(today, 1);
      const vars = {
        doctor: doc.name,
        reason: t(`r_${reason}`, a.lang),
        old: whenSpoken(a.date, a.time, a.lang, today, tomorrow),
        new: whenSpoken(to.date, to.time, a.lang, today, tomorrow),
      };
      notify(a.patient_id, 'moved', nextDay ? 'n_movedConfirm' : 'n_moved', vars, {
        data: { appointmentId: a.id, from: { date: a.date, time: a.time }, to, needsConfirmation: nextDay },
      });
      const call = needsCall(a.patient_id);
      if (call) {
        addCall(a.patient_id, a.id, `${doc.name} has ${t(`r_${reason}`, 'en-IN')}. Their ${label12(a.time)} slot on ${dayLabel(a.date)} moved to ${label12(to.time)} on ${dayLabel(to.date)}.${nextDay ? ' Please confirm the new day with them.' : ''}`);
      }
      return { id: a.id, patientId: a.patient_id, patient: a.patient, from: { date: a.date, time: a.time }, to, nextDay, call };
    });

    audit(actor, 'block.create', 'block', blockId, null, { doctorId, date, start, end, reason, moved: moved.map((m) => ({ id: m.id, from: m.from, to: m.to })) });
    if (moved.length) {
      staffAlert('moved', 'info', `${moved.length} patient${moved.length > 1 ? 's' : ''} moved: ${doc.name} blocked ${label12(start)}–${label12(end)} (${reason}).`,
        { blockId, moved }, doctorId, doc.clinic_id);
    }
    if (urgentKept.length) {
      staffAlert('urgent_in_block', 'critical', `${urgentKept.length} urgent patient${urgentKept.length > 1 ? 's are' : ' is'} inside the blocked time and were NOT moved. Please arrange care.`,
        { blockId, ids: urgentKept.map((u) => u.id) }, doctorId, doc.clinic_id);
    }
    emitBoth('appointments', { doctorId, date }, moved.map((m) => m.patientId), doc.clinic_id);
    return { blockId, moved, urgentKept: urgentKept.map((u) => ({ id: u.id, patient: u.patient, time: u.time })) };
  });
}

export function unblock(blockId, actor) {
  const b = one(`SELECT b.* FROM blocks b JOIN doctors d ON d.id = b.doctor_id
    WHERE b.id = ? AND b.removed_at IS NULL AND d.clinic_id = ?`, blockId, actor?.clinic_id ?? 1);
  if (!b) throw new AppError('not_found', 'Block not found.', 404);
  run('UPDATE blocks SET removed_at = ? WHERE id = ?', nowISO(), blockId);
  audit(actor, 'block.remove', 'block', blockId, b, null);
  emit('appointments', { doctorId: b.doctor_id, date: b.date }, { staff: true, clinicId: doctorRow(b.doctor_id)?.clinic_id });
  return b;
}

export function cancel(id, reason, actor) {
  return tx(() => {
    const a = getAppointment(id, actor?.clinic_id ?? 1);
    if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
    if (a.status === 'cancelled') throw new AppError('already', 'Already cancelled.', 409);
    run("UPDATE appointments SET status = 'cancelled', cancel_reason = ? WHERE id = ?", reason, id);
    const today = todayISO();
    notify(a.patient_id, 'cancelled', 'n_cancelled', {
      doctor: a.doctor, old: whenSpoken(a.date, a.time, a.lang, today, addDaysISO(today, 1)), reason,
    }, { data: { appointmentId: id } });
    if (needsCall(a.patient_id)) addCall(a.patient_id, id, `Appointment cancelled: ${a.doctor}, ${label12(a.time)} on ${dayLabel(a.date)}. Reason: ${reason}.`);
    audit(actor, 'appointment.cancel', 'appointment', id, { status: a.status }, { status: 'cancelled', reason });
    emitBoth('appointments', { doctorId: a.doctor_id, date: a.date }, [a.patient_id], a.clinic_id);
    return getAppointment(id);
  });
}

// Desk reschedule or patient "Pick another time".
export function reschedule(id, { date, time, doctorId }, actor, { byPatient = false } = {}) {
  return tx(() => {
    const a = getAppointment(id, actor?.clinic_id ?? 1);
    if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
    if (!MOVABLE.includes(a.status)) throw new AppError('not_movable', 'This appointment can no longer be moved.', 409);
    const dId = Number(doctorId || a.doctor_id);
    if (!one('SELECT 1 FROM doctors WHERE id = ? AND clinic_id = ?', dId, a.clinic_id)) {
      throw new AppError('no_doctor', 'Doctor not found.', 404);
    }
    checkBookable(dId, date, time);
    const token = date === a.date && dId === a.doctor_id ? a.token_no : nextToken(dId, date);
    run('UPDATE appointments SET doctor_id = ?, date = ?, time = ?, token_no = ?, needs_confirmation = 0, moved_from = ?, move_reason = ? WHERE id = ?',
      dId, date, time, token, JSON.stringify({ date: a.date, time: a.time }), byPatient ? 'patient' : 'rescheduled', id);
    run("UPDATE notices SET resolved_at = ? WHERE patient_id = ? AND type = 'moved' AND resolved_at IS NULL AND json_extract(data, '$.appointmentId') = ?", nowISO(), a.patient_id, id);
    if (!byPatient) {
      const today = todayISO();
      const doc = doctorRow(dId);
      notify(a.patient_id, 'moved', 'n_moved', {
        doctor: doc.name, reason: t('r_rescheduled', a.lang),
        old: whenSpoken(a.date, a.time, a.lang, today, addDaysISO(today, 1)), new: whenSpoken(date, time, a.lang, today, addDaysISO(today, 1)),
      }, { data: { appointmentId: id } });
    }
    audit(actor, 'appointment.reschedule', 'appointment', id, { doctorId: a.doctor_id, date: a.date, time: a.time }, { doctorId: dId, date, time });
    emitBoth('appointments', { doctorId: dId, date }, [a.patient_id], a.clinic_id);
    return getAppointment(id);
  });
}

// Staff flag an existing appointment as urgent (rules or a person decided; never AI alone).
export function markUrgent(id, flag, actor) {
  const a = getAppointment(id, actor?.clinic_id ?? 1);
  if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
  if (a.red_flag) return a;
  run('UPDATE appointments SET red_flag = ?, checked_in_at = COALESCE(checked_in_at, ?) WHERE id = ?', String(flag || 'urgent').slice(0, 60), nowISO(), id);
  audit(actor, 'appointment.urgent', 'appointment', id, { red_flag: null }, { red_flag: flag });
  staffAlert('urgent', 'critical', `URGENT: token ${a.token_no}, ${a.patient} (${flag}). Marked by ${actor?.name || 'staff'}.`, { appointmentId: id, flag }, a.doctor_id, a.clinic_id);
  emitBoth('appointments', { doctorId: a.doctor_id, date: a.date }, [a.patient_id], a.clinic_id);
  return getAppointment(id);
}

// A signed-in patient reports a danger sign from home (Ask or a voice note): if they already have
// an open visit today, it is flagged urgent at once so it rises to the top of the doctor's queue.
// Unlike markUrgent this does NOT check them in: they may not be at the clinic yet.
export function flagTodayUrgent(patientId, flag, actorName) {
  const a = one(`SELECT a.id FROM appointments a JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
    JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id WHERE a.patient_id = ? AND a.date = ? AND status NOT IN ('done','cancelled','no_show') AND red_flag IS NULL ORDER BY time LIMIT 1`, patientId, todayISO());
  if (!a) return null;
  const appt = getAppointment(a.id);
  if (!appt) return null;
  run('UPDATE appointments SET red_flag = ? WHERE id = ?', String(flag || 'urgent').slice(0, 60), a.id);
  audit({ name: actorName, role: 'patient' }, 'appointment.urgent', 'appointment', a.id, { red_flag: null }, { red_flag: flag, via: 'patient app' });
  emitBoth('appointments', { doctorId: appt.doctor_id, date: appt.date }, [patientId], appt.clinic_id);
  return getAppointment(a.id);
}

// Undo a false alarm. Audited; the doctor's alert history keeps the original.
export function clearUrgent(id, actor) {
  const a = getAppointment(id, actor?.clinic_id ?? 1);
  if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
  if (!a.red_flag) return a;
  run('UPDATE appointments SET red_flag = NULL WHERE id = ?', id);
  audit(actor, 'appointment.urgent_cleared', 'appointment', id, { red_flag: a.red_flag }, { red_flag: null });
  emitBoth('appointments', { doctorId: a.doctor_id, date: a.date }, [a.patient_id], a.clinic_id);
  return getAppointment(id);
}

// Patient is physically here (US: booked vs present). Idempotent.
export function checkIn(id, actor) {
  const a = getAppointment(id, actor?.clinic_id ?? 1);
  if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
  if (a.date !== todayISO()) throw new AppError('not_today', `This appointment is on ${dayLabel(a.date)}, not today.`, 409);
  if (['cancelled', 'done', 'no_show'].includes(a.status)) throw new AppError('closed', `This appointment is ${a.status.replace('_', ' ')}.`, 409);
  if (a.checked_in_at) return { ...a, already: true };
  run('UPDATE appointments SET checked_in_at = ? WHERE id = ?', nowISO(), id);
  audit(actor, 'appointment.checkin', 'appointment', id, { checked_in: false }, { checked_in: true });
  emitBoth('appointments', { doctorId: a.doctor_id, date: a.date }, [a.patient_id], a.clinic_id);
  return getAppointment(id);
}

export function confirmMove(id, patientId) {
  run('UPDATE appointments SET needs_confirmation = 0 WHERE id = ? AND patient_id = ?', id, patientId);
  run("UPDATE notices SET resolved_at = ? WHERE patient_id = ? AND type = 'moved' AND resolved_at IS NULL AND json_extract(data, '$.appointmentId') = ?", nowISO(), patientId, id);
  emitBoth('appointments', {}, [patientId], one('SELECT clinic_id FROM patients WHERE id = ?', patientId)?.clinic_id);
}

export function setStatus(id, status, actor) {
  const ALLOWED = [...FLOW, 'no_show'];
  if (!ALLOWED.includes(status)) throw new AppError('bad_status', 'Unknown status.');
  const a = getAppointment(id, actor?.clinic_id ?? 1);
  if (!a) throw new AppError('not_found', 'Appointment not found.', 404);
  const sets = ['status = ?'];
  const vals = [status];
  if (status === 'with_doctor' && !a.started_at) sets.push(`started_at = '${nowISO()}'`);
  if ((status === 'done' || status === 'rx_pending') && !a.ended_at) sets.push(`ended_at = '${nowISO()}'`);
  if (['vitals', 'waiting'].includes(status) && !a.checked_in_at) sets.push(`checked_in_at = '${nowISO()}'`);
  run(`UPDATE appointments SET ${sets.join(', ')} WHERE id = ?`, ...vals, id);
  audit(actor, 'appointment.status', 'appointment', id, { status: a.status }, { status });
  emitBoth('appointments', { doctorId: a.doctor_id, date: a.date }, [a.patient_id], a.clinic_id);
  return getAppointment(id);
}

// ---------- Doctor status (US-2.5) ----------
const STATUS_DELAY = { break: 15, emergency: 30 };
export function doctorStatus(doctorId, date = todayISO()) {
  return one('SELECT * FROM doctor_status WHERE doctor_id = ? AND date = ?', doctorId, date) || { doctor_id: doctorId, date, status: 'not_arrived', delay_min: 0 };
}
export const delayOf = (s) => (s.status === 'running_late' ? s.delay_min : STATUS_DELAY[s.status] || 0);

export function setDoctorStatus(doctorId, status, delayMin, actor, date = todayISO()) {
  if (!DOCTOR_STATUSES.includes(status)) throw new AppError('bad_status', 'Unknown doctor status.');
  const before = doctorStatus(doctorId, date);
  const delay = status === 'running_late' ? [15, 30, 60].includes(Number(delayMin)) ? Number(delayMin) : 15 : 0;
  run(`INSERT INTO doctor_status (doctor_id, date, status, delay_min, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT (doctor_id, date) DO UPDATE SET status = excluded.status, delay_min = excluded.delay_min, updated_at = excluded.updated_at`,
    doctorId, date, status, delay, nowISO());
  const after = doctorStatus(doctorId, date);
  audit(actor, 'doctor.status', 'doctor', doctorId, { status: before.status, delay: before.delay_min }, { status, delay });
  const change = delayOf(after) - delayOf(before);
  const waiting = all(`SELECT a.id, a.patient_id FROM appointments a WHERE a.doctor_id = ? AND a.date = ? AND a.status IN ('registered','vitals','waiting')`, doctorId, date);
  if (Math.abs(change) >= 15 && delayOf(after) > 0) {
    const doc = doctorRow(doctorId);
    for (const w of waiting) {
      notify(w.patient_id, 'delay', 'n_delay', { doctor: doc.name, min: delayOf(after) }, { data: { appointmentId: w.id }, dedupe: `delay:${w.id}:${after.updated_at}` });
    }
  }
  emitBoth('doctorStatus', { doctorId }, waiting.map((w) => w.patient_id), doctorRow(doctorId)?.clinic_id);
  return { ...after, waitingCount: status === 'done_for_today' ? waiting.length : 0 };
}

// ---------- Queue + wait time (US-4.1, US-4.2) ----------
const ORDER = (a, b) => (b.red_flag ? 1 : 0) - (a.red_flag ? 1 : 0) || (a.status === 'with_doctor' ? -1 : 0) - (b.status === 'with_doctor' ? -1 : 0) || a.time.localeCompare(b.time) || a.token_no - b.token_no;

export function avgConsultMinutes(doctorId, date = todayISO()) {
  const r = one(`SELECT AVG((julianday(ended_at) - julianday(started_at)) * 1440) AS m FROM appointments
     WHERE doctor_id = ? AND date = ? AND started_at IS NOT NULL AND ended_at IS NOT NULL`, doctorId, date);
  return r?.m ? Math.max(1, r.m) : null;
}

const ceil5 = (m) => Math.ceil(m / 5) * 5;

export function queue(doctorId, date = todayISO()) {
  const doc = doctorRow(doctorId);
  const rows = all(
    `SELECT a.*, p.name AS patient, p.age, p.gender, p.lang, p.phone, i.complaint, i.duration,
       (SELECT COUNT(*) FROM appointments x WHERE x.patient_id = a.patient_id AND x.clinic_id = a.clinic_id AND x.status = 'done' AND x.date < a.date) AS past_visits,
       (SELECT COUNT(*) FROM uploads u WHERE u.patient_id = a.patient_id AND u.opened_at IS NULL) AS new_uploads,
       (SELECT r.id FROM prescriptions r WHERE r.appointment_id = a.id AND r.status = 'approved' LIMIT 1) AS rx_id,
       (SELECT COUNT(*) FROM vitals v WHERE v.appointment_id = a.id) AS has_vitals
     FROM appointments a JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
     LEFT JOIN intakes i ON i.appointment_id = a.id
     WHERE a.clinic_id = ? AND a.doctor_id = ? AND a.date = ? ORDER BY a.time`, doc.clinic_id, doctorId, date);
  const active = rows.filter((r) => IN_QUEUE.includes(r.status)).sort(ORDER);
  const rest = rows.filter((r) => !IN_QUEUE.includes(r.status)).sort((a, b) => a.time.localeCompare(b.time));
  const avg = avgConsultMinutes(doctorId, date) ?? doc.slot_minutes;
  const st = doctorStatus(doctorId, date);
  const delay = date === todayISO() ? delayOf(st) : 0;
  // Only patients who have arrived are in the line. Booked-but-not-arrived patients get no wait estimate.
  const present = (r) => !!r.checked_in_at || ['with_doctor', 'rx_pending'].includes(r.status) || !!r.red_flag;
  const inLine = active.filter(present);
  const withWait = active.map((r) => {
    const waits = ['registered', 'vitals', 'waiting'].includes(r.status) && present(r);
    const ahead = waits ? inLine.indexOf(r) : 0;
    return {
      ...r,
      label: label12(r.time),
      moved_from: json(r.moved_from),
      position: waits ? ahead + 1 : null,
      ahead: waits ? ahead : null,
      wait_min: waits ? ceil5(ahead * avg + delay) : null,
      returning: r.past_visits > 0,
      arrived: present(r),
    };
  });
  return {
    doctor: { id: doc.id, name: doc.name, speciality: doc.speciality, slot_minutes: doc.slot_minutes },
    status: st,
    avgConsult: Math.round(avg),
    measured: avgConsultMinutes(doctorId, date) != null,
    active: withWait,
    other: rest.map((r) => ({ ...r, label: label12(r.time), moved_from: json(r.moved_from), returning: r.past_visits > 0 })),
  };
}

export function waitFor(appointmentId) {
  const a = one(`SELECT a.doctor_id, a.date FROM appointments a
    JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id
    JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id WHERE a.id = ?`, appointmentId);
  if (!a) return null;
  const q = queue(a.doctor_id, a.date);
  const row = q.active.find((r) => r.id === appointmentId);
  return row ? { position: row.position, ahead: row.ahead, wait_min: row.wait_min, status: q.status } : { status: q.status };
}

// ---------- Calendar (US-2.6) ----------
export function calendar(date, doctorIds) {
  return doctorIds.map((id) => {
    const doc = doctorRow(id);
    const { slots, extra, blocks } = daySlots(id, date);
    const cancelled = all(`SELECT a.id, a.time, a.token_no, a.cancel_reason, p.name AS patient FROM appointments a JOIN patients p ON p.id = a.patient_id
      WHERE a.doctor_id = ? AND a.date = ? AND a.status = 'cancelled' ORDER BY a.time`, id, date);
    const count = slots.reduce((n, s) => n + s.appointments.length, 0) + extra.length;
    return {
      doctor: { id: doc.id, name: doc.name, speciality: doc.speciality, active: !!doc.active, color: doc.color, slot_minutes: doc.slot_minutes },
      status: date === todayISO() ? doctorStatus(id, date) : null,
      working: slots.length > 0,
      count,
      slots,
      extra: extra.map((e) => ({ ...e, label: label12(e.time) })),
      blocks,
      cancelled: cancelled.map((c) => ({ ...c, label: label12(c.time) })),
    };
  });
}

export function weekCounts(doctorId, start) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDaysISO(start, i);
    const { slots, extra } = daySlots(doctorId, date);
    return {
      date,
      working: slots.length > 0,
      booked: slots.filter((s) => s.state === 'booked').length + extra.length,
      free: slots.filter((s) => s.state === 'free').length,
      blocked: slots.filter((s) => s.state === 'blocked').length,
      slots,
    };
  });
}
