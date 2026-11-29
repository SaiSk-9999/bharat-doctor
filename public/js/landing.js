// Landing page: icons, live status, demo panel (demo servers only), clinic registration.
import { icon } from '/js/icons.js';

for (const el of document.querySelectorAll('[data-i]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.i));

const $ = (id) => document.getElementById(id);
const startedAt = Date.now();


let patientDemo = false;
Promise.all([fetch('/api/status').then(r=>r.json()),fetch('/api/patient/demo/status').then(r=>r.json()).catch(()=>({enabled:false}))]).then(([s,d]) => {
  if($('live-t')) $('live-t').textContent = s.live ? `Voice live${s.keys.llm ? ' · AI on' : ' · rules mode'}` : 'Typed mode';
  if (!s.live) $('live')?.classList.add('off');
  if (!s.demo || !d.enabled) {
    for (const id of ['nav-demo', 'hero-demo']) $(id)?.remove();
  } else {
    $('demo-section').hidden = false;
  }
  patientDemo=!!d.enabled;
  if(s.demo){$('journey-invite').hidden=false;}
  else {document.querySelectorAll('[data-experience-link]').forEach(a=>a.hidden=true);}

  if(patientDemo) $('patient-demo-link').href='/app#/demo';
  else { $('patient-demo-link').textContent='Open patient sign-in'; document.querySelector('.demo-patient-role .demo-role-label').hidden=true; }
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

const card=$('invite-card'), toggle=$('invite-toggle');
function invite(open){card.hidden=!open;toggle.setAttribute('aria-expanded',String(open));}
toggle.addEventListener('click',()=>invite(card.hidden));
for(const id of ['invite-close','invite-later','invite-explore','invite-start']) $(id).addEventListener('click',()=>invite(false));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!card.hidden){invite(false);toggle.focus();}});
