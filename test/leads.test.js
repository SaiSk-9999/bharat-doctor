// Clinic interest registration (Part 0 §0.3) and the public landing page rules (§0.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// This file calls wipe(): run it only against the in-memory test database (npm test).
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { one, wipe, run } = await import('../src/db.js');
const { registerLead, listLeads, updateLead, normaliseMobile, founderKeyOk, LeadError } = await import('../src/leads.js');
const { allowLead, resetLeadLimits } = await import('../src/routes/leads.js');

const valid = (o = {}) => ({
  clinic_name: 'Sunrise Test Clinic', contact_name: 'Dr. Test Person', mobile: '+91 98765 43210', city: 'Hyderabad', locality: 'Test Nagar',
  doctors: '2-3', daily_patients: '30-60', contact_pref: 'whatsapp', consent: true, ...o,
});
const clear = () => { run('DELETE FROM lead_activity'); run('DELETE FROM leads'); };

test('a valid registration stores one lead with a reference and consent', () => {
  clear();
  const r = registerLead(valid({ languages: ['te', 'hi', 'xx'] }));
  assert.match(r.ref, /^BD-[A-Z0-9]{6}$/);
  assert.equal(r.duplicate, false);
  const l = one('SELECT * FROM leads WHERE ref = ?', r.ref);
  assert.equal(l.mobile, '9876543210');
  assert.equal(l.stage, 'new');
  assert.equal(l.consent_version, 'contact-v1');
  assert.ok(l.consent_at);
  assert.deepEqual(JSON.parse(l.languages), ['te', 'hi']);
});

test('a double submit (same mobile + same clinic name) creates one lead', () => {
  clear();
  const a = registerLead(valid());
  const b = registerLead(valid({ clinic_name: '  sunrise   TEST clinic ', mobile: '09876543210' }));
  assert.equal(b.ref, a.ref);
  assert.equal(b.duplicate, true);
  assert.equal(one('SELECT COUNT(*) AS n FROM leads').n, 1);
  // Same mobile, different clinic is a separate lead.
  registerLead(valid({ clinic_name: 'Second Branch Clinic' }));
  assert.equal(one('SELECT COUNT(*) AS n FROM leads').n, 2);
});

test('missing mandatory fields are refused with field-level messages', () => {
  clear();
  try { registerLead({ clinic_name: 'X', consent: false }); assert.fail('should throw'); }
  catch (e) {
    assert.ok(e instanceof LeadError);
    assert.equal(e.status, 400);
    for (const f of ['clinic_name', 'contact_name', 'mobile', 'city', 'locality', 'doctors', 'daily_patients', 'contact_pref', 'consent']) assert.ok(e.fields[f], `field ${f}`);
  }
  assert.throws(() => registerLead(valid({ contact_pref: 'email' })), (e) => !!e.fields.email);
  assert.throws(() => registerLead(valid({ consent: 'yes' })), (e) => !!e.fields.consent);
  assert.equal(one('SELECT COUNT(*) AS n FROM leads').n, 0);
});

test('Indian mobile numbers are normalised; invalid ones refused', () => {
  assert.equal(normaliseMobile('98765-43210'), '9876543210');
  assert.equal(normaliseMobile('919876543210'), '9876543210');
  assert.equal(normaliseMobile('+91 (987) 654 3210'), '9876543210');
  for (const bad of ['1234567890', '98765', '5876543210', '98765432101', 'abc']) assert.equal(normaliseMobile(bad), null, bad);
});

test('registering creates no clinic, staff, patient or phone rows', () => {
  wipe(); clear();
  registerLead(valid());
  for (const t of ['clinic', 'staff', 'patients', 'phones', 'doctors']) assert.equal(one(`SELECT COUNT(*) AS n FROM ${t}`).n, 0, t);
});

test('the demo reset (wipe) keeps the leads', () => {
  clear();
  registerLead(valid());
  wipe();
  assert.equal(one('SELECT COUNT(*) AS n FROM leads').n, 1);
});

test('founder list shows real counts by stage and records stage changes', () => {
  clear();
  const a = registerLead(valid());
  registerLead(valid({ mobile: '9000000011', clinic_name: 'Other Clinic' }));
  const id = one('SELECT id FROM leads WHERE ref = ?', a.ref).id;
  updateLead(id, { stage: 'contacted', next_action: 'Call Tuesday', next_date: '2026-12-01' });
  const l = listLeads();
  assert.equal(l.total, 2);
  assert.equal(l.counts.new, 1);
  assert.equal(l.counts.contacted, 1);
  assert.equal(l.leads.find((x) => x.id === id).next_action, 'Call Tuesday');
  assert.equal(one("SELECT COUNT(*) AS n FROM lead_activity WHERE lead_id = ? AND action = 'stage'", id).n, 1);
  assert.throws(() => updateLead(id, { stage: 'paid' }), LeadError);
});

test('founder key: off when unset or short, timing-safe match when set', () => {
  const prev = process.env.FOUNDER_KEY;
  delete process.env.FOUNDER_KEY;
  assert.equal(founderKeyOk(''), false);
  process.env.FOUNDER_KEY = 'short';
  assert.equal(founderKeyOk('short'), false);
  process.env.FOUNDER_KEY = 'test-founder-key-0123';
  assert.equal(founderKeyOk('test-founder-key-0123'), true);
  assert.equal(founderKeyOk('test-founder-key-0124'), false);
  if (prev === undefined) delete process.env.FOUNDER_KEY; else process.env.FOUNDER_KEY = prev;
});

test('reviewed lead provisions one isolated clinic, then the owner must activate and configure it', async () => {
  const express = (await import('express')).default;
  const { once } = await import('node:events');
  const { randomBytes } = await import('node:crypto');
  const leadsRoutes = (await import('../src/routes/leads.js')).default;
  const staffRoutes = (await import('../src/routes/staff.js')).default;
  wipe();
  clear();
  run("INSERT INTO clinic (id, name) VALUES (1, 'Existing clinic')");
  const { ref } = registerLead(valid());
  const id = one('SELECT id FROM leads WHERE ref = ?', ref).id;
  const key = randomBytes(24).toString('hex');
  const previous = process.env.FOUNDER_KEY;
  process.env.FOUNDER_KEY = key;
  const app = express();
  app.use(express.json());
  app.use('/api', leadsRoutes);
  app.use('/api', staffRoutes);
  app.use((error, req, res, next) => res.status(error.status || 500).json({ code: error.code }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    const request = (url, { method = 'GET', body, headers = {} } = {}) => fetch(base + url, {
      method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body),
    });
    const endpoint = `/founder/leads/${id}/provision`;
    const input = { ownerName: 'Fictional Clinic Owner', pin: '5682' };
    assert.equal((await request(endpoint, { method: 'POST', body: input })).status, 401);
    const founder = { 'x-founder-key': key };
    assert.equal((await request(endpoint, { method: 'POST', body: input, headers: founder })).status, 409);
    assert.equal((await request(`/founder/leads/${id}`, { method: 'PATCH', body: { stage: 'agreed' }, headers: founder })).status, 200);
    const provision = () => request(endpoint, { method: 'POST', body: input, headers: founder });
    const first = await provision();
    assert.equal(first.status, 201);
    const { clinic } = await first.json();
    const second = await provision();
    assert.equal(second.status, 200);
    assert.deepEqual((await second.json()).clinic, clinic);
    assert.equal(one('SELECT real_data FROM clinic WHERE id = ?', clinic.id).real_data, 1);
    assert.equal(one('SELECT stage FROM leads WHERE id = ?', id).stage, 'onboarding');
    const owner = one("SELECT id FROM staff WHERE clinic_id = ? AND role = 'owner'", clinic.id);
    const loginBody = { staffId: owner.id, pin: input.pin };
    assert.equal((await request('/staff/login', { method: 'POST', body: loginBody })).status, 404);
    const login = await request('/staff/login', { method: 'POST', body: loginBody, headers: { cookie: `bd_clinic=${clinic.id}` } });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).me.must_change_pin, true);
    const session = { cookie: login.headers.getSetCookie()[0].split(';')[0] };
    assert.equal((await request('/setup', { headers: session })).status, 403);
    assert.equal((await request('/staff/pin', { method: 'POST', headers: session, body: { current: input.pin, pin: '6294' } })).status, 200);
    assert.equal((await request('/setup/clinic', { method: 'PUT', headers: session, body: { name: 'Configured Clinic', languages: ['en-IN'], defaultLang: 'en-IN' } })).status, 200);
    const createdDoctor = await request('/setup/doctors', { method: 'POST', headers: session, body: {
      name: 'Fictional Doctor', sessions: [{ weekday: 2, start: '09:00', end: '13:00' }],
    } });
    assert.equal(createdDoctor.status, 200);
    const { doctor } = await createdDoctor.json();
    assert.equal((await request('/setup/staff', { method: 'POST', headers: session, body: { name: 'Fictional Desk', role: 'desk', pin: '4758' } })).status, 200);
    const setup = await (await request('/setup', { headers: session })).json();
    assert.equal(setup.clinic.setupDone, true);
    assert.equal(setup.doctors[0].id, doctor.id);
    assert.ok(setup.staff.some((staff) => staff.role === 'desk'));
    assert.equal(one('SELECT name FROM clinic WHERE id = 1').name, 'Existing clinic');
  } finally {
    server.close();
    if (previous === undefined) delete process.env.FOUNDER_KEY;
    else process.env.FOUNDER_KEY = previous;
  }
});

test('registration rate limit: 5 per IP per hour', () => {
  resetLeadLimits();
  const t = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(allowLead('1.2.3.4', t + i), true);
  assert.equal(allowLead('1.2.3.4', t + 10), false);
  assert.equal(allowLead('5.6.7.8', t + 10), true);
  assert.equal(allowLead('1.2.3.4', t + 3600_001), true);
  resetLeadLimits();
});

test('public landing page has no price, plan, trial or payment wording', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/<style[\s\S]*?<\/style>/g, '');
  for (const w of [/free trial/i, /\btrial\b/i, /₹/, /\bprice/i, /\bpricing\b/i, /\bplans?\b/i, /\bcredits?\b/i, /\bsubscri/i, /\bcheckout\b/i, /\bpay(ment)?\b/i, /sign up free/i]) {
    assert.doesNotMatch(html, w, String(w));
  }
  assert.match(html, /Register your clinic/);
  assert.match(html, /Demo clinic: fictional data/);
});
