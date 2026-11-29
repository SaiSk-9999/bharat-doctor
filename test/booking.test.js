// Patient booking: calendar + Sahayak voice proposals, walk-in share, limits, reason, cancel (Part 0 §0.7).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { run, one, all, wipe } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const B = await import('../src/booking.js');
const S = await import('../src/schedule.js');
const { todayISO, addDaysISO } = await import('../src/time.js');

const owner = { id: 1, name: 'Owner', role: 'owner' };
const D1 = addDaysISO(todayISO(), 1);
const D2 = addDaysISO(todayISO(), 2);
function fresh() {
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active) VALUES (1, 'Dr. Ramesh Rao', 15, 1), (2, 'Dr. Fatima Khan', 15, 1)");
  // Every weekday: one 09:00–11:00 morning session (8 slots) and one 17:00–18:00 evening session (4 slots).
  for (const doc of [1, 2]) for (let wd = 0; wd < 7; wd++) {
    run("INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (?, ?, '09:00', '11:00'), (?, ?, '17:00', '18:00')", doc, wd, doc, wd);
  }
  for (let i = 1; i <= 6; i++) {
    const phone = `900000000${i}`;
    run('INSERT INTO phones (phone, pin_hash) VALUES (?, ?)', phone, hashPin('1357'));
    run("INSERT INTO patients (id, phone, name, lang, created_at) VALUES (?, ?, ?, 'en-IN', '2026-01-01')", i, phone, `Test ${i}`);
  }
  B.setWalkinPct(40, owner);
}
const morning = (list) => list.filter((s) => s.time < '12:00');

test('walk-in share: the app can book only 60% of a session; the desk can still fill the rest', () => {
  fresh();
  // 8 morning slots × 60% = floor(4.8) = 4 online bookings.
  for (let p = 1; p <= 4; p++) B.bookFromApp(p, { doctorId: 1, date: D1, time: morning(B.onlineFreeSlots(1, D1))[0].time });
  assert.equal(morning(B.onlineFreeSlots(1, D1)).length, 0, 'morning session closed to the app');
  assert.ok(B.onlineFreeSlots(1, D1).some((s) => s.time >= '17:00'), 'evening session has its own share');
  const free = S.daySlots(1, D1).slots.filter((s) => s.state === 'free' && s.time < '12:00');
  assert.equal(free.length, 4, 'the kept slots are still free for walk-ins');
  assert.throws(() => B.bookFromApp(5, { doctorId: 1, date: D1, time: free[0].time }), (e) => e.code === 'slot_unavailable');
  S.book({ doctorId: 1, patientId: 5, source: 'desk', date: D1, time: free[0].time }, owner); // desk not limited
  // The owner can change the share; 0% opens every free slot online.
  B.setWalkinPct(0, owner);
  assert.equal(morning(B.onlineFreeSlots(1, D1)).length, 3);
  assert.throws(() => B.setWalkinPct(90, owner), (e) => e.code === 'bad_walkin');
  assert.ok(one("SELECT 1 FROM audit WHERE action = 'clinic.walkin_pct'"));
});

test('limits: one visit per doctor per day, at most 3 upcoming app bookings', () => {
  fresh();
  const pick = (doc, date) => B.onlineFreeSlots(doc, date)[0].time;
  B.bookFromApp(1, { doctorId: 1, date: D1, time: pick(1, D1) });
  assert.throws(() => B.bookFromApp(1, { doctorId: 1, date: D1, time: pick(1, D1) }), (e) => e.code === 'already_booked_day');
  B.bookFromApp(1, { doctorId: 2, date: D1, time: pick(2, D1) });
  B.bookFromApp(1, { doctorId: 1, date: D2, time: pick(1, D2) });
  assert.throws(() => B.bookFromApp(1, { doctorId: 2, date: D2, time: pick(2, D2) }), (e) => e.code === 'too_many_bookings');
});

test('the reason is saved as the intake complaint and the booking is an app booking', () => {
  fresh();
  const a = B.bookFromApp(2, { doctorId: 2, date: D1, time: B.onlineFreeSlots(2, D1)[0].time, reason: '  Fever   for 3 days ', via: 'voice' });
  assert.equal(a.source, 'app');
  const i = one('SELECT complaint, source FROM intakes WHERE appointment_id = ?', a.id);
  assert.deepEqual({ ...i }, { complaint: 'Fever for 3 days', source: 'app' });
  const noReason = B.bookFromApp(3, { doctorId: 2, date: D1, time: B.onlineFreeSlots(2, D1)[0].time });
  assert.equal(one('SELECT COUNT(*) AS n FROM intakes WHERE appointment_id = ?', noReason.id).n, 0);
});

test('cancel: only your own visit, only before check-in; the slot opens again', () => {
  fresh();
  const time = B.onlineFreeSlots(1, D1)[0].time;
  const a = B.bookFromApp(1, { doctorId: 1, date: D1, time });
  assert.throws(() => B.cancelFromApp(2, a.id), (e) => e.status === 404);
  B.cancelFromApp(1, a.id);
  assert.equal(S.getAppointment(a.id).status, 'cancelled');
  assert.ok(B.onlineFreeSlots(1, D1).some((s) => s.time === time));
  const b = B.bookFromApp(1, { doctorId: 1, date: D1, time });
  run('UPDATE appointments SET checked_in_at = ? WHERE id = ?', new Date().toISOString(), b.id);
  assert.throws(() => B.cancelFromApp(1, b.id), (e) => e.code === 'cannot_cancel');
});

test('Sahayak understands doctor, day and part of day in 4 languages', () => {
  fresh();
  const T = todayISO();
  const r = B.parseBookingRequest('Book me with Dr. Rao next Friday morning', 1);
  assert.equal(r.doctor.id, 1); assert.equal(r.doctorFrom, 'named'); assert.equal(r.part, 'm');
  assert.equal(new Date(`${r.date}T12:00:00+05:30`).getUTCDay(), 5);
  assert.ok(r.date > T && r.date <= addDaysISO(T, 7));
  assert.equal(B.parseBookingRequest('appointment with Fatima tomorrow evening', 1).doctor.id, 2);
  assert.equal(B.parseBookingRequest('appointment with Fatima tomorrow evening', 1).date, addDaysISO(T, 1));
  assert.equal(B.parseBookingRequest('appointment with Fatima tomorrow evening', 1).part, 'e');
  const te = B.parseBookingRequest('రేపు ఉదయం అపాయింట్‌మెంట్ కావాలి', 1);
  assert.deepEqual([te.date, te.part], [addDaysISO(T, 1), 'm']);
  const hi = B.parseBookingRequest('परसों शाम को अपॉइंटमेंट चाहिए', 1);
  assert.deepEqual([hi.date, hi.part], [addDaysISO(T, 2), 'e']);
  const kn = B.parseBookingRequest('ನಾಳೆ ಮಧ್ಯಾಹ್ನ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬೇಕು', 1);
  assert.deepEqual([kn.date, kn.part], [addDaysISO(T, 1), 'a']);
  assert.equal(B.parseBookingRequest('I need an appointment', 1).doctorFrom, 'first');
});

test('voice proposals are real free online slots and never book by themselves', () => {
  fresh();
  const before = one('SELECT COUNT(*) AS n FROM appointments').n;
  const p = B.proposeSlots(1, 'book with Dr. Rao tomorrow evening');
  assert.ok(p.proposals.length >= 1 && p.proposals.length <= 3);
  assert.equal(p.exact, true);
  const free = B.onlineFreeSlots(1, D1).map((s) => s.time);
  for (const x of p.proposals) { assert.equal(x.date, D1); assert.ok(x.time >= '17:00'); assert.ok(free.includes(x.time)); }
  assert.equal(one('SELECT COUNT(*) AS n FROM appointments').n, before, 'proposing books nothing');
  // Tomorrow evening full online → nearest day offered, flagged as not exact.
  for (let i = 0; i < 2; i++) B.bookFromApp(i + 2, { doctorId: 1, date: D1, time: B.onlineFreeSlots(1, D1).filter((s) => s.time >= '17:00')[0].time });
  const q = B.proposeSlots(1, 'book with Dr. Rao tomorrow evening');
  assert.equal(q.exact, false);
  assert.ok(q.proposals.every((x) => x.date > D1 && x.time >= '17:00'));
  // Confirming one books it as a voice booking.
  const a = B.bookFromApp(1, { ...q.proposals[0], via: 'voice' });
  assert.equal(a.time, q.proposals[0].time);
  assert.ok(all("SELECT 1 FROM audit WHERE actor LIKE '%Sahayak voice%'").length >= 1);
});
