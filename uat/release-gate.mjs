// HTTP acceptance of the exact, no-key Compose app. Use only a fresh local fictional clinic.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';

const base = 'http://127.0.0.1:3000';
const log = (message) => console.log(message);

function client() {
  const cookies = new Map();
  return async (path, { method = 'GET', body, status = 200, type = 'application/json' } = {}) => {
    const response = await fetch(base + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': type, cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ') },
      body: body == null ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    assert.equal(response.status, status, path + ': ' + (response.status === status ? '' : (await response.text()).slice(0, 400)));
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : response;
  };
}
const guest = client(), patient = client(), desk = client(), doctor = client(), otherDoctor = client(), kiosk = client();
const post = (session, path, body, status) => session(path, { method: 'POST', body, status });
const signIn = (session, staffId, pin) => post(session, '/api/staff/login', { staffId, pin });
const audio = (session, path) => session(path, { method: 'POST', type: 'audio/wav', body: Buffer.from('RIFFsynthetic'), status: 503 });

assert.deepEqual(await guest('/healthz'), { ok: true });
const status = await guest('/api/status');
assert.equal(status.demo, true);
assert.deepEqual(status.keys, { sarvam: false, llm: false });
for (const surface of ['/', '/app', '/staff', '/kiosk']) {
  const page = await guest(surface);
  assert.match(page.headers.get('content-type'), /text\/html/);
}
await signIn(desk, 4, '4444');
await signIn(doctor, 1, '1111');
await signIn(otherDoctor, 2, '2222');
await post(kiosk, '/api/kiosk/unlock', { pin: '4444' });
const intake = await post(kiosk, '/api/intake', { lang: 'en-IN', voice: false });
assert.ok(intake.id);
assert.equal((await audio(kiosk, `/api/intake/${intake.id}/turn`)).code, 'key_not_set');
await post(kiosk, `/api/intake/${intake.id}/turn?voice=0`, { text: 'yes' });
log('PASS Compose health, public pages, role sign-ins and no-key typed kiosk fallback');

const poster = await desk('/api/clinic-qr');
assert.match(poster.svg, /<svg/);
await patient(new URL(poster.url).pathname, { status: 302 });
const phone = '900001' + String(randomInt(1000, 10000));
const pin = phone.slice(-4);
const challenge = await post(patient, '/api/patient/otp/start', { phone, purpose: 'signin' });
assert.equal(challenge.mode, 'demo');
const proof = await post(patient, '/api/patient/otp/verify', { challengeId: challenge.challengeId, code: pin });
assert.equal(proof.isNew, true);
await post(patient, '/api/patient/signup', { proof: proof.proof, name: 'Asha Release Fixture', age: 34, lang: 'en-IN' });
await post(patient, '/api/patient/pin', { pin: '3581' });
assert.equal((await audio(patient, '/api/patient/ask')).code, 'key_not_set');
const ask = await post(patient, '/api/patient/ask?voice=0', { text: 'I am not feeling well, cough for 3 days' });
assert.equal(ask.status, 'recorded');
const options = await patient('/api/patient/book/options?doctor=1');
const { today } = await patient('/api/patient/today');
const todaySlot = options.days.find((day) => day.date === today)?.free[0];
assert.ok(todaySlot, 'Run while today has a free demo slot (IST).');
const { appointment } = await post(patient, '/api/patient/book', { doctorId: 1, date: today, time: todaySlot.time, reason: 'Fictional cough for 3 days' });
assert.ok(appointment.token);
const { id } = appointment;
const qr = await patient(`/api/patient/appointments/${id}/qr`);
assert.match(qr.payload, /^BDV1\./);
assert.equal((await post(desk, '/api/checkin/find', { query: qr.payload })).checkedIn.id, id);
await post(desk, '/api/checkin/find', { query: qr.payload }, 409);
assert.equal((await audio(desk, '/api/voice/command')).code, 'key_not_set');
const staffRequest = await post(desk, '/api/voice/command', { text: 'How many patients are waiting?' });
assert.equal(staffRequest.status, 'answer');
await post(desk, `/api/appointments/${id}/vitals`, { bp_sys: 120, bp_dia: 80, weight: 64 });
await desk(`/api/consult/${id}`, { status: 403 });
await otherDoctor(`/api/consult/${id}`, { status: 403 });
log('PASS fictional signup, typed assistant, booking, one-time QR check-in, vitals and role isolation');

const consult = await post(doctor, `/api/consult/${id}/call`, {});
assert.equal(consult.vitalsToday.bp_sys, 120);
await post(doctor, `/api/consult/${id}/recording`, { patientConsent: false }, 400);
const rec = await post(doctor, `/api/consult/${id}/recording`, { patientConsent: true });
await post(doctor, `/api/consult/${id}/recording/${rec.id}/segment?seq=0`, { text: 'Patient says cough for three days.' });
await post(doctor, `/api/consult/${id}/recording/${rec.id}/stop`, {});
const generated = await post(doctor, `/api/consult/${id}/recording/${rec.id}/generate`, {});
assert.equal(generated.draft.via, 'rules');
const { rx } = await post(doctor, `/api/consult/${id}/rx/draft`, {});
await doctor(`/api/rx/${rx.id}`, {
  method: 'PUT', body: { items: [{ drug: 'Paracetamol', strength: '500 mg', form: 'tab', dose_pattern: '1-0-1', food: 'after', days: 3 }] },
});
await post(desk, `/api/rx/${rx.id}/approve`, {}, 403);
await post(otherDoctor, `/api/rx/${rx.id}/approve`, {}, 403);
const before = await patient('/api/patient/visits');
assert.ok(!before.visits.some((visit) => visit.rx?.id === rx.id));
assert.equal((await post(doctor, `/api/rx/${rx.id}/approve`, {})).rx.status, 'approved');
const after = await patient('/api/patient/visits');
assert.equal(after.visits.find((visit) => visit.id === id).rx.id, rx.id);
const voice = await patient(`/api/patient/rx/${rx.id}/voice`);
assert.equal(voice.status, 'unavailable');
assert.ok(voice.text.length > 25);
log('PASS consent gate, rules draft, role-restricted approval and readable prescription fallback');

const { bill } = await post(desk, `/api/appointments/${id}/bill`, {});
await desk(`/api/bills/${bill.id}/items`, { method: 'PUT', body: { items: [{ name: 'Consultation', unitPricePaise: 25000 }] } });
assert.equal((await post(desk, `/api/bills/${bill.id}/issue`, {})).bill.status, 'issued');
const { bill: recorded } = await post(desk, `/api/bills/${bill.id}/payments`, { amountPaise: 25000, method: 'upi', reference: 'fictional-receipt' });
assert.equal(recorded.paidPaise, 0);
const payment = recorded.payments[0];
const { bill: verified } = await post(doctor, `/api/payments/${payment.id}/verify`, {});
assert.equal(verified.paidPaise, 25000);
assert.equal(verified.outstandingPaise, 0);
assert.ok((await desk(`/api/bills/${bill.id}/receipt`)).receipt.receiptNo);
const revisit = await post(patient, '/api/patient/ask?voice=0', { text: 'Book another visit with Dr. Rao' });
const next = revisit.proposals?.find((slot) => slot.date > today)
  || options.days.flatMap((day) => day.free.map((slot) => ({ ...slot, date: day.date, doctorId: 1 }))).find((slot) => slot.date > today);
assert.ok(next);
const booked = await post(patient, '/api/patient/book', { doctorId: next.doctorId, date: next.date, time: next.time, via: 'voice' });
assert.ok(booked.appointment.id !== id);
assert.match(JSON.stringify(await desk(`/api/calendar?date=${next.date}`)), /Asha Release Fixture/);
log('PASS billing, independent UPI verification, receipt and revisit visible to desk');
log(JSON.stringify({ patient: 'Asha Release Fixture', visitId: id, rxId: rx.id, billId: bill.id, followUpVisitId: booked.appointment.id }));
