// Landing page: icons, live status, demo panel (demo servers only), clinic registration.
import { icon } from '/js/icons.js';

for (const el of document.querySelectorAll('[data-i]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.i));

const $ = (id) => document.getElementById(id);
const startedAt = Date.now();


let patientDemo = false, guideDemo = false;
const previews = [
  {role:'patient', label:'Patient', title:'One conversation. One appointment.', command:'Book my next visit.', ico:'calendar', result:'Token A-07', caption:'Today · 5:30 PM', badge:'Confirmed', note:'The patient receives an appointment and queue status.', link:'/app', action:'Open patient app'},
  {role:'desk', label:'Front desk', title:'A calmer front desk.', command:'Show me the next patient.', ico:'users', result:'Token A-07 · Demo visitor', caption:'Registered → waiting', badge:'Queue updated', note:'The desk sees the same visit and can coordinate it.', link:'/staff', action:'Open staff workspace'},
  {role:'doctor', label:'Doctor', title:'Less typing. More listening.', command:'Draft notes from this consultation.', ico:'stethoscope', result:'Consultation draft', caption:'Review notes · Confirm prescription', badge:'Doctor reviews', note:'Only the clinician decides treatment and approves the prescription.', link:'/staff', action:'Open doctor workspace'},
  {role:'owner', label:'Owner', title:'Know how your clinic is doing.', command:'Show today’s collections.', ico:'file', result:'₹1,200 verified', caption:'6 sample visits · Example total', badge:'Illustrative', note:'Owners can check verified payments and the day’s visits.', link:'/staff', action:'Open owner workspace'},
];
let selected=0, timer=null, playing=false;
function displayPreview(i) {
  selected=i;
  const p=previews[i];
  document.querySelectorAll('[data-preview]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.preview===p.role)));
  $('explorer-stage').innerHTML=`<span class="explorer-overline">0${i+1} / 04 · ${p.label.toUpperCase()}</span><h3>${p.title}</h3>
    <div class="explorer-message"><span>${icon('mic')}</span><div><small>YOU SAY</small><b>“${p.command}”</b></div></div>
    <div class="explorer-result"><span class="explorer-result-icon">${icon(p.ico)}</span><div><small>Example workspace</small><strong>${p.result}</strong><span>${p.caption}</span></div><span class="explorer-badge">${p.badge}</span></div><p class="explorer-note">${p.note}</p>`;
  document.querySelectorAll('.explorer-progress i').forEach((bar,n)=>bar.classList.toggle('on',n<=i));
  const link=$('explorer-open');
  link.href=guideDemo?'/experience':'/staff';
  link.removeAttribute('target');
  link.innerHTML=(guideDemo?'Experience this visit':'Open clinic workspace')+' '+icon('arrowR');
}
function stopJourney() {
  clearInterval(timer);timer=null;playing=false;
  $('explorer-play').innerHTML=icon('play')+' Play the journey';
}
document.querySelectorAll('[data-preview]').forEach(b=>b.onclick=()=>{stopJourney();displayPreview(previews.findIndex(p=>p.role===b.dataset.preview));});
$('explorer-play').onclick=()=>{
  if(playing)return stopJourney();
  playing=true;displayPreview(0);
  $('explorer-play').innerHTML=icon('pause')+' Pause journey';
  timer=setInterval(()=>{if(selected===previews.length-1)stopJourney();else displayPreview(selected+1);},4500);
};
displayPreview(0);
Promise.all([fetch('/api/status').then(r=>r.json()),fetch('/api/patient/demo/status').then(r=>r.json()).catch(()=>({enabled:false}))]).then(([s,d]) => {
  if($('live-t')) $('live-t').textContent = s.live ? `Voice live${s.keys.llm ? ' · AI on' : ' · rules mode'}` : 'Typed mode';
  if (!s.live) $('live')?.classList.add('off');
  if (!s.demo || !d.enabled) {
    for (const id of ['nav-demo', 'hero-demo']) $(id)?.remove();
  } else {
    $('demo-section').hidden = false;
  }
  patientDemo=!!d.enabled;guideDemo=!!s.demo;
  if(s.demo){$('journey-invite').hidden=false;}
  else {document.querySelectorAll('[data-experience-link]').forEach(a=>a.hidden=true); $('explorer-open').href='/staff';}

  if(patientDemo) $('patient-demo-link').href='/app#/demo';
  else { $('patient-demo-link').textContent='Open patient sign-in'; document.querySelector('.demo-patient-role .demo-role-label').hidden=true; }
  displayPreview(selected);
}).catch(() => { if($('live-t')) $('live-t').textContent = 'Offline'; $('live')?.classList.add('off'); });

// Registration.
const form = $('reg-form');
const FIELDS = ['clinic_name', 'contact_name', 'mobile', 'city', 'locality', 'doctors', 'daily_patients', 'contact_pref', 'email', 'consent'];
const radio = (name) => form.querySelector(`input[name="${name}"]:checked`)?.value || '';

form.addEventListener('change', (e) => {
  if (e.target.name === 'contact_pref') $('email-hint').textContent = e.target.value === 'email' ? '(required for email contact)' : '(optional)';
});

function showErrors(fields = {}) {
  for (const f of FIELDS) {
    const msg = fields[f] || '';
    $(`e-${f}`).textContent = msg;
    const input = $(f);
    if (input) { input.classList.toggle('invalid', !!msg); input.setAttribute('aria-invalid', msg ? 'true' : 'false'); }
  }
  const first = FIELDS.find((f) => fields[f]);
  if (first) (form.querySelector(`[name="${first}"]`) || $(first))?.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('reg-submit');
  const fd = new FormData(form);
  const body = {
    clinic_name: fd.get('clinic_name'), contact_name: fd.get('contact_name'), mobile: fd.get('mobile'),
    city: fd.get('city'), locality: fd.get('locality'),
    doctors: radio('doctors'), daily_patients: radio('daily_patients'), contact_pref: radio('contact_pref'),
    email: fd.get('email'), specialty: fd.get('specialty'), current_software: fd.get('current_software'),
    languages: fd.getAll('languages'), best_time: fd.get('best_time'), message: fd.get('message'),
    consent: $('consent').checked, website: fd.get('website'), started_at: startedAt,
    source: new URLSearchParams(location.search).get('utm_source') || document.referrer.split('/')[2] || null,
  };
  $('reg-err').hidden = true;
  btn.disabled = true; btn.classList.add('loading');
  try {
    const r = await fetch('/api/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.status === 400 && data.fields) { showErrors(data.fields); return; }
    if (!r.ok) { $('reg-err').textContent = data.error || 'Could not register right now. Please try again.'; $('reg-err').hidden = false; return; }
    showErrors({});
    const box = $('reg-box');
    box.innerHTML = `<div class="card done" role="status" tabindex="-1">${icon('checkCircle')}<h3>Thanks for registering.</h3><p class="muted">Our team will contact you on your preferred channel.</p>${data.ref ? `<p class="small muted">Your reference number</p><span class="ref"></span>` : ''}<p class="small muted">No account has been created. Keep this number if you'd like to quote it when we call.</p></div>`;
    if (data.ref) box.querySelector('.ref').textContent = data.ref;
    box.querySelector('.done').focus();
  } catch {
    $('reg-err').textContent = 'You seem to be offline. Please check your connection and try again.'; $('reg-err').hidden = false;
  } finally { btn.disabled = false; btn.classList.remove('loading'); }
});

// Illustrative transformations: no pretend writes, timings or savings.
const transformations={
 patient:['▤','A paper register and an uncertain queue','Repeat your details, collect a token and wait for your name.','One conversation. One digital token.','Your appointment appears in the clinic and on your phone.','Registration is connected'],
 delay:['◷','Doctor late. Everyone needs an update.','Review the calendar, find new times and work through every affected patient.','One command. A proposed new schedule.','Review real available slots, confirm the changes and see the patient’s updated appointment.','Calendar and patient stay in sync'],
 doctor:['✎','Notes, paper prescriptions and re-entry','Listen, examine, then spend attention documenting the visit.','Speak the instruction. Review the draft.','The assigned clinician edits and approves before anything reaches the patient.','The clinician stays in control'],
 owner:['▥','Registers and payment totals in separate places','Manually compare clinic visits and collections when the day ends.','Ask for the clinic’s actual report.','See completed consultations, pending bills and verified collections together.','Operations and billing connect']
};
document.querySelectorAll('[data-transform]').forEach(b=>b.addEventListener('click',()=>{
 const x=transformations[b.dataset.transform];if(!x)return;
 document.querySelectorAll('[data-transform]').forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
 ['before-icon','before-title','before-desc','after-title','after-desc','after-value'].forEach((id,i)=>$(id).textContent=x[i]);
}));
const card=$('invite-card'), toggle=$('invite-toggle');
function invite(open){card.hidden=!open;toggle.setAttribute('aria-expanded',String(open));}
toggle.addEventListener('click',()=>invite(card.hidden));
for(const id of ['invite-close','invite-later','invite-explore']) $(id).addEventListener('click',()=>invite(false));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!card.hidden){invite(false);toggle.focus();}});
