// Evaluation sessions are capabilities for a disposable tenant, never normal staff sessions.
import { beginSession, session } from './experience.js';
import { all, nowISO, one, run } from './db.js';
import * as clinic from './clinic.js';
import * as billing from './billing.js';
import { savePatient, addVitals, registerVisit } from './patients.js';
import { activeDoctors, AppError, checkIn, getAppointment, nextFree, queue } from './schedule.js';
import { approvalIssues, approve, currentRx, prescribingVisit, saveDraft } from './rx.js';
import { fromMinutes, label12, nowMinutes, todayISO } from './time.js';
import { digest } from './workspace-store.js';
import { clearCookie } from './auth.js';

const roles = new Set(['patient', 'desk', 'doctor', 'owner', 'kiosk', 'onboarding']);
const languages = new Set(['en-IN', 'te-IN', 'hi-IN', 'kn-IN']);
const ownerRoles = new Set(['owner', 'onboarding']);
const walkInName = 'Meena Demo (walk-in)';
const liveEnabled = () => process.env.EVALUATOR_LIVE_VOICE === '1';
const cookieFor = role => role === 'onboarding' ? 'bd_evaluator_setup' : 'bd_evaluator_clinic';
const staffFor = (id, clinicId) => one(
  'SELECT id,name,role,doctor_id,clinic_id FROM staff WHERE id=? AND clinic_id=? AND active=1', id, clinicId);
const field = (label, value) => ({label, value:String(value)});

function prepareClinic(e) {
  const desk = staffFor(e.desk_id, e.clinic_id);
  const owner = staffFor(e.owner_id, e.clinic_id);
  const patient = name => savePatient({name,lang:'en-IN',source:'fictional evaluator'}, desk);
  const visit = (name, time, token, status, arrived) => {
    const patientId = patient(name);
    const result = run(`INSERT INTO appointments
      (clinic_id,doctor_id,patient_id,date,time,token_no,status,source,created_at,checked_in_at)
      VALUES (?,?,?,?,?,?,?,'app',?,?)`,
      e.clinic_id,e.doctor_id,patientId,todayISO(),time,token,status,nowISO(),arrived?nowISO():null);
    return {id:Number(result.lastInsertRowid),patientId};
  };
  const subject = patient('Asha Demo');
  visit('Ravi Demo','09:00',1,'registered',false);
  const consult = visit('Leela Demo','09:10',2,'waiting',true);
  addVitals(consult.patientId,consult.id,{bp_sys:120,bp_dia:80,weight:60},'desk',desk);
  const completed = visit('Anil Demo','09:20',3,'done',true);
  const kiosk = visit('Maya Demo','09:30',4,'registered',false);
  const bill = billing.ensureDraft(completed.id,e.clinic_id,desk);
  billing.setItems(bill.id,e.clinic_id,[{name:'Fictional consultation',kind:'consultation',quantity:1,unitPricePaise:40000}],desk);
  billing.issueBill(bill.id,e.clinic_id,desk);
  const paid = billing.recordPayment(bill.id,e.clinic_id,{amountPaise:40000,method:'cash'},desk);
  billing.verifyPayment(paid.payments[0].id,e.clinic_id,owner);
  run('UPDATE experience_sessions SET patient_id=?,appointment_id=? WHERE token_hash=?',subject,kiosk.id,e.token_hash);
}

export function startEvaluator(req, res, role) {
  if (!roles.has(role)) throw new AppError('role','Choose an evaluator role.',404);
  beginSession(req,res,{cookieName:cookieFor(role),live:liveEnabled(),prepare:e=>{
    if (role === 'onboarding') run("UPDATE clinic SET name='Bharat Doctor Training Clinic',setup_done=0 WHERE id=?", e.clinic_id);
    else {
      run("UPDATE doctors SET name='Dr. Keshav (demo)' WHERE clinic_id=? AND id=?", e.clinic_id, e.doctor_id);
      run("UPDATE staff SET name='Dr. Keshav (demo)' WHERE clinic_id=? AND id=?", e.clinic_id, e.clinician_id);
      prepareClinic(e);
    }
  }});
}

export function clearEvaluator(res) {
  clearCookie(res,cookieFor('patient'));
  clearCookie(res,cookieFor('onboarding'));
}

export function evaluatorScope(req, role) {
  if (!roles.has(role)) return null;
  const e = session(req,cookieFor(role));
  if (!e) return null;
  const staff = role === 'patient' ? null : staffFor(
    role === 'doctor' ? e.clinician_id : ownerRoles.has(role) ? e.owner_id : e.desk_id, e.clinic_id);
  if (role === 'patient' ? !e.patient_id : !staff) return null;
  return {
    evaluator:true, live:liveEnabled(), role, staff, clinicId:e.clinic_id, actor:'evaluator:'+role,
    subject:role==='patient'?e.patient_id:0, kioskVisitId:e.appointment_id, doctorId:e.doctor_id,
    sessionToken:e.token_hash, locale:'en-IN'
  };
}

function setupStatus(s) {
  const profile = clinic.clinicPublic(s.clinicId);
  const doctors = clinic.listDoctors(s.clinicId).filter(d=>d.active);
  const staff = clinic.listStaff(s.clinicId).filter(a=>a.active);
  const ready = doctors.some(d=>d.sessions.length && staff.some(a=>a.role==='doctor'&&a.doctor_id===d.id))
    && staff.some(a=>a.role==='desk') && staff.some(a=>a.role==='owner');
  return {profile, doctors, staff, ready};
}

function setupRows({profile,doctors,staff}) {
  return [
    field('Fictional clinic',profile.name),
    field('Active doctors',doctors.map(d=>d.name).join(', ') || 'None'),
    field('First doctor’s weekly hours',doctors[0]?.sessions[0] ? doctors[0].sessions[0].start+'–'+doctors[0].sessions[0].end : 'Not set'),
    field('Active roles',staff.map(a=>({desk:'Receptionist',doctor:'Doctor',owner:'Owner'})[a.role]).join(', ')),
    field('Profile status',profile.setupDone?'Saved':'Awaiting confirmation')
  ];
}

function proposal(tool, args, title, rows, snapshot, context) {
  return {text:'Review the details before confirming.',context,proposal:{tool,args,fingerprint:digest(snapshot),view:{title,rows}}};
}

function kioskAppointment(s) {
  const a=getAppointment(s.kioskVisitId,s.clinicId);
  if (!a) throw new AppError('visit','The fictional kiosk visit is unavailable.',404);
  return a;
}

const visitCard = a => ({
  id:a.id, patient:a.patient, doctor:a.doctor, date:a.date, time:a.label,
  token:a.token_no, status:a.status, arrived:!!a.checked_in_at, wait:a.wait_min ?? null
});

export function evaluatorHome(s) {
  const {clinicId,role}=s;
  const today=todayISO();
  const home={role,today,clinic:clinic.clinicPublic(clinicId).name};
  if (role==='patient') {
    const subject=one('SELECT name FROM patients WHERE clinic_id=? AND id=?',clinicId,s.subject);
    const visits=all(`SELECT a.id,p.name AS patient,d.name AS doctor,a.date,a.time,a.token_no,a.status,a.checked_in_at
      FROM appointments a JOIN patients p ON p.id=a.patient_id AND p.clinic_id=a.clinic_id
      JOIN doctors d ON d.id=a.doctor_id AND d.clinic_id=a.clinic_id
      WHERE a.clinic_id=? AND a.patient_id=? AND a.date>=? AND a.status NOT IN ('cancelled','no_show','done')
      ORDER BY a.date,a.time LIMIT 8`,clinicId,s.subject,today).map(a=>visitCard({...a,label:label12(a.time)}));
    const records=all(`SELECT r.approved_at AS approvedAt,d.name AS doctor
      FROM prescriptions r JOIN appointments a ON a.id=r.appointment_id
      JOIN doctors d ON d.id=a.doctor_id AND d.clinic_id=a.clinic_id
      WHERE a.clinic_id=? AND a.patient_id=? AND r.patient_id=? AND r.status='approved'
      ORDER BY r.approved_at DESC LIMIT 6`,clinicId,s.subject,s.subject);
    return {...home,subject:subject?.name,visits,records};
  }
  if (role==='kiosk') {
    const walkIn=currentWalkIn(s);
    const added=walkIn&&getAppointment(walkIn.id,s.clinicId);
    return {...home,visits:[kioskAppointment(s),added].filter(Boolean).map(visitCard)};
  }
  if (role==='onboarding') {
    const status=setupStatus(s);
    return {...home,setup:setupRows(status),complete:status.profile.setupDone};
  }
  const doctors=activeDoctors(clinicId).filter(d=>role!=='doctor'||d.id===s.staff.doctor_id);
  const queues=doctors.map(d=>queue(d.id,today));
  const visits=queues.flatMap(q=>q.active.map(a=>visitCard({...a,doctor:q.doctor.name})));
  if (role==='owner') {
    const bills=billing.dailyTotals(today,clinicId);
    const completed=queues.reduce((n,q)=>n+q.other.filter(a=>a.status==='done').length,0);
    return {...home,completed,waiting:visits.filter(a=>a.arrived&&['registered','vitals','waiting'].includes(a.status)).length,
      collections:bills.collectedPaise,outstanding:bills.outstandingPaise,methods:bills.byMethodPaise,
      workload:queues.map(q=>({name:q.doctor.name,waiting:q.active.filter(a=>a.arrived&&['registered','vitals','waiting'].includes(a.status)).length,scheduled:q.active.length+q.other.filter(a=>a.status==='done').length}))};
  }
  return {...home,staff:s.staff.name,visits};
}

function currentWalkIn(s) {
  return one(`SELECT a.id,a.token_no FROM appointments a JOIN patients p ON p.id=a.patient_id AND p.clinic_id=a.clinic_id
    WHERE a.clinic_id=? AND p.name=? ORDER BY a.id DESC LIMIT 1`,s.clinicId,walkInName);
}

export function evaluatorTurn(s, input, context, command) {
  const respond = (text, details={}) => ({text,context,...details});
  if (/\b(?:do not|don't|never|not yet)\b/i.test(command)) return respond('No changes saved. You can ask another question.');
  if (/what can you do|how (?:do i|to) (?:get started|use voice)|what should i do next/i.test(command)) {
    const next={
      patient:'Ask for a time, pick a slot and confirm it. Your booking will show a token.',
      desk:'Ask who is waiting, or ask to check in a fictional patient by name.',
      doctor:'Find your assigned patient and review their vitals. You can dictate and explicitly review a fictional draft.',
      owner:'Ask how many visits were completed or how much the clinic collected.',
      kiosk:'Ask for your token or say you are here to check in.',
      onboarding:'Review the preconfigured team and hours, then ask to complete the clinic setup.'
    };
    return respond(next[s.role],{preserveProposal:true});
  }
  if (s.role === 'onboarding') {
    const status=setupStatus(s);
    const rows=setupRows(status);
    if (/\b(?:finish|complete|save|activate)\b.*\b(?:setup|profile|training clinic)\b/i.test(command) && !status.profile.setupDone) {
      if (!status.ready) return respond('An active doctor, working hours, owner and receptionist are required.',{rows});
      const locale=languages.has(input.preferred)?input.preferred:input.locale;
      return proposal('evaluatorSetup',{locale},'Save fictional clinic setup',[...rows,field('Default language',new Intl.DisplayNames(['en'],{type:'language'}).of(locale))],status,context);
    }
    return respond(status.profile.setupDone?'This fictional clinic profile is ready.':'Review the preconfigured doctor, hours and staff. Ask to complete setup when you are ready.',{rows});
  }
  if (s.role === 'kiosk') {
    if (/\b(?:register|new)\b.*\b(?:walk[ -]?in|visit|patient)\b/i.test(command)) {
      const existing=currentWalkIn(s);
      if (existing) return respond('Your fictional walk-in is already registered.',{rows:[field('Token',existing.token_no)]});
      const slot=nextFree(s.doctorId,todayISO(),fromMinutes(nowMinutes()));
      if (!slot) return respond('No fictional walk-in slot is available. Please check in to the existing visit.');
      const doctor=one('SELECT name FROM doctors WHERE id=? AND clinic_id=?',s.doctorId,s.clinicId);
      return proposal('evaluatorWalkIn',slot,'Register fictional walk-in',
        [field('Patient',walkInName),field('Doctor',doctor.name),field('Visit',slot.date+' · '+label12(slot.time))],
        [slot.date,slot.time,s.doctorId],context);
    }
    const a=kioskAppointment(s);
    const rows=[field('Patient',a.patient),field('Token',a.token_no),field('Appointment',a.date+' · '+a.label)];
    const number=command.match(/\btoken\s*#?\s*(\d+)/i);
    if (number && Number(number[1])!==a.token_no) return respond('That token does not match this fictional kiosk visit.');
    if (!a.checked_in_at && /check[ -]?in|\barriv|\bsign in\b|\bi(?: am|'m) (?:here|at the clinic)\b/i.test(command)) {
      return proposal('evaluatorArrival',{},'Check in at Sahayak',rows,a,context);
    }
    return respond(a.checked_in_at?'You are checked in. Show this token at the front desk.':'This is your fictional visit. Ask to check in when you arrive.',{rows});
  }
  if (s.role==='doctor' && /\b(?:review|approve)\b.*\b(?:draft|prescription)\b/i.test(command)) {
    if (!context.visitId) return respond('Find your assigned patient first.');
    const visit=prescribingVisit(context.visitId,s.staff);
    const {draft,approved}=currentRx(visit.id);
    if (!draft) return respond(approved?'This prescription is already approved.':'Create a private practice draft first.');
    const issues=approvalIssues({...draft,items:draft.items.map(i=>({...i,unsure:false}))});
    if (issues.length) return respond('The draft needs your correction before approval.',{rows:issues.map(i=>field('Check',i.message))});
    const rows=[field('Patient',visit.patient),...draft.items.map(i=>field(i.drug,
      [i.strength,i.dose_pattern,i.days+' days','Quantity '+i.quantity,i.food||'Food timing unspecified',
        i.unsure?'Verify medicine name':null].filter(Boolean).join(' · ')))];
    for (const [label,value] of [['Advice',draft.advice],['Tests',draft.tests],['Follow-up',draft.follow_up_date],['Clinical note',draft.diagnosis_note]]) {
      if (value) rows.push(field(label,value));
    }
    return proposal('evaluatorRxApproval',{visitId:visit.id},'Review fictional prescription',rows,draft.revision,context);
  }
  return null;
}

export function performEvaluator(s,tool,args,signature) {
  const check = value => {
    if (digest(value)!==signature) throw new AppError('stale_records','The record changed. Review a fresh preview.',409);
  };
  if (tool==='evaluatorArrival' && s.role==='kiosk') {
    const a=kioskAppointment(s);
    check(a);
    const saved=checkIn(a.id,s.staff);
    return {text:'Checked in. Show token '+saved.token_no+' at the front desk.',receipt:{recordId:saved.id,token:saved.token_no}};
  }
  if (tool==='evaluatorWalkIn' && s.role==='kiosk') {
    check([args.date,args.time,s.doctorId]);
    if (currentWalkIn(s)) throw new AppError('duplicate','Your fictional walk-in is already registered.',409);
    const {appointment}=registerVisit({name:walkInName,source:'kiosk',lang:'en-IN',doctorId:s.doctorId,
      date:args.date,time:args.time,complaint:'Fictional walk-in'},s.staff);
    return {text:'Fictional walk-in registered. Your token is '+appointment.token_no+'.',receipt:{recordId:appointment.id,token:appointment.token_no}};
  }
  if (tool==='evaluatorSetup' && s.role==='onboarding') {
    const current=setupStatus(s);
    check(current);
    if (!current.ready || current.profile.setupDone || !languages.has(args.locale)) {
      throw new AppError('setup','This practice clinic needs review before setup can be saved.',409);
    }
    clinic.saveClinic({...current.profile,logo:undefined,defaultLang:args.locale},s.staff,s.clinicId);
    return {text:'Fictional clinic profile saved. The doctor, schedule and staff are ready in this training clinic.',receipt:{recordId:s.clinicId}};
  }
  if (tool==='evaluatorRxApproval' && s.role==='doctor') {
    prescribingVisit(args.visitId,s.staff);
    const draft=currentRx(args.visitId).draft;
    check(draft?.revision);
    const reviewed=saveDraft(draft.id,{...draft,items:draft.items.map(i=>({...i,unsure:false}))},s.staff);
    const saved=approve(reviewed.id,s.staff,{revision:reviewed.revision});
    return {text:'The reviewed fictional prescription has been approved.',receipt:{recordId:saved.id,status:'approved'}};
  }
  throw new AppError('forbidden','This evaluator action is outside the selected role.',403);
}
