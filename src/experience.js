// A limited, disposable, fictional tenant for each evaluator. No public staff account,
// no arbitrary record IDs or client-provided tenant/role, no real payment or signup.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { one, all, run, tx, nowISO, json, DATA_DIR, audit } from './db.js';
import { config, keys } from './config.js';
import * as A from './auth.js';
import * as S from './schedule.js';
import * as C from './clinic.js';
import * as P from './patients.js';
import * as RX from './rx.js';
import * as B from './booking.js';
import * as Bill from './billing.js';
import { todayISO, addDaysISO, nowMinutes, fromMinutes, toMinutes, weekdayOf } from './time.js';
import { decision,pendingDecision } from './experience-language.js';
import { clinicVoice } from './voice-credits.js';

const TTL = 2 * 3600_000, MAX_ACTIVE = 64, MAX_STORED = 256, MAX_TURNS = 100;
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const rand = () => crypto.randomBytes(32).toString('base64url');
export const COOKIE = 'bd_experience';
const fail = (message, status=409) => { throw new S.AppError('experience',message,status); };
const actor = (e, role) => {
  const id = role === 'doctor' ? e.clinician_id : role === 'owner' ? e.owner_id : e.desk_id;
  return one('SELECT id,name,role,doctor_id,clinic_id FROM staff WHERE id=? AND clinic_id=?', id,e.clinic_id);
};
const row = key => one('SELECT e.* FROM experience_sessions e JOIN clinic c ON c.id=e.clinic_id WHERE e.token_hash=? AND e.expires_at>? AND c.real_data=0',key,Date.now());
export function session(req, cookieName = COOKIE) {
  if (!config.demoMode) return null;
  const token=A.readCookie(req,cookieName);
  return token ? row(hash(token)) : null;
}
const set = (e, property, val) => {
  if (!['patient_id','appointment_id','revisit_id','stage','pending','delay_result'].includes(property)) throw Error('Unknown experience property');
  run('UPDATE experience_sessions SET '+property+'=? WHERE token_hash=?',val,e.token_hash);
};
const pending = (e, value) => set(e,'pending',value?JSON.stringify(value):null);
const appt = e => e.appointment_id && S.getAppointment(e.appointment_id,e.clinic_id);
const nextSlot = e => {
  // Prefer the clinician's approved follow-up date, or the next available visit.
  const follow=RX.currentRx(e.appointment_id).approved?.follow_up_date;
  const start=[addDaysISO(todayISO(),1),addDaysISO(e.scenario_date,1),follow||''].sort().at(-1);
  for(let n=0;n<14;n++){
    const date=addDaysISO(start,n);
    const hit=B.onlineFreeSlots(e.doctor_id,date)[0];
    if(hit && date>e.scenario_date)return {date,time:hit.time};
  }
  fail('No available slots. Try the manual calendar.');
};
function createSyntheticPatient(e, name, mobile=false) {
  if(!mobile) return P.savePatient({name,age:34,lang:'en-IN'},actor(e,'desk'));
  const phone='experience-guest:'+crypto.randomUUID();
  run('INSERT INTO phones (phone,pin_hash,clinic_id,first_login_at) VALUES (?,?,?,?)',phone,A.hashPin(rand()),e.clinic_id,nowISO());
  return Number(run('INSERT INTO patients (name,age,gender,phone,lang,created_at,clinic_id) VALUES (?,?,?,?,?,?,?)',name,34,'female',phone,'en-IN',nowISO(),e.clinic_id).lastInsertRowid);
}
// Delete only previously marked, expired fictional tenants; never a clinic by name/guess.
// Allow a grace period for in-flight provider jobs; uploads are disabled for experience guests.
export function cleanupExpired(now=Date.now()) {
  const expired=all('SELECT e.clinic_id FROM experience_sessions e JOIN clinic c ON c.id=e.clinic_id WHERE e.expires_at<? AND c.real_data=0',now-3600_000);
  for(const {clinic_id:id} of expired) {
    const files=all('SELECT r.voice_file FROM prescriptions r JOIN patients p ON p.id=r.patient_id WHERE p.clinic_id=? AND r.voice_file IS NOT NULL',id).map(x=>x.voice_file);
    tx(()=>{
    const pats='SELECT id FROM patients WHERE clinic_id=?';
    const visits='SELECT id FROM appointments WHERE clinic_id=?';
    const docs='SELECT id FROM doctors WHERE clinic_id=?';
    const rx='SELECT id FROM prescriptions WHERE patient_id IN ('+pats+')';
    const bills='SELECT id FROM bills WHERE clinic_id=?';
    for(const table of ['payments','bill_items'])run('DELETE FROM '+table+' WHERE bill_id IN ('+bills+')',id);
    run('DELETE FROM bills WHERE clinic_id=?',id);
    for(const table of ['voice_plays','refills','dose_logs'])run('DELETE FROM '+table+' WHERE rx_id IN ('+rx+')',id);
    for(const table of ['handoffs','consult_sessions','prescriptions','vitals','notes','uploads','notices','call_list','patient_updates'])run('DELETE FROM '+table+' WHERE patient_id IN ('+pats+')',id);
    for(const table of ['intakes','visit_codes'])run('DELETE FROM '+table+' WHERE appointment_id IN ('+visits+')',id);
    run('DELETE FROM appointments WHERE clinic_id=?',id);
    for(const table of ['blocks','doctor_status','sessions'])run('DELETE FROM '+table+' WHERE doctor_id IN ('+docs+')',id);
    for(const table of ['staff_sessions','kiosk_devices'])run('DELETE FROM '+table+' WHERE '+(table==='staff_sessions'?'staff_id':'created_by')+' IN (SELECT id FROM staff WHERE clinic_id=?)',id);
    for(const table of ['staff_alerts','patient_sessions','otp_challenges','events','audit','patients','phones','staff','doctors','experience_sessions'])run('DELETE FROM '+table+' WHERE clinic_id=?',id);
    if(one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_threads'")) {
      run('DELETE FROM ai_threads WHERE clinic_id=?',id);
      run('DELETE FROM ai_knowledge_entries WHERE clinic_id=?',id);
    }
    run('DELETE FROM audit WHERE clinic_id IS NULL AND action=? AND entity=? AND entity_id=?','clinic.provision','clinic',id);
    run('DELETE FROM clinic WHERE id=?',id);
    });
    // Only the exact generated audio files inside the app's audio directory.
    for(const f of files)if(path.dirname(path.resolve(f))===path.resolve(DATA_DIR,'audio')&&/^rx-.*\.wav$/.test(path.basename(f)))fs.rmSync(f,{force:true});
  }
}
export function begin(req,res) {
  return state(beginSession(req,res));
}

export function beginSession(req,res,{cookieName=COOKIE,prepare,live=process.env.EXPERIENCE_LIVE_VOICE==='1'}={}) {
  if(!config.demoMode)fail('The fictional experience is not enabled.',404);
  const old=session(req,cookieName);
  if(old)return old;
  const ip=hash(req.ip||'unknown');
  cleanupExpired();
  if(one('SELECT count(*) n FROM experience_sessions').n>=MAX_STORED||one('SELECT count(*) n FROM experience_sessions WHERE expires_at>?',Date.now()).n>=MAX_ACTIVE)fail('The guided demo is busy. Please try again later.',429);
  if(one('SELECT count(*) n FROM experience_sessions WHERE ip_hash=? AND created_at>?',ip,Date.now()-3600_000).n>=5)fail('Please resume your current experience or wait before creating another demo.',429);
  const token=rand(), key=hash(token);
  const e=tx(()=>{
    const clinic=C.createClinic('Experience '+crypto.randomUUID().slice(0,8),{name:'Fictional experience',role:'system'});
    const id=clinic.id;
    run("UPDATE clinic SET name='Bharat Doctor Experience Clinic',setup_done=1,default_lang='en-IN',voice_credits=?,walkin_pct=0 WHERE id=?",live?30:0,id);
    const {date:scenarioDate,time:slotTime}=freshScenario();
    const d=C.saveDoctor({name:'Dr. Meera (demo)',speciality:'General physician',slot_minutes:10,sessions:Array.from({length:7},(_,weekday)=>({weekday,start:'09:00',end:'20:00'}))},{name:'Experience setup',role:'system',clinic_id:id},id);
    const staff=(name,role,doctorId=null)=>Number(run('INSERT INTO staff (name,role,doctor_id,pin_hash,clinic_id) VALUES (?,?,?,?,?)',name,role,doctorId,A.hashPin(rand()),id).lastInsertRowid);
    const desk=staff('Swathi (demo)','desk'), clinician=staff('Dr. Meera (demo)','doctor',d.id), owner=staff('Clinic owner (demo)','owner');
    run('INSERT INTO experience_sessions (token_hash,clinic_id,doctor_id,desk_id,clinician_id,owner_id,scenario_date,slot_time,expires_at,created_at,ip_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)',key,id,d.id,desk,clinician,owner,scenarioDate,slotTime,Date.now()+TTL,Date.now(),ip);
    prepare?.(row(key));
    return row(key);
  });
  A.setCookie(res,cookieName,token,TTL);
  return e;
}
export function restart(req,res) {
  const e=session(req);
  if(e)run('UPDATE experience_sessions SET expires_at=? WHERE token_hash=?',Date.now(),e.token_hash);
  A.clearCookie(res,COOKIE);
  return {ok:true};
}
export function requireSession(req,res,next) {
  const e=session(req);
  if(!e)return res.status(401).json({error:'Start or resume a fictional experience.',code:'experience_expired'});
  req.experience=e;next();
}
const waitingStatuses=['registered','vitals','waiting'];
function freshScenario(){
  const now=nowMinutes();
  // A realistic rehearsal uses clinic hours, reserving time for the 30-minute delay
  // and the optional extra registration. Outside the booking window, use tomorrow.
  const candidate=Math.max(540,Math.ceil((now+10)/10)*10);
  return candidate<=1140?{date:todayISO(),time:fromMinutes(candidate)}:{date:addDaysISO(todayISO(),1),time:'09:00'};
}
export function metrics(e) {
  const a=all('SELECT status,patient_id,checked_in_at FROM appointments WHERE clinic_id=? AND date=?',e.clinic_id,e.scenario_date);
  const cashDate=todayISO(), totals=Bill.dailyTotals(cashDate,e.clinic_id), unpaid=Bill.unpaidBills(e.clinic_id);
  const n=one("SELECT COUNT(DISTINCT b.appointment_id) AS n FROM payments p JOIN bills b ON b.id=p.bill_id WHERE b.clinic_id=? AND b.status='issued' AND p.status='verified' AND date(p.verified_at,'+05:30')=date(?)",e.clinic_id,cashDate).n;
  return {date:e.scenario_date,collectionDate:cashDate,booked:a.filter(x=>x.status!=='cancelled').length,completed:a.filter(x=>x.status==='done').length,open:a.filter(x=>waitingStatuses.includes(x.status)).length,waiting:a.filter(x=>waitingStatuses.includes(x.status)&&x.checked_in_at).length,arrived:a.filter(x=>waitingStatuses.includes(x.status)&&x.checked_in_at).length,doctorStatus:S.doctorStatus(e.doctor_id,e.scenario_date).status,returningVisits:one("SELECT count(*) n FROM appointments a WHERE a.clinic_id=? AND a.date=? AND EXISTS (SELECT 1 FROM appointments b WHERE b.clinic_id=a.clinic_id AND b.patient_id=a.patient_id AND b.status='done' AND b.id<a.id)",e.clinic_id,e.scenario_date).n,...totals,date:e.scenario_date,payingVisits:n,averagePaise:n?Math.round(totals.collectedPaise/n):null,unpaid};
}
function safeAppointment(a) {
  if(!a)return null;
  return {id:a.id,patient:a.patient,doctor:a.doctor,time:a.time,date:a.date,label:a.label,token:a.token_no,status:a.status,checkedIn:!!a.checked_in_at,needsConfirmation:!!a.needs_confirmation,movedFrom:a.moved_from,wait:a.date===todayISO()?S.waitFor(a.id):null};
}
export function state(e) {
  e=row(e.token_hash);if(!e)fail('Your experience has expired. Start another fictional visit.',401);
  const a=appt(e), rx=a?RX.currentRx(a.id):{}, bill=a?Bill.billForAppointment(a.id,e.clinic_id):null;
  const note=a?one('SELECT text FROM notes WHERE appointment_id=? AND patient_id=? ORDER BY id DESC LIMIT 1',a.id,e.patient_id):null;
  const vitals=a?one('SELECT bp_sys,bp_dia,weight FROM vitals WHERE appointment_id=? AND patient_id=? ORDER BY id DESC LIMIT 1',a.id,e.patient_id):null;
  const intake=a?one('SELECT complaint,duration FROM intakes WHERE appointment_id=?',a.id):null;
  const delay=json(e.delay_result,null);
  const calendarDate=addDaysISO(todayISO(),1), calendar=S.daySlots(e.doctor_id,calendarDate);
  const schedule={date:calendarDate,available:calendar.slots.filter(x=>x.state==='free').length,blocks:calendar.blocks.map(b=>({start:b.start,end:b.end})),booked:calendar.slots.filter(x=>x.state==='booked').length};
  // Also recognize a return visit booked via the real patient app.
  let revisit=e.revisit_id?S.getAppointment(e.revisit_id,e.clinic_id):null;
  if(e.stage==='aftercare'&&rx.approved&&(!revisit||revisit.status==='cancelled')){
    const found=one("SELECT id FROM appointments WHERE clinic_id=? AND patient_id=? AND id!=? AND date>? AND status NOT IN ('cancelled','no_show','done') ORDER BY date,time LIMIT 1",e.clinic_id,e.patient_id,a.id,a.date);
    revisit=found?S.getAppointment(found.id,e.clinic_id):null;
    if((revisit?.id||null)!==e.revisit_id)set(e,'revisit_id',revisit?.id||null);
  }
  const achievement={registered:!!a,booked:!!a&&a.status!=='cancelled',coordinated:!!a?.checked_in_at,delay:!!delay?.moved?.length,documented:!!note,approved:!!rx.approved,paid:!!bill?.paidPaise,owner:e.stage==='aftercare'||e.stage==='complete',aftercare:!!rx.approved&&!!revisit&&revisit.status!=='cancelled'};
  return {lang:one('SELECT default_lang FROM clinic WHERE id=?',e.clinic_id)?.default_lang||'en-IN',stage:e.stage,scenarioDate:e.scenario_date,slotTime:e.slot_time,expiresAt:e.expires_at,appointment:safeAppointment(a),intake,vitals,note:note?.text,delay,proposed:json(e.pending,null),rx:rx.approved||rx.draft?{...(rx.approved||rx.draft),voice_file:undefined}:null,bill,revisit:safeAppointment(revisit),metrics:metrics(e),schedule,achievement,voice:process.env.EXPERIENCE_LIVE_VOICE==='1'?clinicVoice(e.clinic_id):{stt:false,tts:false,llm:false,status:'not_configured'},queue:all("SELECT id FROM appointments WHERE clinic_id=? AND date=? AND status!='cancelled' ORDER BY time",e.clinic_id,e.scenario_date).map(x=>safeAppointment(S.getAppointment(x.id,e.clinic_id)))};
}
const requireStage=(e,...allowed)=>{if(!allowed.includes(e.stage))fail('Complete the current step before switching roles.');};
function proposeBooking(e, revisit=false) {
  let slot=revisit?nextSlot(e):{date:e.scenario_date,time:e.slot_time};
  if(!revisit&&(slot.date<todayISO()||(slot.date===todayISO()&&toMinutes(slot.time)<nowMinutes()+5))){
    slot=freshScenario();
    run('UPDATE experience_sessions SET scenario_date=?,slot_time=? WHERE token_hash=? AND appointment_id IS NULL',slot.date,slot.time,e.token_hash);
  }
  if(!S.daySlots(e.doctor_id,slot.date).slots.some(x=>x.time===slot.time&&x.state==='free'))fail('The original slot is no longer available. Restart the experience to practice with a fresh schedule.');
  pending(e,{kind:revisit?'revisit':'booking',...slot});
  return (revisit?'I have your existing patient record. ':'I already have Asha’s demo details. ')+'Dr. Meera is available at '+slot.time+' on '+slot.date+' (IST). Shall I book it? Say yes or no.';
}
function confirm(e,spokenReview=false) {
  const p=json(e.pending,null);if(!p)fail('There is no action awaiting confirmation.');
  return tx(()=>{
    const fresh=row(e.token_hash);if(JSON.stringify(json(fresh.pending,null))!==JSON.stringify(p))fail('The preview changed. Please review again.');
    if(p.kind==='rx-review'){
      requireStage(fresh,'doctor');
      if(!spokenReview)fail('Review the displayed prescription and explicitly approve, or use the spoken review confirmation.');
      const draft=RX.currentRx(fresh.appointment_id).draft;
      if(!draft||hash(JSON.stringify(draft))!==p.signature)fail('The draft changed. Ask to review it again.');
      const reply=action(fresh,'review-rx',{reviewed:true,items:draft.items,advice:draft.advice,tests:draft.tests,followUp:draft.follow_up_date,note:'Fictional check-up. Clinician reviewed the dictated instructions: '+(draft.dictation||draft.advice||'Reviewed draft')});
      pending(fresh,null);return reply;
    }
    if(p.kind==='booking'){
      requireStage(fresh,'patient');
      if(appt(fresh))fail('Your visit is already booked.');
      const patientId=createSyntheticPatient(fresh,'Asha Demo',true);
      // The intake and booking domain functions create the actual OPD visit.
      // Use existing identity, then preserve synthetic non-mobile identity outside normal registration validator.
      const {appointment:a}=P.registerVisit({patientId,name:'Asha Demo',age:34,gender:'female',lang:'en-IN',source:'app',doctorId:e.doctor_id,date:p.date,time:p.time,complaint:'Routine check-up (fictional)'},actor(e,'desk'));
      set(e,'patient_id',patientId);set(e,'appointment_id',a.id);
      // Two additional fictional visits make the delay meaningful. They use real availability.
      for(const [i,name] of ['Ravi Demo','Leela Demo'].entries()){
        const id=createSyntheticPatient(fresh,name);
        const other=S.book({doctorId:e.doctor_id,patientId:id,source:'app',date:p.date,time:fromMinutes(toMinutes(p.time)+(i+1)*10)},actor(e,'desk'));
        if(i===0)S.setStatus(other.id,'waiting',actor(e,'desk'));
      }
      pending(e,null);return 'Booked. Asha’s token is '+a.token_no+'. Her appointment is at '+a.time+' on '+a.date+'. The QR and appointment are ready. Say continue when you are ready to help the front desk.';
    }
    if(p.kind==='desk-registration'){
      requireStage(fresh,'desk');
      if(one("SELECT 1 FROM patients WHERE clinic_id=? AND name='Nikhil Demo'",e.clinic_id))fail('The fictional patient is already registered.');
      const {appointment:added}=P.registerVisit({name:'Nikhil Demo',age:29,source:'desk',lang:'en-IN',doctorId:e.doctor_id,date:p.date,time:p.time,complaint:'Fictional routine check-up'},actor(e,'desk'));
      pending(e,null);return 'Nikhil Demo registered with token '+added.token_no+'. See the queue.';
    }
    if(p.kind==='arrival'){
      requireStage(fresh,'desk');
      const a=appt(fresh);if(!a||!waitingStatuses.includes(a.status))fail('This visit is no longer open.');
      if(a.date===todayISO())S.checkIn(a.id,actor(e,'desk'));
      // A late-night evaluator rehearses tomorrow's visit, not a real arrival today.
      S.setStatus(a.id,'waiting',actor(e,'desk'));
      P.addVitals(a.patient_id,a.id,{bp_sys:120,bp_dia:80,weight:60},'desk',actor(e,'desk'));
      pending(e,null);return 'Arrival and fictional vitals are recorded. The doctor sees the same visit. You can now tell me if the doctor is running late.';
    }
    if(p.kind==='delay'){
      requireStage(fresh,'desk');
      if(fresh.delay_result)fail('The delay has already been applied.');
      const result=S.blockRange({...p.range,reason:'other',expected:p.plan},actor(e,'desk'));
      S.setDoctorStatus(e.doctor_id,'running_late',p.minutes??30,actor(e,'desk'),e.scenario_date);
      set(e,'delay_result',JSON.stringify({...result,reviewed:p.plan.reviewed,minutes:p.minutes??30}));
      pending(e,null);return result.moved.length+' appointments moved in the actual calendar. '+(appt(fresh)?.checked_in_at?'Say continue to help the doctor.':'Tell me when Asha arrives to complete the front desk workflow.');
    }
    if(p.kind==='doctor-block'){
      requireStage(fresh,'doctor');
      const result=S.blockRange({...p.range,reason:'other',expected:p.plan},actor(e,'doctor'));
      pending(e,null);return 'Your calendar is blocked from 2 PM to 3 PM tomorrow. '+result.moved.length+' appointments were moved.';
    }
    if(['issue','record-payment','verify-payment'].includes(p.kind)){
      requireStage(fresh,'owner');const reply=action(fresh,p.kind,{verified:p.kind==='verify-payment'});pending(fresh,null);return reply;
    }
    if(p.kind==='revisit'){
      requireStage(fresh,'aftercare');
      if(fresh.revisit_id)fail('Your next visit is already booked.');
      const a=B.bookFromApp(e.patient_id,{doctorId:e.doctor_id,date:p.date,time:p.time,reason:'Fictional return visit',via:'voice'});
      set(e,'revisit_id',a.id);pending(e,null);return 'Your return visit is booked for '+p.time+' on '+p.date+' using the same patient record. Say continue when ready to finish the experience.';
    }
    fail('Unsupported confirmation.');
  });
}
function proposeDelay(e,minutes=30){
  if(e.delay_result)return 'The delay was already applied. No appointments will be moved again.';
  const range={doctorId:e.doctor_id,date:e.scenario_date,start:e.slot_time,end:fromMinutes(toMinutes(e.slot_time)+minutes)};
  const plan=S.previewBlock(range,actor(e,'desk'));
  pending(e,{kind:'delay',range,plan,minutes});
  return 'Dr. Meera is '+minutes+' minutes late. I found '+plan.moves.length+' eligible appointments and '+plan.urgentKept.length+' urgent visits to keep. Review the new times, then confirm.';
}
export function turn(e,input,{ transcript = input } = {}) {
  const said=String(input||'').trim().slice(0,1000);if(!said)fail('Nothing was heard. Try again or type.',400);
  if(e.turns>=MAX_TURNS)fail('This demo reached its interaction limit. You can restart.',429);
  run('UPDATE experience_sessions SET turns=turns+1 WHERE token_hash=?',e.token_hash);
  const low=said.toLowerCase(), a=appt(e);
  if(e.pending){
    const preview=json(e.pending,null), d=pendingDecision(said,preview);
    if(d==='yes')return confirm(e,true);
    if(d==='no'){pending(e,null);return 'Nothing changed. You can try another command.';}
    const correction=said.match(/^(?:(?:no[, ]+)?(?:actually|make (?:it|that)|change (?:it|that) to)[, ]+)?(\d{1,3})\s*(?:minutes?|mins?)[.! ]*$/i);
    if(preview.kind==='delay'&&correction){
      const minutes=Number(correction[1]);
      if([15,30,60].includes(minutes))return proposeDelay(e,minutes);
      return 'Choose a 15, 30 or 60 minute delay. The current preview is unchanged.';
    }
    // A repeated explicit schedule request may rebuild a stale plan; never
    // reinterpret an unclear confirmation as a fresh booking or mutation.
    const repreview=preview.kind==='delay'&&/^(?:the )?doctor (?:will be|is running|is) (?:30 minutes )?late[.! ]*$/i.test(said)
      ||preview.kind==='rx-review'&&/^approve (?:the )?prescription[.! ]*$/i.test(said);
    if(!repreview)return 'The same preview is still awaiting confirmation. Say yes to confirm it, or no to cancel. Nothing has changed.';
  }
  if(/^(?:next(?: role| step)?|continue(?: to the next role)?|move on|go to (?:the )?(?:front desk|doctor|owner|patient)|i am ready|i'm ready)[.! ]*$/i.test(said)){
    if(e.pending)return 'There is a change awaiting your decision. Say yes or no first.';
    const done={patient:!!a,desk:!!(a?.checked_in_at&&e.delay_result&&json(e.delay_result,{}).moved?.length),doctor:!!(a&&RX.currentRx(a.id).approved),owner:!!one("SELECT 1 FROM audit WHERE clinic_id=? AND action='experience.owner_view'",e.clinic_id),aftercare:!!e.revisit_id&&!!one("SELECT 1 FROM audit WHERE clinic_id=? AND action='experience.rx_read'",e.clinic_id)}[e.stage];
    if(done)return action(e,'next');
    return 'Let us finish this role first. Tell me what you would like to do.';
  }
  if(/\b(?:do not|don't|don’t|not yet|never|cancel|instead of)\b/i.test(said))return 'No changes made. Tell me the action you want when ready.';
  switch(e.stage){
    case 'patient':
      if(a)return 'Asha Demo is booked with '+a.doctor+' at '+a.time+', token '+a.token_no+'.';
      if(decision(said)==='yes'||/book|appointment|register|available|visit|check.up|\bslot\b|\btoken\b|see (?:a|the) doctor|consultation|schedule|help (?:her|asha|this (?:lady|patient))/.test(low))return proposeBooking(e);
      return 'I already know Asha’s fictional details. Would you like me to find her an appointment with Dr. Meera? You can ask in your own words.';
    case 'desk':
      if(/late|delay|rearrange|reschedule/.test(low)){
        const mins=low.match(/(\d+)\s*(?:minutes?|mins?)/);
        const minutes=mins?Number(mins[1]):30;
        if(![15,30,60].includes(minutes))return 'Choose a 15, 30 or 60 minute delay. Nothing changed.';
        return proposeDelay(e,minutes);
      }
      if(/register.*(?:new|another)|new patient/.test(low)){
        if(one("SELECT 1 FROM patients WHERE clinic_id=? AND name='Nikhil Demo'",e.clinic_id))return 'Nikhil Demo has already been registered in this experience.';
        const slot=S.nextFree(e.doctor_id,e.scenario_date,fromMinutes(toMinutes(e.slot_time)+60));
        if(!slot)return 'There are no available slots. Please check the calendar.';
        pending(e,{kind:'desk-registration',...slot});return 'I can register the fictional patient Nikhil Demo at '+slot.time+' on '+slot.date+'. Confirm to create the patient and appointment.';
      }
      if(/arriv|check.in|vitals|token.*here|(?:she|patient|asha) (?:is|has come) (?:here|in)|mark.*present/.test(low)){
        const number=low.match(/token\s+(\d+)/);
        if(number&&Number(number[1])!==a.token_no)return 'This guided visit belongs to Asha Demo, token '+a.token_no+'. Please confirm the correct patient.';
        if(a.checked_in_at)return 'Asha Demo is already checked in.';
        pending(e,{kind:'arrival'});return 'I found token '+a.token_no+' for Asha Demo. Shall I mark arrival and save the supplied demo vitals?';
      }
      if(/waiting|queue|next/.test(low)){const m=metrics(e);return m.waiting+' checked-in patients waiting; '+m.open+' total open visits.';}
      if(/find|details|appointment|asha|patient|token/.test(low))return a.patient+', token '+a.token_no+', '+a.time+' on '+a.date+'. The registration is already in the clinic.';
      return 'Ask for Asha’s appointment, the waiting count, mark arrival, or rearrange the delayed schedule.';
    case 'doctor':
      if(/block|unavailable/.test(low)){
        if(/\d|today|next week/.test(low)&&(!/tomorrow/.test(low)||!/(?:2\s*(?:p\.?m\.?)|14:00)/.test(low)||!/(?:3\s*(?:p\.?m\.?)|15:00)/.test(low)))return 'This fictional calendar uses tomorrow from 2 PM to 3 PM. Tell me if you want to block those hours.';
        const range={doctorId:e.doctor_id,date:addDaysISO(todayISO(),1),start:'14:00',end:'15:00'};
        if(S.activeBlocks(e.doctor_id,range.date).some(b=>b.start<range.end&&b.end>range.start))return 'That time already overlaps a calendar block. Nothing changed.';
        const plan=S.previewBlock(range,actor(e,'doctor'));
        pending(e,{kind:'doctor-block',range,plan});return 'I can block tomorrow from 2 PM to 3 PM. '+plan.moves.length+' affected visits would move; '+plan.urgentKept.length+' urgent visits stay. Confirm?';
      }
      if(/schedule|calendar|availability/.test(low)){const cal=S.daySlots(e.doctor_id,addDaysISO(todayISO(),1));return 'Tomorrow: '+cal.slots.filter(x=>x.state==='free').length+' available slots, '+cal.slots.filter(x=>x.state==='booked').length+' booked slots, '+cal.blocks.length+' blocks.';}
      if(/approve|share|sign\b|review.*prescription/.test(low)){
        const draft=RX.currentRx(a.id).draft;
        if(!draft)return 'There is no draft yet. Dictate the fictional prescription first.';
        return reviewPreview(e,draft);
      }
      if(/history|find|details|vitals|intake/.test(low))return 'Asha Demo, routine check-up. The intake and any recorded vitals are shown in the visit.';
      if(!/\b(add|start|continue|tablet|paracetamol|dolo|review|rest|prescribe|give|take|medicine|mg|advise)\b/i.test(said))return 'Tell me the fictional medicine, strength, frequency and duration in your own words. Do not enter real medical information.';
      if(RX.currentRx(a.id).approved)return 'The prescription has already been approved.';
      // Deterministic existing dictation parser, no extra paid LLM calls in public demos.
      const original=String(transcript).trim().slice(0,1000);
      const parsed=RX.rulesDictation(original);
      if(!parsed.items.length&&!parsed.advice)return 'No supported prescription instructions were identified. Please use the sample script or edit manually.';
      S.setStatus(a.id,'with_doctor',actor(e,'doctor'));
      const draft=RX.ensureDraft(a.id,actor(e,'doctor'));
      RX.saveDraft(draft.id,{...parsed,items:parsed.items.map(x=>({...x,unsure:true}))},actor(e,'doctor'));
      run('UPDATE prescriptions SET dictation=? WHERE id=?',[draft.dictation,original].filter(Boolean).join('\n\n'),draft.id);
      return reviewPreview(e,RX.currentRx(a.id).draft);
    case 'owner':{
      const m=metrics(e);
      if(/\b(?:issue|create)\b.*\bbill\b/.test(low)){pending(e,{kind:'issue'});return 'Issue the fictional consultation bill for ₹200? Say yes or no.';}
      if(/\b(?:record|log)\b.*\b(?:cash|payment)\b/.test(low)){pending(e,{kind:'record-payment'});return 'Record the fictional cash payment? It will remain unverified. Say yes or no.';}
      if(/\bverify\b.*\b(?:cash|payment|receipt)\b/.test(low)){pending(e,{kind:'verify-payment'});return 'Have you verified the fictional cash receipt? Say yes or no.';}
      audit(actor(e,'owner'),'experience.owner_view','clinic',e.clinic_id,null,{fictional:true});
      if(/average|spend/.test(low))return m.averagePaise==null?'There are no verified paying visits yet.': 'Average verified collection per paying visit is ₹'+(m.averagePaise/100).toFixed(2)+', across '+m.payingVisits+' paying visit(s).';
      if(/unpaid|outstanding/.test(low))return m.unpaid.count+' unpaid bill(s), ₹'+(m.unpaid.outstandingPaise/100).toFixed(2)+' outstanding.';
      if(/collect|revenue|payment|earning/.test(low))return 'Verified fictional collections today: ₹'+(m.collectedPaise/100).toFixed(2)+'. No real payment was made.';
      if(/waiting|queue/.test(low))return m.waiting+' checked-in patients waiting; '+m.open+' total open visits.';
      return m.completed+' completed consultations, '+m.waiting+' waiting patients, '+m.booked+' total bookings for this rehearsal day.';
    }
    case 'aftercare':{
      if(/book|appointment|next visit|available|revisit|\bslot\b/.test(low))return e.revisit_id?'Your return visit is already booked.':proposeBooking(e,true);
      const rx=RX.currentRx(a.id).approved;
      if(/prescription|medicine|instructions|what did|follow.up|read/.test(low)&&rx){audit(actor(e,'desk'),'experience.rx_read','appointment',a.id,null,{fictional:true});return rx.voice_text||'Your doctor-approved prescription is shown here.';}
      return 'I can read the doctor-approved instructions or find another appointment. I cannot give new treatment advice.';
    }
    default:return 'Your guided visit is complete.';
  }
}
function reviewPreview(e,draft){
  const issues=RX.approvalIssues({...draft,items:draft.items.map(x=>({...x,unsure:false}))});
  if(draft.items.some(x=>!String(x.strength||'').trim())||issues.length){pending(e,null);return 'Draft saved, but some medicine strength, dosage or duration details are missing or unclear. Please dictate the complete corrected prescription or edit the draft. Nothing has been shared.';}
  pending(e,{kind:'rx-review',signature:hash(JSON.stringify(draft))});
  const lines=draft.items.map(x=>x.drug+' '+x.strength+', dose '+x.dose_pattern+', '+x.days+' days, '+(x.food ? 'food timing '+x.food : 'food timing unspecified')).join('; ');
  return 'Fictional prescription draft for Asha. '+(lines||'')+(draft.advice?' Advice: '+draft.advice+'.':'')+(draft.tests?' Tests: '+draft.tests+'.':'')+(draft.follow_up_date?' Follow-up: '+draft.follow_up_date+'.':'')+' Review every field as the assigned clinician. Have you reviewed and approved this exact draft? Say yes to approve and share, or no to correct it.';
}
export function action(e,kind,body={}) {
  const a=appt(e), desk=actor(e,'desk'), doc=actor(e,'doctor'), owner=actor(e,'owner');
  if(kind==='confirm')return confirm(e);
  if(kind==='cancel'){pending(e,null);return 'Nothing changed.';}
  if(kind==='next'){
    const checks={patient:!!a&&a.status!=='cancelled',desk:!!(a?.checked_in_at&&e.delay_result&&json(e.delay_result,{}).moved?.length),doctor:!!(a&&RX.currentRx(a.id).approved),owner:true,aftercare:!!e.revisit_id};
    const next={patient:'desk',desk:'doctor',doctor:'owner',owner:'aftercare',aftercare:'complete'}[e.stage];
    if(!next||!checks[e.stage])fail('Complete the current task first.');
    pending(e,null);set(e,'stage',next);return ({desk:'You are now Swathi at the front desk. Asha’s visit is already registered. Ask me to check her in, or manage the schedule.',doctor:'You are now Dr. Meera. Asha’s visit and vitals are ready. Ask for her details, your schedule, or dictate a fictional prescription.',owner:'You are now the clinic owner. Ask me about visits, waiting patients, or collections.',aftercare:'You are Asha again. Ask me to read your approved prescription or book a return visit.',complete:'You completed the fictional clinic journey.'})[next];
  }
  if(kind==='manual-rx'){
    requireStage(e,'doctor');
    if(RX.currentRx(a.id).approved)fail('The prescription is already approved.');
    const draft=RX.ensureDraft(a.id,doc);
    if(!draft.items.length&&!draft.advice)RX.saveDraft(draft.id,{items:[{drug:'',strength:'',dose_pattern:'',days:null,unsure:true}],advice:''},doc);
    S.setStatus(a.id,'with_doctor',doc);
    return 'Manual draft created. Only the assigned clinician may approve after reviewing.';
  }
  if(kind==='review-rx'){
    requireStage(e,'doctor');
    const draft=a&&RX.currentRx(a.id).draft;if(!draft)fail('Create a draft first.');
    if(body.reviewed!==true)fail('Confirm that you reviewed the clinical draft.');
    const items=Array.isArray(body.items)?body.items.slice(0,8):[];
    if(items.some(i=>!String(i.strength||'').trim()))fail('Review the strength of every medicine.');
    return tx(()=>{
      const saved=RX.saveDraft(draft.id,{items:items.map(i=>({...i,unsure:false})),advice:String(body.advice||'').slice(0,500),tests:String(body.tests||'').slice(0,500),follow_up_date:body.followUp||null},doc);
      if(RX.approvalIssues(saved).length)fail(RX.approvalIssues(saved).map(i=>i.message).join(' '),422);
      const note=String(body.note||'').trim().slice(0,1000);if(!note)fail('Review and save the consultation note first.');
      if(!one('SELECT 1 FROM notes WHERE appointment_id=? AND author_id=?',a.id,doc.id)){
        const noteId=Number(run('INSERT INTO notes (patient_id,appointment_id,author_id,text,shared,created_at) VALUES (?,?,?,?,?,?)',a.patient_id,a.id,doc.id,note,0,nowISO()).lastInsertRowid);
        audit(doc,'note.add','note',noteId,null,{shared:false,source:'experience-reviewed'});
      }
      RX.approve(saved.id,doc);pending(e,null);
      return 'The assigned doctor approved the reviewed prescription. It is now available to Asha in the patient app. Say continue to see the owner’s clinic report.';
    });
  }
  if(kind==='issue'){
    requireStage(e,'owner');
    return tx(()=>{let bill=Bill.ensureDraft(a.id,e.clinic_id,desk);if(bill.status==='draft'){Bill.setItems(bill.id,e.clinic_id,[{name:'Fictional consultation',kind:'consultation',quantity:1,unitPricePaise:20000}],desk);bill=Bill.issueBill(bill.id,e.clinic_id,desk);}return 'Fictional bill issued for ₹'+(bill.totalPaise/100).toFixed(2)+'.';});
  }
  if(kind==='record-payment'){
    requireStage(e,'owner');
    return tx(()=>{const bill=Bill.billForAppointment(a.id,e.clinic_id);if(!bill||bill.status!=='issued')fail('Issue a bill first.');if(!bill.payments.length)Bill.recordPayment(bill.id,e.clinic_id,{amountPaise:bill.totalPaise,method:'cash'},desk);return 'Fictional cash recorded, but not collected in the report until verified.';});
  }
  if(kind==='verify-payment'){
    requireStage(e,'owner');if(body.verified!==true)fail('Explicitly verify the fictional cash receipt.');
    const bill=Bill.billForAppointment(a.id,e.clinic_id);if(!bill?.payments.length)fail('Record the fictional payment first.');
    Bill.verifyPayment(bill.payments[0].id,e.clinic_id,owner);return 'Verified fictional cash. The owner’s collections are updated.';
  }
  fail('Unsupported action.',400);
}
export function handoff(e,req,res,qr=false) {
  const a=appt(e);if(!a)fail('Book the fictional visit first.');
  const current=A.patientSession(req);
  if(current&&!A.isDemoGuest(current.phone))fail('Please sign out of your real patient account before opening the fictional one.');
  const p=one('SELECT phone FROM patients WHERE id=? AND clinic_id=?',a.patient_id,e.clinic_id);
  if(qr)return A.createHandoff(a.patient_id,a.id);
  A.startPatientSession(res,p.phone,a.patient_id,e.clinic_id);
  return {url:'/app'};
}
