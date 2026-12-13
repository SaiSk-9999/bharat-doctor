// Voice-to-Action engine: intent rules, entity parsing, role permissions, clarification,
// preview-then-confirm, idempotency and patient Ask safety. Runs with NO AI keys (rules path).
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, all, run } from '../src/db.js';
import { seed } from '../src/seed.js';
import * as VA from '../src/actions.js';
import { ask, patientIntent } from '../src/ask.js';
import { todayISO, addDaysISO } from '../src/time.js';

seed();
// Date-independent fixture (Bharat Doctor 5.0 Phase 0): "ambiguous tokens ask which patient"
// needs token 1 to exist today for at least two doctors, but the seed only books doctors who
// work the real-world weekday the suite happens to run on. Guarantee the ambiguity directly.
(function ensureAmbiguousToken1() {
  const T = todayISO();
  const withToken1 = all("SELECT doctor_id FROM appointments WHERE date = ? AND token_no = 1 AND status IN ('registered','waiting','with_doctor')", T);
  if (withToken1.length >= 2) return;
  const need = [1, 2].filter((d) => !withToken1.some((r) => r.doctor_id === d));
  const patients = all('SELECT id FROM patients ORDER BY id LIMIT 2');
  need.forEach((doctorId, i) => {
    const nextId = (one('SELECT MAX(id) AS m FROM appointments').m || 0) + 1;
    run(`INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at)
         VALUES (?,?,?,?,?,1,?,?,?)`, nextId, doctorId, patients[i % patients.length].id, T, `08:0${i}`, 'registered', 'desk', new Date().toISOString());
  });
})();
const staff = (id) => one('SELECT id, name, role, doctor_id FROM staff WHERE id = ?', id);
const OWNER = staff(1); // Dr. Rao, owner + doctor
const FATIMA = staff(2);
const DESK = staff(4);

test('rules map natural staff sentences to the right intent', () => {
  const cases = {
    'Dr. Rao will be 30 minutes late': 'doctor.status', 'Block Dr. Rao from 6 to 7 PM today': 'schedule.block', 'Token 14 has arrived': 'appointment.checkin',
    'Token 14. BP 150 by 90, sugar 210, weight 68': 'vitals.record', 'How many patients are waiting?': 'count.waiting', 'How many patients did we see today?': 'count.seen',
    "What changed since Lakshmi's last visit?": 'memory.changes', 'Show her previous prescription': 'memory.lastRx', 'Show the last five blood pressure readings': 'memory.vitals',
    'Create a draft from her last approved prescription': 'rx.sameAsLast', 'Add Telma 40, 1-0-0, 30 days': 'rx.dictate', "Find Lakshmi's appointment": 'appointment.find',
    'Register Lakshmi for Dr. Rao': 'register.open', "Show Dr. Fatima's waiting patients": 'queue.show', 'Show appointments affected by the emergency': 'appointments.affected',
    "Show today's OPD report": 'report.opd', "Show today's doctor-wise appointments": 'doctorwise', 'Open the report she uploaded': 'memory.report',
  };
  for (const [text, intent] of Object.entries(cases)) assert.equal(VA.rulesIntent(text), intent, text);
});

test('times and days come only from what was said', () => {
  assert.deepEqual(VA.timeRange('from 6 to 7 PM'), { start: '18:00', end: '19:00' });
  assert.deepEqual(VA.timeRange('10:30 am till 12'), { start: '10:30', end: '12:00' });
  assert.equal(VA.dateFrom('block him tomorrow'), addDaysISO(todayISO(), 1));
  assert.equal(VA.dateFrom('ఈ రోజు'), todayISO());
  assert.equal(VA.dateFrom('block from 6 to 7'), null);
});

test('doctor delay: preview first, nothing changes until confirm; confirm is idempotent', async () => {
  const before = one('SELECT status FROM doctor_status WHERE doctor_id = 1 AND date = ?', todayISO())?.status;
  const r = await VA.command(DESK, 'Dr. Rao will be 30 minutes late');
  assert.equal(r.status, 'preview');
  assert.match(r.title, /running 30 min late/);
  assert.equal(one('SELECT status FROM doctor_status WHERE doctor_id = 1 AND date = ?', todayISO())?.status, before, 'preview must not mutate');
  const c1 = await VA.confirm(DESK, r.id);
  const c2 = await VA.confirm(DESK, r.id);
  assert.equal(c1.status, 'done');
  assert.deepEqual(c2, c1, 'second confirm returns the same result');
  const st = one('SELECT status, delay_min FROM doctor_status WHERE doctor_id = 1 AND date = ?', todayISO());
  assert.deepEqual([st.status, st.delay_min], ['running_late', 30]);
});

test('unsupported delay and missing day are clarified, not guessed', async () => {
  const r = await VA.command(DESK, 'Dr. Rao is 20 minutes late');
  assert.equal(r.status, 'clarify');
  assert.deepEqual(r.options.map((o) => o.value), [15, 30, 60]);
  const b = await VA.command(DESK, 'Block Dr. Kiran from 6 to 7');
  assert.equal(b.status, 'clarify');
  assert.equal(b.slot, 'date');
  const after = await VA.choose(DESK, b.id, 'date', todayISO());
  assert.equal(after.status, 'preview');
});

test('ambiguous tokens ask which patient', async () => {
  const r = await VA.command(DESK, 'Token 1 has arrived');
  assert.equal(r.status, 'clarify');
  assert.ok(r.options.length >= 2, 'token 1 exists for more than one doctor');
});

test('roles are enforced on the server', async () => {
  const mem = await VA.command(DESK, "What changed since Lakshmi's last visit?");
  assert.equal(mem.status, 'rejected');
  const block = await VA.command(FATIMA, 'Block Dr. Rao from 6 to 7 PM today');
  assert.equal(block.status, 'rejected');
  const status = await VA.command(FATIMA, 'Dr. Rao is on a break');
  assert.equal(status.status, 'rejected');
  assert.equal(await VA.confirm(DESK, 'made-up-id').then((x) => x.status), 'expired');
});

test('nurse vitals by voice: preview with units, then saved with source', async () => {
  const r = await VA.command(DESK, 'Token 7. BP 150 by 90, sugar 210, weight 68');
  assert.equal(r.status, 'preview');
  assert.deepEqual(r.items.map((i) => i.value), ['150/90 mmHg', '210 mg/dL', '68 kg']);
  const c = await VA.confirm(DESK, r.id);
  assert.equal(c.status, 'done');
  const v = one("SELECT v.* FROM vitals v JOIN appointments a ON a.id = v.appointment_id WHERE a.token_no = 7 AND a.doctor_id = 1 AND a.date = ? ORDER BY v.id DESC", todayISO());
  assert.deepEqual([v.bp_sys, v.bp_dia, v.sugar, v.weight, v.source], [150, 90, 210, 68, 'desk']);
});

test('doctor memory returns recorded facts for their own patient only', async () => {
  const r = await VA.command(OWNER, "What changed since Lakshmi's last visit?");
  assert.equal(r.status, 'answer');
  const labels = r.items.map((i) => i.label);
  assert.ok(labels.includes('Blood pressure') && labels.includes('Last approved prescription'));
  const other = await VA.command(FATIMA, "What changed since Lakshmi's last visit?");
  assert.notEqual(other.status, 'answer', 'Dr. Fatima has never seen Lakshmi');
});

test('patient Ask: records only, no advice, danger signs escalate', async () => {
  assert.equal(patientIntent('When is my appointment?'), 'appointment');
  assert.equal(patientIntent('రాత్రి ఏ మందులు వేసుకోవాలి?'), 'meds.slot');
  const lak = one("SELECT id FROM patients WHERE name = 'Lakshmi Devi'").id;
  const tonight = await ask(lak, 'What do I take tonight?');
  assert.equal(tonight.status, 'answer');
  const advice = await ask(lak, 'Which medicine should I take for fever?');
  assert.equal(advice.intent, 'advice');
  const missed = await ask(lak, 'I missed yesterday’s dose');
  assert.equal(missed.status, 'recorded');
  assert.equal(one('SELECT kind FROM patient_updates WHERE patient_id = ? ORDER BY id DESC', lak).kind, 'missed_dose');
  const urgent = await ask(lak, 'I have severe chest pain');
  assert.equal(urgent.status, 'urgent');
  assert.ok(one("SELECT 1 FROM staff_alerts WHERE type = 'urgent_update'"));
});

test('staff delay correction replaces the old preview without executing it', async () => {
  const original = await VA.command(DESK, 'Dr. Rao will be 30 minutes late');
  assert.equal(original.status, 'preview');
  const revised = await VA.reply(DESK, original.id, 'No, make it 15 minutes');
  assert.equal(revised.status, 'preview');
  assert.notEqual(revised.id, original.id);
  assert.match(revised.title, /15 min late/);
  assert.equal((await VA.confirm(DESK, original.id)).status, 'expired');
  assert.equal((await VA.confirm(FATIMA, revised.id)).status, 'expired');
  assert.equal((await VA.cancel(DESK, revised.id)).status, 'cancelled');
});
