// Patient phone sign-up, OTP (demo = last 4 digits), starting PIN, PIN reset and family profiles (Part 0 §0.5).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const express = (await import('express')).default;
const { run, one, wipe } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const patient = (await import('../src/routes/patient.js')).default;
const { resetGuessLimits } = await import('../src/routes/patient.js');

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use('/api/patient', patient);
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

// A tiny cookie-keeping client: one "device".
function device(ip = '10.0.0.1') {
  let cookie = '';
  return async (path, body, method = body ? 'POST' : 'GET') => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie, 'X-Forwarded-For': ip }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
}
function fresh() {
  wipe(); resetGuessLimits();
  run('DELETE FROM otp_challenges');
  run("INSERT INTO clinic (id, name, default_lang, setup_done, real_data) VALUES (1, 'Test Clinic', 'te-IN', 1, 0)");
}
async function verified(d, phone, purpose = 'signin') {
  const s = await d('/api/patient/otp/start', { phone, purpose });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return d('/api/patient/otp/verify', { challengeId: s.body.challengeId, code: phone.slice(-4) });
}

test('new phone: code is the last 4 digits → profile → PIN starts as the last 4 digits', async () => {
  fresh();
  const d = device();
  const s = await d('/api/patient/otp/start', { phone: '9876501234', purpose: 'signin' });
  assert.equal(s.body.mode, 'demo');
  assert.equal(s.body.phoneMasked, '••••••1234');
  assert.equal((await d('/api/patient/otp/verify', { challengeId: s.body.challengeId, code: '1111' })).status, 401);
  const v = await d('/api/patient/otp/verify', { challengeId: s.body.challengeId, code: '1234' });
  assert.equal(v.body.isNew, true);
  const su = await d('/api/patient/signup', { proof: v.body.proof, name: 'Test Asha', age: 34, gender: 'female', lang: 'te-IN' });
  assert.equal(su.status, 200, JSON.stringify(su.body));
  const me = await d('/api/patient/me');
  assert.equal(me.body.current.name, 'Test Asha');
  assert.equal(me.body.needsPin, false);
  assert.equal(me.body.defaultPinLast4, true);
  // The proof works once only.
  assert.equal((await d('/api/patient/signup', { proof: v.body.proof, name: 'Again', age: 30 })).status, 401);
  // Sign out, sign back in with phone + last-4 PIN.
  await d('/api/patient/logout', {});
  assert.equal((await d('/api/patient/login', { phone: '9876501234', pin: '1234' })).status, 200);
});

test('known phone on a new device: the code signs in (no duplicate profile)', async () => {
  fresh();
  const a = device();
  const v = await verified(a, '9876502222');
  await a('/api/patient/signup', { proof: v.body.proof, name: 'Test Ravi', age: 40 });
  const b = device('10.0.0.2');
  const v2 = await verified(b, '9876502222');
  assert.equal(v2.body.signedIn, true);
  assert.equal((await b('/api/patient/me')).body.current.name, 'Test Ravi');
  assert.equal(one("SELECT COUNT(*) AS n FROM patients WHERE phone = '9876502222'").n, 1);
});

test('profile: change PIN without the old one; forgot PIN resets with a code and signs out other devices', async () => {
  fresh();
  const a = device();
  const v = await verified(a, '9876503333');
  await a('/api/patient/signup', { proof: v.body.proof, name: 'Test Meena', age: 52 });
  assert.equal((await a('/api/patient/pin', { pin: '5821' })).status, 200);
  const b = device('10.0.0.3');
  assert.equal((await b('/api/patient/login', { phone: '9876503333', pin: '5821' })).status, 200);
  // Device A forgets the PIN: verify by code, set a new one; device B is signed out.
  const c = device('10.0.0.4');
  const r = await verified(c, '9876503333', 'reset');
  assert.ok(r.body.proof);
  assert.equal((await c('/api/patient/pin/reset', { proof: r.body.proof, pin: '7302' })).status, 200);
  assert.equal((await b('/api/patient/me')).status, 401);
  assert.equal((await c('/api/patient/me')).status, 200);
  assert.equal((await device('10.0.0.5')('/api/patient/login', { phone: '9876503333', pin: '7302' })).status, 200);
});

test('reset for a number with no profile is refused', async () => {
  fresh();
  const r = await verified(device(), '9876504444', 'reset');
  assert.equal(r.status, 404);
});

test('family on one phone: separate profiles; same name refused; the phone never merges people', async () => {
  fresh();
  const a = device();
  const v = await verified(a, '9876505555');
  await a('/api/patient/signup', { proof: v.body.proof, name: 'Test Parent', age: 45 });
  assert.equal((await a('/api/patient/people', { name: 'Test Child', age: 8, gender: 'male', lang: 'hi-IN' })).status, 200);
  assert.equal((await a('/api/patient/people', { name: 'test child', age: 9 })).status, 409);
  assert.equal((await a('/api/patient/people', { name: 'X', age: 9 })).status, 400);
  const me = (await a('/api/patient/me')).body;
  assert.equal(me.people.length, 2);
  assert.equal(me.current.name, 'Test Child');
});

test('demo code and last-4 PIN are refused for a clinic marked real_data', async () => {
  fresh();
  run('UPDATE clinic SET real_data = 1 WHERE id = 1');
  const s = await device()('/api/patient/otp/start', { phone: '9876506666', purpose: 'signin' });
  assert.equal(s.status, 503);
  assert.equal(s.body.code, 'otp_unavailable');
  // A code sent before the switch can no longer be verified either.
  run('UPDATE clinic SET real_data = 0 WHERE id = 1');
  const d = device();
  const s2 = await d('/api/patient/otp/start', { phone: '9876506666', purpose: 'signin' });
  run('UPDATE clinic SET real_data = 1 WHERE id = 1');
  assert.equal((await d('/api/patient/otp/verify', { challengeId: s2.body.challengeId, code: '6666' })).status, 503);
});

test('limits: 5 codes per phone per hour; 5 wrong codes lock the challenge', async () => {
  fresh();
  const d = device();
  for (let i = 0; i < 5; i++) assert.equal((await d('/api/patient/otp/start', { phone: '9876507777', purpose: 'signin' })).status, 200);
  assert.equal((await d('/api/patient/otp/start', { phone: '9876507777', purpose: 'signin' })).status, 429);
  run('DELETE FROM otp_challenges');
  const s = await d('/api/patient/otp/start', { phone: '9876507777', purpose: 'signin' });
  for (let i = 0; i < 5; i++) await d('/api/patient/otp/verify', { challengeId: s.body.challengeId, code: '0000' });
  assert.equal((await d('/api/patient/otp/verify', { challengeId: s.body.challengeId, code: '7777' })).status, 423);
});

test('existing desk-registered patients keep signing in with their PIN', async () => {
  fresh();
  run("INSERT INTO phones (phone, pin_hash) VALUES ('9848012345', ?)", hashPin('2345'));
  run("INSERT INTO patients (phone, name, lang, created_at) VALUES ('9848012345', 'Test Lakshmi', 'te-IN', '2026-01-01')");
  assert.equal((await device()('/api/patient/login', { phone: '9848012345', pin: '2345' })).status, 200);
});
