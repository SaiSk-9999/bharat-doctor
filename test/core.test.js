// Core rules (US-12.6): slot generation, block + auto-move, wait time, running-out maths,
// dose templates in 4 languages, red-flag rules in 4 languages, access rules, approval gating.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one, all, wipe } from '../src/db.js';
import { hashPin, checkPin } from '../src/auth.js';
import * as S from '../src/schedule.js';
import { todayISO, addDaysISO, weekdayOf } from '../src/time.js';
import { detectRedFlag } from '../src/safety.js';
import { doseLine, voiceNoteText, detectLang } from '../src/lang.js';
import { supply, activeItems, markTaken, undoTaken } from '../src/meds.js';
import { rulesDictation, approvalIssues, normaliseItem, approve, ensureDraft, saveDraft } from '../src/rx.js';
import { digitsFrom, parseVitals, vitalWarnings } from '../src/understand.js';
import { canActForDoctor } from '../src/auth.js';
import { registerVisit } from '../src/patients.js';
import { saveDoctor } from '../src/clinic.js';

const actor = { id: 1, name: 'Test', role: 'owner', doctor_id: 1 };
const D1 = addDaysISO(todayISO(), 2); // a future day, so "past slot" rules never interfere

function fresh() {
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active) VALUES (1, 'Dr. A', 15, 1), (2, 'Dr. B', 10, 1)");
  for (let d = 0; d < 7; d++) {
    run("INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (1, ?, '10:00', '11:00'), (1, ?, '17:00', '18:00')", d, d);
  }
  run("INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (2, ?, '10:00', '10:30')", weekdayOf(D1));
  run("INSERT INTO staff (id, name, role, doctor_id, pin_hash) VALUES (1, 'Owner', 'owner', 1, ?), (2, 'Doc B', 'doctor', 2, ?), (3, 'Desk', 'desk', NULL, ?)", hashPin('1111'), hashPin('2222'), hashPin('3333'));
  for (const [i, ph] of [[1, '9000000001'], [2, '9000000002'], [3, '9000000003'], [4, '9000000004']]) {
    run('INSERT INTO phones (phone, pin_hash, first_login_at) VALUES (?,?,?)', ph, hashPin('1234'), i === 1 ? '2026-01-01' : null);
    run("INSERT INTO patients (id, phone, name, lang, created_at) VALUES (?,?,?,?, '2026-01-01')", i, ph, `P${i}`, ['te-IN', 'hi-IN', 'kn-IN', 'en-IN'][i - 1]);
  }
}

test('slots are generated from sessions and slot length', () => {
  fresh();
  const times = S.slotTimes(1, D1);
  assert.deepEqual(times, ['10:00', '10:15', '10:30', '10:45', '17:00', '17:15', '17:30', '17:45']);
  assert.deepEqual(S.slotTimes(2, D1), ['10:00', '10:10', '10:20']);
});

test('overlapping sessions are rejected', () => {
  fresh();
  assert.throws(() => saveDoctor({ name: 'X', slot_minutes: 15, sessions: [{ weekday: 1, start: '10:00', end: '12:00' }, { weekday: 1, start: '11:30', end: '13:00' }] }, actor), /overlap/i);
});

test('booking refuses taken, blocked and out-of-schedule slots', () => {
  fresh();
  S.book({ doctorId: 1, patientId: 1, source: 'desk', date: D1, time: '10:00' }, actor);
  assert.throws(() => S.book({ doctorId: 1, patientId: 2, source: 'desk', date: D1, time: '10:00' }, actor), /just booked/);
  assert.throws(() => S.book({ doctorId: 1, patientId: 2, source: 'desk', date: D1, time: '12:00' }, actor), /not in the doctor/);
});

test('block moves affected patients to the next free slots in order (US-2.3 AC1)', () => {
  fresh();
  const ids = ['17:00', '17:15', '17:30'].map((time, i) => S.book({ doctorId: 1, patientId: i + 1, source: 'desk', date: D1, time }, actor).id);
  // Block 17:00-17:45: only 17:45 remains that day -> 1 same-day move, 2 to the next working day.
  const out = S.blockRange({ doctorId: 1, date: D1, start: '17:00', end: '17:45', reason: 'emergency' }, actor);
  assert.equal(out.moved.length, 3);
  assert.deepEqual(out.moved.map((m) => m.id), ids, 'order preserved');
  assert.deepEqual(out.moved[0].to, { date: D1, time: '17:45' });
  assert.equal(out.moved[1].to.date, addDaysISO(D1, 1));
  assert.equal(out.moved[1].to.time, '10:00');
  assert.equal(out.moved[2].to.time, '10:15');
  assert.equal(one('SELECT needs_confirmation FROM appointments WHERE id = ?', ids[0]).needs_confirmation, 0);
  assert.equal(one('SELECT needs_confirmation FROM appointments WHERE id = ?', ids[1]).needs_confirmation, 1);
  // Notices for everyone; calls only for patients who never opened the app (P2, P3).
  assert.equal(one("SELECT COUNT(*) AS n FROM notices WHERE type = 'moved'").n, 3);
  assert.equal(one('SELECT COUNT(*) AS n FROM call_list').n, 2);
});

test('block never auto-moves urgent patients and is atomic on failure', () => {
  fresh();
  const u = S.book({ doctorId: 1, patientId: 1, source: 'desk', date: D1, time: '10:00' }, actor);
  run("UPDATE appointments SET red_flag = 'chest pain' WHERE id = ?", u.id);
  const out = S.blockRange({ doctorId: 1, date: D1, start: '10:00', end: '10:15', reason: 'break' }, actor);
  assert.equal(out.moved.length, 0);
  assert.equal(out.urgentKept.length, 1);
  assert.equal(one('SELECT time FROM appointments WHERE id = ?', u.id).time, '10:00');
  // Doctor 2 works only on D1 within the horizon: a block with no room changes nothing.
  ['10:00', '10:10', '10:20'].forEach((time, i) => S.book({ doctorId: 2, patientId: i + 2, source: 'desk', date: D1, time }, actor));
  ['10:00', '10:10', '10:20'].forEach((time, i) => S.book({ doctorId: 2, patientId: i + 2, source: 'desk', date: addDaysISO(D1, 7), time }, actor));
  const before = all('SELECT id, time FROM appointments WHERE doctor_id = 2 ORDER BY id');
  assert.throws(() => S.blockRange({ doctorId: 2, date: D1, start: '10:00', end: '10:30', reason: 'leave' }, actor), /Nothing was changed/);
  assert.deepEqual(all('SELECT id, time FROM appointments WHERE doctor_id = 2 ORDER BY id'), before);
  assert.equal(one('SELECT COUNT(*) AS n FROM blocks WHERE doctor_id = 2').n, 0);
});

test('cancel frees the slot and notifies', () => {
  fresh();
  const a = S.book({ doctorId: 1, patientId: 2, source: 'desk', date: D1, time: '10:15' }, actor);
  S.cancel(a.id, 'Patient asked', actor);
  const s = S.daySlots(1, D1).slots.find((x) => x.time === '10:15');
  assert.equal(s.state, 'free');
  assert.equal(one("SELECT COUNT(*) AS n FROM notices WHERE type = 'cancelled'").n, 1);
});

test('wait = ahead × average consult + doctor delay, rounded up to 5 (US-4.2)', () => {
  fresh();
  const T = todayISO();
  // Put today's patients directly (slot times irrelevant to the formula).
  for (let i = 1; i <= 4; i++) {
    run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at, checked_in_at) VALUES (1, ?, ?, ?, ?, 'waiting', 'desk', '2026-01-01', '2026-01-01T10:00:00Z')", i, T, `0${i}:00`, i);
  }
  let q = S.queue(1, T);
  assert.deepEqual(q.active.map((r) => r.wait_min), [0, 15, 30, 45]); // default = slot length 15
  S.setDoctorStatus(1, 'running_late', 30, actor);
  q = S.queue(1, T);
  assert.deepEqual(q.active.map((r) => r.wait_min), [30, 45, 60, 75]);
  // Measured average of 7 min replaces the default: ahead 1 -> 7 + 30 = 37 -> 40
  run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at, started_at, ended_at) VALUES (1, 1, ?, '00:30', 9, 'done', 'desk', '2026-01-01', '2026-01-01T10:00:00Z', '2026-01-01T10:07:00Z')", T);
  q = S.queue(1, T);
  assert.equal(q.active[1].wait_min, 40);
  // Urgent patients go to the top.
  run("UPDATE appointments SET red_flag = 'chest pain' WHERE patient_id = 4 AND date = ? AND status = 'waiting'", T);
  assert.equal(S.queue(1, T).active[0].patient_id, 4);
});

test('red flags are caught by rules in 4 languages, typed or spoken', () => {
  assert.equal(detectRedFlag('I have chest pain since morning'), 'chest pain');
  assert.equal(detectRedFlag('सीने में बहुत दर्द हो रहा है'), 'chest pain');
  assert.equal(detectRedFlag('నాకు ఛాతీలో నొప్పి గా ఉంది'), 'chest pain');
  assert.equal(detectRedFlag('ನನಗೆ ಎದೆ ನೋವು ಇದೆ'), 'chest pain');
  assert.equal(detectRedFlag('साँस नहीं आ रही'), 'breathlessness');
  assert.equal(detectRedFlag('ಉಸಿರಾಟದ ತೊಂದರೆ ಆಗುತ್ತಿದೆ'), 'breathlessness');
  assert.equal(detectRedFlag('he had fits yesterday'), 'seizure');
  assert.equal(detectRedFlag('it has many benefits'), null, '"fits" must not match "benefits"');
  assert.equal(detectRedFlag('fever and cough for 3 days'), null);
});

test('fixed dose templates in 4 languages (US-6.1 AC2)', () => {
  const it = { drug: 'Metformin', strength: '500', dose_pattern: '1-0-1', food: 'after', days: 30 };
  assert.equal(doseLine(it, 'en-IN'), 'Metformin 500: morning one, night one, after food, for 30 days.');
  assert.equal(doseLine(it, 'te-IN'), 'Metformin 500: ఉదయం ఒకటి, రాత్రి ఒకటి, భోజనం తర్వాత, 30 రోజులు.');
  assert.equal(doseLine(it, 'hi-IN'), 'Metformin 500: सुबह एक, रात एक, खाने के बाद, 30 दिन तक।');
  assert.equal(doseLine(it, 'kn-IN'), 'Metformin 500: ಬೆಳಿಗ್ಗೆ ಒಂದು, ರಾತ್ರಿ ಒಂದು, ಊಟದ ನಂತರ, 30 ದಿನಗಳು.');
  assert.match(doseLine({ ...it, dose_pattern: '0.5-0-0', food: 'any' }, 'hi-IN'), /सुबह आधी, 30/);
  const note = voiceNoteText({ patientName: 'Lakshmi', doctorName: 'Dr. Rao', items: [it], followUpDate: '2026-12-28' }, 'en-IN');
  assert.match(note, /^Hello Lakshmi\. This is your prescription from Dr\. Rao\./);
  assert.match(note, /If you feel worse, call the clinic\.$/);
});

test('running-out maths (US-8.3) and no alert when the course ends first', () => {
  fresh();
  const start = addDaysISO(todayISO(), -10);
  const items = [{ drug: 'Amlodipine', strength: '5', dose_pattern: '1-0-0', food: 'after', days: 30, quantity: 12 }];
  run("INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (50, 1, 1, ?, '10:00', 1, 'done', 'desk', '2026-01-01')", start);
  run("INSERT INTO prescriptions (id, appointment_id, patient_id, doctor_id, status, items, approved_at, start_date, created_at) VALUES (70, 50, 1, 1, 'approved', ?, ?, ?, '2026-01-01')", JSON.stringify(items), `${start}T12:00:00Z`, start);
  for (let d = 0; d < 10; d++) run("INSERT INTO dose_logs (rx_id, item, date, slot, taken_at) VALUES (70, 0, ?, 'm', ?)", addDaysISO(start, d), Date.parse(`${addDaysISO(start, d)}T03:00:00Z`));
  const it = activeItems(1).find((x) => x.rxId === 70);
  let s = supply(it);
  assert.equal(s.remaining, 2);
  assert.equal(s.daysLeft, 2);
  assert.equal(s.alert, true);
  // "I bought more": 30 tablets now in hand.
  run('INSERT INTO refills (rx_id, item, quantity, at) VALUES (70, 0, 30, ?)', Date.now());
  s = supply(it);
  assert.equal(s.daysLeft, 30);
  assert.equal(s.alert, false);
  // A 3-day course that ends before the tablets run out: no alert.
  const short = { ...it, rxId: 999, idx: 0, quantity: 2, dose_pattern: '1-0-0', end: addDaysISO(todayISO(), 1) };
  assert.equal(supply(short).alert, false);
});

test('taken can be undone within 10 minutes only', () => {
  fresh();
  const T = todayISO();
  run("INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (51, 1, 1, ?, '10:00', 1, 'done', 'desk', '2026-01-01')", T);
  run("INSERT INTO prescriptions (id, appointment_id, patient_id, doctor_id, status, items, approved_at, start_date, created_at) VALUES (71, 51, 1, 1, 'approved', ?, ?, ?, '2026-01-01')",
    JSON.stringify([{ drug: 'X', dose_pattern: '1-0-1', days: 5, quantity: 10 }]), `${T}T12:00:00Z`, T);
  markTaken(1, { rxId: 71, item: 0, slot: 'm' });
  undoTaken(1, { rxId: 71, item: 0, slot: 'm', date: T });
  assert.equal(one('SELECT COUNT(*) AS n FROM dose_logs WHERE rx_id = 71').n, 0);
  run("INSERT INTO dose_logs (rx_id, item, date, slot, taken_at) VALUES (71, 0, ?, 'n', ?)", T, Date.now() - 11 * 60000);
  assert.throws(() => undoTaken(1, { rxId: 71, item: 0, slot: 'n', date: T }), /10 minutes/);
  assert.throws(() => markTaken(2, { rxId: 71, item: 0, slot: 'm' }), /not found/i, 'another patient cannot mark this');
});

test('dictation rules, approval gating and versioning', () => {
  fresh();
  const d = rulesDictation('Continue Metformin 500, 1-0-1, 30 days after food. Add Telma 40, 1-0-0, 30 days. Avoid sugar. Review in 1 month.');
  assert.equal(d.items.length, 2);
  assert.deepEqual([d.items[0].drug, d.items[0].strength, d.items[0].dose_pattern, d.items[0].days, d.items[0].quantity, d.items[0].food], ['Metformin', '500', '1-0-1', 30, 60, 'after']);
  assert.equal(d.items[1].drug, 'Telma');
  assert.equal(d.follow_up_date, addDaysISO(todayISO(), 30));
  assert.match(d.advice, /Avoid sugar/);
  assert.equal(approvalIssues({ items: [normaliseItem({ drug: 'Zzyx', dose_pattern: '1-0-0', days: 3, unsure: true })] }).length, 1);

  const a = S.book({ doctorId: 2, patientId: 2, source: 'desk', date: D1, time: '10:00' }, actor);
  const docB = { id: 2, name: 'Doc B', role: 'doctor', doctor_id: 2 };
  assert.throws(() => ensureDraft(a.id, actor), /Only this patient/, 'another doctor cannot prescribe');
  const draft = ensureDraft(a.id, docB);
  assert.equal(one("SELECT COUNT(*) AS n FROM notices WHERE type = 'rx'").n, 0, 'a draft never reaches the patient');
  saveDraft(draft.id, { items: [{ drug: 'Dolo', strength: '650', dose_pattern: '1-1-1', days: 3, unsure: true }] }, docB);
  assert.throws(() => approve(draft.id, docB), /fix these/);
  saveDraft(draft.id, { items: [{ drug: 'Dolo', strength: '650', dose_pattern: '1-1-1', days: 3 }] }, docB);
  const v1 = approve(draft.id, docB);
  assert.equal(v1.status, 'approved');
  assert.equal(approve(draft.id, docB).id, v1.id, 'double approve is idempotent');
  assert.equal(one("SELECT COUNT(*) AS n FROM notices WHERE type = 'rx'").n, 1);
  const v2draft = ensureDraft(a.id, docB);
  assert.equal(v2draft.version, 2);
  approve(v2draft.id, docB);
  assert.equal(one('SELECT status FROM prescriptions WHERE id = ?', v1.id).status, 'superseded');
});

test('roles: doctors act only for themselves', () => {
  assert.equal(canActForDoctor({ role: 'doctor', doctor_id: 2 }, 2), true);
  assert.equal(canActForDoctor({ role: 'doctor', doctor_id: 2 }, 1), false);
  assert.equal(canActForDoctor({ role: 'desk' }, 1), true);
});

test('spoken phone numbers, vitals and language detection', () => {
  assert.equal(digitsFrom('nine eight four eight zero one two three four five'), '9848012345');
  assert.equal(digitsFrom('98480 12345'), '9848012345');
  assert.equal(digitsFrom('double nine eight four eight zero one two three four'), '9984801234');
  assert.equal(digitsFrom('+91 98480 12345'), '9848012345');
  assert.equal(digitsFrom('12345'), null);
  assert.deepEqual(parseVitals('BP 150 by 90, sugar 210, weight 68'), { bp_sys: 150, bp_dia: 90, sugar: 210, weight: 68 });
  assert.deepEqual(vitalWarnings({ bp_sys: 300, bp_dia: 90 }), ['bp_sys']);
  assert.equal(detectLang('ನಮಸ್ಕಾರ'), 'kn-IN');
  assert.equal(detectLang('నమస్కారం'), 'te-IN');
  assert.equal(detectLang('नमस्ते'), 'hi-IN');
});

test('registration links returning patients by phone and creates a PIN for new phones', () => {
  fresh();
  const out = registerVisit({ phone: '9876543210', name: 'New Person', complaint: 'Cough', doctorId: 1, date: D1, time: '10:30' }, actor);
  // Demo clinic: the starting app PIN is the last 4 digits of the mobile, so nothing secret is printed.
  assert.equal(out.printablePin, null);
  assert.ok(checkPin('3210', one('SELECT pin_hash FROM phones WHERE phone = ?', '9876543210').pin_hash));
  // A clinic marked real_data gets a random PIN, printed once on the slip.
  run('UPDATE clinic SET real_data = 1 WHERE id = 1');
  const realOut = registerVisit({ phone: '9876500077', name: 'Real Person', complaint: 'Cough', doctorId: 1, date: D1, time: '10:15' }, actor);
  assert.match(realOut.printablePin, /^\d{4}$/);
  run('UPDATE clinic SET real_data = 0 WHERE id = 1');
  assert.equal(out.appointment.token_no, 1);
  const again = registerVisit({ patientId: out.patientId, phone: '9876543210', name: 'New Person', complaint: 'Cough again', doctorId: 1, date: addDaysISO(D1, 1), time: '10:45' }, actor);
  assert.throws(() => registerVisit({ phone: '9876543210', name: 'new person', complaint: 'again', doctorId: 1, date: D1, time: '10:45' }, actor), /already has token/, 'same person, same day → duplicate refused');
  assert.equal(again.patientId, out.patientId);
  assert.equal(one('SELECT COUNT(*) AS n FROM patients WHERE phone = ?', '9876543210').n, 1);
});
