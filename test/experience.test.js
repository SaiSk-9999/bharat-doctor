import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { one,all,run } from '../src/db.js';
import { createClinic } from '../src/clinic.js';
import * as S from '../src/schedule.js';
import * as E from '../src/experience.js';
import { config } from '../src/config.js';
import experience from '../src/routes/experience.js';
import patient from '../src/routes/patient.js';
import staff from '../src/routes/staff.js';
if(process.env.DB_FILE!==':memory:')throw Error('Synthetic in-memory tests only');
const normal=createClinic('Existing fictional clinic');
const app=express();app.use(express.json());app.use('/api',experience);app.use('/api',staff);app.use('/api/patient',patient);
app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message,code:err.code}));
const server=app.listen(0);
test.after(()=>server.close());
const base='http://127.0.0.1:'+server.address().port;
function device(){
 const jar={};
 return {jar,async call(path,body,expected=200){
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',cookie:Object.entries(jar).map(([k,v])=>k+'='+v).join('; ')},body:body===undefined?undefined:JSON.stringify(body)});
  for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');jar[k]=v;}
  const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
 },get(p=''){return this.call('/api/experience'+p)},post(p,b={},status=200){return this.call('/api/experience'+p,b,status)},turn(text){return this.post('/turn',{text})},action(kind,body={},status=200){return this.post('/action',{kind,...body},status)}};
}
const a=device(),b=device(),phone=device();
test('isolated real OPD journey, preview, one-time QR, clinician approval, verified cash and revisit',async()=>{
 await device().call('/api/experience',undefined,401);
 const first=await a.post('/start');assert.equal(first.stage,'patient');assert.equal(first.appointment,null);
 const second=await b.post('/start');assert.equal(second.appointment,null);
 await a.action('next',{},409);
 let out=await a.turn('Book a routine check-up for fictional patient Asha Demo.');
 assert.equal(out.state.appointment,null);assert.equal(out.state.proposed.kind,'booking');
 out=await a.action('confirm');const visit=out.state.appointment;
 assert.ok(visit.token>0);assert.ok(visit.time>='09:00'&&visit.time<='19:00');assert.equal(out.state.queue.length,3);
 assert.equal((await b.get()).queue.length,0);
 const e=one('SELECT * FROM experience_sessions WHERE appointment_id=?',visit.id);
 assert.ok(e.clinic_id!==normal.id);assert.notEqual(e.token_hash,decodeURIComponent(a.jar.bd_experience));
 assert.equal((await a.post('/start')).appointment.id,visit.id);
 const qr=await a.post('/qr');assert.ok(qr.qr.startsWith('data:image/png;base64,'));
 const token=qr.url.split('/h/')[1];assert.ok(token);
 const handoff=await phone.call('/api/patient/handoff',{token});assert.equal(handoff.needsPin,false);
 await device().call('/api/patient/handoff',{token},410);
 assert.equal((await phone.call('/api/patient/me')).current.id,e.patient_id);
 await phone.call('/api/experience',undefined,401);
 await a.post('/patient');
 assert.equal((await a.call('/api/patient/today')).appointments[0].id,visit.id);
 await a.action('next');await a.turn('Find Asha’s appointment');
 await a.turn('Token has arrived. Save demo vitals.');
 assert.equal((await a.get()).appointment.checkedIn,false);
 await a.action('confirm');assert.equal((await a.get()).vitals.bp_sys,120);
 out=await a.turn('Doctor will be 30 minutes late. Rearrange the affected appointments.');
 assert.equal(out.state.proposed.plan.moves.length,3);
 assert.equal(S.getAppointment(visit.id,e.clinic_id).time,visit.time);
 out=await a.action('confirm');assert.equal(out.state.delay.moved.length,3);
 const moved=out.state.appointment.time;
 assert.notEqual(moved,visit.time);assert.equal(new Set(out.state.queue.map(x=>x.time)).size,3);
 assert.ok(out.state.delay.moved.every(m=>m.to.time>m.from.time));
 assert.equal((await phone.call('/api/patient/today')).appointments[0].time,moved);
 await a.turn('Doctor will be 30 minutes late. Rearrange the affected appointments.');
 assert.equal((await a.get()).appointment.time,moved);
 await a.action('next');assert.equal((await a.get()).stage,'doctor');
 out=await a.turn('Add Paracetamol 500 mg, 1-0-1, 3 days after food. Rest. Review in 7 days.');
 assert.equal(out.state.rx.status,'draft');assert.equal(out.state.rx.items[0].strength,'500 mg');
 await a.turn('Approve prescription');assert.equal((await a.get()).rx.status,'draft');
 const rx=out.state.rx;
 await a.action('review-rx',{items:rx.items,reviewed:false},409);
 await a.action('review-rx',{items:[{...rx.items[0],strength:''}],reviewed:true},409);
 out=await a.action('review-rx',{items:rx.items,reviewed:true,advice:rx.advice,followUp:rx.follow_up_date,note:'Fictional clinician-reviewed consultation'});
 assert.equal(out.state.rx.status,'approved');assert.equal(out.state.appointment.status,'done');assert.ok(out.state.note);
 const visits=await phone.call('/api/patient/visits');
 assert.ok(JSON.stringify(visits).includes('Paracetamol'));
 await a.action('next');await a.action('issue');await a.action('record-payment');
 assert.equal((await a.get()).metrics.collectedPaise,0);
 out=await a.action('verify-payment',{verified:true});assert.equal(out.state.metrics.collectedPaise,20000);
 assert.equal(out.state.metrics.averagePaise,20000);assert.equal(out.state.metrics.payingVisits,1);
 assert.match((await a.turn('What is the average verified collection per paying visit?')).reply,/₹200/);
 await a.action('next');await a.turn('Read my prescription');
 await a.turn('Book my next appointment.');out=await a.action('confirm');
 assert.equal(one('SELECT patient_id FROM appointments WHERE id=?',out.state.revisit.id).patient_id,e.patient_id);
 assert.ok(out.state.revisit.time>='09:00'&&out.state.revisit.time<'20:00');
 assert.ok(out.state.revisit.date>=rx.follow_up_date);
 await a.action('next');assert.ok(Object.values((await a.get()).achievement).every(Boolean));
 assert.equal((await b.get()).metrics.collectedPaise,0);
 // Guided session grants no blanket staff workspace access.
 await a.call('/api/staff/me',undefined,401);
 // A spoofed clinic cookie cannot access the private tenant or expose staff PIN login.
 b.jar.bd_clinic=String(e.clinic_id);
 assert.equal((await b.get()).appointment,null);
 // Expiry revokes both the guide and patient app, cleanup touches only marked fictional data.
 await a.post('/restart');
 await phone.call('/api/patient/me',undefined,401);
 E.cleanupExpired(Date.now()+2*3600_000);
 assert.equal(one('SELECT 1 FROM clinic WHERE id=?',normal.id)['1'],1);
 assert.equal(one('SELECT 1 FROM clinic WHERE id=?',e.clinic_id),undefined);
 assert.equal((await b.get()).stage,'patient');
});
test('production demo-mode gate and no cross-role approval',async()=>{
 config.demoMode=false;
 try{await device().post('/start',{},404);await b.call('/api/experience',undefined,401);}
 finally{config.demoMode=true;}
 await b.action('review-rx',{reviewed:true,items:[]},409);
});
test('desk registration, invalid arrival, stale delay preview and provider fallback',async()=>{
 await b.turn('Book a routine check-up');let out=await b.action('confirm');const a=out.state.appointment;
 await b.action('next');await b.turn('Token 99999 has arrived');
 assert.equal((await b.get()).proposed,null);
 await b.turn('Doctor will be 15 minutes late');assert.equal((await b.get()).proposed,null);
 await b.turn('Register another fictional patient');assert.equal((await b.get()).queue.length,3);
 out=await b.action('confirm');assert.equal(out.state.queue.length,4);
 assert.ok(out.state.queue.some(x=>x.patient==='Nikhil Demo'));
 await b.turn('Token has arrived. Save demo vitals.');await b.action('confirm');
 const before=await b.turn('Doctor will be 30 minutes late');
 const e=one('SELECT * FROM experience_sessions WHERE appointment_id=?',a.id);
 const second=before.state.queue.find(x=>x.patient==='Ravi Demo');
 S.setStatus(second.id,'with_doctor',one('SELECT * FROM staff WHERE id=?',e.clinician_id));
 await b.action('confirm',{},409);
 assert.equal((await b.get()).appointment.time,a.time);
 const newPlan=await b.turn('Doctor will be 30 minutes late');
 assert.equal(newPlan.state.proposed.plan.moves.length,2);
 await b.action('confirm');
 assert.equal((await b.get()).delay.moved.length,2);
 const response=await fetch(base+'/api/experience/turn',{method:'POST',headers:{'Content-Type':'audio/wav',cookie:Object.entries(b.jar).map(([k,v])=>k+'='+v).join('; ')},body:Buffer.from('fake')});
 assert.equal(response.status,503);
});
