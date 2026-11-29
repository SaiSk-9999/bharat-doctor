// Owner-created staff and doctor timings (Part 0 §0.4).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { run, one, wipe } = await import('../src/db.js');
const { hashPin, staffLogin, changeStaffPin, requireStaff } = await import('../src/auth.js');
const { saveStaff, saveDoctor, listStaff, affectedBookings } = await import('../src/clinic.js');
const { slotTimes } = await import('../src/schedule.js');
const { todayISO, addDaysISO, weekdayOf } = await import('../src/time.js');

const owner = { id: 1, name: 'Owner', role: 'owner' };
function fresh() {
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO staff (id, name, role, pin_hash) VALUES (1, 'Owner', 'owner', ?)", hashPin('1111'));
}
// Minimal Express stand-ins for the middleware test.
const reqWith = (token, url) => ({ headers: { cookie: `bd_staff=${token}` }, originalUrl: url, method: 'GET' });
const resStub = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
const gate = (token, url) => { const res = resStub(); let passed = false; requireStaff()(reqWith(token, url), res, () => { passed = true; }); return { passed, res }; };

test('owner creates a desk user with mobile; first PIN must be changed before anything else', () => {
  fresh();
  const id = saveStaff({ name: 'Desk One', role: 'desk', pin: '5826', mobile: '+91 98480 11111' }, owner);
  const row = listStaff().find((s) => s.id === id);
  assert.equal(row.mobile, '9848011111');
  assert.equal(row.must_change_pin, true);
  const token = staffLogin(id, '5826');
  assert.equal(gate(token, '/api/appointments').passed, false);
  assert.equal(gate(token, '/api/appointments').res.body.code, 'pin_change_required');
  assert.equal(gate(token, '/api/staff/me').passed, true);
  assert.throws(() => changeStaffPin(id, '0000', '7391'), /current PIN/);
  assert.throws(() => changeStaffPin(id, '5826', '5826'), /different/);
  assert.throws(() => changeStaffPin(id, '5826', '1234'), /easy/);
  assert.throws(() => changeStaffPin(id, '5826', '777'), /4 digits/);
  changeStaffPin(id, '5826', '7391');
  assert.equal(gate(token, '/api/appointments').passed, true);
  assert.ok(staffLogin(id, '7391'));
  assert.equal(one("SELECT COUNT(*) AS n FROM audit WHERE action = 'staff.pin_changed' AND entity_id = ?", id).n, 1);
});

test('owner resets a PIN: old sessions end and the user must choose a new one', () => {
  fresh();
  const id = saveStaff({ name: 'Doc Desk', role: 'desk', pin: '5826' }, owner);
  changeStaffPin(id, '5826', '7391');
  const token = staffLogin(id, '7391');
  saveStaff({ id, name: 'Doc Desk', role: 'desk', pin: '4062' }, owner);
  assert.equal(gate(token, '/api/staff/me').passed, false); // signed out
  assert.equal(listStaff().find((s) => s.id === id).must_change_pin, true);
  assert.throws(() => staffLogin(id, '7391'), /Wrong PIN/);
  assert.ok(staffLogin(id, '4062'));
});

test('owner changing their own PIN is not forced to change it again', () => {
  fresh();
  saveStaff({ id: 1, name: 'Owner', role: 'owner', pin: '6284' }, owner);
  assert.equal(listStaff().find((s) => s.id === 1).must_change_pin, false);
});

test('owner changes a role and deactivates a user; deactivated users cannot sign in', () => {
  fresh();
  run("INSERT INTO doctors (id, name, slot_minutes, active) VALUES (1, 'Dr. A', 15, 1)");
  const id = saveStaff({ name: 'Person', role: 'desk', pin: '5826' }, owner);
  saveStaff({ id, name: 'Person', role: 'doctor', doctor_id: 1 }, owner);
  assert.equal(one('SELECT role FROM staff WHERE id = ?', id).role, 'doctor');
  const token = staffLogin(id, '5826');
  saveStaff({ id, name: 'Person', role: 'doctor', doctor_id: 1, active: false }, owner);
  assert.equal(gate(token, '/api/staff/me').passed, false);
  assert.throws(() => staffLogin(id, '5826'), /not found/);
  assert.equal(one("SELECT COUNT(*) AS n FROM audit WHERE action = 'staff.deactivate' AND entity_id = ?", id).n, 1);
  assert.throws(() => saveStaff({ name: 'Bad', role: 'desk', pin: '5826', mobile: '12345' }, owner), /mobile/);
});

test('non-owners cannot reach owner-only setup routes', () => {
  fresh();
  const id = saveStaff({ name: 'Desk', role: 'desk', pin: '5826' }, owner);
  changeStaffPin(id, '5826', '7391');
  const token = staffLogin(id, '7391');
  const res = resStub(); let passed = false;
  requireStaff('owner')(reqWith(token, '/api/setup'), res, () => { passed = true; });
  assert.equal(passed, false);
  assert.equal(res.code, 403);
});

test('a new doctor defaults to 15-minute slots; Mon–Sat 10:00–14:00 gives exactly those slots', () => {
  fresh();
  const sessions = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '10:00', end: '14:00' }));
  const doc = saveDoctor({ name: 'Dr. New', sessions }, owner);
  assert.equal(doc.slot_minutes, 15);
  let day = addDaysISO(todayISO(), 1);
  while (weekdayOf(day) !== 1) day = addDaysISO(day, 1);
  const times = slotTimes(doc.id, day);
  assert.equal(times.length, 16);
  assert.equal(times[0], '10:00');
  assert.equal(times.at(-1), '13:45');
  let sun = day; while (weekdayOf(sun) !== 0) sun = addDaysISO(sun, 1);
  assert.deepEqual(slotTimes(doc.id, sun), []);
});

test('changing a schedule never cancels bookings; ones that no longer fit are listed', () => {
  fresh();
  const sessions = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '10:00', end: '14:00' }));
  const doc = saveDoctor({ name: 'Dr. Move', sessions }, owner);
  const D = addDaysISO(todayISO(), 3);
  run("INSERT INTO phones (phone, pin_hash) VALUES ('9000000001', ?)", hashPin('2468'));
  run("INSERT INTO patients (id, phone, name, lang, created_at) VALUES (1, '9000000001', 'P One', 'te-IN', '2026-01-01')");
  run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (?, 1, ?, '10:15', 1, 'registered', 'desk', '2026-01-01'), (?, 1, ?, '13:30', 2, 'registered', 'desk', '2026-01-01')", doc.id, D, doc.id, D);
  const out = saveDoctor({ id: doc.id, name: 'Dr. Move', slot_minutes: 15, sessions: sessions.map((s) => ({ ...s, end: '12:00' })) }, owner);
  assert.equal(out.affected.length, 1);
  assert.equal(out.affected[0].time, '13:30');
  assert.equal(one("SELECT COUNT(*) AS n FROM appointments WHERE status = 'registered'").n, 2);
  // Slot length change: neither 10:15 nor 13:30 is on a 20-minute grid (10:00, 10:20, … 13:40).
  assert.equal(saveDoctor({ id: doc.id, name: 'Dr. Move', slot_minutes: 20, sessions }, owner).affected.length, 2);
  assert.equal(affectedBookings(doc.id).length, 2);
  assert.equal(one("SELECT COUNT(*) AS n FROM appointments WHERE status = 'registered'").n, 2);
});
