import { api, html, ic, mount } from './core.js';
import './assistant-drawer.js';

const roles = {
  patient:{label:'Patient',title:'Your care, in one place',description:'Book a visit, find your token, or open doctor-approved instructions.',action:'Book a visit',prompt:'Can I take the next appointment today?',icon:'calendar'},
  desk:{label:'Receptionist',title:'Today’s OPD',description:'Find a patient, see who has arrived, and keep the clinic queue moving.',action:'Find a patient',prompt:'Find Ravi Demo',icon:'users'},
  doctor:{label:'Doctor',title:'Your consultations',description:'Open an assigned visit, review the patient’s context and dictate a private draft.',action:'Find next patient',prompt:'Who is my next patient?',icon:'stethoscope'},
  owner:{label:'Clinic Owner',title:'Today’s clinic performance',description:'See completed consultations, verified collections and the team’s workload.',action:'Ask about collections',prompt:'What did the clinic collect today?',icon:'gauge'},
  kiosk:{label:'Sahayak',title:'Welcome to the clinic',description:'Check in for a scheduled visit or register as a fictional walk-in. Your token appears after confirmation.',action:'Check in',prompt:'I am here to check in',icon:'mic'},
  onboarding:{label:'Clinic Onboarding',title:'Set up your clinic',description:'Review the fictional profile, doctor hours and team before saving setup.',action:'Review and complete setup',prompt:'Complete clinic setup',icon:'checkCircle'}
};
const role = new URLSearchParams(location.search).get('role');
const info = Object.hasOwn(roles,role)?roles[role]:null;
const root=document.querySelector('#play-root');
const help=document.querySelector('#play-help');
const base='/api/workspace/evaluator/'+role;
const fmtDate = iso=>new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'Asia/Kolkata'}).format(new Date(iso.length===10?iso+'T12:00:00+05:30':iso));
const money=paise=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(paise/100);
const stateLabel={registered:'Booked',vitals:'Vitals recorded',waiting:'Waiting',with_doctor:'In consultation',rx_pending:'Review pending',done:'Completed'};

const assistant=(label,task,kind='secondary',help=false)=>html`<button class="play-button ${kind}" type="button"
  data-bd-assistant="${role}" data-bd-evaluator data-bd-task="${task||''}" ${help?'data-bd-help':''} aria-haspopup="dialog">${label}</button>`;
const section=(id,title,content)=>html`<section id="${id}" class="play-section" aria-labelledby="${id}-heading">
  <h2 id="${id}-heading">${title}</h2>${content}</section>`;

function appointmentTable(rows,{forDesk=false,forDoctor=false}={}) {
  if(!rows.length) return html`<p class="play-empty">No visits are on this list yet.</p>`;
  return html`<ul class="play-visits">${rows.map(a=>html`<li data-patient-row="${a.patient}">
    <span class="play-token" aria-label="Token ${a.token}">${a.token}</span>
    <div><strong>${forDesk||forDoctor?a.patient:a.doctor}</strong><small>${fmtDate(a.date)} · ${a.time}${a.wait!==null?' · about '+a.wait+' min wait':''}</small></div>
    <span class="play-status">${a.arrived&&a.status==='registered'?'Checked in':stateLabel[a.status]||'Scheduled'}</span>
    ${role==='patient'&&!a.arrived?html`<button class="play-button secondary" type="button" data-arrival-qr="${a.id}">Show arrival QR</button>`:''}
    ${forDesk&&!a.arrived?assistant('Check in','Check in '+a.patient):forDoctor?assistant('Review vitals','Show vitals for '+a.patient):''}
  </li>`)}</ul>`;
}

function patientView(home) {
  return html`<div class="play-grid">
    ${section('visits','Upcoming appointments',home.visits.length?appointmentTable(home.visits):
      html`<p class="play-empty">Your next booked appointment will appear here.</p>${assistant('Find available times',info.prompt)}`)}
    ${section('records','Approved records',home.records.length?html`<ul class="play-visits">${home.records.map(a=>html`<li><div>
      <strong>Doctor-approved prescription</strong><small>${a.doctor} · ${fmtDate(a.approvedAt)}</small></div></li>`)}</ul>`
      :html`<p class="play-empty">Prescriptions appear here after your clinician approves them.</p>${assistant('Check approved prescriptions','Read my approved prescription')}`)}
  </div>`;
}

function deskView(home) {
  const arrivals=home.visits.filter(a=>a.arrived).length;
  return html`<div class="play-metrics">
    ${metric('Open visits',home.visits.length)}${metric('Checked in',arrivals)}${metric('Expected arrivals',home.visits.length-arrivals)}
  </div>${section('queue','Today’s queue',html`<label class="play-search">Find a patient by name
    <input id="queue-search" type="search" placeholder="Search today’s queue" autocomplete="off"></label>
    <p id="queue-empty" class="play-empty" hidden>No patients match that name.</p>
    ${appointmentTable(home.visits,{forDesk:true})}
    ${assistant('Check appointment availability','What is the doctor availability?')}`)}`;
}

const metric=(name,value,hint='')=>html`<div class="play-metric"><span>${name}</span><strong>${value}</strong>${hint?html`<small>${hint}</small>`:''}</div>`;
function doctorView(home) {
  return html`<div class="play-grid">
    ${section('assigned','Assigned patients',appointmentTable(home.visits,{forDoctor:true}))}
    ${section('review','Consultation and review',html`<p>Open an assigned visit to review vitals and prepare a private draft.</p>
      ${assistant('Open consultation assistant','Who is my next patient?')}`)}
  </div>`;
}

function ownerView(home) {
  return html`<div class="play-metrics">
    ${metric('Completed visits',home.completed)}${metric('Patients waiting',home.waiting)}
    ${metric('Verified collections',money(home.collections),'Today’s verified ledger')}${metric('Outstanding',money(home.outstanding))}
  </div><div class="play-grid">
    ${section('workload','Doctor workload',html`<ul class="play-visits">${home.workload.map(d=>html`<li><div><strong>${d.name}</strong>
      <small>${d.scheduled} scheduled · ${d.waiting} waiting</small></div></li>`)}</ul>`)}
    ${section('ledger','Verified by payment method',html`<dl class="play-list">${Object.entries(home.methods).map(([method,total])=>
      html`<div><dt>${({cash:'Cash',upi:'UPI',card:'Card',other:'Other'})[method]}</dt><dd>${money(total)}</dd></div>`)}</dl>`)}
  </div>`;
}

function kioskView(home) {
  return html`<div class="play-grid">
    ${section('arrival','Your visits and tokens',appointmentTable(home.visits))}
    ${section('walkin','Here without an appointment?',html`<p>Register a fictional walk-in and get a token. The example uses fictional details so you don’t need to enter a phone number.</p>
      ${assistant('Register fictional walk-in','Register a fictional walk-in')}`)}
  </div>`;
}

function setupView(home) {
  return section('setup','Clinic setup checklist',html`<dl class="play-list">${home.setup.map(a=>html`<div><dt>${a.label}</dt><dd>${a.value}</dd></div>`)}</dl>
    ${home.complete?html`<p class="play-confirm">This fictional clinic profile is ready.</p>`:assistant('Review setup',info.prompt)}`);
}

const views={patient:patientView,desk:deskView,doctor:doctorView,owner:ownerView,kiosk:kioskView,onboarding:setupView};
function render(home) {
  root.setAttribute('aria-busy','false');
  document.title=info.label+' · Bharat Doctor';
  mount(help,assistant('Help & Learn',null,'quiet',true));
  mount(root,html`
    <header class="play-overview">
      <div><p class="play-overline">${info.label} · ${home.clinic}</p>
        <h1>${role==='patient'?'Hello, '+home.subject.split(' ')[0]:info.title}</h1>
        <p>${info.description}</p></div>
      <span class="play-date">${fmtDate(home.today)} · Fictional session</span>
    </header>
    <section class="play-voice" aria-label="Voice assistant">
      <span class="play-voice-icon">${ic(info.icon)}</span>
      <div><h2>${role==='kiosk'?'Speak to Sahayak':'Bharat Doctor AI'}</h2><p>Speak in your language, type, or use a guided task.</p></div>
      <div class="play-voice-actions">${assistant('Open voice assistant',null,'inverse')}
        ${assistant(info.action,info.prompt,'outline')}</div>
    </section>
    ${views[role](home)}
    ${role==='patient'&&home.visits.length
      ?html`<a class="play-button secondary" href="/play?role=desk">Continue to reception</a>`
      :role==='desk'?html`<a class="play-button secondary" href="/play?role=doctor">Open the doctor’s view</a>`
      :role==='doctor'?html`<a class="play-button secondary" href="/play?role=patient">Return to patient records</a>`:''}
  `);
}

async function load() {
  if (!info) { location.replace('/try');return; }
  try {
    let home;
    try { home=await api(base+'/home'); }
    catch(error) {
      if (error.status!==401) throw error;
      await api(base+'/start',{method:'POST',body:{}});
      home=await api(base+'/home');
    }
    render(home);
  } catch(error) {
    root.setAttribute('aria-busy','false');
    mount(root,html`<section class="play-section"><h1>Could not open the fictional clinic</h1><p role="alert">${error.message}</p><a href="/try">Choose a role</a></section>`);
  }
}
root.addEventListener('input',event=>{
  if(event.target.id!=='queue-search') return;
  const needle=event.target.value.trim().toLowerCase();
  const rows=[...root.querySelectorAll('[data-patient-row]')];
  for(const row of rows) row.hidden=!row.dataset.patientRow.toLowerCase().includes(needle);
  root.querySelector('#queue-empty').hidden=rows.some(row=>!row.hidden);
});
root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-arrival-qr]');
  if(!button) return;
  const dialog=document.createElement('dialog');
  dialog.className='bd-learn';
  dialog.setAttribute('aria-label','Arrival QR');
  const display=content=>mount(dialog,html`<div class="bd-learn-head"><h2>Arrival QR</h2><form method="dialog"><button class="play-button secondary">Close</button></form></div>
    <div class="bd-learn-body">${content}</div>`);
  display(html`<p role="status">Preparing your QR…</p>`);
  document.body.append(dialog);
  dialog.addEventListener('close',()=>{dialog.remove();button.focus();},{once:true});
  dialog.showModal();
  try {
    const result=await api(base+'/visits/'+button.dataset.arrivalQr+'/qr');
    display(html`<img src="${result.image}" width="200" height="200" alt="Single-use arrival QR">
      <p>Show this code to reception on the day of your visit. On Android, open the patient app in Chrome to install it. On iPhone, use Safari’s Add to Home Screen. Installation is optional. The QR checks in a visit; patient records still require secure sign-in.</p>`);
  } catch(error) {
    display(html`<p role="alert">${error.message}</p>`);
  }
});
document.addEventListener('bd:assistant-record-saved',load);
window.addEventListener('pageshow',event=>{if(event.persisted) load();});
await load();
if (new URLSearchParams(location.search).get('practice') === '1') {
  const prefersVoice = new URLSearchParams(location.search).get('mode') === 'voice';
  (prefersVoice ? help.querySelector('button') : root.querySelector('[data-bd-assistant]'))?.click();
}
