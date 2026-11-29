// POST-UAT regression suite: the three owner-reported gaps (spoken confirmation, talking
// prescription, consultation → draft) and immediate urgent escalation. Offline: no AI/speech keys,
// so these prove the deterministic workflow and safety rules, NOT live provider quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, all, run } from '../src/db.js';
import { seed } from '../src/seed.js';
import * as VA from '../src/actions.js';
import { confirmIntent } from '../src/understand.js';
import { startSession, turn } from '../src/intake.js';
import * as RX from '../src/rx.js';
import * as CS from '../src/consult.js';
import { todayISO } from '../src/time.js';

seed();
// Date-independent fixture (Bharat Doctor 5.0 Phase 0): the seed only creates "today's" demo
// appointments for doctors who actually work that real-world weekday, so several tests below
// (which assume an open appointment for doctor 1 or 2 today) used to fail only on days those
// doctors don't work. Guarantee one regardless of the calendar date, without touching the
// demo's own weekday schedules.
function ensureOpenToday(doctorId) {
  const T = todayISO();
  if (one("SELECT 1 FROM appointments WHERE doctor_id = ? AND date = ? AND status IN ('registered','waiting','with_doctor')", doctorId, T)) return;
  const patientId = one('SELECT id FROM patients ORDER BY id LIMIT 1').id;
  const nextId = (one('SELECT MAX(id) AS m FROM appointments').m || 0) + 1000 + doctorId;
  run(`INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`, nextId, doctorId, patientId, T, '09:00', 90 + doctorId, 'registered', 'desk', new Date().toISOString());
}
ensureOpenToday(1);
ensureOpenToday(2);
// POST-008 needs token 1 itself to be ambiguous across doctors today (same root cause as
// voice.test.js's "ambiguous tokens ask which patient" - the seed's weekday schedules).
(function ensureAmbiguousToken1() {
  const T = todayISO();
  const withToken1 = all("SELECT doctor_id FROM appointments WHERE date = ? AND token_no = 1 AND status IN ('registered','waiting','with_doctor')", T);
  if (withToken1.length >= 2) return;
  const need = [1, 2].filter((d) => !withToken1.some((r) => r.doctor_id === d));
  const patients = all('SELECT id FROM patients ORDER BY id LIMIT 2');
  need.forEach((doctorId, i) => {
    const nextId = (one('SELECT MAX(id) AS m FROM appointments').m || 0) + 1;
    run(`INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at)
         VALUES (?,?,?,?,?,1,?,?,?)`, nextId, doctorId, patients[i % patients.length].id, T, `07:0${i}`, 'registered', 'desk', new Date().toISOString());
  });
})();
const staff = (id) => one('SELECT id, name, role, doctor_id FROM staff WHERE id = ?', id);
const OWNER = staff(1); // Dr. Rao (owner + doctor)
const FATIMA = staff(2);
const DESK = staff(4);

// ---------- Gap 1: conversation ----------
test('POST-001 spoken yes / no / unsure in four languages (scoped intent only)', () => {
  for (const y of ['Yes', 'yes, that’s correct', 'That’s right', 'It’s okay', 'Yeah', 'అవును', 'సరే', 'కరెక్ట్', 'हाँ', 'सही है', 'ठीक है', 'ಹೌದು', 'ಸರಿ']) assert.equal(confirmIntent(y), 'yes', y);
  for (const n of ['No', 'no, that is wrong', 'కాదు', 'नहीं', 'ಇಲ್ಲ']) assert.equal(confirmIntent(n), 'no', n);
  for (const u of ['I am not sure', 'maybe', 'पता नहीं', 'తెలియదు', 'ಗೊತ್ತಿಲ್ಲ', 'the weather is nice']) assert.equal(confirmIntent(u), 'unclear', u);
});

async function toPhoneConfirm(lang = 'en-IN') {
  const { session } = startSession('kiosk', lang);
  session.owner = 'test';
  await turn(session, { value: 'yes' }); // consent (tap or voice: both are just answers)
  const out = await turn(session, { text: 'nine eight seven six five four three two one zero' });
  assert.equal(out.step, 'phone_confirm', 'spoken number is read back for confirmation');
  return session;
}

test('POST-002 a spoken “yes” at the number check advances with no tap', async () => {
  const s = await toPhoneConfirm();
  const out = await turn(s, { text: 'yes that is correct' });
  assert.notEqual(out.step, 'phone_confirm');
  assert.equal(s.fields.phone, '9876543210');
  assert.ok(['name', 'person', 'complaint'].includes(out.step), `moved on to ${out.step}`);
});

test('POST-003 a spoken correction updates the number in place (no restart)', async () => {
  const s = await toPhoneConfirm();
  let out = await turn(s, { text: 'no it is 9876543211' });
  assert.equal(out.step, 'phone_confirm');
  assert.equal(s.fields.phone, '9876543211');
  out = await turn(s, { text: 'no the last four digits are 5555' });
  assert.equal(s.fields.phone, '9876545555');
  out = await turn(s, { text: 'no' });
  assert.equal(out.step, 'phone', 'a bare no asks for the number again');
  assert.equal(s.consented, true, 'consent is kept: nothing restarts');
});

test('POST-004 Telugu, Hindi and Kannada spoken yes advance the number check', async () => {
  for (const [lang, yes] of [['te-IN', 'అవును'], ['hi-IN', 'हाँ सही है'], ['kn-IN', 'ಹೌದು']]) {
    const s = await toPhoneConfirm(lang);
    const out = await turn(s, { text: yes });
    assert.notEqual(out.step, 'phone_confirm', `${lang}: ${yes}`);
  }
});

test('POST-005 uncertainty or unrelated speech never counts as yes', async () => {
  const s = await toPhoneConfirm();
  for (const said of ['I am not sure', 'what is the time']) {
    const out = await turn(s, { text: said });
    assert.equal(out.step, 'phone_confirm', said);
  }
});

test('POST-006 staff: a spoken “yes” confirms the pending preview exactly once; stray or foreign yes does nothing', async () => {
  const p = await VA.command(DESK, 'Dr. Kiran is running 30 minutes late');
  assert.equal(p.status, 'preview');
  assert.equal((await VA.reply(FATIMA, p.id, 'yes')).status, 'expired', 'someone else’s yes cannot confirm it');
  const r1 = await VA.reply(DESK, p.id, 'yes, go ahead');
  assert.equal(r1.status, 'done');
  assert.equal(r1.confirmedBy, 'voice');
  const r2 = await VA.reply(DESK, p.id, 'yes');
  assert.equal(r2.status, 'done', 'a repeated yes returns the same result');
  const audits = one("SELECT COUNT(*) AS n FROM audit WHERE action = 'voice.executed' AND json_extract(after, '$.intent') = 'doctor.status'").n;
  assert.equal(audits, 1, 'executed once');
  assert.equal((await VA.reply(DESK, 'no-such-id', 'yes')).status, 'expired');
});

test('POST-007 staff: spoken no cancels; unclear keeps the preview', async () => {
  const p = await VA.command(DESK, 'Dr. Kiran is running 15 minutes late');
  const u = await VA.reply(DESK, p.id, 'hmm what');
  assert.equal(u.keep, true);
  const c = await VA.reply(DESK, p.id, 'no cancel it');
  assert.equal(c.status, 'cancelled');
});

test('POST-008 staff: a clarification is answered by voice (name or “the first one”)', async () => {
  const q = await VA.command(DESK, 'BP 150 by 90 for token 1');
  assert.equal(q.status, 'clarify');
  assert.ok(q.options.length >= 2);
  const r = await VA.reply(DESK, q.id, 'the first one');
  assert.ok(['preview', 'done'].includes(r.status), r.status);
});

// ---------- Urgent: immediate, before AI, undoable ----------
test('POST-009 a danger sign about an identified patient marks them urgent at once (no confirmation gate)', async () => {
  const a = one("SELECT a.id, p.name FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.date = ? AND a.status IN ('registered','waiting') AND a.red_flag IS NULL AND a.doctor_id = 1 ORDER BY a.id LIMIT 1", todayISO());
  const first = a.name.split(' ')[0];
  const before = one("SELECT COUNT(*) AS n FROM staff_alerts WHERE type = 'urgent'").n;
  const out = await VA.command(DESK, `${first} has severe chest pain`);
  assert.equal(out.status, 'urgent');
  assert.equal(out.marked, true, out.message);
  assert.equal(one('SELECT red_flag FROM appointments WHERE id = ?', a.id).red_flag, 'chest pain');
  assert.ok(one("SELECT COUNT(*) AS n FROM staff_alerts WHERE type = 'urgent'").n > before, 'alert raised');
  const q = await import('../src/schedule.js');
  q.clearUrgent(a.id, DESK);
  assert.equal(one('SELECT red_flag FROM appointments WHERE id = ?', a.id).red_flag, null, 'false alarm can be undone');
  assert.ok(one("SELECT 1 AS ok FROM audit WHERE action = 'appointment.urgent_cleared' AND entity_id = ?", a.id));
});

test('POST-010 a danger sign with no identifiable patient still alerts immediately', async () => {
  const before = one("SELECT COUNT(*) AS n FROM staff_alerts WHERE type = 'urgent'").n;
  const out = await VA.command(DESK, 'someone in the waiting room fainted');
  assert.equal(out.status, 'urgent');
  assert.ok(!out.marked);
  assert.ok(one("SELECT COUNT(*) AS n FROM staff_alerts WHERE type = 'urgent'").n > before);
});

// ---------- Gap 2: talking prescription ----------
test('POST-011 every approved prescription gets voice text from the approved items only (seeded rows had none)', () => {
  const rx = one("SELECT * FROM prescriptions WHERE status = 'approved' ORDER BY id LIMIT 1");
  run('UPDATE prescriptions SET voice_text = NULL, voice_status = NULL WHERE id = ?', rx.id);
  const st = RX.voiceState(rx.id);
  assert.ok(st.text && st.text.length > 20);
  for (const it of JSON.parse(rx.items)) assert.ok(st.text.includes(it.drug), `mentions ${it.drug}`);
  const others = all("SELECT DISTINCT json_extract(j.value, '$.drug') AS d FROM prescriptions, json_each(prescriptions.items) j WHERE prescriptions.id != ?", rx.id).map((r) => r.d).filter((d) => !JSON.parse(rx.items).some((i) => i.drug === d));
  for (const d of others) assert.ok(!st.text.includes(d), `does not mention ${d}`);
  assert.equal(st.status, 'unavailable', 'no speech key: honest status, not “ready”');
});

test('POST-012 changing the patient’s language re-makes the text and drops the old audio', () => {
  const rx = one("SELECT * FROM prescriptions WHERE status = 'approved' ORDER BY id LIMIT 1");
  RX.voiceState(rx.id);
  run("UPDATE prescriptions SET voice_status = 'ready', voice_file = '/nope.wav' WHERE id = ?", rx.id);
  const lang = one('SELECT lang FROM patients WHERE id = ?', rx.patient_id).lang;
  const other = lang === 'hi-IN' ? 'te-IN' : 'hi-IN';
  run('UPDATE patients SET lang = ? WHERE id = ?', other, rx.patient_id);
  const st = RX.voiceState(rx.id);
  assert.equal(st.lang, other);
  assert.notEqual(st.status, 'ready');
  assert.equal(one('SELECT voice_file FROM prescriptions WHERE id = ?', rx.id).voice_file, null);
  run('UPDATE patients SET lang = ? WHERE id = ?', lang, rx.patient_id);
});

test('POST-013 a draft prescription is never voiced', () => {
  const appt = one("SELECT id FROM appointments WHERE doctor_id = 1 AND date = ? AND status IN ('registered','waiting') LIMIT 1", todayISO());
  const d = RX.ensureDraft(appt.id, OWNER);
  const st = RX.voiceState(d.id);
  assert.ok(!st.text, 'no text for a draft');
});

test('POST-014 a “ready” claim needs a real file; a missing file reports not ready', () => {
  const rx = one("SELECT * FROM prescriptions WHERE status = 'approved' ORDER BY id DESC LIMIT 1");
  RX.voiceState(rx.id);
  run("UPDATE prescriptions SET voice_status = 'ready', voice_file = '/definitely/missing.wav' WHERE id = ?", rx.id);
  assert.notEqual(RX.voiceState(rx.id).status, 'ready');
});

// ---------- Gap 3: consultation → draft ----------
const apptFor = (doctorId) => one("SELECT * FROM appointments WHERE doctor_id = ? AND date = ? AND status IN ('registered','waiting','with_doctor') ORDER BY id DESC LIMIT 1", doctorId, todayISO());

test('POST-021 recording needs the patient’s consent and the patient’s own doctor', () => {
  const a = apptFor(1);
  assert.throws(() => CS.start(a.id, OWNER, {}), /Ask the patient first/);
  assert.throws(() => CS.start(a.id, FATIMA, { patientConsent: true }), /Only this patient’s doctor/);
  assert.throws(() => CS.start(a.id, DESK, { patientConsent: true }), /Only this patient’s doctor/);
  const s = CS.start(a.id, OWNER, { patientConsent: true });
  assert.equal(s.status, 'recording');
  assert.ok(one("SELECT 1 AS ok FROM audit WHERE action = 'consult.recording_consent' AND entity_id = ?", a.id));
  const again = CS.start(a.id, OWNER, { patientConsent: true });
  assert.equal(again.id, s.id, 'no duplicate session');
});

test('POST-022 segments are idempotent by number; generate without AI fabricates nothing', async () => {
  const a = apptFor(1);
  const s = CS.start(a.id, OWNER, { patientConsent: true });
  CS.addSegment(s.id, a.id, OWNER, 1, 'Patient: I have had a headache for three days and my BP was 150 by 95 at home.');
  CS.addSegment(s.id, a.id, OWNER, 1, 'Patient: I have had a headache for three days and my BP was 150 by 95 at home.');
  CS.addSegment(s.id, a.id, OWNER, 2, 'Doctor: Take Telma 40 1-0-0 for 30 days after food.');
  assert.equal(CS.current(a.id).segments.length, 2, 'a retried segment is not duplicated');
  CS.stop(s.id, a.id, OWNER);
  const v = await CS.generate(s.id, a.id, OWNER);
  assert.equal(v.status, 'ready');
  assert.equal(v.draft.via, 'rules');
  const f = v.draft.fields;
  assert.equal(f.assessment.value, '', 'no diagnosis invented');
  assert.equal(f.chief_complaint.source, 'not_stated', 'rules do not guess the complaint');
  assert.match(f.vitals.value, /150\/95/);
  assert.equal(f.vitals.source, 'uncertain', 'readings from rules are not attributed to anyone');
  assert.ok(v.draft.prescription.every((i) => i.unsure), 'every proposed medicine needs the doctor’s confirmation');
  const v2 = await CS.generate(s.id, a.id, OWNER);
  assert.equal(v2.draft.generatedAt, v.draft.generatedAt, 'Save & Generate twice returns the same draft');
});

test('POST-023 AI output is grounded: invented evidence is dropped, a non-doctor diagnosis is marked uncertain', () => {
  const transcript = 'Patient: fever since two days and body pain. Doctor: looks like viral fever, take Dolo 650 1-1-1 for 3 days.';
  const out = CS.sanitize({
    fields: {
      chief_complaint: { value: 'Fever', source: 'patient', evidence: 'fever since two days' },
      assessment: { value: 'Dengue', source: 'doctor', evidence: 'platelets are low, likely dengue' }, // not in transcript
      symptoms: { value: 'Body pain', source: 'patient', evidence: 'body pain' },
      observations: { value: 'Viral fever', source: 'patient', evidence: 'looks like viral fever' },
    },
    prescription: [{ drug: 'Dolo', strength: '650', dose_pattern: '1-1-1', days: 3, source: 'doctor', evidence: 'take Dolo 650 1-1-1 for 3 days' }, { drug: 'Azithromycin', strength: '500', evidence: 'azithromycin 500 daily' }],
  }, transcript);
  assert.equal(out.fields.chief_complaint.value, 'Fever');
  assert.equal(out.fields.assessment.value, '', 'ungrounded diagnosis removed');
  assert.equal(out.fields.assessment.source, 'not_stated');
  assert.equal(out.prescription.length, 1, 'a medicine nobody said is dropped');
  assert.equal(out.prescription[0].unsure, true);
  assert.equal(out.fields.duration.value, '', 'fields the AI left out stay empty');
});

test('POST-024 saving the reviewed note creates ONE private note; saving again updates it', () => {
  const a = apptFor(1);
  const s = CS.current(a.id);
  const before = one('SELECT COUNT(*) AS n FROM notes WHERE appointment_id = ?', a.id).n;
  const fields = { chief_complaint: { value: 'Headache', source: 'patient' }, instructions: { value: 'Continue BP tablets', source: 'doctor' } };
  const r1 = CS.saveNote(s.id, a.id, OWNER, { fields, note: 'Reviewed.' });
  const r2 = CS.saveNote(s.id, a.id, OWNER, { fields: { ...fields, follow_up: { value: '1 month', source: 'doctor' } } });
  assert.equal(r1.noteId, r2.noteId);
  assert.equal(one('SELECT COUNT(*) AS n FROM notes WHERE appointment_id = ?', a.id).n, before + 1);
  const n = one('SELECT * FROM notes WHERE id = ?', r2.noteId);
  assert.equal(n.shared, 0, 'never shared with the patient');
  assert.match(n.text, /Headache \(patient-reported\)/);
  assert.match(n.text, /Follow-up: 1 month/);
});

test('POST-025 medicines go to the private draft flagged unclear, never overwriting, and block approval until confirmed', () => {
  const a = apptFor(1);
  const s = CS.current(a.id);
  const d = RX.ensureDraft(a.id, OWNER);
  RX.saveDraft(d.id, { ...d, items: [{ drug: 'Metformin', strength: '500', dose_pattern: '1-0-1', days: 30, food: 'after' }], tests: 'HbA1c' }, OWNER);
  const out = CS.addToRx(s.id, a.id, OWNER, { items: [{ drug: 'Telma', strength: '40', dose_pattern: '1-0-0', days: 30 }, { drug: 'Metformin', strength: '1000' }], tests: 'Lipid profile' });
  assert.equal(out.added, 1);
  assert.equal(out.rx.items.find((i) => i.drug === 'Metformin').strength, '500', 'existing item untouched');
  assert.equal(out.rx.tests, 'HbA1c', 'existing field untouched');
  assert.equal(out.rx.status, 'draft');
  assert.ok(RX.approvalIssues(out.rx).some((x) => /unclear/.test(x.message)), 'approval blocked until the doctor confirms the new item');
});

test('POST-026 another doctor or the desk cannot read or change a recording', () => {
  const a = apptFor(1);
  const s = CS.current(a.id);
  assert.throws(() => CS.addSegment(s.id, a.id, FATIMA, 99, 'x'), /Only this patient’s doctor/);
  assert.throws(() => CS.saveNote(s.id, a.id, DESK, { fields: {} }), /Only this patient’s doctor/);
  const other = apptFor(2);
  assert.throws(() => CS.addSegment(s.id, other.id, OWNER, 99, 'x'), /not found/i, 'session is bound to its own appointment');
});

test('POST-027 discard clears the transcript', () => {
  const a = apptFor(2);
  const s = CS.start(a.id, FATIMA, { patientConsent: true });
  CS.addSegment(s.id, a.id, FATIMA, 1, 'some words');
  CS.discard(s.id, a.id, FATIMA);
  assert.equal(one('SELECT segments FROM consult_sessions WHERE id = ?', s.id).segments, '[]');
});

// ---------- Urgent from home (patient app) ----------
test('POST-033 a danger sign in patient Ask flags today’s open visit urgent at once, without checking them in', async () => {
  const { ask } = await import('../src/ask.js');
  const a = one(`SELECT a.id, a.patient_id, a.checked_in_at FROM appointments a WHERE a.date = ? AND a.status NOT IN ('done','cancelled','no_show') AND a.red_flag IS NULL AND a.checked_in_at IS NULL ORDER BY a.id LIMIT 1`, todayISO());
  assert.ok(a, 'fixture: an open, not-checked-in visit today');
  const alertsBefore = one("SELECT COUNT(*) n FROM staff_alerts WHERE type = 'urgent_update'").n;
  const out = await ask(a.patient_id, 'I have severe chest pain since morning');
  assert.equal(out.status, 'urgent');
  const after = one('SELECT red_flag, checked_in_at FROM appointments WHERE id = ?', a.id);
  assert.ok(after.red_flag, 'visit is flagged urgent');
  assert.equal(after.checked_in_at, null, 'a patient at home is not marked as arrived');
  assert.equal(one("SELECT COUNT(*) n FROM staff_alerts WHERE type = 'urgent_update'").n, alertsBefore + 1, 'exactly one critical alert');
  assert.ok(one("SELECT 1 FROM audit WHERE action = 'appointment.urgent' AND entity_id = ?", a.id), 'audited');
});

test('POST-034 a danger sign with no open visit today still alerts and creates no visit', async () => {
  const { ask } = await import('../src/ask.js');
  const p = one(`SELECT p.id FROM patients p WHERE NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.date = ? AND a.status NOT IN ('done','cancelled','no_show')) LIMIT 1`, todayISO());
  const n = one('SELECT COUNT(*) n FROM appointments WHERE patient_id = ?', p.id).n;
  const out = await ask(p.id, 'सीने में बहुत दर्द हो रहा है');
  assert.equal(out.status, 'urgent');
  assert.equal(one('SELECT COUNT(*) n FROM appointments WHERE patient_id = ?', p.id).n, n, 'no appointment is fabricated');
});

test('POST-035 a strength repeated inside the drug name is not doubled (“Telma 40 40”)', () => {
  assert.equal(RX.normaliseItem({ drug: 'Telma 40', strength: '40' }).drug, 'Telma');
  assert.equal(RX.normaliseItem({ drug: 'Metformin 500mg', strength: '500mg' }).drug, 'Metformin');
  assert.equal(RX.normaliseItem({ drug: 'Dolo', strength: '650' }).drug, 'Dolo');
  assert.equal(RX.normaliseItem({ drug: 'Telma 40', strength: '' }).drug, 'Telma 40', 'no strength given: name kept as said');
});

test('KIOSK-YESNO a bare yes/no is never taken as the complaint or duration (4 languages)', async () => {
  const { isBareYesNo } = await import('../src/understand.js');
  for (const t of ['yes', 'Yes.', 'అవును.', 'అవును, సరైనదే', 'हाँ', 'ಹೌದು', 'no', 'లేదు']) assert.equal(isBareYesNo(t), true, t);
  for (const t of ['Fever since yesterday', 'నాకు రెండు రోజులుగా జ్వరం', 'सिर दर्द', '2 days', '']) assert.equal(isBareYesNo(t), false, t);
});
