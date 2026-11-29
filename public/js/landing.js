// Landing page: icons, live status, demo panel (demo servers only), film facade, clinic registration.
import { icon } from '/js/icons.js';

for (const el of document.querySelectorAll('[data-i]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.i));

const $ = (id) => document.getElementById(id);
const startedAt = Date.now();

fetch('/api/status').then((r) => r.json()).then((s) => {
  $('live-t').textContent = s.live ? `Voice live${s.keys.llm ? ' · AI on' : ' · rules mode'}` : 'Typed mode';
  if (!s.live) $('live').classList.add('off');
  if (!s.demo) {
    // Real (non-demo) server: no demo panel, and demo links fall back to the film.
    for (const id of ['nav-demo', 'hero-demo']) $(id)?.remove();
  } else {
    $('demo-section').hidden = false;
  }
}).catch(() => { $('live-t').textContent = 'Offline'; $('live').classList.add('off'); });

// Film: load YouTube only when the visitor presses play (privacy-enhanced domain).
const playFilm = () => {
  const b = $('film-btn');
  if (b.querySelector('iframe')) return;
  // referrerpolicy: the page sends "same-origin" everywhere else (no referrer leaves the site), but
  // YouTube's embedded player needs to see where it was loaded from or it refuses to play (Error 153).
  // This exposes only our origin to this one iframe, nothing else about the visit.
  b.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/ptpuvGFVUK0?autoplay=1&rel=0" title="Bharat Doctor: 90-second film" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="origin"></iframe>';
};
$('film-btn').addEventListener('click', playFilm);
$('hero-film').addEventListener('click', () => setTimeout(playFilm, 400));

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
