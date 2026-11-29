// Clinic QR, visit QR + token, desk check-in by token or QR scan (Part 0 §0.6).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { run, one, wipe } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const V = await import('../src/visits.js');
const { todayISO, addDaysISO } = await import('../src/time.js');

const desk = { id: 3, name: 'Desk', role: 'desk' };
const T = todayISO();
function fresh() {
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active) VALUES (1, 'Dr. A', 15, 1), (2, 'Dr. B', 15, 1)");
  run("INSERT INTO phones (phone, pin_hash) VALUES ('9000000001', ?), ('9000000002', ?)", hashPin('0001'), hashPin('0002'));
  run("INSERT INTO patients (id, phone, name, lang, created_at) VALUES (1, '9000000001', 'Test One', 'te-IN', '2026-01-01'), (2, '9000000002', 'Test Two', 'hi-IN', '2026-01-01')");
  const ins = (id, doc, pat, date, tok, status = 'registered') => run("INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (?,?,?,?, '10:00', ?, ?, 'app', '2026-01-01')", id, doc, pat, date, tok, status);
  ins(1, 1, 1, T, 4); ins(2, 2, 2, T, 4); ins(3, 1, 2, addDaysISO(T, 2), 1); ins(4, 1, 2, T, 5, 'cancelled');
}

test('typing a token finds today’s open visits; same token at two doctors lists both', () => {
  fresh();
  const both = V.findByToken('4');
  assert.equal(both.length, 2);
  assert.deepEqual(both.map((m) => m.doctor).sort(), ['Dr. A', 'Dr. B']);
  assert.equal(V.findByToken('token 4', 1).length, 1);
  assert.equal(V.findByToken('5').length, 0); // cancelled
  assert.throws(() => V.findByToken('abc'), /token number/);
});

test('visit QR holds only an opaque code and checks in exactly once', () => {
  fresh();
  const q = V.visitCodeFor(1, 1);
  assert.match(q.payload, /^BDV1\.[A-Za-z0-9_-]{16}$/);
  assert.doesNotMatch(q.payload, /9000000001|Test One|Dr/);
  assert.equal(V.visitCodeFor(1, 1).payload, q.payload); // same code until used
  const a = V.checkInByCode(q.payload, desk);
  assert.ok(a.checked_in_at);
  assert.throws(() => V.checkInByCode(q.payload, desk), (e) => e.code === 'used_code'); // replay refused
  // Token typed afterwards finds the same visit, already checked in; check-in stays a single event.
  assert.equal(V.findByToken('4', 1)[0].checkedIn, true);
  assert.equal(one("SELECT COUNT(*) AS n FROM audit WHERE action = 'appointment.checkin' AND entity_id = 1").n, 1);
});

test('expired, unknown (other clinic), foreign and not-today codes are refused', () => {
  fresh();
  const q = V.visitCodeFor(2, 2);
  run('UPDATE visit_codes SET expires_at = ? WHERE appointment_id = 2', Date.now() - 1);
  assert.throws(() => V.checkInByCode(q.payload, desk), (e) => e.code === 'expired_code');
  assert.throws(() => V.checkInByCode('BDV1.notarealcodefromhere', desk), (e) => e.code === 'unknown_code');
  assert.throws(() => V.checkInByCode('https://example.com/x', desk), (e) => e.code === 'bad_code');
  const future = V.visitCodeFor(3, 2);
  assert.throws(() => V.checkInByCode(future.payload, desk), (e) => e.code === 'not_today');
});

test('a patient can only get the QR for their own open visit', () => {
  fresh();
  assert.throws(() => V.visitCodeFor(1, 2), (e) => e.status === 404);
  assert.throws(() => V.visitCodeFor(4, 2), (e) => e.code === 'closed');
});

test('clinic QR key: stable until the owner regenerates it; the old key stops working', () => {
  fresh();
  const k1 = V.clinicQrKey();
  assert.equal(V.clinicQrKey(), k1);
  assert.equal(V.clinicQrValid(k1), true);
  const k2 = V.regenerateClinicQr({ name: 'Owner', role: 'owner' });
  assert.notEqual(k2, k1);
  assert.equal(V.clinicQrValid(k1), false);
  assert.equal(V.clinicQrValid(k2), true);
  assert.equal(V.clinicQrValid(''), false);
});

test('demo reset clears visit codes', () => {
  fresh();
  V.visitCodeFor(1, 1);
  wipe();
  assert.equal(one('SELECT COUNT(*) AS n FROM visit_codes').n, 0);
});
