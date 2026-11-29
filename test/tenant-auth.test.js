// End-to-end authorization at actual HTTP boundaries, not only query helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
if (process.env.DB_FILE !== ':memory:') throw new Error('Refusing to touch a real database');
const { run } = await import('../src/db.js');
const { hashPin, createHandoff } = await import('../src/auth.js');
const { createClinic } = await import('../src/clinic.js');
const { savePatient } = await import('../src/patients.js');
const { book } = await import('../src/schedule.js');
const { startOtp, verifyOtp, consumeProof } = await import('../src/otp.js');
const staffRoutes = (await import('../src/routes/staff.js')).default;
const patientRoutes = (await import('../src/routes/patient.js')).default;

const app = express();
app.use(express.json());
app.use('/api', staffRoutes);
app.use('/api', (await import('../src/routes/intake.js')).default);
app.use('/api/patient', patientRoutes);
app.use((err, req, res, next) => res.status(err.status || 500).json({ code: err.code, error: err.message }));
const server = app.listen(0);
test.after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const phone = '9876543210';
const a = createClinic('Clinic A'), b = createClinic('Clinic B');
const ownerA = { id: 1, name: 'Owner A', role: 'owner', clinic_id: a.id };
const ownerB = { id: 2, name: 'Owner B', role: 'owner', clinic_id: b.id };
run("INSERT INTO doctors (id,name,clinic_id) VALUES (101,'Doctor A',?),(102,'Doctor B',?)", a.id,b.id);
run("INSERT INTO staff (id,name,role,doctor_id,pin_hash,clinic_id) VALUES (1,'Owner A','owner',101,?,?),(2,'Owner B','owner',102,?,?)",hashPin('1357'),a.id,hashPin('2468'),b.id);
const pa = savePatient({phone,name:'Patient A',age:30},ownerA);
const pb = savePatient({phone,name:'Patient B',age:40},ownerB);
run("UPDATE phones SET pin_hash = ? WHERE clinic_id = ? AND phone = ?",hashPin('5317'),a.id,phone);
run("UPDATE phones SET pin_hash = ? WHERE clinic_id = ? AND phone = ?",hashPin('6428'),b.id,phone);
const visitA = book({patientId:pa,doctorId:101,source:'desk',redFlag:'test'},ownerA);
const visitB = book({patientId:pb,doctorId:102,source:'desk',redFlag:'test'},ownerB);
function device(clinicId) {
  const cookies = { bd_clinic: String(clinicId) };
  return {
    route(id) { cookies.bd_clinic = String(id); },
    async call(path, body) {
      const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type':'application/json', cookie: Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ') }, body: body ? JSON.stringify(body) : undefined });
      for (const c of r.headers.getSetCookie()) { const kv=c.split(';')[0]; const i=kv.indexOf('='); cookies[kv.slice(0,i)]=kv.slice(i+1); }
      return { status:r.status, body:await r.json() };
    }
  };
}
const da = device(a.id), db = device(b.id);
test('same phone, independent clinic PINs and family membership; routing cookie cannot broaden session', async () => {
  assert.equal((await da.call('/api/patient/login',{phone,pin:'6428'})).status,401);
  assert.equal((await da.call('/api/patient/login',{phone,pin:'5317'})).status,200);
  assert.equal((await db.call('/api/patient/login',{phone,pin:'6428'})).status,200);
  assert.deepEqual((await da.call('/api/patient/me')).body.people.map(x=>x.id),[pa]);
  assert.deepEqual((await db.call('/api/patient/me')).body.people.map(x=>x.id),[pb]);
  da.route(b.id);
  assert.deepEqual((await da.call('/api/patient/me')).body.people.map(x=>x.id),[pa]);
  assert.equal((await da.call('/api/patient/select',{patientId:pb})).status,403);
  assert.equal((await da.call('/api/patient/pin',{pin:'7531'})).status,200);
  assert.deepEqual((await db.call('/api/patient/me')).body.people.map(x=>x.id),[pb]);
  assert.equal((await device(b.id).call('/api/patient/login',{phone,pin:'6428'})).status,200);
  da.route(a.id);
});
test('OTP challenge and proof are clinic-bound and real-data clinic rejects demo OTP', () => {
  const c = startOtp(phone,'reset','',a.id);
  assert.throws(()=>verifyOtp(c.challengeId,'3210',b.id),e=>e.code==='otp_invalid');
  const v = verifyOtp(c.challengeId,'3210',a.id);
  assert.throws(()=>consumeProof(v.proof,'reset',b.id),e=>e.code==='otp_proof');
  assert.equal(consumeProof(v.proof,'reset',a.id),phone);
  const pending = startOtp(phone,'signin','',b.id);
  run('UPDATE clinic SET real_data=1 WHERE id=?',b.id);
  assert.throws(()=>verifyOtp(pending.challengeId,'3210',b.id),e=>e.code==='otp_unavailable');
  assert.throws(()=>startOtp(phone,'signin','',b.id),e=>e.code==='otp_unavailable');
  run('UPDATE clinic SET real_data=0 WHERE id=?',b.id);
});
test('staff login, appointment detail and calendar cannot cross clinic; expired staff session fails',async()=>{
  const sa = device(a.id);
  assert.equal((await sa.call('/api/staff/login',{staffId:2,pin:'2468'})).status,404);
  assert.equal((await sa.call('/api/staff/login',{staffId:1,pin:'1357'})).status,200);
  assert.equal((await sa.call('/api/appointments/'+visitA.id)).status,200);
  assert.equal((await sa.call('/api/appointments/'+visitB.id)).status,404);
  assert.equal((await sa.call('/api/slots?doctor=102')).status,403);
  assert.equal((await sa.call('/api/demo/reset',{confirm:'RESET'})).status,403);
  sa.route(b.id);
  assert.equal((await sa.call('/api/appointments/'+visitA.id)).status,200);
  run('UPDATE staff_sessions SET created_at = 1 WHERE staff_id = 1');
  assert.equal((await sa.call('/api/staff/me')).status,401);
});
test('patient and desk booking cannot mix clinic records',async()=>{
  assert.throws(()=>book({patientId:pa,doctorId:102,source:'desk',redFlag:'test'},ownerA),e=>e.code==='not_found');
  assert.throws(()=>book({patientId:pb,doctorId:102,source:'desk',redFlag:'test'},ownerA),e=>e.code==='not_found');
  const options = await da.call('/api/patient/book/options?doctor=102');
  assert.deepEqual(options.body.doctors.map(x=>x.id),[101]);
  assert.equal((await da.call('/api/patient/book',{doctorId:102,date:visitB.date,time:visitB.time})).status,404);
});


test('kiosk credentials and handoff status stay within the owning clinic', async () => {
  const kioskA = device(a.id);
  const kioskB = device(b.id);
  assert.equal((await kioskA.call('/api/kiosk/unlock', { pin: '1357' })).status, 200);
  assert.equal((await kioskB.call('/api/kiosk/unlock', { pin: '2468' })).status, 200);
  const { token } = createHandoff(pa, visitA.id);
  assert.equal((await kioskA.call(`/api/handoff/${token}/status`)).body.status, 'waiting');
  assert.equal((await kioskB.call(`/api/handoff/${token}/status`)).body.status, 'invalid');
  kioskB.route(a.id);
  assert.equal((await kioskB.call(`/api/handoff/${token}/status`)).body.status, 'invalid');
  run('UPDATE staff SET must_change_pin = 1 WHERE id = ?', ownerA.id);
  assert.equal((await kioskA.call(`/api/handoff/${token}/status`)).status, 401);
  assert.equal((await device(a.id).call('/api/kiosk/unlock', { pin: '1357' })).status, 401);
});
