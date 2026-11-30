// Marketing pages: demo availability and registration navigation.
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
  // Demo sign-in links are enabled only in the fictional demo.
  if ($('demo-section')) {
    $('demo-section').hidden = !(s.demo && d.enabled);
    $('demo-unavailable').hidden = s.demo && d.enabled;
  }
  patientDemo=!!d.enabled;

  if ($('patient-demo-link')) {
    if (patientDemo) $('patient-demo-link').href='/app#/demo';
    else { $('patient-demo-link').textContent='Open patient sign-in'; document.querySelector('.demo-patient-role .demo-role-label').hidden=true; }
  }
}).catch(() => { if($('live-t')) $('live-t').textContent = 'Offline'; $('live')?.classList.add('off'); });

// Close the mobile disclosure when an in-page section is chosen.
const homeMenu = document.querySelector('.home-menu');
homeMenu?.addEventListener('click', e => {
  if (e.target.closest('a')) homeMenu.open = false;
});
homeMenu?.addEventListener('keydown', e => {
  if (e.key === 'Escape') { homeMenu.open = false; homeMenu.querySelector('summary')?.focus(); }
});
