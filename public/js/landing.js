// Marketing pages: public watch mode, optional live demo, and registration navigation.
import { icon } from '/js/icons.js';

for (const el of document.querySelectorAll('[data-i]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.i));

const $ = (id) => document.getElementById(id);
// Keep campaign attribution when the primary CTA opens the registration page.
const utm = new URLSearchParams(location.search).get('utm_source');
if (utm && utm.toLowerCase() !== 'chatgpt.com') for (const link of document.querySelectorAll('a[href="/register"]')) {
  link.href = '/register?' + new URLSearchParams({utm_source: utm});
}
if (location.hash === '#register') location.replace('/register' + location.search);
if (location.hash === '#demo-section' && !$('demo-section')) location.replace('/explore' + location.search + '#demo-section');


let patientDemo = false;
Promise.all([fetch('/api/status').then(r=>r.json()),fetch('/api/patient/demo/status').then(r=>r.json()).catch(()=>({enabled:false}))]).then(([s,d]) => {
  if($('live-t')) $('live-t').textContent = s.live ? `Voice live${s.keys.llm ? ' · AI on' : ' · rules mode'}` : 'Typed mode';
  if (!s.live) $('live')?.classList.add('off');
  // Watch mode is always available. Only independent live roles depend on the demo server.
  if ($('demo-section')) {
    $('demo-section').hidden = !(s.demo && d.enabled);
    $('demo-unavailable').hidden = s.demo && d.enabled;
  }
  patientDemo=!!d.enabled;
  if (s.demo) { if ($('journey-invite')) $('journey-invite').hidden=false; }
  else {document.querySelectorAll('[data-experience-link]').forEach(a=>a.hidden=true);}

  if ($('patient-demo-link')) {
    if (patientDemo) $('patient-demo-link').href='/app#/demo';
    else { $('patient-demo-link').textContent='Open patient sign-in'; document.querySelector('.demo-patient-role .demo-role-label').hidden=true; }
  }
}).catch(() => { if($('live-t')) $('live-t').textContent = 'Offline'; $('live')?.classList.add('off'); });

const card=$('invite-card'), toggle=$('invite-toggle');
function invite(open){card.hidden=!open;toggle.setAttribute('aria-expanded',String(open));}
toggle?.addEventListener('click',()=>invite(card.hidden));
for(const id of ['invite-close','invite-later','invite-explore','invite-start']) $(id)?.addEventListener('click',()=>invite(false));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&card&&!card.hidden){invite(false);toggle.focus();}});
