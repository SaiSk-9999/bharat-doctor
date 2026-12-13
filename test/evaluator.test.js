import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import workspace from '../src/routes/workspace.js';
import staff from '../src/routes/staff.js';
import { cleanupExpired } from '../src/experience.js';
import { one, run } from '../src/db.js';
import { seed } from '../src/seed.js';

const app=express();
app.use(express.json());
app.use('/api/workspace',workspace);
app.use('/api',staff);
app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message,code:err.code}));
seed();
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
after(()=>server.close());
const base='http://127.0.0.1:'+server.address().port+'/api';
const role=name=>'/workspace/evaluator/'+name;

function client() {
  const cookies=new Map();
  return async (path,body)=>{
    const r=await fetch(base+path,{
      headers:{cookie:[...cookies.values()].join('; '),'Content-Type':'application/json'},
      ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})
    });
    for(const value of r.headers.getSetCookie()) {
      const pair=value.split(';',1)[0];
      cookies.set(pair.split('=',1)[0],pair);
    }
    return {status:r.status,data:await r.json()};
  };
}
const ok=({status,data})=>{assert.ok(status<300,JSON.stringify(data));return data;};
const turn=(c,route,t,text,proposalId)=>c(route+'/threads/'+t.id+'/turns',{text,proposalId,revision:t.revision,requestId:randomUUID()});
const approve=(c,route,d,reviewed)=>c(route+'/threads/'+d.thread.id+'/proposals/'+d.proposal.id+'/decision',{
  decision:'confirm',revision:d.thread.revision,reviewed
});

test('all six evaluator roles execute scoped clinic workflows without granting staff access',async()=>{
  const c=client(), outsider=client();
  const patient=role('patient'), desk=role('desk'), doctor=role('doctor'), owner=role('owner');
  assert.equal((await c(patient)).status,401);
  assert.equal((await c(role('founder')+'/start',{})).status,404);
  ok(await c(doctor+'/start',{}));
  assert.equal((await c('/staff/me')).status,401);
  assert.equal((await c('/workspace/staff')).status,401);
  assert.equal((await c('/workspace/patient')).status,401);

  const patientThread=ok(await c(patient+'/threads',{}));
  assert.equal((await c(desk+'/threads/'+patientThread.id)).status,404);
  assert.equal((await outsider(patient+'/threads/'+patientThread.id)).status,401);
  ok(await outsider(patient+'/start',{}));
  assert.equal((await outsider(patient+'/threads/'+patientThread.id)).status,404);

  const availability=ok(await turn(c,patient,patientThread,'Can I see Doctor Keshav tomorrow morning?'));
  assert.ok(availability.messages.at(-1).content.options.length>=2);
  const picked=ok(await turn(c,patient,availability.thread,'The second one, please.'));
  assert.equal(picked.proposal.title,'Book appointment');
  assert.deepEqual(picked.proposal.rows.map(row=>row.value),availability.messages.at(-1).content.options[1].label.split(' · '));
  const evening=ok(await turn(c,patient,picked.thread,'Actually, make it evening.',picked.proposal.id));
  assert.equal(evening.proposal,null);
  assert.ok(evening.messages.at(-1).content.options.every(option=>option.label.includes('PM')));
  assert.ok(evening.messages.at(-1).content.options.every(option=>option.label.split(' · ')[1]===picked.proposal.rows[1].value));
  assert.equal((await approve(c,patient,picked)).status,409);
  const correction=ok(await turn(c,patient,evening.thread,'The first one'));
  const booked=ok(await turn(c,patient,correction.thread,'Yes, confirm that appointment.',correction.proposal.id));
  assert.ok(booked.receipt.recordId);
  assert.equal(booked.receipt.recordId,ok(await approve(c,patient,correction)).receipt.recordId);
  const appointment=one('SELECT * FROM appointments WHERE id=?',booked.receipt.recordId);
  assert.equal(appointment.date,picked.proposal.rows.find(row=>row.label==='Date').value);
  const clinicId=appointment.clinic_id;
  const patientHome=ok(await c(patient+'/home'));
  assert.ok(patientHome.visits.some(v=>v.id===appointment.id && /Keshav/.test(v.doctor)));
  const qrPath='/visits/'+appointment.id+'/qr';
  assert.match(ok(await c(patient+qrPath)).image,/^data:image\/png;base64,/);
  assert.equal((await c(desk+qrPath)).status,403);
  assert.equal((await outsider(patient+qrPath)).status,404);
  const nextAvailability=ok(await turn(c,patient,booked.thread,'Could I get in to see Keshav the day after tomorrow?'));
  assert.ok(nextAvailability.messages.at(-1).content.options.length>0);
  const prescriptions=ok(await turn(c,patient,nextAvailability.thread,'Can I see my prescription tomorrow?'));
  assert.equal(prescriptions.messages.at(-1).content.text,'There is no approved prescription on your record.');
  const replacements=ok(await turn(c,patient,prescriptions.thread,'Can we move my appointment to the day after tomorrow?'));
  const move=ok(await turn(c,patient,replacements.thread,'The first one please'));
  assert.equal(move.proposal.title,'Reschedule appointment');
  assert.equal(one('SELECT date FROM appointments WHERE id=?',appointment.id).date,appointment.date);
  const moved=ok(await approve(c,patient,move));
  assert.equal(moved.receipt.recordId,appointment.id);
  assert.notEqual(one('SELECT date FROM appointments WHERE id=?',appointment.id).date,appointment.date);

  const deskThread=ok(await c(desk+'/threads',{}));
  const arrival=ok(await turn(c,desk,deskThread,'Check in Ravi Demo'));
  assert.equal(arrival.proposal.title,'Check in patient');
  const checked=ok(await approve(c,desk,arrival));
  assert.ok(one('SELECT checked_in_at FROM appointments WHERE id=?',checked.receipt.recordId).checked_in_at);

  const walkInThread=ok(await c(desk+'/threads',{}));
  const start=ok(await turn(c,desk,walkInThread,'Register a patient'));
  assert.match(start.messages.at(-1).content.text,/full name/);
  const name=ok(await turn(c,desk,start.thread,'Fictional Reception Test'));
  assert.match(name.messages.at(-1).content.text,/mobile number/);
  const registration=ok(await turn(c,desk,name.thread,'90000 00123 for Dr. Keshav tomorrow'));
  assert.equal(registration.proposal.title,'Register patient and book visit');
  assert.equal(registration.proposal.rows.find(row=>row.label==='Mobile').value,'9000000123');
  assert.equal(one('SELECT 1 FROM patients WHERE clinic_id=? AND phone=?',clinicId,'9000000123'),undefined);
  const updated=ok(await turn(c,desk,registration.thread,'Actually, use mobile 90000 00124',registration.proposal.id));
  assert.equal((await approve(c,desk,registration)).status,409);
  const registered=ok(await approve(c,desk,updated));
  assert.equal(registered.receipt.recordId,ok(await approve(c,desk,updated)).receipt.recordId);
  assert.ok(one('SELECT 1 FROM patients WHERE clinic_id=? AND phone=?',clinicId,'9000000124'));

  const clinicianThread=ok(await c(doctor+'/threads',{}));
  const unclear=ok(await turn(c,doctor,clinicianThread,'Show me the vitals for Leela Demu'));
  assert.equal(unclear.messages.at(-1).content.rows,undefined);
  assert.match(unclear.messages.at(-1).content.text,/token or full patient name/);
  const ambiguousToken=ok(await turn(c,doctor,unclear.thread,'Show me the vitals for token two or three'));
  assert.equal(ambiguousToken.messages.at(-1).content.rows,undefined);
  const selection=ok(await turn(c,doctor,ambiguousToken.thread,'Show me the vitals for token two'));
  assert.ok(selection.messages.at(-1).content.rows[0].value.includes('120/80'));
  const draft=ok(await turn(c,doctor,selection.thread,'Create a prescription draft: Demo tablet 500 mg, 1-0-1 for 3 days, quantity 6'));
  assert.equal(draft.proposal.title,'Create private prescription draft');
  const saved=ok(await approve(c,doctor,draft));
  const rxId=saved.receipt.recordId;
  assert.equal(one('SELECT status FROM prescriptions WHERE id=?',rxId).status,'draft');
  const review=ok(await turn(c,doctor,saved.thread,'Review the prescription draft'));
  assert.equal(review.proposal.title,'Review fictional prescription');
  assert.equal((await approve(c,doctor,review)).status,422);
  assert.equal((await turn(c,doctor,review.thread,'Yes',review.proposal.id)).status,422);
  ok(await approve(c,doctor,review,true));
  assert.equal(one('SELECT status FROM prescriptions WHERE id=?',rxId).status,'approved');

  const ownerThread=ok(await c(owner+'/threads',{}));
  const metrics=ok(await turn(c,owner,ownerThread,'What did the clinic collect today?'));
  assert.match(JSON.stringify(metrics.messages.at(-1).content),/400/);
  assert.equal(one("SELECT SUM(p.amount_paise) AS n FROM payments p JOIN bills b ON b.id=p.bill_id WHERE b.clinic_id=? AND p.status='verified'",clinicId).n,40000);

  const kiosk=role('kiosk');
  const kioskThread=ok(await c(kiosk+'/threads',{}));
  const kioskPreview=ok(await turn(c,kiosk,kioskThread,'I am here to check in'));
  assert.equal(kioskPreview.proposal.title,'Check in at Sahayak');
  const kioskDone=ok(await approve(c,kiosk,kioskPreview));
  assert.equal(kioskDone.receipt.token,4);
  assert.ok(one('SELECT checked_in_at FROM appointments WHERE id=?',kioskDone.receipt.recordId).checked_in_at);

  const onboarding=role('onboarding');
  ok(await c(onboarding+'/start',{}));
  const setupThread=ok(await c(onboarding+'/threads',{}));
  const setup=ok(await turn(c,onboarding,setupThread,'Let us finish the clinic setup'));
  assert.equal(setup.proposal.title,'Save fictional clinic setup');
  const setupDone=ok(await approve(c,onboarding,setup));
  assert.notEqual(setupDone.receipt.recordId,clinicId);
  assert.equal(one('SELECT setup_done FROM clinic WHERE id=?',setupDone.receipt.recordId).setup_done,1);

  run('UPDATE experience_sessions SET expires_at=0 WHERE clinic_id=?',clinicId);
  cleanupExpired();
  assert.equal((await c(patient)).status,401);
  assert.equal(one('SELECT 1 FROM ai_threads WHERE clinic_id=?',clinicId),undefined);
  assert.ok(one('SELECT 1 FROM clinic WHERE id=1'));
});
