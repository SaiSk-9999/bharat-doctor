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
