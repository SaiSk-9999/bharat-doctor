import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { spokenBookingChoice } from '../public/js/spoken-choice.js';
if (process.env.DB_FILE !== ':memory:') throw new Error('Use an isolated database');
process.env.SARVAM_API_KEY = 'fictional-provider-key';
process.env.FOUNDER_KEY = 'fictional-founder-test-key';
const { run, one } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const { createClinic } = await import('../src/clinic.js');
const { savePatient } = await import('../src/patients.js');
const { voiceCredits, clinicVoice, grantVoiceCredits, reserveVoiceCredit, refundVoiceCredit } = await import('../src/voice-credits.js');
const { speechToText } = await import('../src/sarvam.js');
const a = createClinic('Pilot A'), b = createClinic('Pilot B');
run("INSERT INTO staff(id,name,role,pin_hash,clinic_id) VALUES (1,'Owner A','owner',?,?),(2,'Desk A','desk',?,?),(3,'Owner B','owner',?,?)",hashPin('1357'),a.id,hashPin('4682'),a.id,hashPin('2468'),b.id);
const patient = savePatient({ phone:'9876543210', name:'Fictional Patient', age:30 }, { id:1, name:'Owner A', role:'owner', clinic_id:a.id });
run("UPDATE phones SET pin_hash=? WHERE clinic_id=? AND phone=?", hashPin('5317'), a.id,'9876543210');
const app = express();
app.use(express.json());
app.use('/api', (await import('../src/routes/staff.js')).default);
app.use('/api', (await import('../src/routes/intake.js')).default);
app.use('/api', (await import('../src/routes/leads.js')).default);
app.use('/api/patient', (await import('../src/routes/patient.js')).default);
app.use((err,req,res,next)=>res.status(err.status || 500).json({code:err.code,error:err.message}));
const server=app.listen(0);
test.after(()=>server.close());
const base='http://127.0.0.1:'+server.address().port;
const realFetch=globalThis.fetch;
function device(clinicId, founderKey) {
 const cookies={bd_clinic:String(clinicId)};
 return {
   route(id) { cookies.bd_clinic=String(id); },
   async call(path, body) {
    const r=await realFetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':Buffer.isBuffer(body)?'audio/wav':'application/json',cookie:Object.entries(cookies).map(([k,v])=>k+'='+v).join('; '),...(founderKey?{'x-founder-key':founderKey}:{})},body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    for(const c of r.headers.getSetCookie()){const kv=c.split(';')[0]; const i=kv.indexOf('=');cookies[kv.slice(0,i)]=kv.slice(i+1);}
    return {status:r.status,body:await r.json()};
   }
 };
}
test('credit exhaustion is tenant-specific and atomic; a failed provider call refunds the reserved credit', async()=>{
  assert.equal(voiceCredits(a.id).metered,false);
  grantVoiceCredits(a.id,2);
  assert.equal(reserveVoiceCredit(a.id),true);
  assert.equal(voiceCredits(a.id).remaining,1);
  refundVoiceCredit(a.id);
  globalThis.fetch=async()=>new Response(JSON.stringify({transcript:'Hello',language_code:'en-IN'}),{status:200});
  try {
    await speechToText(Buffer.from('fictional audio'),a.id);
    assert.equal(voiceCredits(a.id).remaining,1);
    globalThis.fetch=async()=>{throw Error('fictional failed provider')};
    await assert.rejects(()=>speechToText(Buffer.from('fictional audio'),a.id));
    assert.equal(voiceCredits(a.id).remaining,1);
    assert.equal(reserveVoiceCredit(a.id),true);
    assert.throws(()=>reserveVoiceCredit(a.id),e=>e.code==='voice_credits_exhausted');
    assert.equal(clinicVoice(a.id).status,'credits_exhausted');
    assert.equal(clinicVoice(b.id).status,'ready');
  } finally {globalThis.fetch=realFetch;}
});
test('exhausted clinic blocks new assistant requests only; owner requests and founder grant are role- and tenant-scoped',async()=>{
  const owner=device(a.id),desk=device(a.id),p=device(a.id),other=device(b.id),founder=device(a.id,'fictional-founder-test-key');
  assert.equal((await owner.call('/api/staff/login',{staffId:1,pin:'1357'})).status,200);
  assert.equal((await desk.call('/api/staff/login',{staffId:2,pin:'4682'})).status,200);
  assert.equal((await other.call('/api/staff/login',{staffId:3,pin:'2468'})).status,200);
  assert.equal((await p.call('/api/patient/login',{phone:'9876543210',pin:'5317'})).status,200);
  assert.equal((await owner.call('/api/voice/status')).body.remaining,0);
  assert.equal((await desk.call('/api/voice/status')).body.remaining,undefined);
  assert.equal((await p.call('/api/patient/voice/status')).body.status,'credits_exhausted');
  assert.equal((await p.call('/api/patient/voice/status')).body.remaining,undefined);
  assert.equal((await p.call('/api/patient/ask',{text:'When is my appointment?'})).status,402);
  assert.equal((await p.call('/api/patient/ask/reply',Buffer.from('audio'))).status,402);
  assert.equal((await owner.call('/api/voice/command',{text:'How many waiting?'})).status,402);
  assert.equal((await desk.call('/api/voice/stt', Buffer.from('audio'))).status,402);
  assert.equal((await p.call('/api/patient/today')).status,200);
  assert.equal((await p.call('/api/patient/book/options')).status,200);
  assert.equal((await desk.call('/api/patients/search?q=Fictional')).status,200);
  assert.equal((await owner.call('/api/billing/today')).status,200);
  assert.equal((await other.call('/api/voice/status')).body.status,'ready');
  assert.equal((await desk.call('/api/voice/topup-request',{})).status,403);
  owner.route(b.id); // routing cookie cannot redirect the authenticated owner's top-up
  assert.ok((await owner.call('/api/voice/topup-request',{})).body.requestedAt);
  assert.equal(voiceCredits(b.id).requestedAt,null);
  assert.equal((await owner.call('/api/founder/voice-credits/'+a.id+'/grant',{amount:5})).status,401);
  assert.equal((await founder.call('/api/founder/voice-credits/'+a.id+'/grant',{amount:5})).status,200);
  assert.equal(voiceCredits(a.id).remaining,5);
  assert.equal(voiceCredits(a.id).requestedAt,null);
  assert.equal((await p.call('/api/patient/voice/status')).body.status,'ready');
  assert.ok(one("SELECT 1 FROM audit WHERE action='voice.credits.grant' AND clinic_id=?",a.id));
});
test('spoken booking requires explicit selection then confirmation in supported languages',()=>{
  for(const token of ['first','మొదటిది','पहला','ಮೊದಲನೆಯದು','1']) assert.deepEqual(spokenBookingChoice(token,{count:3,selected:null}),{kind:'select',index:0});
  for(const token of ['yes','అవును','हाँ','ಹೌದು']) {
    assert.equal(spokenBookingChoice(token,{count:3,selected:null}).kind,'unclear');
    assert.equal(spokenBookingChoice(token,{count:3,selected:0}).kind,'confirm');
  }
  for(const token of ['not yes','yes but tomorrow','medicine number one']) assert.equal(spokenBookingChoice(token,{count:3,selected:0}).kind,'unclear');
  assert.deepEqual(spokenBookingChoice('second',{count:3,selected:0}),{kind:'select',index:1});
  assert.deepEqual(spokenBookingChoice('No, actually third',{count:3,selected:1}),{kind:'select',index:2});
  assert.equal(spokenBookingChoice('yes?',{count:3,selected:1}).kind,'unclear');
  assert.equal(spokenBookingChoice('third',{count:2,selected:null}).kind,'unclear');
  assert.equal(spokenBookingChoice('no',{count:2,selected:0}).kind,'cancel');
});
