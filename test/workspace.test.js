import { test, after } from 'node:test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import express from 'express';
import workspace from '../src/routes/workspace.js';
import { spokenAnswer } from '../src/workspace-language.js';
import { registerLead } from '../src/leads.js';
import staff from '../src/routes/staff.js';
import patient from '../src/routes/patient.js';
import { seed } from '../src/seed.js';
import { one,run } from '../src/db.js';
import { todayISO } from '../src/time.js';

const app=express();
app.use(express.json());
app.use('/api/workspace',workspace);
app.use('/api',staff);
app.use('/api/patient',patient);
app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));
seed();
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
after(()=>server.close());
const base='http://127.0.0.1:'+server.address().port+'/api';

function browser(extraHeaders={}) {
  const jar=new Map();
  return async (path,method='GET',body)=>{
    const r=await fetch(base+path,{method,headers:{cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),'Content-Type':'application/json',...extraHeaders},body:body===undefined?undefined:JSON.stringify(body)});
    for(const item of r.headers.getSetCookie()) {
      const m=/^([^=]+)=([^;]*)/.exec(item);
      if(m) jar.set(m[1],m[2]);
    }
    return {status:r.status,data:await r.json()};
  };
}
const ok=r=>{assert.ok(r.status<300,JSON.stringify(r));return r.data;};
const clinic='/workspace/staff';
const care='/workspace/patient';
const turn=(call,path,thread,text,proposalId,requestId=randomUUID())=>call(path+'/threads/'+thread.id+'/turns','POST',{text,revision:thread.revision,requestId,proposalId});
const decide=(call,path,d,decision='confirm')=>call(path+'/threads/'+d.thread.id+'/proposals/'+d.proposal.id+'/decision','POST',{decision,revision:d.thread.revision});

test('patient books the chosen slot, preserves conversation context and blocks foreign access',async()=>{
  const p=browser(), other=browser();
  ok(await p('/patient/demo','POST',{}));
  ok(await other('/patient/demo','POST',{}));
  const thread=ok(await p(care+'/threads','POST'));
  const a=ok(await turn(p,care,thread,'Can I come tomorrow evening?'));
  assert.ok(a.messages.at(-1).content.options.length>=2);
  const expected=a.messages.at(-1).content.options[1].label;
  const preview=ok(await turn(p,care,a.thread,'Book the second slot'));
  assert.equal(preview.proposal.title,'Book appointment');
  assert.deepEqual(preview.proposal.rows.map(r=>r.value),expected.split(' · '));
  assert.equal((await other(care+'/threads/'+thread.id)).status,404);
  assert.equal((await decide(other,care,preview)).status,404);
  const [first,retry]=await Promise.all([decide(p,care,preview),decide(p,care,preview)]);
  const done=ok(first), dup=ok(retry);
  assert.equal(done.receipt.recordId,dup.receipt.recordId);
  assert.equal(one('SELECT COUNT(*) AS n FROM ai_action_executions WHERE proposal_id=?',preview.proposal.id).n,1);
  const meta=ok(await p('/patient/me'));
  const actual=one('SELECT token_no,patient_id FROM appointments WHERE id=?',done.receipt.recordId);
  assert.equal(actual.patient_id,meta.current.id);
  const status=ok(await turn(p,care,done.thread,'What is my token?'));
  assert.ok(status.messages.at(-1).content.rows.some(r=>r.label==='Token '+actual.token_no));
  const history=ok(await p(care+'/threads/'+thread.id));
  assert.equal(history.messages.length,status.messages.length);
});

test('off-script questions about coming on a weekday route to live appointment options',async()=>{
  const p=browser();
  ok(await p('/patient/demo','POST',{}));
  for (const phrase of ['Can I come Monday morning?','Could I see Doctor Rao tomorrow afternoon?','Is Doctor Rao free tomorrow morning?','Could I stop by in the evening?','సోమవారం ఉదయం రావచ్చా?','क्या मैं सोमवार सुबह आ सकता हूँ?','ಸೋಮವಾರ ಬೆಳಿಗ್ಗೆ ಬರಬಹುದಾ?']) {
    const thread=ok(await p(care+'/threads','POST'));
    const reply=ok(await turn(p,care,thread,phrase));
    const options=reply.messages.at(-1).content.options;
    assert.ok(options.length>=2,phrase);
    assert.equal(options[0].label.split(' · ').length,3);
  }
});

test('a contextual cancellation dismisses the booking preview without creating an appointment',async()=>{
  const p=browser();
  ok(await p('/patient/demo','POST',{}));
  const {current}=ok(await p('/patient/me'));
  const count=()=>one('SELECT COUNT(*) AS n FROM appointments WHERE patient_id=?',current.id).n;
  const before=count();
  const thread=ok(await p(care+'/threads','POST'));
  const choices=ok(await turn(p,care,thread,'Can I come Monday morning?'));
  const preview=ok(await turn(p,care,choices.thread,'Book the second slot'));
  const cancelled=ok(await turn(p,care,preview.thread,'Actually, cancel that.',preview.proposal.id));
  assert.equal(cancelled.proposal,null);
  assert.equal(cancelled.messages.at(-1).content.text,'Proposal cancelled. No changes were saved.');
  assert.equal(count(),before);
});

test('reception preview correction retires old approval and ledgers retain one exact result',async()=>{
  const desk=browser(), owner=browser();
  ok(await desk('/staff/login','POST',{staffId:4,pin:'4444'}));
  ok(await owner('/staff/login','POST',{staffId:1,pin:'1111'}));
  const thread=ok(await desk(clinic+'/threads','POST'));
  const before=Sdelay();
  const proposal=ok(await turn(desk,clinic,thread,'Dr. Srinivas Rao will be 30 minutes late'));
  assert.equal(proposal.proposal.title,'Set doctor delay');
  const edited=ok(await turn(desk,clinic,proposal.thread,'Actually, make it 15 minutes',proposal.proposal.id));
  assert.notEqual(edited.proposal.id,proposal.proposal.id);
  assert.equal(Sdelay(),before);
  assert.equal((await decide(desk,clinic,proposal)).status,409);
  assert.equal((await owner(clinic+'/threads/'+thread.id)).status,404);
  const final=ok(await turn(desk,clinic,edited.thread,'Confirm',edited.proposal.id));
  assert.equal(final.receipt.minutes,15);
  assert.equal(Sdelay(),15);
  const rejected=ok(await turn(desk,clinic,final.thread,'Approve the prescription'));
  assert.match(rejected.messages.at(-1).content.text,/clinician/i);
});
function Sdelay(){return one('SELECT delay_min FROM doctor_status WHERE doctor_id=1 AND date=?',todayISO())?.delay_min;}

test('knowledge publication is owner-approved and shared as exact patient-visible facts',async()=>{
  const owner=browser(), patientOne=browser();
  ok(await owner('/staff/login','POST',{staffId:1,pin:'1111'}));
  ok(await patientOne('/patient/demo','POST',{}));
  assert.equal((await patientOne(care+'/knowledge','PUT',{kind:'fees',locale:'en-IN',value:'fake'})).status,403);
  const t=ok(await patientOne(care+'/threads','POST'));
  const missing=ok(await turn(patientOne,care,t,'What is the consultation fee?'));
  assert.match(missing.messages.at(-1).content.text,/has not published/i);
  ok(await owner(clinic+'/knowledge','PUT',{kind:'fees',locale:'en-IN',value:'Fictional general consultation: ₹300.'}));
  const shown=ok(await turn(patientOne,care,missing.thread,'How much is the consultation fee?'));
  assert.equal(shown.messages.at(-1).content.rows[0].value,'Fictional general consultation: ₹300.');
  const archived=ok(await patientOne(care+'/threads/'+t.id,'PATCH',{title:'Rehearsal',archived:true}));
  assert.equal(archived.title,'Rehearsal');
  assert.equal((await turn(patientOne,care,archived,'Book an appointment')).status,409);
  ok(await patientOne(care+'/threads/'+t.id,'DELETE'));
  assert.equal((await patientOne(care+'/threads/'+t.id)).status,404);
});

test('workspace threads cannot be read across clinics or without a session',async()=>{
  const desk=browser(), other=browser();
  ok(await desk('/staff/login','POST',{staffId:4,pin:'4444'}));
  const thread=ok(await desk(clinic+'/threads','POST'));
  run("INSERT INTO clinic(id,name) VALUES (999,'Other fictional clinic')");
  const {hashPin}=await import('../src/auth.js');
  run("INSERT INTO staff(id,clinic_id,name,role,pin_hash,must_change_pin) VALUES(999,999,'Outside staff','desk',?,0)",hashPin('7315'));
  // The clinic routing cookie selects which tenant may authenticate the staff ID.
  const auth=await fetch(base+'/staff/login',{method:'POST',headers:{cookie:'bd_clinic=999','Content-Type':'application/json'},body:JSON.stringify({staffId:999,pin:'7315'})});
  assert.equal(auth.status,200);
  const cookies=auth.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  assert.equal((await fetch(base+clinic+'/threads/'+thread.id,{headers:{cookie:cookies}})).status,404);
  assert.equal((await other(clinic+'/threads/'+thread.id)).status,401);
});

test('spoken slot options keep the exact doctor and all times across locale changes', async () => {
  const spokenSlots=['09:00','09:10','09:20'].map(time=>({doctor:'Dr. Keshav',date:'2026-12-14',time}));
  for (const locale of ['en-IN','te-IN','hi-IN','kn-IN']) {
    const speech=await spokenAnswer({spokenSlots},locale,null);
    assert.equal(speech.split('Dr. Keshav').length-1,1);
    const format=new Intl.DateTimeFormat(locale,{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'});
    for (const {time} of spokenSlots) {
      assert.ok(speech.includes(format.format(new Date('2026-12-14T'+time+':00+05:30'))));
    }
  }
});

test('Founder voice reviews existing lead state and leaves provisioning to the protected form', async () => {
  const prior=process.env.FOUNDER_KEY;
  process.env.FOUNDER_KEY='fixture-only-founder-secret';
  try {
    const lead=registerLead({clinic_name:'Fictional Founder Voice Clinic',contact_name:'Fictional Owner',mobile:'9000000100',
      city:'Hyderabad',locality:'Fixture Colony',doctors:'1',daily_patients:'<30',contact_pref:'call',consent:true});
    const path='/workspace/founder';
    const publicClient=browser();
    const founder=browser({'x-founder-key':process.env.FOUNDER_KEY});
    assert.equal((await publicClient(path+'/threads','POST')).status,401);
    const thread=ok(await founder(path+'/threads','POST'));
    const reviewed=ok(await turn(founder,path,thread,'Review '+lead.ref));
    assert.equal(reviewed.messages.at(-1).content.heading,'Registration review');
    assert.equal(reviewed.messages.at(-1).content.rows[0].value,lead.ref);
    assert.doesNotMatch(JSON.stringify(reviewed),/9000000100|fixture-only-founder-secret/);
    const provision=ok(await turn(founder,path,reviewed.thread,'Provision that clinic'));
    assert.equal(provision.proposal,null);
    assert.equal(one('SELECT 1 FROM clinic WHERE lead_ref=?',lead.ref),undefined);
    assert.equal((await publicClient(path+'/threads/'+thread.id)).status,401);
  } finally {
    if (prior===undefined) delete process.env.FOUNDER_KEY; else process.env.FOUNDER_KEY=prior;
  }
});
