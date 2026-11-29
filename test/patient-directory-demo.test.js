import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
if (process.env.DB_FILE !== ':memory:') throw new Error('Uses an in-memory database only');
const { run, one } = await import('../src/db.js');
const { hashPin } = await import('../src/auth.js');
const { createClinic } = await import('../src/clinic.js');
const { savePatient } = await import('../src/patients.js');
const { config } = await import('../src/config.js');
const { todayISO, addDaysISO } = await import('../src/time.js');
const serverApp = express();
serverApp.use(express.json());
serverApp.use('/api',(await import('../src/routes/staff.js')).default);
serverApp.use('/api/patient',(await import('../src/routes/patient.js')).default);
serverApp.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code,error:err.message}));
const server=serverApp.listen(0);
test.after(()=>server.close());
const base='http://127.0.0.1:'+server.address().port;
const a=createClinic('Rao Family Clinic'), b=createClinic('Second clinic');
const actor={id:1,name:'Desk',role:'desk',clinic_id:a.id};
assert.equal(a.id,1);
run("INSERT INTO doctors (id,name,clinic_id) VALUES (1,'Doctor A',?),(2,'Doctor B',?)",a.id,b.id);
run("INSERT INTO staff (id,name,role,doctor_id,pin_hash,clinic_id) VALUES (1,'Desk','desk',NULL,?,?),(2,'Other desk','desk',NULL,?,?),(3,'Doctor','doctor',1,?,?)",hashPin('1357'),a.id,hashPin('2468'),b.id,hashPin('9753'),a.id);
for(let day=0;day<7;day++)run("INSERT INTO sessions (doctor_id,weekday,start,end) VALUES (1,?,'08:00','20:00')",day);
const old=savePatient({name:'Existing fictional profile',age:36},actor);
const other=savePatient({name:'Other private clinic profile',age:36},{...actor,clinic_id:b.id});
for(let i=0;i<25;i++)savePatient({name:'Sample profile '+i},actor);
function device(clinic=a.id){
  const jar={bd_clinic:String(clinic)};
  return { jar, route(id){jar.bd_clinic=String(id);},async call(path,body){
    const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',cookie:Object.entries(jar).map(([k,v])=>k+'='+v).join('; ')},body:body===undefined?undefined:JSON.stringify(body)});
    for(const c of r.headers.getSetCookie()){const [k,v]=c.split(';')[0].split('=');jar[k]=v;}
    return {status:r.status,body:await r.json()};
  }};
}
const desk=device(), doc=device(), second=device(b.id);
test('directory loads without search, paginates, and respects authenticated clinic and role',async()=>{
  assert.equal((await device().call('/api/patients/directory')).status,401);
  assert.equal((await desk.call('/api/staff/login',{staffId:1,pin:'1357'})).status,200);
  assert.equal((await doc.call('/api/staff/login',{staffId:3,pin:'9753'})).status,200);
  assert.equal((await doc.call('/api/patients/directory')).status,403);
  const list=await desk.call('/api/patients/directory');
  assert.equal(list.status,200);
  assert.equal(list.body.count,26);
  assert.equal(list.body.people.length,24);
  assert.ok(list.body.people.every(p=>!('phone' in p)));
  assert.equal((await desk.call('/api/patients/directory?page=2')).body.people.length,2);
  assert.equal((await desk.call('/api/patients/directory?q=Existing')).body.people[0].id,old);
  assert.equal((await desk.call('/api/patients/directory?q=private')).body.count,0);
  assert.equal((await desk.call('/api/patients/directory/'+other)).status,404);
  desk.route(b.id);
  assert.equal((await desk.call('/api/patients/directory')).body.count,26);
  desk.route(a.id);
  assert.equal((await second.call('/api/staff/login',{staffId:2,pin:'2468'})).status,200);
  assert.deepEqual((await second.call('/api/patients/directory')).body.people.map(p=>p.id),[other]);
});
test('one tap guest creates a separate fictional identity; actual booking appears in directory',async()=>{
  const guest=device(), stranger=device();
  assert.equal((await guest.call('/api/patient/demo/status')).body.enabled,true);
  assert.equal((await guest.call('/api/patient/demo',{patientId:old})).status,400);
  assert.equal((await guest.call('/api/patient/demo',{})).status,200);
  const first=(await guest.call('/api/patient/me')).body;
  assert.equal(first.demoGuest,true);
  assert.equal(first.phoneLast4,null);
  assert.notEqual(first.current.id,old);
  assert.equal((await guest.call('/api/patient/demo',{})).status,200);
  assert.equal((await guest.call('/api/patient/me')).body.current.id,first.current.id);
  assert.equal((await stranger.call('/api/patient/demo',{})).status,200);
  assert.notEqual((await stranger.call('/api/patient/me')).body.current.id,first.current.id);
  assert.equal((await stranger.call('/api/patient/select',{patientId:first.current.id})).status,403);
  assert.equal((await guest.call('/api/patient/select',{patientId:old})).status,403);
  assert.equal((await guest.call('/api/patient/people',{name:'Other profile',age:24})).status,403);
  assert.notEqual((await guest.call('/api/patient/pin',{pin:'5317'})).status,200);
  const options=await guest.call('/api/patient/book/options');
  assert.equal(options.status,200);
  const day=options.body.days.find(d=>d.date>todayISO()&&d.free.length);
  assert.ok(day);
  const booked=await guest.call('/api/patient/book',{doctorId:1,date:day.date,time:day.free[0].time,reason:'Fictional demo appointment'});
  assert.equal(booked.status,200,JSON.stringify(booked.body));
  const list=await desk.call('/api/patients/directory?q='+encodeURIComponent(first.current.name));
  assert.equal(list.body.count,1);
  assert.equal(list.body.people[0].visitCount,1);
  const detail=await desk.call('/api/patients/directory/'+first.current.id);
  assert.equal(detail.body.visits[0].id,booked.body.appointment.id);
  assert.equal(detail.body.person.phone,null);
  assert.equal((await stranger.call('/api/patient/appointments/'+booked.body.appointment.id+'/cancel',{})).status,404);
  const session=one('SELECT expires_at,created_at FROM patient_sessions WHERE patient_id=?',first.current.id);
  assert.equal(session.expires_at-session.created_at,8*3600000);
  run('UPDATE clinic SET real_data=1 WHERE id=?',a.id);
  try {
    assert.equal((await guest.call('/api/patient/me')).status,401);
    assert.equal((await device().call('/api/patient/demo/status')).body.enabled,false);
    assert.equal((await device().call('/api/patient/demo',{})).status,404);
  }finally{run('UPDATE clinic SET real_data=0 WHERE id=?',a.id);}
  assert.equal((await device(b.id).call('/api/patient/demo',{})).status,404);
  config.demoMode=false;
  try{assert.equal((await device().call('/api/patient/demo',{})).status,404);}
  finally{config.demoMode=true;}
});
test('a new desk registration appears immediately; a revisit connects to the same profile',async()=>{
  const result=await desk.call('/api/appointments',{name:'New fictional patient',age:29,doctorId:1,complaint:'Demo intake',date:addDaysISO(todayISO(),2)});
  assert.equal(result.status,200,JSON.stringify(result.body));
  const list=await desk.call('/api/patients/directory?q=New%20fictional');
  assert.equal(list.body.count,1);
  assert.equal(list.body.people[0].id,result.body.patientId);
  const revisit=await desk.call('/api/appointments',{patientId:result.body.patientId,name:'New fictional patient',doctorId:1,complaint:'Demo revisit',date:addDaysISO(todayISO(),3),allowDuplicate:true});
  assert.equal(revisit.status,200,JSON.stringify(revisit.body));
  assert.equal(revisit.body.patientId,result.body.patientId);
  assert.equal((await desk.call('/api/patients/directory/'+result.body.patientId)).body.visits.length,2);
});
