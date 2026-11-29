// Multi-clinic architecture (5.0 priority 1): the core acceptance gate both 5.0 documents call
// for - two independent clinics, verified that one cannot see, edit or provision into the other's
// doctors, staff or setup, through the real clinic.js functions the routes call.
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { wipe } = await import('../src/db.js');
const C = await import('../src/clinic.js');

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
