// Part 0 §0.7 full circle, end to end over HTTP on fictional data, with a controlled clock:
// clinic QR → phone sign-up (code = last 4 digits) → problem + booking → token + visit QR → desk check-in by QR →
// doctor glance, consented recording, approve Rx → patient's talking prescription → next visit booked by Sahayak →
// desk + doctor calendars show it → next day the patient returns, checks in by token, doctor sees the history.
// No provider keys: speech-to-text, AI extraction and text-to-speech run their no-key paths (typed text, rules, text/browser speech).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');

// Controlled clock: day 1 = the next Monday 10:00 IST, regardless of when the suite runs.
const RealDate = Date;
let offset = 0;
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
  static now() { return RealDate.now() + offset; }
};
function setClock(isoUtc) { offset = new RealDate(isoUtc).getTime() - RealDate.now(); }
const real = new RealDate();
const ist = new RealDate(real.getTime() + 5.5 * 3600e3);
const daysToMon = ((8 - ist.getUTCDay()) % 7) || 7;
const MON = new RealDate(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysToMon)).toISOString().slice(0, 10);
const TUE = new RealDate(new RealDate(`${MON}T00:00:00Z`).getTime() + 86400e3).toISOString().slice(0, 10);
setClock(`${MON}T04:30:00Z`); // 10:00 IST

const express = (await import('express')).default;
const { run, one, all, wipe } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const { todayISO } = await import('../src/time.js');
const { clinicQrKey, clinicQrValid, regenerateClinicQr } = await import('../src/visits.js');
const staffRoutes = (await import('../src/routes/staff.js')).default;
const patientRoutes = (await import('../src/routes/patient.js')).default;
const { resetGuessLimits } = await import('../src/routes/patient.js');

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use('/api', staffRoutes);
app.use('/api/patient', patientRoutes);
app.use((await import('../src/routes/print.js')).default);
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message, code: err.code, issues: err.issues }));
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

function device(ip) {
  let cookies = {};
  return async (path, body, method = body ? 'POST' : 'GET') => {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie, 'X-Forwarded-For': ip }, body: body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
}
const ok = (r, msg) => { assert.ok(r.status < 300, `${msg}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

wipe(); resetGuessLimits();
run('DELETE FROM otp_challenges');
run("INSERT INTO clinic (id, name, default_lang, languages, setup_done, real_data) VALUES (1, 'Test Circle Clinic', 'te-IN', '[\"te-IN\",\"hi-IN\",\"kn-IN\",\"en-IN\"]', 1, 0)");
run("INSERT INTO doctors (id, name, speciality, slot_minutes, active, color) VALUES (1, 'Dr. Test Rao', 'General Physician', 15, 1, '#2563eb'), (2, 'Dr. Test Khan', 'Paediatrics', 15, 1, '#0d9488')");
for (const d of [1, 2]) for (let wd = 1; wd <= 6; wd++) run("INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (?, ?, '09:00', '13:00'), (?, ?, '17:00', '20:00')", d, wd, d, wd);
run("INSERT INTO staff (id, name, role, doctor_id, pin_hash, must_change_pin) VALUES (1, 'Dr. Test Rao', 'owner', 1, ?, 0), (2, 'Dr. Test Khan', 'doctor', 2, ?, 0), (4, 'Test Desk', 'desk', NULL, ?, 0)",
  hashPin('5813'), hashPin('5824'), hashPin('5846'));

const phone = device('10.1.0.1');
const desk = device('10.1.0.2');
const doctor = device('10.1.0.3');
const PHONE = '9876543210';
const ctx = {};

test('1. clinic QR opens the app; a regenerated key retires the old one', () => {
  assert.equal(todayISO(), MON);
  const key = clinicQrKey();
  assert.ok(clinicQrValid(key));
  assert.ok(!clinicQrValid('not-the-key'));
  regenerateClinicQr({ id: 1, name: 'Dr. Test Rao', role: 'owner' });
  assert.ok(!clinicQrValid(key), 'old poster retired');
  assert.ok(clinicQrValid(clinicQrKey()));
});

test('2. new patient signs up with the demo code (last 4 digits); PIN starts as the last 4', async () => {
  const s = ok(await phone('/api/patient/otp/start', { phone: PHONE, purpose: 'signin' }), 'otp start');
  assert.equal(s.mode, 'demo');
  const v = ok(await phone('/api/patient/otp/verify', { challengeId: s.challengeId, code: '3210' }), 'otp verify');
  assert.equal(v.isNew, true);
  ok(await phone('/api/patient/signup', { proof: v.proof, name: 'Test Meena', age: 41, gender: 'female', lang: 'te-IN' }), 'signup');
  const me = ok(await phone('/api/patient/me'), 'me');
  assert.equal(me.current.name, 'Test Meena');
  assert.equal(me.defaultPinLast4, true);
  ctx.patientId = me.current.id;
});

test('3. patient describes the problem (typed; voice needs the speech key) and books today: token + visit QR', async () => {
  const told = ok(await phone('/api/patient/ask', { text: 'I am not feeling well, fever and cough for 3 days' }), 'ask unwell');
  assert.equal(told.status, 'recorded');
  const opts = ok(await phone('/api/patient/book/options?doctor=1'), 'options');
  const today = opts.days.find((d) => d.date === MON);
  assert.ok(today.free.length > 0);
  assert.ok(today.free.every((s) => s.time >= '10:00'), 'past times are not offered');
  const b = ok(await phone('/api/patient/book', { doctorId: 1, date: MON, time: today.free[0].time, reason: 'Fever and cough for 3 days' }), 'book');
  assert.ok(b.appointment.token > 0);
  const recovered = ok(await phone('/api/patient/book', {
    doctorId: 1, date: MON, time: b.appointment.time, via: 'voice', recover: true,
  }), 'recover exact booking');
  assert.equal(recovered.appointment.id, b.appointment.id);
  assert.equal(recovered.recovered, true);
  const missing = await phone('/api/patient/book', {
    doctorId: 1, date: MON, time: '00:00', via: 'voice', recover: true,
  });
  assert.equal(missing.status, 409);
  assert.equal(missing.body.code, 'booking_unconfirmed');

  ctx.visit1 = b.appointment;
  const qr = ok(await phone(`/api/patient/appointments/${b.appointment.id}/qr`), 'qr');
  assert.match(qr.payload, /^BDV1\./);
  assert.match(qr.svg, /<svg/);
  ctx.qr = qr.payload;
});

test('4. desk checks the patient in by scanning the visit QR (a replay is refused)', async () => {
  ok(await desk('/api/staff/login', { staffId: 4, pin: '5846' }), 'desk login');
  const r = ok(await desk('/api/checkin/find', { query: ctx.qr }), 'checkin by QR');
  assert.equal(r.checkedIn.id, ctx.visit1.id);
  assert.ok(one('SELECT checked_in_at FROM appointments WHERE id = ?', ctx.visit1.id).checked_in_at);
  assert.equal((await desk('/api/checkin/find', { query: ctx.qr })).status, 409);
  // The desk cannot open clinical details.
  assert.equal((await desk(`/api/consult/${ctx.visit1.id}`)).status, 403);
});

test('5. doctor sees the summary, records with consent (typed transcript), approves the Rx', async () => {
  ok(await doctor('/api/staff/login', { staffId: 1, pin: '5813' }), 'doctor login');
  const c = ok(await doctor(`/api/consult/${ctx.visit1.id}/call`, {}), 'call in');
  assert.equal(c.intake.complaint, 'Fever and cough for 3 days');
  assert.ok(c.updates.some((u) => u.kind === 'unwell' && /fever/i.test(u.text)), 'patient-reported update visible');
  assert.equal((await doctor(`/api/consult/${ctx.visit1.id}/recording`, { patientConsent: false })).status >= 400, true, 'no recording without consent');
  const rec = ok(await doctor(`/api/consult/${ctx.visit1.id}/recording`, { patientConsent: true }), 'start recording');
  const sid = rec.id;
  ok(await doctor(`/api/consult/${ctx.visit1.id}/recording/${sid}/segment?seq=0`, { text: 'Patient says fever and cough for three days. Take paracetamol 500 mg 1-0-1 after food for 5 days. Come back tomorrow.' }), 'segment');
  ok(await doctor(`/api/consult/${ctx.visit1.id}/recording/${sid}/stop`, {}), 'stop');
  const g = ok(await doctor(`/api/consult/${ctx.visit1.id}/recording/${sid}/generate`, {}), 'generate');
  assert.equal(g.draft?.via, 'rules', 'no AI key: rules draft');
  const draft = ok(await doctor(`/api/consult/${ctx.visit1.id}/rx/draft`, {}), 'rx draft').rx;
  const otherDoctor = device('10.1.0.4');
  ok(await otherDoctor('/api/staff/login', { staffId: 2, pin: '5824' }), 'different doctor login');
  const script = 'Demo tablet, one tablet once daily for three days.';
  assert.equal((await desk(`/api/consult/${ctx.visit1.id}/rx/dictate`, { text: script })).status, 403);
  assert.equal((await otherDoctor(`/api/consult/${ctx.visit1.id}/rx/dictate`, { text: script })).status, 403);
  assert.equal((await otherDoctor(`/api/rx/${draft.id}/approve`, {})).status, 403);
  const dictated = ok(await doctor(`/api/consult/${ctx.visit1.id}/rx/dictate`, { text: script }), 'dictate').rx;
  assert.equal(dictated.dictation, script);
  assert.equal(dictated.items[0].drug, 'Demo tablet');
  assert.equal(dictated.items[0].dose_pattern, '');
  assert.equal((await doctor(`/api/rx/${draft.id}/approve`, { revision: dictated.revision })).status, 422);
  for (const suffix of ['voice', 'audio']) assert.equal((await phone(`/api/patient/rx/${draft.id}/${suffix}`)).status, 404);
  assert.equal((await phone(`/print/rx/${draft.id}`)).status, 404);
  const draftsVisible = ok(await phone('/api/patient/visits'), 'records before approval');
  assert.ok(draftsVisible.visits.every((visit) => visit.rx?.id !== draft.id));
  const reviewed = ok(await doctor(`/api/rx/${draft.id}`, { items: [{ drug: 'Paracetamol', strength: '500 mg', form: 'tab', dose_pattern: '1-0-1', food: 'after', days: 5 }], advice: 'Drink plenty of fluids.', follow_up_date: TUE }, 'PUT'), 'save draft').rx;
  assert.equal((await doctor(`/api/rx/${draft.id}/approve`, { revision: dictated.revision })).status, 409);
  const ap = ok(await doctor(`/api/rx/${draft.id}/approve`, { revision: reviewed.revision }), 'approve').rx;
  assert.equal(ap.status, 'approved');
  ctx.rxId = ap.id;
  assert.equal(one('SELECT status FROM appointments WHERE id = ?', ctx.visit1.id).status, 'done');
});

test('concurrent payment requests share a receipt entry and role dashboards reflect verified money', async () => {
  const b = ok(await desk(`/api/appointments/${ctx.visit1.id}/bill`, {}), 'start bill').bill;
  ok(await desk(`/api/bills/${b.id}/items`, { items: [{ name: 'Fictional test consultation', unitPricePaise: 30000 }] }, 'PUT'), 'add fee');
  const issued = ok(await desk(`/api/bills/${b.id}/issue`, {}), 'issue').bill;
  const payload = { amountPaise: 30000, method: 'cash', expectedRevision: issued.paymentRevision };
  const url = `/api/bills/${b.id}/payments`;
  const results = await Promise.all([desk(url, payload), desk(url, payload), doctor(url, payload)]);
  for (const result of results) assert.equal(ok(result, 'record').bill.payments.length, 1);
  const pending = ok(await desk(`/api/appointments/${ctx.visit1.id}/bill`), 'refresh pending').bill;
  assert.equal(pending.pendingPaise, 30000);
  assert.equal(pending.paidPaise, 0);
  assert.equal(pending.availablePaise, 0);
  const [entry] = pending.payments;
  ok(await doctor(`/api/payments/${entry.id}/verify`, {}), 'verify');
  const retry = ok(await desk(url, payload), 'retry from stale view').bill;
  assert.equal(retry.payments.length, 1);
  assert.equal(retry.paidPaise, 30000);
  assert.deepEqual(all('SELECT status, amount_paise FROM payments WHERE bill_id = ?', b.id).map((row) => ({ ...row })), [{ status: 'verified', amount_paise: 30000 }]);
});

test('6. patient gets the talking prescription (text now; audio needs the speech key)', async () => {
  const v = ok(await phone('/api/patient/visits'), 'visits');
  const visit = v.visits.find((x) => x.id === ctx.visit1.id);
  assert.equal(visit.rx.id, ctx.rxId);
  assert.equal(visit.rx.items[0].drug, 'Paracetamol');
  const voice = ok(await phone(`/api/patient/rx/${ctx.rxId}/voice`), 'voice');
  assert.equal(voice.status, 'unavailable');
  assert.ok(voice.text && voice.text.length > 20, 'spoken text is ready for browser speech');
  ok(await phone(`/api/patient/rx/${ctx.rxId}/played`, {}), 'played');
  const meds = ok(await phone('/api/patient/meds'), 'meds');
  assert.ok(JSON.stringify(meds).includes('Paracetamol'));
});

test('7. patient books the next visit by Sahayak: proposal → tap → confirm', async () => {
  const before = one('SELECT COUNT(*) AS n FROM appointments').n;
  const a = ok(await phone('/api/patient/ask', { text: 'Book me with Dr. Rao tomorrow morning' }), 'ask book');
  assert.equal(a.intent, 'book');
  assert.ok(a.proposals.length >= 1);
  assert.ok(a.proposals.every((p) => p.date === TUE && p.time < '12:00' && p.doctorId === 1));
  assert.equal(one('SELECT COUNT(*) AS n FROM appointments').n, before, 'no booking until confirmed');
  const p = a.proposals[0];
  const b = ok(await phone('/api/patient/book', { doctorId: p.doctorId, date: p.date, time: p.time, via: 'voice' }), 'confirm voice booking');
  ctx.visit2 = b.appointment;
  assert.ok(one("SELECT 1 FROM audit WHERE action = 'appointment.book' AND actor LIKE '%Sahayak voice%' AND entity_id = ?", b.appointment.id));
});

test('8. desk and doctor calendars show the new booking', async () => {
  const dc = ok(await desk(`/api/calendar?date=${TUE}`), 'desk calendar');
  assert.ok(JSON.stringify(dc).includes('Test Meena'), 'desk sees it');
  const doc = ok(await doctor(`/api/calendar?date=${TUE}`), 'doctor calendar');
  assert.ok(JSON.stringify(doc).includes('Test Meena'), 'doctor sees it');
  const other = device('10.1.0.4');
  ok(await other('/api/staff/login', { staffId: 2, pin: '5824' }), 'other doctor login');
  const oc = ok(await other(`/api/calendar?date=${TUE}`), 'other doctor calendar');
  assert.ok(!JSON.stringify(oc).includes('Test Meena'), 'another doctor does not see it');
});

test('9. next day: patient returns, desk checks in by token, doctor sees the history', async () => {
  setClock(`${TUE}T04:00:00Z`); // 09:30 IST
  assert.equal(todayISO(), TUE);
  // Staff credentials expire after one shift; next day requires a fresh sign-in.
  assert.equal((await desk('/api/staff/me')).status, 401);
  ok(await desk('/api/staff/login', { staffId: 4, pin: '5846' }), 'new shift desk sign-in');
  ok(await doctor('/api/staff/login', { staffId: 1, pin: '5813' }), 'new shift doctor sign-in');
  const t = ok(await phone('/api/patient/today'), 'today');
  assert.equal(t.appointments[0].id, ctx.visit2.id);
  const f = ok(await desk('/api/checkin/find', { query: String(ctx.visit2.token) }), 'find by token');
  const match = f.matches.find((m) => m.id === ctx.visit2.id);
  assert.ok(match, `token finds today's visit: ${JSON.stringify(f)}`);
  ok(await desk(`/api/appointments/${ctx.visit2.id}/checkin`, {}), 'check in');
  const c = ok(await doctor(`/api/consult/${ctx.visit2.id}/call`, {}), 'doctor opens visit 2');
  const h = c.history.find((x) => x.id === ctx.visit1.id);
  assert.ok(h, 'previous visit in history');
  assert.equal(h.complaint, 'Fever and cough for 3 days');
  assert.equal(h.rx_items[0].drug, 'Paracetamol');
  assert.equal(c.lastRx.id, ctx.rxId);
  assert.ok(c.followUps.some((x) => x.due === TUE && x.state === 'on_time'));
});

test('staff clinical routes keep two clinics’ records isolated', async () => {
  const { createClinic, saveDoctor, saveStaff } = await import('../src/clinic.js');
  const { registerVisit } = await import('../src/patients.js');
  const clinicB = createClinic('Second Test Clinic', { name: 'Fixture founder' });
  const owner = { name: 'Fixture owner', role: 'owner', clinic_id: clinicB.id };
  const docB = saveDoctor({ name: 'Second Clinic Doctor', sessions: [{ weekday: 2, start: '09:00', end: '13:00' }] }, owner, clinicB.id);
  const staffId = saveStaff({ name: 'Second Clinic Owner', role: 'owner', doctor_id: docB.id, pin: '5835' }, owner, clinicB.id);
  run('UPDATE staff SET must_change_pin = 0 WHERE id = ?', staffId);
  const actor = { ...owner, id: staffId, doctor_id: docB.id };
  const visitB = registerVisit({ phone: '9988776655', name: 'Second Clinic Patient', doctorId: docB.id, date: TUE, time: '10:00' }, actor);
  const idB = visitB.appointment.id;
  const idA = ctx.visit2.id;
  const patientA = one('SELECT patient_id FROM appointments WHERE id = ?', idA).patient_id;
  const uploadId = Number(run("INSERT INTO uploads (patient_id, kind, title, source, created_at) VALUES (?, 'report', 'Synthetic report', 'patient', ?)", patientA, new Date().toISOString()).lastInsertRowid);
  run('INSERT INTO staff_sessions (token, staff_id, created_at) VALUES (?, ?, ?)', 'circle-clinic-b', staffId, Date.now());
  const staffB = (path, body, method = body ? 'POST' : 'GET') => fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', cookie: 'bd_staff=circle-clinic-b' },
    body: body ? JSON.stringify(body) : undefined,
  });

  ok(await doctor(`/api/consult/${idA}`), 'owner can read their own consultation');
  assert.equal((await staffB(`/api/consult/${idB}`)).status, 200);
  assert.equal((await doctor(`/api/consult/${idB}`)).status, 404);
  for (const [path, body, method] of [
    [`/api/appointments/${idA}`],
    [`/api/consult/${idA}`],
    [`/api/consult/${idA}/notes`, { text: 'Unexpected note' }],
    [`/api/consult/${idA}/recording`, { patientConsent: true }],
    [`/api/consult/${idA}/rx/draft`, {}],
    [`/api/appointments/${idA}/vitals`, { weight: 60 }],
    [`/api/rx/${ctx.rxId}/issues`],
    [`/api/rx/${ctx.rxId}`, { items: [] }, 'PUT'],
    [`/api/rx/${ctx.rxId}/approve`, {}],
    [`/api/rx/${ctx.rxId}/play`, {}],
    [`/api/uploads/${uploadId}/open`, {}],
  ]) {
    assert.equal((await staffB(path, body, method)).status, 404, path);
  }
  assert.equal((await desk(`/api/appointments/${idB}/cancel`, { reason: 'Fixture' })).status, 404);
  assert.equal((await desk(`/api/appointments/${idB}/reschedule`, { date: TUE, time: '10:15' })).status, 404);
  assert.equal((await staffB(`/api/appointments/${idB}/reschedule`, { doctorId: 1, date: TUE, time: '10:15' })).status, 404);
  assert.equal(one('SELECT doctor_id FROM appointments WHERE id = ?', idB).doctor_id, docB.id);

  const schedule = await import('../src/schedule.js');
  const clinicA = { role: 'owner', clinic_id: 1 };
  assert.throws(() => schedule.setStatus(idB, 'waiting', clinicA), { code: 'not_found' });
  assert.throws(() => schedule.blockRange({ doctorId: docB.id, date: TUE, start: '11:00', end: '11:30', reason: 'break' }, clinicA), { code: 'no_doctor' });
  const { blockId } = schedule.blockRange({ doctorId: docB.id, date: TUE, start: '11:00', end: '11:30', reason: 'break' }, actor);
  assert.equal((await doctor(`/api/blocks/${blockId}`, undefined, 'DELETE')).status, 404);
  assert.throws(() => schedule.unblock(blockId, clinicA), { code: 'not_found' });
  assert.equal((await staffB(`/api/blocks/${blockId}`, undefined, 'DELETE')).status, 200);

  const mismatched = Number(run(`INSERT INTO appointments
    (doctor_id, patient_id, date, time, token_no, status, source, created_at, clinic_id)
    VALUES (?, ?, ?, '12:15', 999, 'registered', 'desk', ?, ?)`,
    docB.id, patientA, TUE, new Date().toISOString(), clinicB.id).lastInsertRowid);
  assert.equal(schedule.getAppointment(mismatched, clinicB.id), null);
  assert.equal(schedule.waitFor(mismatched), null);
  assert.ok(schedule.queue(docB.id, TUE).active.every((row) => row.id !== mismatched));
  const { findByToken } = await import('../src/visits.js');
  assert.deepEqual(findByToken('999', null, clinicB.id), []);
  run('DELETE FROM appointments WHERE id = ?', mismatched);

  const patientResultsB = await (await staffB('/api/patients/search?q=Second')).json();
  assert.deepEqual(patientResultsB.people.map((person) => person.id), [visitB.patientId]);
  assert.deepEqual(patientResultsB.people[0].visits.map((visit) => visit.id), [idB]);
  assert.equal(patientResultsB.people[0].phone, undefined);
  assert.deepEqual(ok(await desk('/api/patients/search?q=Second'), 'Clinic A patient search').people, []);
  const billVisitsB = await (await staffB(`/api/billing/visits?date=${TUE}`)).json();
  assert.deepEqual(billVisitsB.visits.map((visit) => visit.id), [idB]);
  assert.ok(ok(await desk(`/api/billing/visits?date=${TUE}`), 'Clinic A billing workspace').visits.every((visit) => visit.id !== idB));

  const overviewB = await (await staffB(`/api/owner/overview?date=${TUE}`)).json();
  assert.equal(overviewB.summary.total, 1);
  assert.deepEqual(overviewB.perDoctor.map((entry) => entry.doctor.id), [docB.id]);
  const { audit } = await import('../src/db.js');
  audit(actor, 'fixture.clinic_b', 'appointment', idB);
  const auditB = await (await staffB('/api/audit?q=fixture.clinic_b')).json();
  const auditA = ok(await doctor('/api/audit?q=fixture.clinic_b'), 'Clinic A audit');
  assert.match(JSON.stringify(auditB), /fixture\.clinic_b/);
  assert.doesNotMatch(JSON.stringify(auditA), /fixture\.clinic_b/);

  const bills = await import('../src/billing.js');
  const bill = bills.ensureDraft(idB, clinicB.id, actor);
  bills.setItems(bill.id, clinicB.id, [{ name: 'Fixture consultation', unitPricePaise: 25000 }], actor);
  bills.issueBill(bill.id, clinicB.id, actor);
  const paymentActor = { name: 'Fixture payment recorder', role: 'desk', clinic_id: clinicB.id };
  const pays = bills.recordPayment(bill.id, clinicB.id, { amountPaise: 20000, method: 'upi', reference: 'fixture-upi' }, paymentActor);
  const unpaid = await (await staffB('/api/voice/command', { text: 'Which bills are unpaid?' })).json();
  assert.equal(unpaid.status, 'answer');
  assert.match(JSON.stringify(unpaid.items), /250\.00/);
  bills.verifyPayment(pays.payments[0].id, clinicB.id, actor);
  const query = { text: 'How much confirmed UPI did we receive today?' };
  const collectionsB = await (await staffB('/api/voice/command', query)).json();
  assert.equal(collectionsB.status, 'answer');
  assert.match(JSON.stringify(collectionsB.items), /200\.00/);
  const collectionsA = ok(await desk('/api/voice/command', query), 'Clinic A collections');
  assert.equal(collectionsA.items[0].value, '₹0.00');

  const voiceB = await (await staffB('/api/voice/command', { text: `Token ${visitB.appointment.token_no}. BP 130 by 80, sugar 120, weight 64` })).json();
  assert.equal(voiceB.status, 'preview');
  assert.match(JSON.stringify(voiceB), /Second Clinic Patient/);
  assert.doesNotMatch(JSON.stringify(voiceB), /Test Meena/);
  const wrongContext = ok(await desk('/api/voice/command', { text: 'Take vitals', ctx: { appointmentId: idB } }), 'foreign voice context');
  assert.doesNotMatch(JSON.stringify(wrongContext), /Second Clinic Patient/);
  const otherConfirmation = ok(await desk(`/api/voice/command/${voiceB.id}/confirm`, {}), 'foreign voice confirmation');
  assert.equal(otherConfirmation.status, 'expired');

  const { staffAlert } = await import('../src/notices.js');
  const alertB = staffAlert('kiosk_help', 'warning', 'Second clinic needs help', {}, null, clinicB.id);
  const alertsA = ok(await desk('/api/alerts'), 'Clinic A alerts');
  assert.ok(alertsA.alerts.every((alert) => alert.id !== alertB));
  const alertsB = await (await staffB('/api/alerts')).json();
  assert.deepEqual(alertsB.alerts.map((alert) => alert.id), [alertB]);
  assert.equal((await desk(`/api/alerts/${alertB}/ack`, {})).status, 404);
  assert.equal((await staffB(`/api/alerts/${alertB}/ack`, {})).status, 200);

  const callB = Number(run('INSERT INTO call_list (patient_id, appointment_id, message, created_at) VALUES (?, ?, ?, ?)',
    visitB.patientId, idB, 'Second clinic callback', new Date().toISOString()).lastInsertRowid);
  assert.equal((await desk(`/api/calls/${callB}/done`, {})).status, 404);
  const listCallsA = ok(await desk('/api/calls'), 'Clinic A call list');
  assert.ok(listCallsA.calls.every((call) => call.id !== callB));
  const listCallsB = await (await staffB('/api/calls')).json();
  assert.deepEqual(listCallsB.calls.map((call) => call.id), [callB]);
  const opdB = await (await staffB('/api/opd/tasks')).json();
  assert.equal(opdB.calls, 1);
  assert.equal((await staffB(`/api/calls/${callB}/done`, {})).status, 200);

  const { visitCodeFor } = await import('../src/visits.js');
  const qrB = visitCodeFor(idB, visitB.patientId).payload;
  assert.equal((await desk('/api/checkin/find', { query: qrB })).status, 404);
  assert.equal((await desk(`/api/appointments/${idB}/checkin`, {})).status, 404);
  assert.equal((await staffB('/api/checkin/find', { query: qrB })).status, 200);
  const detailB = await (await staffB(`/api/appointments/${idB}`)).json();
  assert.equal(detailB.appointment.wait.ahead, 0);
  assert.equal(one("SELECT 1 FROM notices WHERE patient_id = ? AND type = 'turn'", visitB.patientId), undefined);
  assert.equal((await desk('/api/checkin/find', { query: qrB })).status, 404);
  assert.equal((await staffB('/api/checkin/find', { query: qrB })).status, 409);
  const token = String(visitB.appointment.token_no);
  const matchesB = await (await staffB('/api/checkin/find', { query: token })).json();
  assert.deepEqual(matchesB.matches.map((row) => row.id), [idB]);
  const matchesA = ok(await desk('/api/checkin/find', { query: token }), 'Clinic A token search');
  assert.ok(matchesA.matches.every((row) => row.id !== idB));

  const exportsB = await (await staffB(`/api/export?from=${TUE}`)).json();
  assert.deepEqual(exportsB.rows.map((row) => row.patient), ['Second Clinic Patient']);
  for (const path of ['/api/export.csv', '/print/export']) {
    const result = await staffB(`${path}?from=${TUE}`);
    assert.equal(result.status, 200);
    const content = await result.text();
    assert.match(content, /Second Clinic Patient/);
    assert.doesNotMatch(content, /Test Meena/);
    if (path === '/print/export') assert.match(content, /Second Test Clinic/);
  }
  const exportsA = ok(await desk(`/api/export?from=${TUE}`), 'Clinic A export');
  assert.ok(exportsA.rows.some((row) => row.patient === 'Test Meena'));
  assert.ok(exportsA.rows.every((row) => row.patient !== 'Second Clinic Patient'));

  const listB = await (await staffB('/api/vitals/next')).json();
  assert.deepEqual([...listB.pending, ...listB.done].map((row) => row.id), [idB]);
  const listA = ok(await desk('/api/vitals/next'), 'Clinic A vitals worklist');
  assert.ok([...listA.pending, ...listA.done].every((row) => row.id !== idB));
  assert.equal(one("SELECT 1 FROM notes WHERE text = 'Unexpected note'"), undefined);
  assert.equal(one('SELECT opened_at FROM uploads WHERE id = ?', uploadId).opened_at, null);
  ok(await doctor(`/api/uploads/${uploadId}/open`, {}), 'owner can mark their own upload opened');
});

test('desk can register and print a token for a patient without a mobile number', async () => {
  const phonesBefore = one('SELECT count(*) AS n FROM phones').n;
  const arrival = { phone: null, name: 'No Mobile Fixture', doctorId: 1, date: TUE, time: '11:30', complaint: 'Fixture visit' };
  const visit = ok(await desk('/api/appointments', arrival), 'register without a contact');
  assert.equal(visit.printablePin, null);
  assert.equal(visit.appointment.phone, null);
  assert.equal(one('SELECT count(*) AS n FROM phones').n, phonesBefore);

  const match = ok(await desk('/api/patients/search?q=No%20Mobile'), 'find unlinked patient').people[0];
  assert.equal(match.id, visit.patientId);
  assert.equal(match.phoneLast4, null);
  assert.equal((await desk(`/api/appointments/${visit.appointment.id}/reset-pin`, {})).status, 409);
  const duplicate = await desk('/api/appointments', { ...arrival, patientId: visit.patientId });
  assert.equal(duplicate.body.code, 'duplicate');
  const consult = ok(await doctor(`/api/consult/${visit.appointment.id}`), 'read no-phone clinical workspace');
  assert.equal(consult.patient.name, 'No Mobile Fixture');

  const token = await fetch(base + `/print/slip/${visit.appointment.id}`, { headers: { cookie: 'bd_staff=circle-clinic-b' } });
  assert.equal(token.status, 404);
  // Use the original desk client's authorized session for the print view.
  run('INSERT INTO staff_sessions (token, staff_id, created_at) VALUES (?, ?, ?)', 'fixture-print-session', 4, Date.now());
  const slip = await fetch(base + `/print/slip/${visit.appointment.id}`, { headers: { cookie: 'bd_staff=fixture-print-session' } });
  assert.equal(slip.status, 200);
  const html = await slip.text();
  assert.match(html, /Keep this slip/);
  assert.doesNotMatch(html, /Add to Home screen|Your app PIN/);
});
