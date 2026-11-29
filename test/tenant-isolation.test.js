// Multi-clinic architecture (5.0 priority 1): the core acceptance gate both 5.0 documents call
// for - two independent clinics, verified that one cannot see, edit or provision into the other's
// doctors, staff or setup, through the real clinic.js functions the routes call.
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { wipe, run, one } = await import('../src/db.js');
const C = await import('../src/clinic.js');
const { hashPin, kioskUnlock } = await import('../src/auth.js');
const { registerVisit, savePatient, peopleOnPhone } = await import('../src/patients.js');

const A = { id: 1, name: 'Owner A', role: 'owner' };
const B = { id: 2, name: 'Owner B', role: 'owner' };

function fresh() {
  wipe();
}

test('createClinic provisions a real, independent tenant - founder-only, never public sign-up', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  assert.notEqual(a.id, b.id);
  assert.equal(C.clinicPublic(a.id).name, 'Clinic A');
  assert.equal(C.clinicPublic(b.id).name, 'Clinic B');
  assert.throws(() => C.createClinic('', A), (e) => e.code === 'name_required');
});

test('a doctor created in Clinic A never appears in Clinic B’s doctor list, and vice versa', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  const docA = C.saveDoctor({ name: 'Dr. Alpha', sessions: [] }, A, a.id);
  const docB = C.saveDoctor({ name: 'Dr. Beta', sessions: [] }, B, b.id);
  assert.deepEqual(C.listDoctors(a.id).map((d) => d.name), ['Dr. Alpha']);
  assert.deepEqual(C.listDoctors(b.id).map((d) => d.name), ['Dr. Beta']);
  // B cannot edit A's doctor by guessing its id - reads as not found, not "forbidden" (never
  // confirms the id even exists).
  assert.throws(() => C.saveDoctor({ id: docA.id, name: 'Hijacked', sessions: [] }, B, b.id), (e) => e.code === 'not_found');
  // And A's doctor is genuinely untouched.
  assert.equal(C.listDoctors(a.id)[0].name, 'Dr. Alpha');
});

test('staff created in one clinic never appears in another’s staff list, and cross-clinic edits are refused', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  const deskA = C.saveStaff({ name: 'Desk A', role: 'desk', pin: '1111' }, A, a.id);
  const deskB = C.saveStaff({ name: 'Desk B', role: 'desk', pin: '2222' }, B, b.id);
  assert.deepEqual(C.listStaff(a.id).map((s) => s.name), ['Desk A']);
  assert.deepEqual(C.listStaff(b.id).map((s) => s.name), ['Desk B']);
  assert.throws(() => C.saveStaff({ id: deskA, name: 'Hijacked', role: 'desk' }, B, b.id), (e) => e.code === 'not_found');
  assert.equal(C.listStaff(a.id)[0].name, 'Desk A');
});

test('a doctor link cannot be stolen across clinics: Clinic B cannot link staff to Clinic A’s doctor', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  const docA = C.saveDoctor({ name: 'Dr. Alpha', sessions: [] }, A, a.id);
  assert.throws(() => C.saveStaff({ name: 'Imposter', role: 'doctor', doctor_id: docA.id, pin: '3333' }, B, b.id), (e) => e.code === 'no_doctor');
});

test('saveClinic only ever updates the caller’s own clinic, never creates or touches another', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  C.saveClinic({ name: 'Clinic A Renamed', address: '1 Main St' }, A, a.id);
  assert.equal(C.clinicPublic(a.id).name, 'Clinic A Renamed');
  assert.equal(C.clinicPublic(b.id).name, 'Clinic B', 'Clinic B is untouched by a Clinic A owner saving their own setup');
});

test('a clinic’s slug is unique, URL-safe, and never collides even for clinics with the same name', () => {
  fresh();
  const a = C.createClinic('Rao Family Clinic', A);
  const b = C.createClinic('Rao Family Clinic', B); // same name, deliberately
  assert.match(a.slug, /^[a-z0-9-]+$/);
  assert.notEqual(a.slug, b.slug, 'two clinics with the same name still get distinct slugs');
  assert.equal(C.clinicBySlug(a.slug).id, a.id);
  assert.equal(C.clinicBySlug(b.slug).id, b.id);
  assert.equal(C.clinicBySlug('no-such-clinic'), null);
});

test('kiosk unlock only matches staff in its own clinic, even with the identical PIN in both', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  const hash = hashPin('1234');
  run('INSERT INTO staff (clinic_id, name, role, pin_hash) VALUES (?,?,?,?)', a.id, 'Desk A', 'desk', hash);
  run('INSERT INTO staff (clinic_id, name, role, pin_hash) VALUES (?,?,?,?)', b.id, 'Desk B', 'desk', hash);
  const tokenA = kioskUnlock('1234', a.id);
  const unlockerA = one('SELECT s.name FROM kiosk_devices k JOIN staff s ON s.id = k.created_by WHERE k.token = ?', tokenA).name;
  assert.equal(unlockerA, 'Desk A', 'unlocking with Clinic A’s routing cookie matches Clinic A’s staff, not Clinic B’s, despite the identical PIN');
  const tokenB = kioskUnlock('1234', b.id);
  const unlockerB = one('SELECT s.name FROM kiosk_devices k JOIN staff s ON s.id = k.created_by WHERE k.token = ?', tokenB).name;
  assert.equal(unlockerB, 'Desk B');
});

test('a patient registered at Clinic A is invisible to Clinic B, even with the identical phone and name', () => {
  fresh();
  const a = C.createClinic('Clinic A', A);
  const b = C.createClinic('Clinic B', B);
  const deskA = { id: 10, name: 'Desk A', role: 'desk', clinic_id: a.id };
  const deskB = { id: 11, name: 'Desk B', role: 'desk', clinic_id: b.id };
  run('INSERT INTO doctors (id, name, slot_minutes, active, clinic_id) VALUES (101, \'Dr. A\', 15, 1, ?)', a.id);
  run('INSERT INTO doctors (id, name, slot_minutes, active, clinic_id) VALUES (102, \'Dr. B\', 15, 1, ?)', b.id);
  run("INSERT INTO sessions (doctor_id, weekday, start, \"end\") SELECT 101, n, '09:00', '20:00' FROM (SELECT 0 AS n UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6)");
  run("INSERT INTO sessions (doctor_id, weekday, start, \"end\") SELECT 102, n, '09:00', '20:00' FROM (SELECT 0 AS n UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6)");

  registerVisit({ phone: '9876543210', name: 'Same Name', age: 30, doctorId: 101 }, deskA);
  registerVisit({ phone: '9876543210', name: 'Same Name', age: 40, doctorId: 102 }, deskB);

  const peopleA = peopleOnPhone('9876543210', a.id);
  const peopleB = peopleOnPhone('9876543210', b.id);
  assert.equal(peopleA.length, 1, 'Clinic A sees only its own record for this phone+name');
  assert.equal(peopleB.length, 1, 'Clinic B sees only its own record, not Clinic A’s');
  assert.notEqual(peopleA[0].id, peopleB[0].id, 'they are two distinct patient records, not merged');
  assert.equal(peopleA[0].age, 30);
  assert.equal(peopleB[0].age, 40);

  // Clinic B cannot edit Clinic A's patient record by guessing its id.
  assert.throws(() => savePatient({ id: peopleA[0].id, name: 'Hijacked', phone: '9876543210' }, deskB), (e) => e.code === 'not_found');
});
