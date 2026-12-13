import './learn.js';
import { openBharatDoctor } from './assistant-drawer.js';
function guideReturnToLanding(){try{return sessionStorage.getItem('bd-guide-return')==='landing'}catch{return false}}
// Patient & family app: Today · Medicines · Visits · Notices. Approved content only.
import { brandMark, brandLockup, voiceWave } from './voice-visual.js';
import { api, html, mount, ic, $, $$, delegate, esc, raw, live, debounce, toast, toastError, busy, initials, speakBrowser, stopSpeaking, VOICE_AUDIO_TIMEOUT_MS, dateLabel, time12, playB64, thinkingTone } from './core.js';
import { createRecorder } from './voice.js';
import { spokenBookingChoice } from './spoken-choice.js';
import { tr } from './patient-i18n.js';
import { guide } from './role-guide.js';
let walkthrough = null;

const root = $('#root');
const sheetHost = document.createElement('div');
sheetHost.id = 'patient-sheet-host';
root.after(sheetHost);
const PATIENT_VIEWS = ['today', 'appointments', 'meds', 'visits', 'notices'];
const S = { me: null, lang: 'en-IN', view: 'today', data: {}, offline: false, unread: 0, sheet: null, playing: null };
const t = (k, v) => tr(S.lang, k, v);
const LANGS = [['te-IN', 'తెలుగు'], ['hi-IN', 'हिन्दी'], ['kn-IN', 'ಕನ್ನಡ'], ['en-IN', 'English']];
const LOCALE = { 'te-IN': 'te-IN', 'hi-IN': 'hi-IN', 'kn-IN': 'kn-IN', 'en-IN': 'en-IN' };
const day = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(LOCALE[S.lang], { ...opts, timeZone: 'UTC' });
const hm = (ms) => new Date(ms).toLocaleTimeString(LOCALE[S.lang], { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (S.me?.current && S.view === 'today') draw(); });
window.addEventListener('online', () => { if (S.me?.current) refresh(); });
window.addEventListener('offline', () => { if (S.me?.current) { S.offline = true; draw(); } });

async function boot() {
  resetPatientView();
  S.redraw = null;
  const hash = location.hash.replace(/^#\/?/, '');
  if (hash === 'demo') return enterDemo();
  if (hash.startsWith('h/')) return handoff(hash.slice(2));
  try {
    S.me = await api('/api/patient/me');
  } catch (err) {
    if (err.status === 401) return login();
    return offlineShell(err);
  }
  S.lang = S.me.current?.lang || S.lang || navigatorLang();
  if (!S.me.current) return pickPerson();
  if (S.me.needsPin) return setPin();
  start();
}
const navigatorLang = () => ({ te: 'te-IN', hi: 'hi-IN', kn: 'kn-IN' })[navigator.language?.slice(0, 2)] || 'en-IN';

// ---------- First launch: kiosk QR handoff ----------
async function handoff(token) {
  S.lang = navigatorLang();
  history.replaceState(null, '', '/app#/today');
  try {
    const out = await api('/api/patient/handoff', { method: 'POST', body: { token } });
    S.me = await api('/api/patient/me');
    S.lang = S.me.current?.lang || S.lang;
    toast(t('connectedTitle'), 'success');
    if (out.needsPin) return setPin();
    start();
  } catch (err) {
    authShell(html`<h1>${t('codeProblem')}</h1><p class="muted">${err.message}</p><div class="box"><button class="p-btn primary block" data-act="toLogin">${t('signIn')}</button></div>`);
  }
}

// ---------- Sign in (phone + PIN) ----------
function authShell(content) {
  const c = S.me?.clinic;
  mount(root, html`<div class="p-auth"><div class="patient-auth-brand">${brandLockup()}</div>${c ? html`<div class="mark">${c.logo ? raw(`<img src="${esc(c.logo)}" alt="" style="width:100%;height:100%;object-fit:cover">`) : initials(c.name)}</div>` : html`<div class="mark">${ic('heart', 'l')}</div>`}
    ${content}<div class="row" style="gap:6px;flex-wrap:wrap;justify-content:center">${LANGS.map(([l, n]) => html`<button class="chip-btn" data-act="setLangLocal" data-l="${l}" aria-pressed="${S.lang === l}">${n}</button>`)}</div></div>`);
}
async function enterDemo() {
  history.replaceState(null,'','/app#/today');
  authShell(html`<h1>Opening your demo</h1><p role="status">Preparing a fictional patient profile…</p>`);
  try {
    await api('/api/patient/demo',{method:'POST',body:{}});
    await boot();
  } catch (err) {
    if (err.status === 409) { toast(err.message); return boot(); }
    return login(err.message);
  }
}
async function login(err = '') {
  S.redraw = null;
  let clinic = null;
  try { clinic = (await api('/api/kiosk/status')).clinic; } catch { /* offline */ }
  try { S.otp = await api('/api/patient/otp/status'); } catch { S.otp = null; }
  S.me = { clinic };
  let demo = false;
  try { demo = (await api('/api/patient/demo/status')).enabled; } catch { /* offline */ }
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const phone = (q.get('phone') || '').replace(/\D/g, '').slice(0, 10);
  S.lang = S.lang || navigatorLang();
  authShell(html`<h1>${clinic?.name || ''}</h1>${S.otp?.defaultPinLast4 ? '' : html`<p class="muted">${t('pinHint')}</p>`}
    ${demo ? html`<div class="patient-demo-entry"><span class="directory-kicker">INTERACTIVE DEMO</span><h2>Try Bharat Doctor</h2><p class="muted small">No mobile number or PIN needed. Explore with a new fictional patient.</p><button class="p-btn primary block" data-act="enterDemo">${ic('play')} Explore as demo patient</button></div><p class="small muted">Or sign in to your existing account</p>` : ''}
    <form class="box" data-form="login" autocomplete="off">
      <div class="field"><label for="lp">${t('phone')}</label><input id="lp" class="input phone" inputmode="numeric" maxlength="10" value="${phone}" required></div>
      <div class="field"><label for="lpin">${t('pin')}</label><input id="lpin" class="input phone" inputmode="numeric" maxlength="4" type="password" autocomplete="current-password" required></div>
      <p class="err" role="alert">${err}</p>
      ${S.otp?.defaultPinLast4 ? html`<p class="small muted">${t('pinHintLast4')}</p>` : ''}
      <button class="p-btn primary block" type="submit">${t('signIn')}</button>
      ${S.otp?.usable ? html`<button type="button" class="p-btn block" data-act="otpGo" data-p="signin">${t('newHere')}</button>
        <button type="button" class="btn ghost" data-act="otpGo" data-p="reset">${t('forgotPin')}</button>` : html`<p class="small muted">${t('forgot')}</p>`}</form>`);
  if (!demo || phone) (phone ? $('#lpin') : $('#lp'))?.focus();
}

function pickPerson() {
  authShell(html`<h1>${t('whoAreYou')}</h1><div class="people">${S.me.people.map((p) => html`<button data-act="pick" data-id="${p.id}"><span class="avatar">${initials(p.name)}</span>${p.name}</button>`)}</div>`);
}

function setPin(step = 1, first = '', err = '') {
  authShell(html`<h1>${step === 1 ? t('setPin') : t('pinAgain')}</h1><p class="muted">${t('pinWhy')}</p>
    <form class="box" data-form="pin" data-step="${step}" data-first="${first}"><input id="np" class="input phone" inputmode="numeric" maxlength="4" type="password" autocomplete="new-password" required pattern="\\d{4}">
    <p class="err" role="alert">${err}</p><button class="p-btn primary block" type="submit">${t('save')}</button></form>`);
  $('#np')?.focus();
}


// ---------- Phone verification (sign up on a new phone, sign in on a new device, forgot PIN) ----------
const O = { purpose: 'signin', phone: '', challenge: null, proof: null };
function otpPhone(purpose = O.purpose, err = '') {
  O.purpose = purpose;
  S.redraw = () => otpPhone(purpose, err);
  authShell(html`<h1>${purpose === 'reset' ? t('resetTitle') : t('signUpTitle')}</h1>
    <form class="box" data-form="otpPhone" autocomplete="off">
      <div class="field"><label for="op">${t('phone')}</label><input id="op" class="input phone" inputmode="numeric" maxlength="10" value="${O.phone}" required></div>
      <p class="err" role="alert">${err}</p>
      <button class="p-btn primary block" type="submit">${t('getCode')}</button>
      <button type="button" class="btn ghost" data-act="toLogin">${t('back')}</button></form>`);
  $('#op')?.focus();
}
function otpCode(err = '') {
  S.redraw = () => otpCode(err);
  const c = O.challenge;
  authShell(html`<h1>${t('enterCode')}</h1><p class="muted">${t('codeFor', { p: c.phoneMasked })}</p>
    ${c.mode === 'demo' ? html`<p class="small muted">${t('demoCodeHint')}</p>` : ''}
    <form class="box" data-form="otpCode" autocomplete="off">
      <input id="oc" class="input phone" inputmode="numeric" maxlength="4" autocomplete="one-time-code" aria-label="${t('enterCode')}" required>
      <p class="err" role="alert">${err}</p>
      <button class="p-btn primary block" type="submit">${t('verify')}</button>
      <button type="button" class="btn ghost" data-act="otpResend">${t('newCode')}</button></form>`);
  $('#oc')?.focus();
}
function profileForm(err = '', mode = 'signup') {
  S.redraw = () => profileForm(err, mode);
  authShell(html`<h1>${mode === 'family' ? t('addFamily') : t('aboutPatient')}</h1><p class="muted">${mode === 'family' ? t('addFamilyHint') : t('aboutOnce')}</p>
    <form class="box" data-form="profile" data-mode="${mode}" autocomplete="off" style="text-align:left">
      <div class="field"><label for="pf-name">${t('fullName')}</label><input id="pf-name" class="input" maxlength="80" autocomplete="name" required></div>
      <div class="field"><label for="pf-age">${t('age')}</label><input id="pf-age" class="input" inputmode="numeric" maxlength="3" style="max-width:120px" required></div>
      <div class="field"><span class="label">${t('gender')}</span><div class="row" style="gap:6px;flex-wrap:wrap">${[['female', 'female'], ['male', 'male'], ['other', 'otherG']].map(([v, k]) => html`<label class="chip-btn"><input type="radio" name="pf-g" value="${v}"> ${t(k)}</label>`)}</div></div>
      <div class="field"><label for="pf-lang">${t('prefLang')}</label><select id="pf-lang" class="input">${LANGS.map(([l, n]) => html`<option value="${l}" ${S.lang === l ? 'selected' : ''}>${n}</option>`)}</select></div>
      <p class="err" role="alert">${err}</p>
      <button class="p-btn primary block" type="submit">${mode === 'family' ? t('add') : t('createProfile')}</button>
      ${mode === 'family' ? html`<button type="button" class="btn ghost" data-act="backToApp">${t('back')}</button>` : ''}</form>`);
  $('#pf-name')?.focus();
}
const readProfile = () => ({ name: $('#pf-name').value, age: Number($('#pf-age').value), gender: $('input[name="pf-g"]:checked')?.value || null, lang: $('#pf-lang').value });
// The PIN is shown once, right after it is created.
function pinCreated(pin) {
  S.redraw = () => pinCreated(pin);
  authShell(html`<h1>${t('yourPinIs')}</h1><p style="font-size:40px;font-weight:800;letter-spacing:0.2em;font-variant-numeric:tabular-nums">${pin}</p>
    <p class="muted">${t('rememberPin')}</p><div class="box"><button class="p-btn primary block" data-act="afterPin">${t('continueBtn')}</button></div>`);
}
// New PIN after an OTP reset (no old PIN), or "Change PIN" from the profile while signed in.
function newPinForm(mode, step = 1, first = '', err = '') {
  S.redraw = () => newPinForm(mode, step, first, err);
  authShell(html`<h1>${step === 1 ? t('newPin') : t('pinAgain')}</h1><p class="muted">${t('changePinHint')}</p>
    <form class="box" data-form="newPin" data-mode="${mode}" data-step="${step}" data-first="${first}"><input id="nnp" class="input phone" inputmode="numeric" maxlength="4" type="password" autocomplete="new-password" aria-label="${t('newPin')}" required>
    <p class="err" role="alert">${err}</p><button class="p-btn primary block" type="submit">${t('save')}</button>
    <button type="button" class="btn ghost" data-act="${mode === 'change' ? 'backToApp' : 'toLogin'}">${t('back')}</button></form>`);
  $('#nnp')?.focus();
}
function profileSheet() {
  sheet(() => html`<h2>${t('profile')}</h2>
    <p class="small muted">${t('people')}</p>
    <div class="stack" style="gap:8px;margin:8px 0 14px">${S.me.people.map((p) => html`<button class="p-btn block" data-act="pick" data-id="${p.id}" ${p.id === S.me.current?.id ? 'aria-current="true"' : ''} style="justify-content:flex-start;gap:10px"><span class="avatar">${initials(p.name)}</span>${p.name}${p.id === S.me.current?.id ? html` <span class="small muted">· ${t('current')}</span>` : ''}</button>`)}</div>
    <div class="stack" style="gap:8px">
      ${S.me.demoGuest ? '' : html`<button class="p-btn block" data-act="addFamily">${ic('plus', 's')} ${t('addFamily')}</button>
      <button class="p-btn block" data-act="changePin">${ic('lock', 's')} ${t('changePin')}</button>`}
      <button class="btn ghost" data-act="signOut">${ic('logout', 's')} ${t('signOut')}</button>
      <button class="btn ghost" data-act="closeSheet">${t('back')}</button></div>`);
}

function offlineShell(err) {
  authShell(html`<h1>${t('offline')}</h1><p class="muted">${err.message}</p><button class="p-btn primary" onclick="location.reload()">${ic('refresh')}</button>`);
}

// ---------- Main app ----------
let stopLive = null;
function start() {
  S.view = (location.hash.replace(/^#\/?/, '').split('/')[0]) || 'today';
  if (!PATIENT_VIEWS.includes(S.view)) S.view = 'today';
  document.documentElement.lang = S.lang.slice(0, 2);
  stopLive?.();
  stopLive = live('/api/patient/events', onLive, (ok) => { S.offline = !ok && !navigator.onLine; });
  refresh();
}
const onLive = debounce((e) => {
  if (e.type === 'voiceCredits') void updatePatientVoice().then(draw);
  if (e.type === 'notice' && document.hidden && Notification?.permission === 'granted') {
    navigator.serviceWorker?.ready.then((r) => r.showNotification(S.me.clinic.name, { body: t('notices'), icon: '/icons/icon-192.png', tag: 'bd' })).catch(() => {});
  }
  refresh();
}, 300);

document.addEventListener('bd:assistant-record-saved', () => { if (S.me?.current) refresh(); });

async function refresh() {
  const current = S.me;
  if (!current?.current) return;
  try {
    const v = S.view;
    const [main, today] = await Promise.all([
      v === 'today' || v === 'appointments' ? null : api(`/api/patient/${v === 'meds' ? 'meds' : v === 'visits' ? 'visits' : 'notices'}`),
      api('/api/patient/today'),
    ]);
    if (S.me !== current) return;
    S.data.today = today;
    S.unread = today.unread;
    if (main) S.data[v] = main;
    S.data.updatedAt = Date.now();
    S.offline = false;
  } catch (err) {
    if (S.me !== current) return;
    if (err.status === 401) { resetPatientView(); return login(); }
    if (err.status === 409) { resetPatientView(); return boot(); }
    S.offline = true;
  }
  draw();
}
function draw() {
  const c = S.me.clinic;
  const p = S.me.current;
  if (S.me.demo && !walkthrough) walkthrough = guide('patient');
  const views = { today: viewToday, appointments: viewAppointments, meds: viewMeds, visits: viewVisits, notices: viewNotices };
  mount(root, html`
    <header class="p-head"><a class="patient-product" href="/" aria-label="Bharat Doctor home">${brandMark()}</a><div class="mark">${c.logo ? raw(`<img src="${esc(c.logo)}" alt="">`) : initials(c.name)}</div>
      <div class="cl"><b class="ellipsis">${c.name}</b><button class="who-btn" data-act="profile" aria-label="${t('profile')}">${ic('user', 's')} ${p.name} · ${S.me.people.length > 1 ? t('switch') : t('profile')}</button></div>
      <button class="btn ghost icon patient-notices" data-act="go" data-v="notices" aria-label="${t('notices')}${S.unread ? ` (${S.unread})` : ''}" title="${t('notices')}" aria-current="${S.view === 'notices' ? 'page' : 'false'}">${ic('bell')}${S.unread ? html`<span class="dot" aria-hidden="true">${S.unread}</span>` : ''}</button>
      ${!S.me.experienceGuest ? html`<button class="btn ghost icon" type="button" data-bd-learn="patient" aria-haspopup="dialog" aria-label="Help &amp; Learn">${ic('help','s')}</button>` : ''}
      <button class="btn ghost icon" data-act="signOut" aria-label="${t('signOut')}" title="${t('signOut')}">${ic('logout')}</button>
      <label class="sr-only" for="lang">${t('language')}</label><select id="lang" data-onchange="lang">${LANGS.map(([l, n]) => html`<option value="${l}" ${S.lang === l ? 'selected' : ''}>${n}</option>`)}</select></header>
    <main class="p-main ${S.view === 'today' ? 'patient-home' : ''}" id="main">${S.offline ? html`<div><span class="off-badge">${ic('wifiOff', 's')} ${t('offline')}${S.data.updatedAt ? ` · ${t('updated', { t: hm(S.data.updatedAt) })}` : ''}</span></div>` : ''}
      ${S.me.demoGuest ? html`<div class="patient-demo-banner">${ic('help','s')} <span><b>Demo mode</b> · Fictional records only. Book a visit and find ${p.name} in the clinic workspace.</span>${S.me.experienceGuest ? html`<a href="${guideReturnToLanding()?'/#resume-story':'/experience'}">Return to the guided experience →</a>` : ''}</div>` : ''}
      ${S.view === 'today' ? html`<section class="p-welcome"><div><div class="p-overline">${t('homeNav')}</div><h1>${t('hello', { name: String(p.name || '').trim().split(/\s+/)[0] })}</h1><p>${t('homeIntro')}</p></div><span class="p-welcome-mark">${brandMark()}</span></section>
      <button class="assistant-card patient-assistant" data-act="askOpen" aria-haspopup="dialog">
        <span class="assistant-card-icon">${brandMark()}${voiceWave()}</span><span class="assistant-card-copy"><small>${t('assistantLabel')}</small><strong>Bharat Doctor</strong><span>${t('assistantHelp')}</span></span><span class="assistant-card-action">${S.me.voice?.status === 'credits_exhausted' ? t('assistantPaused') : S.me.voice?.stt ? t('assistantTap') : t('assistantAsk')} ${ic('arrowR','s')}</span></button>
      ${S.me.demo && walkthrough ? walkthrough.paint() : ''}
      <div class="p-direct-actions" aria-label="${t('careOverview')}">
        <button data-act="book"><span>${ic('calendar')}</span><b>${t('bookVisit')}</b>${ic('chevR','s')}</button>
        <button data-act="go" data-v="visits"><span>${ic('file')}</span><b>${t('recordsNav')}</b>${ic('chevR','s')}</button>
        <button data-act="go" data-v="meds"><span>${ic('pill')}</span><b>${t('meds')}</b>${ic('chevR','s')}</button>
      </div>
      <section class="p-home-section"><h2 class="p-section-title">${t('careOverview')}</h2><div class="p-care-grid">${viewToday()}</div></section>` : html`<section class="p-view-heading"><h1>${t(({appointments:'appointmentsNav',meds:'careNav',visits:'recordsNav',notices:'notices'})[S.view] || 'homeNav')}</h1></section>${(views[S.view] || viewToday)()}`}</main>
    <nav class="p-nav" aria-label="Main">${[['today', 'home', 'homeNav'], ['appointments', 'calendar', 'appointmentsNav'], ['assistant', 'mic', 'ask'], ['meds', 'pill', 'careNav'], ['visits', 'file', 'recordsNav']].map(([v, i, label]) => v === 'assistant' ? html`<button class="patient-nav-agent" data-act="askOpen" aria-haspopup="dialog" aria-label="${t('askTitle')}"><span class="patient-agent-orb">${ic('mic')}</span><span>${t('assistantNav')}</span></button>` : html`<a href="#/${v}" data-act="go" data-v="${v}" aria-current="${S.view === v ? 'page' : 'false'}">${ic(i)}<span>${t(label)}</span></a>`)}</nav>
    `);
  if (!S.sheet && sheetHost.firstChild) { sheetHost.replaceChildren(); root.inert = false; }
  root.inert = !!S.sheet;
}

// ---------- Today ----------
function viewToday() {
  const d = S.data.today;
  if (!d) return html`<div class="skel" style="height:180px;border-radius:18px"></div>`;
  const a = d.appointments[0];
  const out = [];
  if (a) out.push(apptCard(a, d.today));
  if (d.appointments.length > 1 || d.cancelled.length) out.push(html`<button class="p-btn" data-act="go" data-v="appointments">${ic('calendar')} ${t('appointmentsNav')}</button>`);
  if (!a) out.push(html`<div class="p-card p-visit-card"><span class="p-card-icon">${ic('calendar','l')}</span><h2>${t('noVisit')}</h2><button class="p-btn ghost" data-act="go" data-v="appointments">${t('appointmentsNav')} ${ic('chevR','s')}</button></div>`);

  if (d.rxReadyToday) out.push(html`<div class="p-card" style="border-color:#B3CDF4;background:var(--primary-soft)"><h2>${ic('checkCircle')} ${t('rxReady')}</h2><p class="muted">${d.rxReadyToday.doctor}</p>
    <button class="p-btn primary block" data-act="go" data-v="visits">${ic('volume')} ${t('listenRx')}</button></div>`);
  if (d.nextMeds) out.push(html`<div class="p-card"><div class="slot-h"><span class="ill ${d.nextMeds.slot}">${ic({ m: 'sun', a: 'afternoon', n: 'moon' }[d.nextMeds.slot], 'l')}</span><div><b>${t(d.nextMeds.slot)}</b><div class="muted small">${time12(d.nextMeds.time)}</div></div></div>
    ${d.nextMeds.meds.map((m) => medRow(m, d.nextMeds.slot))}</div>`);
  for (const r of d.runningOut) out.push(html`<div class="p-card" style="border-color:var(--critical-line);background:var(--critical-soft)"><div class="p-row">${ic('alert', 'l')}<div class="grow"><b>${r.drug} ${r.strength}</b><div class="small">${t('runningOut', { n: r.daysLeft })}</div></div>
    <button class="p-btn" data-act="refill" data-rx="${r.rxId}" data-item="${r.item}" data-name="${r.drug} ${r.strength}">${t('boughtMore')}</button></div></div>`);
  out.push(html`<div class="p-card p-share-card"><span class="p-card-icon">${ic('upload','l')}</span><h2>${t('addFor')}</h2><div class="p-row" style="flex-wrap:wrap">
    <label class="p-btn">${ic('image')} ${t('addReport')}<input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" class="sr-only" data-onchange="upload"></label>
    <button class="p-btn" data-act="voiceNote">${ic('mic')} ${t('recordVoice')}</button></div></div>`);
  out.push(installCard());
  return out;
}

function viewAppointments() {
  const d = S.data.today;
  if (!d) return html`<div class="skel" style="height:160px;border-radius:18px"></div>`;
  return [
    ...d.appointments.map((appointment) => apptCard(appointment, d.today)),
    ...d.cancelled.map((appointment) => html`<div class="p-card"><div class="p-row">${ic('ban')}<div>
      <b>${t('cancelled')}</b><div class="muted small">${appointment.doctor} · ${day(appointment.date)} · ${appointment.label}${appointment.reason ? ` · ${appointment.reason}` : ''}</div>
    </div></div></div>`),
    html`<div class="p-card"><button class="p-btn primary block" data-act="book">${ic('plus')} ${t('bookVisit')}</button></div>`,
  ];
}

function apptCard(a, today) {
  const w = a.wait;
  const st = w?.status;
  const dsKey = st ? `ds_${st.status}` : null;
  const moved = a.movedFrom && (a.needsConfirmation || a.moveReason);
  return html`<section class="p-card hero ${a.urgent ? 'urgent' : ''}" aria-label="${t('token')} ${a.token}">
    ${a.urgent ? html`<div class="q-pill">${ic('alert')}<b style="font-size:18px">${t('urgentAppt')}</b></div>` : ''}
    <div class="tok-big"><span class="n">${a.token}</span><span class="l">${t('token')}</span></div>
    <div><b style="font-size:20px">${a.doctor}</b><div class="muted">${a.date === today ? t('dayToday') : day(a.date)} · ${t('slot')} ${a.label}</div></div>
    ${a.status === 'with_doctor' ? html`<div class="q-pill">${ic('stethoscope')}<b>${t('withDoctor')}</b></div>`
      : w?.position ? html`<div class="q-pill">${ic('users')}<div><b>${w.ahead === 0 ? t('next') : t('inLine', { n: w.ahead })}</b>${w.wait_min > 0 ? html`<div class="small" style="opacity:.9">${t('wait', { m: w.wait_min })} · ${t('estimate')}</div>` : ''}</div></div>` : ''}
    ${dsKey && a.date === today ? html`<div class="small" style="opacity:.92">${ic('clock', 's')} ${t(dsKey, { m: st.delay_min })}</div>` : ''}
    ${moved && a.needsConfirmation ? html`<div class="p-card moved" style="color:var(--ink)"><b>${t('moved')} · ${t('confirmNeeded')}</b>
      <div><span class="old">${day(a.movedFrom.date)} ${time12(a.movedFrom.time)}</span></div><div class="new">${day(a.date)} · ${a.label}</div>
      <div class="p-row" style="flex-wrap:wrap"><button class="p-btn primary" data-act="confirmMove" data-id="${a.id}">${ic('check')} ${t('ok')}</button><button class="p-btn" data-act="pickTime" data-id="${a.id}">${t('pickAnother')}</button></div></div>`
      : moved ? html`<div class="q-pill">${ic('calendar')}<div><b style="font-size:16px">${t('moved')}</b><div class="small"><span style="text-decoration:line-through;opacity:.8">${time12(a.movedFrom.time)}</span> → ${a.label}</div></div>
        <button class="p-btn white" style="margin-left:auto;min-height:44px" data-act="pickTime" data-id="${a.id}">${t('pickAnother')}</button></div>` : ''}
    ${a.status !== 'with_doctor' ? qrBlock(a) : ''}
    ${a.canCancel && !moved ? html`<div class="p-row" style="flex-wrap:wrap"><button class="p-btn white" data-act="pickTime" data-id="${a.id}">${t('pickAnother')}</button><button class="p-btn white" data-act="cancelAppt" data-id="${a.id}">${t('cancelVisit')}</button></div>` : ''}
  </section>`;
}
// Expandable "Show my QR": the visit QR the desk scans (opaque code, no personal data). Loaded only when opened.
function qrBlock(a) {
  const q = S.qr?.[a.id];
  if (!q) return html`<button class="p-btn white" data-act="showQr" data-id="${a.id}" aria-expanded="false">${ic('qr', 's')} ${t('showQr')}</button>`;
  return html`<div class="p-card" style="color:var(--ink);text-align:center;display:grid;gap:8px;justify-items:center">
    ${q === 'loading' ? html`<div class="skel" style="width:200px;height:200px;border-radius:12px"></div>`
      : q.error ? html`<p class="small">${q.error}</p>`
      : html`<div style="width:min(220px,70vw);background:#fff;padding:8px;border-radius:12px" aria-label="${t('showQr')}">${raw(q.svg)}</div>
        <b style="font-size:18px">${t('token')} ${a.token}</b><p class="small" style="color:var(--ink-2);opacity:1">${q.checkedIn || a.checkedIn ? t('checkedInNote') : t('qrHint')}</p>`}
    <button class="p-btn" data-act="hideQr" data-id="${a.id}" aria-expanded="true">${t('hideQr')}</button></div>`;
}

function installCard() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let dismissed = false;
  try { dismissed = localStorage.getItem('bd_install_dismissed') === '1'; } catch { /* ignore */ }
  if (standalone || dismissed) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(navigator.userAgent);
  if (!ios && !android && !deferredInstall) return '';
  return html`<div class="p-card install-card"><h2>${ic('smartphone')} ${t('install')}</h2>${ios ? html`<p>${t('installIOS')}</p>` : !deferredInstall ? html`<p>${t('installAndroid')}</p>` : ''}
    <div class="p-row">${!ios && deferredInstall ? html`<button class="p-btn primary" data-act="install">${ic('download')} ${t('installBtn')}</button>` : ''}<button class="p-btn ghost" data-act="dismissInstall">${t('dismiss')}</button></div></div>`;
}

// ---------- Medicines ----------
function medRow(m, slot) {
  const sub = [m.count === 1 ? '' : `× ${m.count}`, t(m.food), t('dayOf', { d: m.courseDay, n: m.days })].filter(Boolean).join(' · ');
  let btn;
  if (m.state === 'taken') btn = html`<div style="text-align:right"><span class="take done">${ic('check')} ${t('takenAt', { t: hm(m.takenAt) })}</span>${m.canUndo ? html`<br><button class="undo" data-act="undo" data-rx="${m.rxId}" data-item="${m.item}" data-slot="${slot}">${t('undo')}</button>` : ''}</div>`;
  else if (m.state === 'later') btn = html`<button class="take later" data-act="take" data-rx="${m.rxId}" data-item="${m.item}" data-slot="${slot}">${t('takeIt')}</button>`;
  else btn = html`<button class="take" data-act="take" data-rx="${m.rxId}" data-item="${m.item}" data-slot="${slot}">${ic('check')} ${t('takeIt')}</button>`;
  return html`<div class="med">${ic('pill', 'l')}<div class="grow"><div class="nm">${m.drug} ${m.strength}</div><div class="sub">${sub}${m.state === 'not_marked' ? html` · <span style="color:var(--caution)">${t('notMarked')}</span>` : ''}</div></div>${btn}</div>`;
}

function viewMeds() {
  const d = S.data.meds;
  if (!d) return html`<div class="skel" style="height:220px;border-radius:18px"></div>`;
  if (!d.groups.length) return html`<div class="p-card"><div class="empty">${ic('pill')}<h3>${t('noMeds')}</h3><p>${t('noMedsSub')}</p></div></div>`;
  return [
    ...d.groups.map((g) => html`<section class="p-card"><div class="slot-h"><span class="ill ${g.slot}">${ic({ m: 'sun', a: 'afternoon', n: 'moon' }[g.slot], 'l')}</span><div class="grow"><b>${t(g.slot)}</b><div class="muted small">${time12(g.time)}</div></div></div>
      ${g.meds.map((m) => medRow(m, g.slot))}</section>`),
    html`<section class="p-card"><h2>${ic('clipboard')} ${t('supply')}</h2>${d.supply.map((s) => html`<div class="supply ${s.alert ? 'alert' : ''}"><div class="grow"><b>${s.drug} ${s.strength}</b>
      <div class="small ${s.alert ? '' : 'muted'}">${s.alert ? t('runningOut', { n: s.daysLeft }) : t('lastsUntil', { d: day(s.lastsUntil, { day: 'numeric', month: 'short' }) })}</div></div>
      <button class="p-btn" style="min-height:44px;font-size:15px" data-act="refill" data-rx="${s.rxId}" data-item="${s.item}" data-name="${s.drug} ${s.strength}">${t('boughtMore')}</button></div>`)}</section>`,
    d.adherence ? html`<section class="p-card"><div class="p-row">${ic('checkCircle', 'l')}<div class="grow"><b>${t('adherence', { a: d.adherence.taken, b: d.adherence.scheduled })}</b><div class="small muted">${t('selfReported')}</div></div><b style="font-size:24px">${d.adherence.percent}%</b></div>
      <div class="p-meter"><i style="width:${d.adherence.percent}%"></i></div></section>` : '',
    html`<button class="p-btn ghost" data-act="times">${ic('clock')} ${t('changeTimes')}</button>`,
  ];
}

// ---------- Visits ----------
const FOOD = (f) => t(['after', 'before', 'any'].includes(f) ? f : 'foodUnspecified');
function viewVisits() {
  const d = S.data.visits;
  if (!d) return html`<div class="skel" style="height:220px;border-radius:18px"></div>`;
  const out = d.visits.map((v, i) => html`<section class="p-card"><div class="p-row"><div class="grow"><b style="font-size:18px">${day(v.date, { day: 'numeric', month: 'long', year: 'numeric' })}</b><div class="muted small">${v.doctor} · ${v.speciality || ''}</div></div>${v.versions > 1 ? html`<span class="badge teal">${t('updatedRx')}</span>` : ''}</div>
    ${v.complaint ? html`<div class="small"><span class="muted">${t('problem')}:</span> ${v.complaint}</div>` : ''}
    ${v.rx ? html`
      ${player(v.rx, i === 0)}
      <div class="rx-lines">${v.rx.items.map((it) => {
        const c = String(it.dose_pattern).split('-').map(Number);
        return html`<div class="rx-line"><span class="pill">${ic('pill', 's')}</span><div><b>${it.drug} ${it.strength}</b><div class="dose-chips">${['m', 'a', 'n'].map((k, j) => (c[j] ? html`<span>${t(k)} ${c[j] === 0.5 ? '½' : c[j]}</span>` : ''))}<span>${FOOD(it.food)}</span><span>${t('days', { n: it.days })}</span></div></div></div>`;
      })}</div>
      ${v.rx.advice ? html`<div class="small"><b>${t('advice')}:</b> ${v.rx.advice}</div>` : ''}${v.rx.tests ? html`<div class="small"><b>${t('tests')}:</b> ${v.rx.tests}</div>` : ''}
      ${v.rx.follow_up_date ? html`<div class="small"><b>${t('followUp')}:</b> ${day(v.rx.follow_up_date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>` : ''}
      ${v.sharedNotes.map((n) => html`<div class="small">${ic('edit', 's')} ${n.text}</div>`)}
      <a class="p-btn ghost p-print" href="/print/rx/${v.rx.id}" target="_blank" rel="noopener">${ic('printer')} ${t('print')}</a>` : ''}
  </section>`);
  if (!out.length) out.push(html`<div class="p-card"><div class="empty">${ic('file')}<h3>${t('noVisits')}</h3></div></div>`);
  if (d.uploads.length) out.push(html`<section class="p-card"><h2>${ic('file')} ${t('reports')}</h2>${d.uploads.map((u) => html`<div class="p-row" style="padding:6px 0;border-top:1px solid var(--line-2)">${ic(u.kind === 'voice' ? 'mic' : u.kind === 'pdf' ? 'file' : 'image')}
    <div class="grow"><b class="small">${u.title || u.kind}</b><div class="xs muted">${t('notVerified')} · ${new Date(u.created_at).toLocaleDateString(LOCALE[S.lang], { day: 'numeric', month: 'short' })}</div>${u.transcript ? html`<div class="small">“${u.transcript}”</div>` : ''}</div>
    ${u.kind !== 'voice' ? html`<a class="p-btn ghost" style="min-height:40px" href="/api/patient/uploads/${u.id}/file" target="_blank" rel="noopener">${ic('eye', 's')}</a>` : ''}</div>`)}</section>`);
  return out;
}

// ---------- Talking prescription player ----------
// States: idle → loading → (preparing) → playing ⇄ paused → ended; failed / offline / phone (device voice).
// "Ready" is claimed only when the audio really loads; a failure never hides the written prescription.
const fmtT = (x) => (Number.isFinite(x) ? `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}` : '0:00');
function player(rx, featured) {
  const P = S.pl?.rxId === rx.id ? S.pl : { state: 'idle' };
  const st = P.state;
  const busy = st === 'loading' || st === 'preparing';
  const sub = { idle: t('tapPlay'), loading: t('loadingVoice'), preparing: t('voiceNotReady'), playing: '', paused: t('tapPlay'), ended: t('heardAll'), phone: t('phoneVoice'), failed: P.msg || t('playFailed'), offline: t('voiceOffline'), unavailable: t('noVoice') }[st] || '';
  const hasAudio = ['playing', 'paused', 'ended'].includes(st);
  return html`<div class="player ${st}" role="group" aria-label="${t('listenRx')}">
    <button class="pp" data-act="play" data-id="${rx.id}" aria-label="${st === 'playing' ? 'Pause' : t('listenRx')}" ${busy ? 'aria-busy="true"' : ''}>${busy ? html`<span class="pspin" aria-hidden="true"></span>` : ic(st === 'playing' ? 'pause' : st === 'ended' ? 'refresh' : 'play')}</button>
    <div class="grow"><b>${t('listenRx')}</b>
      <div class="small ${['failed', 'offline', 'unavailable'].includes(st) ? 'pl-err' : 'muted'}" role="status" aria-live="polite">${sub}</div>
      ${hasAudio ? html`<div class="pl-track"><div class="bar"><i id="bar-${rx.id}" style="width:${P.dur ? (P.cur / P.dur) * 100 : 0}%"></i></div><span class="xs muted num" id="time-${rx.id}">${fmtT(P.cur)} / ${fmtT(P.dur)}</span></div>
        <div class="pl-tools"><button class="p-btn ghost sm" data-act="replay" data-id="${rx.id}">${ic('refresh', 's')} ${t('replay')}</button><button class="p-btn ghost sm" data-act="speed" data-id="${rx.id}" aria-label="${t('speed')}">${t('speed')} ${P.rate || 1}×</button></div>` : ''}
      ${['failed', 'offline'].includes(st) ? html`<div class="pl-tools"><button class="p-btn ghost sm" data-act="retryVoice" data-id="${rx.id}">${ic('refresh', 's')} ${t('retry')}</button></div>` : ''}</div></div>
    <details class="p-details" ${featured || ['failed', 'offline', 'unavailable', 'playing', 'phone'].includes(st) ? 'open' : ''}><summary>${ic('eye', 's')} ${t('readIt')}</summary><p lang="${(rx.voice.lang || 'en').slice(0, 2)}" style="font-size:18px;line-height:1.55">${rx.voice.text || ''}</p></details>`;
}

let audioEl = null;
let pollTimer = null;
let audioEpoch = 0;
let languageUpdate = Promise.resolve();
const setPl = (patch) => { S.pl = { ...(S.pl || {}), ...patch }; draw(); };
function stopAudio() {
  audioEpoch++;
  clearTimeout(pollTimer);
  if (audioEl) { audioEl.onerror = null; audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); }
  audioEl = null;
  stopSpeaking();
}
const rxText = (rxId) => S.data.visits?.visits.find((x) => x.rx?.id === rxId)?.rx?.voice;

async function play(rxId) {
  if (S.pl?.rxId === rxId && audioEl) {
    if (S.pl.state === 'playing') { audioEl.pause(); return; }
    if (S.pl.state === 'ended') audioEl.currentTime = 0;
    audioEl.play().catch(() => setPl({ state: 'failed', msg: t('playFailed') }));
    return;
  }
  stopAudio();
  const epoch = audioEpoch;
  const lang = S.lang;
  S.pl = { rxId, state: 'loading', rate: S.pl?.rate || 1 };
  draw();
  if (!navigator.onLine) return fallbackVoice(rxId, 'offline');
  const started = Date.now();
  const check = async () => {
    await languageUpdate;
    if (audioEpoch !== epoch) return;
    let v;
    try { v = await api(`/api/patient/rx/${rxId}/voice`); } catch (err) {
      if (audioEpoch === epoch) return fallbackVoice(rxId, err.code === 'offline' ? 'offline' : 'failed');
      return;
    }
    if (audioEpoch !== epoch) return;
    if (v.lang !== lang) return fallbackVoice(rxId, 'failed');
    if (v.status === 'ready' && v.url) return loadAudio(rxId, v.url);
    if (v.status === 'preparing' || v.status === 'pending') {
      if (Date.now() - started > 60000) return fallbackVoice(rxId, 'failed');
      setPl({ state: 'preparing' });
      pollTimer = setTimeout(check, 2000);
      return;
    }
    return fallbackVoice(rxId, v.status === 'unavailable' ? 'unavailable' : 'failed');
  };
  check();
}

function loadAudio(rxId, url) {
  const a = new Audio();
  audioEl = a;
  a.preload = 'auto';
  a.playbackRate = S.pl.rate || 1;
  let counted = false;
  const guard = setTimeout(() => { if (audioEl === a && S.pl?.state === 'loading') { stopAudio(); fallbackVoice(rxId, 'failed'); } }, 20000);
  a.onloadedmetadata = () => { if (audioEl === a) S.pl.dur = a.duration; };
  a.ontimeupdate = () => {
    if (audioEl !== a) return;
    S.pl.cur = a.currentTime; S.pl.dur = a.duration;
    const b = $(`#bar-${rxId}`); if (b && a.duration) b.style.width = `${(a.currentTime / a.duration) * 100}%`;
    const tl = $(`#time-${rxId}`); if (tl) tl.textContent = `${fmtT(a.currentTime)} / ${fmtT(a.duration)}`;
  };
  a.onplaying = () => {
    clearTimeout(guard);
    if (audioEl !== a) return;
    if (!counted) { counted = true; api(`/api/patient/rx/${rxId}/played`, { method: 'POST' }).catch(() => {}); } // counts real playback only
    setPl({ state: 'playing' });
  };
  a.onpause = () => { if (audioEl === a && S.pl.state === 'playing' && !a.ended) setPl({ state: 'paused' }); };
  a.onended = () => { if (audioEl === a) setPl({ state: 'ended', cur: a.duration }); };
  a.onerror = () => { clearTimeout(guard); if (audioEl === a) { audioEl = null; fallbackVoice(rxId, 'failed'); } };
  a.src = url;
  a.play().catch((err) => { if (audioEl === a && err.name === 'NotAllowedError') setPl({ state: 'paused' }); });
}

// No playable audio: say why, keep the text, and use the phone's own voice only if it has this language.
async function fallbackVoice(rxId, why) {
  const v = rxText(rxId);
  const epoch = audioEpoch;
  if (why !== 'offline' && v?.text && v.lang === S.lang && 'speechSynthesis' in window) {
    setPl({ state: 'phone' });
    const ok = await speakBrowser(v.text, v.lang);
    if (audioEpoch !== epoch) return;
    if (ok) return setPl({ state: 'ended' });
  }
  setPl({ state: why, msg: why === 'failed' ? t('playFailed') : null });
}

// ---------- Notices ----------
function viewNotices() {
  const d = S.data.notices;
  if (!d) return html`<div class="skel" style="height:200px;border-radius:18px"></div>`;
  if (S.unread) api('/api/patient/notices/read', { method: 'POST' }).then(() => { S.unread = 0; }).catch(() => {});
  if (!d.notices.length) return html`<div class="p-card"><div class="empty">${ic('bell')}<h3>${t('noNotices')}</h3></div></div>`;
  const ICON = { booked: 'calendar', moved: 'calendar', delay: 'clock', cancelled: 'ban', rx: 'file', medicine: 'pill', running_out: 'alert', followup: 'calendar', turn: 'users' };
  return html`<section class="p-card">${d.notices.map((n) => html`<div class="notice ${n.read_at ? '' : 'unread'}"><span class="ic">${ic(ICON[n.type] || 'bell')}</span><div class="grow"><b>${n.title}</b><div class="small">${n.body}</div>
    <div class="xs muted">${new Date(n.created_at).toLocaleString(LOCALE[S.lang], { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</div>
    ${n.type === 'rx' ? html`<button class="p-btn ghost" style="min-height:40px;padding:6px 0" data-act="go" data-v="visits">${ic('volume', 's')} ${t('listenRx')}</button>` : ''}
    ${n.type === 'moved' && !n.resolved_at ? html`<button class="p-btn ghost" style="min-height:40px;padding:6px 0" data-act="go" data-v="today">${t('pickAnother')} →</button>` : ''}</div></div>`)}</section>`;
}

// ---------- Sheets: refill, times, pick a time, voice note, book ----------
// Repainting an open sheet keeps its scroll position and doesn't replay the slide-up animation.
function sheet(content, { focus = true, assistant = false } = {}) {
  const prev = sheetHost.querySelector('.sheet');
  const active = document.activeElement;
  const restoreInput = active?.id === 'ask-in' && prev?.contains(active);
  const draft = restoreInput ? active.value : '';
  const top = prev?.scrollTop || 0;
  S.sheet = content;
  root.inert = true;
  if (!prev) mount(sheetHost, html`<div class="scrim" data-act="closeSheet"></div><div class="sheet" role="dialog" aria-modal="true"></div>`);
  const panel = sheetHost.querySelector('.sheet');
  panel.classList.toggle('assistant-sheet', assistant);
  panel.setAttribute('aria-label', assistant ? 'Bharat Doctor' : t('appointmentsNav'));
  mount(panel, content());
  panel.scrollTop = top;
  const input = panel.querySelector('input');
  if (restoreInput && input && !input.disabled) { input.value = draft; input.focus({ preventScroll: true }); }
  else if (focus && !prev) input?.focus({ preventScroll: true });
}
function stopAssistant() {
  A.open = false; A.epoch++; A.state = 'idle';
  askRec.release(); stopPatientSpeech();
}
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && S.sheet) closeSheet(); });
const closeSheet = () => {
  if (A.open) stopAssistant();
  else stopPatientSpeech();
  S.sheet = null;
  sheetHost.replaceChildren();
  root.inert = false;
};

async function pickTime(id) {
  let days = null;
  let sel = null;
  const paint = () => sheet(() => html`<h2>${t('pickAnother')}</h2>${!days ? html`<div class="skel" style="height:120px"></div>` : days.map((dd) => html`<div><b>${day(dd.date)}</b>
    <div class="slots-pick" style="margin-top:6px">${dd.free.length ? dd.free.map((s) => html`<button data-act="selSlot" data-date="${dd.date}" data-time="${s.time}" aria-pressed="${sel?.date === dd.date && sel?.time === s.time}">${s.label}</button>`) : html`<span class="muted small">${t('noSlots')}</span>`}</div></div>`)}
    <div class="p-row"><button class="p-btn" data-act="closeSheet">${t('cancel')}</button><button class="p-btn primary grow" data-act="doReschedule" data-id="${id}" ${sel ? '' : 'disabled'}>${t('confirmTime')}</button></div>`);
  paint();
  try { days = (await api(`/api/patient/appointments/${id}/slots`)).days; } catch (err) { toastError(err); }
  paint();
  S.pickSel = (s) => { sel = s; paint(); };
  S.pickGet = () => sel;
}

// Calendar booking: doctor → day (next 14) → free time → optional reason → confirm. Only real free slots are shown;
// the clinic's walk-in share is held back by the server. Also used to confirm a Bharat Doctor voice proposal.
const BK = { opts: null, date: null, sel: null, reason: '', done: null, busy: false };
async function bookSheet(doctorId, preset = null) {
  Object.assign(BK, { opts: null, date: preset?.date || null, sel: preset || null, reason: BK.reason && preset ? BK.reason : '', done: null, busy: false, voiceSuccess: false });
  paintBook();
  const panel = sheetHost.querySelector('.sheet');
  const request = BK.request = Symbol('booking options');
  try {
    const opts = await api(`/api/patient/book/options${doctorId ? `?doctor=${doctorId}` : ''}`);
    if (!panel.isConnected || BK.request !== request) return;
    BK.opts = opts;
  } catch (err) {
    if (!panel.isConnected || BK.request !== request) return;
    toastError(err);
  }
  const days = BK.opts?.days || [];
  if (!BK.date || !days.some((d) => d.date === BK.date)) BK.date = (days.find((d) => d.free.length) || days[0])?.date || null;
  paintBook();
}
function paintBook() {
  const o = BK.opts;
  if (BK.done) {
    const a = BK.done;
    return sheet(() => html`<div style="display:grid;gap:12px;justify-items:center;text-align:center">${ic('checkCircle', 'xl')}<h2>${t('bookedTitle')}</h2>
      <div class="tok-big" style="color:var(--primary)"><span class="n">${a.token}</span><span class="l">${t('token')}</span></div>
      <b style="font-size:19px">${a.doctor}</b><div class="muted">${day(a.date)} · ${a.label}</div><p class="small muted">${t('bookedSub')}</p>${A.voiceOutput ? html`<small class="muted">${A.voiceOutput}</small>` : ''}
      ${BK.voiceSuccess ? html`<div class="p-row"><button class="p-btn ghost" data-act="bookedStop">${t('stopSpeaking')}</button>
        ${A.lastSpeech ? html`<button class="p-btn ghost" data-act="bookedReplay">${t('replaySpeech')}</button>` : ''}</div>` : ''}</div>
      <div class="p-row"><button class="p-btn" data-act="closeSheet">${t('done')}</button><button class="p-btn primary grow" data-act="bookedQr" data-id="${a.id}">${ic('qr', 's')} ${t('showQr')}</button></div>`, { focus: false, assistant: !!BK.voiceSuccess });
  }
  const dd = o?.days.find((d) => d.date === BK.date);
  sheet(() => html`<h2>${t('bookVisit')}</h2>${!o ? html`<div class="skel" style="height:160px"></div>` : html`
    <div class="field"><label for="bk-doc">${t('doctor')}</label><select id="bk-doc" class="input lg" data-onchange="bookDoc">${o.doctors.map((d) => html`<option value="${d.id}" ${d.id === o.doctorId ? 'selected' : ''}>${d.name}${d.speciality ? ` · ${d.speciality}` : ''}</option>`)}</select></div>
    <div><b>${t('chooseDate')}</b><div class="date-strip" role="listbox" aria-label="${t('chooseDate')}">${o.days.map((x) => {
      const dt = new Date(`${x.date}T00:00:00+05:30`);
      const sub = !x.working ? t('closedDay') : x.free.length ? t('freeN', { n: x.free.length }) : t('fullDay');
      return html`<button role="option" data-act="bkDate" data-date="${x.date}" aria-selected="${x.date === BK.date}" ${x.free.length ? '' : 'disabled'}>
        <span class="xs">${dt.toLocaleDateString(LOCALE[S.lang], { weekday: 'short', timeZone: 'Asia/Kolkata' })}</span><b>${dt.toLocaleDateString(LOCALE[S.lang], { day: 'numeric', timeZone: 'Asia/Kolkata' })}</b><span class="xs">${sub}</span></button>`;
    })}</div></div>
    ${dd ? html`<div><b>${t('chooseTime')} · ${day(dd.date)}</b><div class="slots-pick" style="margin-top:6px">${dd.free.length ? dd.free.map((x) => html`<button data-act="selBook" data-date="${dd.date}" data-time="${x.time}" aria-pressed="${BK.sel?.date === dd.date && BK.sel?.time === x.time}">${x.label}</button>`) : html`<span class="muted small">${t('noSlots')}</span>`}</div>
      <p class="xs muted" style="margin-top:6px">${t('walkinNote')}</p></div>` : ''}
    <div class="field"><label for="bk-reason">${t('reasonOpt')}</label><input id="bk-reason" class="input lg" maxlength="200" autocomplete="off" value="${BK.reason}"></div>`}
    <div class="p-row"><button class="p-btn" data-act="closeSheet">${t('cancel')}</button><button class="p-btn primary grow" data-act="doBook" ${BK.sel && !BK.busy ? '' : 'disabled'}>${t('confirmBooking')}</button></div>`, { focus: false });
}
async function doBook(via = 'calendar', pick = BK.sel, doctorId = BK.opts?.doctorId) {
  if (!pick || BK.busy) return;
  BK.reason = $('#bk-reason')?.value ?? BK.reason;
  BK.busy = true;
  try {
    const r = await api('/api/patient/book', { method: 'POST', body: { doctorId, date: pick.date, time: pick.time, reason: BK.reason, via } });
    BK.done = r.appointment;
    paintBook();
    refresh();
  } catch (err) { toastError(err); if (BK.opts) paintBook(); }
  BK.busy = false;
}

function refillSheet(rx, item, name) {
  sheet(() => html`<h2>${name}</h2><div class="field"><label for="rq">${t('howMany')}</label><input id="rq" class="input lg num" inputmode="numeric" maxlength="4"></div>
    <div class="p-row"><button class="p-btn" data-act="closeSheet">${t('cancel')}</button><button class="p-btn primary grow" data-act="doRefill" data-rx="${rx}" data-item="${item}">${t('save')}</button></div>`);
}

function timesSheet() {
  const tm = S.data.meds?.times || { m: '08:00', a: '14:00', n: '21:00' };
  sheet(() => html`<h2>${t('changeTimes')}</h2>${['m', 'a', 'n'].map((k) => html`<div class="field"><label for="tm-${k}">${t(k)}</label><input id="tm-${k}" type="time" class="input lg" value="${tm[k]}"></div>`)}
    <div class="p-row"><button class="p-btn" data-act="closeSheet">${t('cancel')}</button><button class="p-btn primary grow" data-act="doTimes">${t('save')}</button></div>`);
}

const rec = createRecorder({ endSilenceMs: 2500, noSpeechMs: 10000, maxMs: 60000 });
function voiceSheet() {
  let state = 'idle';
  const paint = () => sheet(() => html`<h2>${t('recordVoice')}</h2><p class="muted small">${t('pinWhy') ? '' : ''}</p>
    <div style="display:grid;place-items:center;gap:10px"><button class="orb-mini mic-btn ${state === 'rec' ? 'listening' : state === 'busy' ? 'busy' : ''}" style="width:96px;height:96px" data-act="recVoice" aria-label="${t('recordVoice')}">${ic(state === 'rec' ? 'stop' : 'mic', 'xl')}</button>
    <b>${state === 'rec' ? t('recording') : state === 'busy' ? '…' : ''}</b></div><button class="p-btn" data-act="closeSheet">${t('cancel')}</button>`);
  paint();
  S.voiceRec = async () => {
    if (state === 'rec') { rec.stop(); return; }
    state = 'rec';
    paint();
    try {
      const r = await rec.listen({ maxMs: 60000 });
      if (r.silent || r.cancelled) { state = 'idle'; paint(); return; }
      state = 'busy';
      paint();
      await api('/api/patient/uploads/voice', { method: 'POST', raw: r.wav, headers: { 'Content-Type': 'audio/wav' } });
      toast(t('uploaded'), 'success');
      closeSheet();
      refresh();
    } catch (err) { state = 'idle'; toastError(err); paint(); }
  };
}

// ---------- Ask (voice or text): answers only from this patient's approved records ----------
const askRec = createRecorder({ endSilenceMs: 1400, noSpeechMs: 8000, maxMs: 20000 });
const A = { speechEpoch: 0, state: 'idle', res: null, heard: '', pick: null, busy: false, open: false, mode: 'voice', epoch: 0, micBroken: false };
function askSheet() {
  const paused = S.me.voice?.status === 'credits_exhausted';
  if (paused && !S.me.demo && !A.res) return sheet(() => html`<header class="assistant-dialog-head"><div class="assistant-brand-head">${brandMark()}<div><div class="assistant-eyebrow">${t('assistantLabel')}</div><h2>Bharat Doctor</h2></div></div><button class="btn ghost icon" data-act="closeSheet" aria-label="${t('cancel')}">${ic('x')}</button></header>
    <div class="assistant-stage assistant-paused"><div class="assistant-orb is-fallback">${ic('pause','xl')}</div><div class="assistant-status">${t('assistantPaused')}</div><p class="assistant-hint">${t('assistantManual')}</p><button class="p-btn primary" data-act="closeSheet">${t('assistantContinue')}</button><button class="p-btn ghost" data-act="askRetry">${t('assistantRetry')}</button></div>`, { assistant: true, focus: false });
  const voice = !!S.me.voice?.stt && !A.micBroken;
  const type = (!paused || S.me.demo) && (A.mode === 'type' || !voice);
  sheet(() => html`<header class="assistant-dialog-head"><div class="assistant-brand-head">${brandMark()}<div><div class="assistant-eyebrow">${t('assistantLabel')}</div><h2>Bharat Doctor</h2></div></div><button class="btn ghost icon" data-act="closeSheet" aria-label="${t('cancel')}">${ic('x')}</button></header>
    <div class="assistant-layout"><div class="assistant-stage ${A.res ? 'compact' : ''}" data-state="${A.state}">
      ${voice ? html`<button class="assistant-orb ${A.state === 'listening' ? 'is-listening' : A.state === 'thinking' ? 'is-working' : A.state === 'speaking' && A.audioStarted ? 'is-speaking' : ''}" data-act="askMic" aria-label="${t('assistantTap')}" ${A.state === 'thinking' ? 'disabled' : ''}>${ic(A.state === 'listening' ? 'stop' : A.state === 'speaking' ? 'volume' : 'mic', 'xl')}</button>` : html`<div class="assistant-orb is-fallback" aria-hidden="true">${ic('keyboard','xl')}</div>`}
      ${voiceWave()}<div class="assistant-status" role="status" aria-live="polite">${A.state === 'listening' ? t('askListening') : A.state === 'thinking' ? t('askThinking') : A.state === 'speaking' ? t(A.audioStarted ? 'assistantSpeaking' : 'assistantPreparing') : voice ? (type ? t('assistantTypeHint') : t('assistantTap')) : paused ? t('assistantPaused') : t('assistantFallback')}</div>
      ${A.hint ? html`<p class="assistant-hint">${A.hint}</p>` : ''}
      ${A.voiceOutput ? html`<small class="assistant-hint">${A.voiceOutput}</small>` : ''}
      ${A.state === 'speaking' ? html`<button data-act="askStop" class="p-btn ghost">${t('stopSpeaking')}</button>` :
        A.lastSpeech ? html`<button data-act="askReplay" class="p-btn ghost">${t('replaySpeech')}</button>` : ''}
      ${voice ? html`<button type="button" class="assistant-text-toggle" data-act="askToggleType">${ic('keyboard','s')} ${type ? t('assistantHide') : t('assistantType')}</button>` : ''}
    </div>
    <div class="assistant-work">${A.heard ? html`<p class="small muted" style="text-align:center">“${A.heard}”</p>` : ''}
    ${A.res ? html`<div class="p-card" style="background:${A.res.status === 'urgent' ? 'var(--critical-soft)' : 'var(--primary-soft)'};border-color:transparent">
      <p style="font-size:19px;font-weight:600" lang="${(A.res.lang || S.lang).slice(0, 2)}">${A.res.proposals?.length ? tr(A.locale, A.pick == null ? 'assistantSelect' : 'assistantConfirm') : A.res.text}</p>
      ${A.res.status === 'recorded' ? html`<span class="badge teal">${ic('check', 's')} ${t('noted')}</span>` : A.res.status === 'answer' && !['advice', 'book'].includes(A.res.intent) ? html`<span class="xs muted">${t('fromRecords')}</span>` : ''}
      ${A.res.proposals?.length ? html`<div class="slots-pick">${A.res.proposals.map((x, i) => html`<button data-act="askPick" data-i="${i}" aria-pressed="${A.pick === i}" ${A.state === 'thinking' ? 'disabled' : ''}>${i + 1}. ${day(x.date)} · ${x.label}</button>`)}</div>
        <button class="p-btn primary" data-act="askBook" ${A.pick == null || A.busy || A.state === 'thinking' ? 'disabled' : ''}>${ic('check')} ${t('confirmBooking')}</button>
        <button class="p-btn ghost" data-act="askDo">${t('otherTimes')} →</button>`
      : A.res.action ? html`<button class="p-btn primary" data-act="askDo">${A.res.action.type === 'play' ? html`${ic('play')} ${t('listenRx')}` : html`${ic('arrowR')} ${t('openIt')}`}</button>` : ''}
      ${A.res.status === 'urgent' ? html`<a class="p-btn" href="tel:108" style="background:var(--critical);color:#fff;border-color:var(--critical)">${ic('phone')} 108</a>` : ''}</div>` : ''}
    ${type ? html`<form class="p-row assistant-type-row" data-form="ask"><label class="sr-only" for="ask-in">${t('askType')}</label><input id="ask-in" class="input lg grow" placeholder="${t('askType')}" autocomplete="off" ${A.state === 'thinking' ? 'disabled' : ''}><button class="p-btn primary" ${A.state === 'thinking' ? 'disabled' : ''}>${t('askSend')}</button></form>` : ''}
    ${!A.res ? html`<div class="assistant-eyebrow">${t('assistantTry')}</div><div class="chips">${['q1', 'q3', 'q4', 'q5'].map((k) => html`<button class="chip-btn" data-act="askQ" data-q="${t(k)}">${t(k)}</button>`)}</div>` : html`<button class="p-btn ghost" data-act="askReset">${t('ask')} …</button>`}
    </div></div>`, { assistant: true, focus: false });
}
async function askSend(body) {
  if (!A.open || (S.me.voice?.status === 'credits_exhausted' && (!S.me.demo || body instanceof Blob)) || A.state === 'thinking') return;
  const epoch = A.epoch;
  askRec.cancel(); stopPatientSpeech();
  A.state = 'thinking'; A.hint = null; A.voiceOutput = null; A.lastSpeech = null;
  askSheet();
  thinkingTone(true);
  try {
    const voice = body instanceof Blob || A.mode === 'voice';
    const path = '/api/patient/ask?' + new URLSearchParams({ ...(voice ? { audio: 'deferred' } : { voice: '0' }), lang: A.locale || S.lang });
    const res = body instanceof Blob ? await api(path, { method: 'POST', raw: body, headers: { 'Content-Type': 'audio/wav' } }) : await api(path, { method: 'POST', body });
    if (!A.open || A.epoch !== epoch) return;
    A.res = res;
    A.locale = res.lang || A.locale;
    A.hint = null;
    A.pick = null;
    A.heard = res.heard || (body instanceof Blob ? '' : body.text || '');
    if (res.providerDown) { A.micBroken = true; A.mode = 'type'; A.state = 'idle'; A.hint = t('assistantFallback'); askSheet(); return; }
    A.state = voice && res.text ? 'speaking' : 'idle'; askSheet();
    if (A.state === 'speaking' && !await speakAnswer(res, res.text, res.lang || S.lang)) return;
    if (!A.open || A.epoch !== epoch) return;
    if (A.state === 'speaking') { A.state = 'idle'; askSheet(); }
    if (res.status === 'recorded') refresh();
    if (body instanceof Blob && res.action?.type === 'play') { await askDo(); return; }
    if (body instanceof Blob && res.status !== 'urgent' && !res.providerDown && A.state === 'idle') {
      await updatePatientVoice();
      if (A.open && A.epoch === epoch && A.mode === 'voice' && S.me.voice?.stt && A.state === 'idle') askListen();
    }
  } catch (err) { if (!A.open || A.epoch !== epoch) return; A.state = 'idle'; if (err.code === 'voice_credits_exhausted') await updatePatientVoice(); else if (err.code === 'key_not_set') A.micBroken = true; toastError(err); askSheet(); }
}
async function askListen() {
  if (!A.open || !S.me.voice?.stt || A.micBroken || A.busy || A.state === 'thinking') return;
  const epoch = A.epoch;
  if (askRec.active) { askRec.stop(); return; }
  if (A.state === 'listening') return;
  stopPatientSpeech();
  A.state = 'listening';
  askSheet();
  try {
    const r = await askRec.listen();
    if (!A.open || A.epoch !== epoch || r.cancelled) return;
    if (r.silent) { A.state = 'idle'; A.hint = t('assistantTap'); askSheet(); return; }
    A.endedAt = r.endedAt;
    if (A.res?.proposals?.length) await replyToBooking(r.wav, epoch);
    else await askSend(r.wav);
  } catch (err) { if (!A.open || A.epoch !== epoch) return; A.state = 'idle'; A.micBroken = true; A.mode = 'type'; toast(err.message, 'error'); askSheet(); $('#ask-in')?.focus(); }
}
function stopPatientSpeech() {
  A.speechEpoch++;
  A.audioStarted = false;
  A.speechRequest?.abort();
  stopSpeaking();
}

async function speakAnswer(result, text, lang = S.lang, { success = false } = {}) {
  const turn = ++A.speechEpoch;
  A.audioStarted = false;
  const valid = () => turn === A.speechEpoch && (A.open || (success && S.sheet));
  const line = result?.speechText || text;
  if (!line) return true;
  let audio = result?.audio;
  if (result?.speechTicket) {
    const controller = new AbortController();
    A.speechRequest = controller;
    const response = await api('/api/patient/voice/speech/' + encodeURIComponent(result.speechTicket), {
      method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(VOICE_AUDIO_TIMEOUT_MS)]),
    }).catch(() => null);
    if (A.speechRequest === controller) A.speechRequest = null;
    audio = response?.audio;
  }
  if (!valid()) return false;
  const markAudible = () => {
    if (!valid()) return;
    A.audioStarted = true;
    if (A.open) askSheet();
    if (A.endedAt != null) {
      performance.measure('bd.voice.patient-end-to-playback', { start: A.endedAt });
      A.endedAt = null;
    }
  };
  const setOutput = (label) => {
    A.voiceOutput = label;
    if (A.open) askSheet();
    else if (success) paintBook();
  };
  let timer;
  try {
    await Promise.race([(async () => {
      if (audio) {
        setOutput('Sarvam voice');
        if (await playB64(audio, markAudible)) return;
        if (!valid()) return;
      }
      A.audioStarted = false;
      setOutput('Device voice fallback');
      if (!await speakBrowser(line, lang, markAudible) && valid()) setOutput('Text response');
    })(), new Promise(resolve => { timer = setTimeout(() => { if (valid()) stopSpeaking(); resolve(); }, 25000); })]);
  } finally { clearTimeout(timer); }
  if (valid()) {
    A.audioStarted = false;
    A.lastSpeech = { audio, text: line, lang };
    if (success) paintBook();
  }
  return valid();
}
async function updatePatientVoice() {
  const current = S.me;
  try { const voice = await api('/api/patient/voice/status'); if (S.me === current) S.me.voice = voice; } catch { /* offline */ }
}
async function openPatientAssistant(sample = '') {
  if (!S.me.experienceGuest && S.me.voice?.status!=='credits_exhausted') {
    stopPatientSpeech();
    stopAudio();
    openBharatDoctor('patient',{task:typeof sample==='string'?sample:'',start:Boolean(S.me.voice?.stt)});
    return;
  }
  if (A.open) return;
  stopPatientSpeech();
  stopAudio();
  Object.assign(A, { open: true, epoch: A.epoch + 1, state: 'thinking', res: null, heard: '', pick: null, busy: false, hint: null, micBroken: false, voiceOutput: null, lastSpeech: null, endedAt: null, locale: S.lang, mode: S.me.voice?.stt ? 'voice' : 'type' });
  const epoch = A.epoch;
  askSheet();
  await updatePatientVoice();
  if (!A.open || A.epoch !== epoch) return;
  A.state = 'idle';
  A.mode = S.me.voice?.stt ? 'voice' : 'type';
  if (typeof sample === 'string' && sample) A.hint = sample;
  askSheet();
  if (A.mode === 'type' && typeof sample === 'string' && sample && $('#ask-in')) { $('#ask-in').value = sample; $('#ask-in').focus(); }
}
async function replyToBooking(input, epoch) {
  A.state = 'thinking'; A.hint = null; A.voiceOutput = null; A.lastSpeech = null; askSheet();
  try {
    const voice = input instanceof Blob || A.mode === 'voice';
    const replyUrl = '/api/patient/ask/reply?' + new URLSearchParams({
      lang: A.locale || S.lang, ...(A.res?.offerId ? { offer: A.res.offerId } : {}),
      ...(A.pick == null ? {} : { selected: A.pick }), ...(voice ? { audio: 'deferred' } : {}),
    });
    const reply = input instanceof Blob ? await api(replyUrl, { method: 'POST', raw: input, headers: { 'Content-Type':'audio/wav' } }) : await api(replyUrl, { method: 'POST', body: input });
    if (!A.open || A.epoch !== epoch) return;
    A.state = 'idle';
    A.heard = reply.heard || '';
    A.locale = reply.lang || A.locale;
    if (reply.providerDown) { A.micBroken = true; A.mode = 'type'; A.hint = t('assistantFallback'); askSheet(); return; }
    if (reply.answer) { A.res = reply.answer; A.pick = null; askSheet(); if (voice) await speakAnswer(reply, reply.answer.text, reply.answer.lang || S.lang); return; }
    if (reply.replacement) { A.res = reply.replacement; A.pick = null; }
    A.res.lang = reply.lang || A.res.lang || S.lang;
    const choice = reply.choice || (reply.replacement ? { kind: 'unclear' } : spokenBookingChoice(reply.heard, { count: A.res.proposals.length, selected: A.pick }));
    if (choice.kind === 'cancel') { A.res = null; A.pick = null; askSheet(); return; }
    if (choice.kind === 'confirm') return confirmAssistantBooking();
    if (choice.kind === 'select') {
      A.pick = choice.index;
      A.hint = '';
    } else A.hint = '';
    A.state = voice ? 'speaking' : 'idle'; askSheet();
    if (!voice || !await speakAnswer(reply, tr(A.locale, A.pick == null ? 'assistantSelect' : 'assistantConfirm'), A.res.lang || S.lang)) return;
    if (!A.open || A.epoch !== epoch || A.state !== 'speaking') return;
    A.state = 'idle'; askSheet();
    await updatePatientVoice();
    if (input instanceof Blob && A.open && A.epoch === epoch && S.me.voice?.stt && A.mode === 'voice') askListen();
  } catch (err) { if (!A.open || A.epoch !== epoch) return; A.state = 'idle'; if (err.code === 'voice_credits_exhausted') await updatePatientVoice(); toastError(err); askSheet(); }
}
async function confirmAssistantBooking() {
  const x = A.res?.proposals?.[A.pick];
  const replyLang = A.res?.lang || S.lang;
  if (!x || A.busy) return;
  stopPatientSpeech(); askRec.cancel(); A.busy = true; A.state = 'thinking'; askSheet();
  const epoch = A.epoch;
  try {
    const booking = { doctorId: x.doctorId, date: x.date, time: x.time, via: 'voice', offerId: A.res?.offerId };
    const voice = A.mode === 'voice';
    const path = '/api/patient/book' + (voice ? '?' + new URLSearchParams({ audio: 'deferred', lang: replyLang }) : '');
    const r = await api(path, { method: 'POST', body: booking }).catch((err) => {
      if (err.code !== 'offline' && err.code !== 'already_booked_day') throw err;
      return api(path, { method: 'POST', body: { ...booking, recover: true } });
    });
    if (!A.open || A.epoch !== epoch) { refresh(); return; }
    A.busy = false; stopAssistant(); A.voiceOutput = null; A.lastSpeech = null;
    BK.done = r.appointment; BK.opts = null; BK.voiceSuccess = true; paintBook(); refresh();
    if (voice) void speakAnswer(r, tr(replyLang, 'bookedTitle'), replyLang, { success: true });
  } catch (err) { if (!A.open || A.epoch !== epoch) return; A.busy = false; A.state = 'idle';
    if (err.code === 'offline' || err.code === 'booking_unconfirmed' || err.code === 'booking_offer_expired' || err.code === 'slot_unavailable') {
      A.res = null; A.pick = null;
      A.hint = err.code === 'booking_offer_expired' || err.code === 'slot_unavailable' ? err.message : 'Could not verify the booking. Check your appointments before trying again.';
      refresh();
    } else toastError(err);
    askSheet();
  }
}
async function askDo() {
  const a = A.res?.action;
  if (!a || A.state === 'thinking') return;
  stopPatientSpeech();
  if (a.type === 'play') {
    closeSheet();
    S.view = 'visits'; history.replaceState(null, '', '#/visits');
    await refresh();
    play(a.rxId);
  } else if (a.type === 'book') { const id = A.res?.proposals?.[0]?.doctorId; closeSheet(); bookSheet(id); }
  else if (a.type === 'upload') { closeSheet(); S.view = 'today'; await refresh(); $('input[data-onchange=upload]')?.click(); }
  else if (a.type === 'view') { closeSheet(); S.view = a.view; history.replaceState(null, '', `#/${a.view}`); refresh(); }
}

// ---------- Actions ----------
// Shared phones: sign out removes the session AND every saved copy of records on this device.
function clearDeviceCopies() {
  try { Object.keys(localStorage).filter((k) => /^bd_\d+_/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch { /* storage unavailable */ }
}
function resetPatientView() {
  closeSheet();
  stopAudio();
  stopLive?.();
  stopLive = null;
  clearDeviceCopies();
  Object.assign(S, { me: null, data: {}, pl: null, qr: null, sheet: null, unread: 0 });
}
delegate(document.body, {
  signOut: async () => {
    if (!confirm(t('signOut') + '?')) return;
    stopAudio();
    await api('/api/patient/logout', { method: 'POST' }).catch(() => {});
    resetPatientView();
    history.replaceState(null, '', '/app#/login');
    login();
  },
  guideOpen: () => { walkthrough?.open(); draw(); },
  guideDismiss: () => { walkthrough?.dismiss(); draw(); },
  guideNext: () => { walkthrough?.next(); draw(); },
  guideBack: () => { walkthrough?.back(); draw(); },
  guideAction: b => { if (b.dataset.target === 'voice') openPatientAssistant(b.dataset.sample); else if (PATIENT_VIEWS.includes(b.dataset.target)) { S.view=b.dataset.target; history.replaceState(null,'','#/'+S.view); draw(); refresh(); } },
  askOpen: openPatientAssistant,
  askRetry: async () => { await updatePatientVoice(); A.micBroken = false; A.mode = S.me.voice?.stt ? 'voice' : 'type'; askSheet(); },
  askToggleType: () => { if (A.state === 'thinking') return; askRec.cancel(); stopPatientSpeech(); A.state = 'idle'; A.mode = A.mode === 'type' ? 'voice' : 'type'; askSheet(); if (A.mode === 'type') $('#ask-in')?.focus(); },
  askMic: () => askListen(),
  askStop: () => { stopPatientSpeech(); A.state = 'idle'; askSheet(); },
  askReplay: async () => {
    const last = A.lastSpeech;
    if (!last || A.state !== 'idle') return;
    askRec.cancel(); A.state = 'speaking'; askSheet();
    if (await speakAnswer(last, last.text, last.lang)) { A.state = 'idle'; askSheet(); }
  },
  askQ: (b) => askSend({ text: b.dataset.q }),
  askDo: () => askDo(),
  askReset: () => { askRec.cancel(); stopPatientSpeech(); A.epoch++; A.state = 'idle'; A.res = null; A.heard = ''; askSheet(); },
  go: (b) => { if (A.open) closeSheet(); S.view = b.dataset.v; history.replaceState(null, '', `#/${S.view}`); S.sheet = null; window.scrollTo(0, 0); draw(); refresh(); },
  enterDemo: () => enterDemo(),
  toLogin: () => login(),
  showQr: async (b) => {
    const id = Number(b.dataset.id);
    S.qr = { ...(S.qr || {}), [id]: 'loading' }; draw();
    try { S.qr[id] = await api(`/api/patient/appointments/${id}/qr`); } catch (err) { S.qr[id] = { error: err.message }; }
    draw();
  },
  hideQr: (b) => { delete S.qr[Number(b.dataset.id)]; draw(); },
  otpGo: (b) => { O.phone = $('#lp')?.value.replace(/\D/g, '').slice(0, 10) || O.phone; otpPhone(b.dataset.p); },
  otpResend: () => otpPhone(O.purpose),
  afterPin: () => { history.replaceState(null, '', '/app#/today'); boot(); },
  profile: async () => { try { S.me = await api('/api/patient/me'); } catch { /* keep the cached profile */ } profileSheet(); },
  addFamily: () => { closeSheet(); stopLive?.(); profileForm('', 'family'); },
  changePin: () => { closeSheet(); stopLive?.(); newPinForm('change'); },
  backToApp: () => boot(),
  // Language chips on sign-in screens: redraw the current step instead of starting over.
  setLangLocal: (b) => { S.lang = b.dataset.l; if (S.redraw) S.redraw(); else boot(); },
  pick: async (b) => { try { await api('/api/patient/select', { method: 'POST', body: { patientId: Number(b.dataset.id) } }); boot(); } catch (err) { toastError(err); } },
  switchPerson: async () => { S.me = await api('/api/patient/me'); if (S.me.people.length > 1) pickPerson(); },
  take: (b) => busy(b, async () => {
    try { await api('/api/patient/meds/taken', { method: 'POST', body: { rxId: Number(b.dataset.rx), item: Number(b.dataset.item), slot: b.dataset.slot } }); refresh(); } catch (err) { toastError(err); }
  }),
  undo: async (b) => { try { await api('/api/patient/meds/undo', { method: 'POST', body: { rxId: Number(b.dataset.rx), item: Number(b.dataset.item), slot: b.dataset.slot, date: S.data.today?.today } }); refresh(); } catch (err) { toastError(err); } },
  refill: (b) => refillSheet(b.dataset.rx, b.dataset.item, b.dataset.name),
  doRefill: async (b) => { try { await api('/api/patient/meds/refill', { method: 'POST', body: { rxId: Number(b.dataset.rx), item: Number(b.dataset.item), quantity: Number($('#rq').value) } }); closeSheet(); refresh(); } catch (err) { toastError(err); } },
  times: () => timesSheet(),
  doTimes: async () => { try { await api('/api/patient/meds/times', { method: 'POST', body: { m: $('#tm-m').value, a: $('#tm-a').value, n: $('#tm-n').value } }); closeSheet(); refresh(); } catch (err) { toastError(err); } },
  closeSheet: () => { rec.cancel(); askRec.cancel(); stopSpeaking(); closeSheet(); },
  confirmMove: async (b) => { try { await api(`/api/patient/appointments/${b.dataset.id}/confirm`, { method: 'POST' }); refresh(); } catch (err) { toastError(err); } },
  pickTime: (b) => pickTime(Number(b.dataset.id)),
  selSlot: (b) => S.pickSel({ date: b.dataset.date, time: b.dataset.time }),
  doReschedule: async (b) => { const s = S.pickGet(); try { await api(`/api/patient/appointments/${b.dataset.id}/reschedule`, { method: 'POST', body: s }); closeSheet(); refresh(); } catch (err) { toastError(err); } },
  book: () => bookSheet(),
  bkDate: (b) => { BK.reason = $('#bk-reason')?.value ?? BK.reason; BK.date = b.dataset.date; BK.sel = null; paintBook(); },
  selBook: (b) => { BK.reason = $('#bk-reason')?.value ?? BK.reason; BK.sel = { date: b.dataset.date, time: b.dataset.time }; paintBook(); },
  doBook: () => doBook('calendar'),
  bookedStop: () => stopPatientSpeech(),
  bookedReplay: () => {
    const last = A.lastSpeech;
    if (!last) return;
    stopPatientSpeech();
    void speakAnswer(last, last.text, last.lang, { success: true });
  },
  bookedQr: (b) => { closeSheet(); S.view = 'today'; history.replaceState(null, '', '#/today'); refresh().then(() => $(`[data-act=showQr][data-id="${b.dataset.id}"]`)?.click()); },
  // Bharat Doctor voice booking: a proposal becomes a booking only after the patient taps a time AND Confirm.
  askPick: (b) => { if (A.state === 'thinking' || A.busy) return; askRec.cancel(); stopPatientSpeech(); A.state = 'idle'; A.pick = Number(b.dataset.i); askSheet(); },
  askBook: confirmAssistantBooking,
  cancelAppt: async (b) => {
    if (!confirm(t('cancelConfirm'))) return;
    try { await api(`/api/patient/appointments/${b.dataset.id}/cancel`, { method: 'POST' }); toast(t('cancelledOk'), 'success'); refresh(); } catch (err) { toastError(err); }
  },
  play: (b) => play(Number(b.dataset.id)),
  replay: () => { if (audioEl) { audioEl.currentTime = 0; audioEl.play().catch(() => {}); } },
  speed: () => { const order = [0.85, 1, 1.25]; const next = order[(order.indexOf(S.pl?.rate || 1) + 1) % order.length]; S.pl.rate = next; if (audioEl) audioEl.playbackRate = next; draw(); },
  retryVoice: async (b) => {
    const id = Number(b.dataset.id);
    stopAudio();
    const epoch = audioEpoch;
    setPl({ rxId: id, state: 'loading' });
    try { await api(`/api/patient/rx/${id}/voice/retry`, { method: 'POST' }); } catch { /* the status check below reports it */ }
    if (audioEpoch !== epoch) return;
    S.pl = null;
    play(id);
  },
  voiceNote: () => voiceSheet(),
  recVoice: () => S.voiceRec?.(),
  install: async () => {
    const prompt = deferredInstall;
    if (!prompt) return;
    deferredInstall = null;
    try { await prompt.prompt(); } catch { /* The browser menu remains available. */ }
    if (S.me?.current) draw();
  },
  dismissInstall: () => { try { localStorage.setItem('bd_install_dismissed', '1'); } catch { /* ignore */ } draw(); },
});
document.body.addEventListener('change', async (e) => {
  const a = e.target.dataset.onchange;
  if (a === 'lang') {
    const lang = e.target.value;
    const patient = S.me;
    S.pl = null;
    stopAudio();
    S.lang = lang;
    document.documentElement.lang = S.lang.slice(0, 2);
    languageUpdate = languageUpdate.then(async () => {
      if (S.me !== patient) return;
      try { await api('/api/patient/language', { method: 'POST', body: { lang } }); }
      catch (err) { if (S.me === patient && S.lang === lang) toastError(err); }
    });
    draw();
    await languageUpdate;
    if (S.me === patient && S.lang === lang) await refresh();
  }
  if (a === 'bookDoc') bookSheet(Number(e.target.value));
  if (a === 'upload') {
    const f = e.target.files[0];
    if (!f) return;
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(f.type)) return toast(t('badType'), 'error');
    if (f.size > 10 * 1024 * 1024) return toast(t('tooBig'), 'error');
    try {
      await api('/api/patient/uploads', { method: 'POST', raw: f, headers: { 'Content-Type': f.type, 'X-Title': encodeURIComponent(f.name.replace(/\.[^.]+$/, '').slice(0, 60)) } });
      toast(t('uploaded'), 'success');
      refresh();
    } catch (err) { toastError(err); }
  }
});
document.body.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target.dataset.form;
  if (form === 'login') {
    try {
      await api('/api/patient/login', { method: 'POST', body: { phone: $('#lp').value.replace(/\D/g, ''), pin: $('#lpin').value } });
      history.replaceState(null, '', '/app#/today');
      boot();
    } catch (err) { login(err.message); }
  }
  if (form === 'otpPhone') {
    O.phone = $('#op').value.replace(/\D/g, '').slice(0, 10);
    if (!/^[6-9]\d{9}$/.test(O.phone)) return otpPhone(O.purpose, t('phone'));
    try { O.challenge = await api('/api/patient/otp/start', { method: 'POST', body: { phone: O.phone, purpose: O.purpose } }); otpCode(); } catch (err) { otpPhone(O.purpose, err.message); }
    return;
  }
  if (form === 'otpCode') {
    const code = $('#oc').value.trim();
    if (!/^\d{4}$/.test(code)) return otpCode(t('enterCode'));
    try {
      const out = await api('/api/patient/otp/verify', { method: 'POST', body: { challengeId: O.challenge.challengeId, code } });
      if (out.signedIn) { history.replaceState(null, '', '/app#/today'); return boot(); }
      O.proof = out.proof;
      if (out.purpose === 'reset') return newPinForm('reset');
      return profileForm();
    } catch (err) { otpCode(err.message); }
    return;
  }
  if (form === 'profile') {
    const body = readProfile();
    try {
      if (e.target.dataset.mode === 'family') { await api('/api/patient/people', { method: 'POST', body }); return boot(); }
      await api('/api/patient/signup', { method: 'POST', body: { ...body, proof: O.proof } });
      S.lang = body.lang;
      S.me = await api('/api/patient/me');
      if (S.me.defaultPinLast4) return pinCreated(O.phone.slice(-4));
      return boot(); // real-data clinic: the random PIN flow (needsPin) asks for a new PIN
    } catch (err) { profileForm(err.message, e.target.dataset.mode); }
    return;
  }
  if (form === 'newPin') {
    const v = $('#nnp').value; const d = e.target.dataset;
    if (!/^\d{4}$/.test(v)) return;
    if (d.step === '1') return newPinForm(d.mode, 2, v);
    if (v !== d.first) return newPinForm(d.mode, 1, '', t('pinMismatch'));
    try {
      if (d.mode === 'reset') await api('/api/patient/pin/reset', { method: 'POST', body: { proof: O.proof, pin: v } });
      else await api('/api/patient/pin', { method: 'POST', body: { pin: v } });
      toast(t('pinSaved'), 'success');
      history.replaceState(null, '', '/app#/today');
      boot();
    } catch (err) { newPinForm(d.mode, 1, '', err.message); }
    return;
  }
  if (form === 'ask') {
    if (A.state === 'thinking' || A.busy) return;
    const v = $('#ask-in').value.trim();
    if (v) A.res?.proposals?.length ? replyToBooking({text:v}, A.epoch) : askSend({ text: v });
    return;
  }
  if (form === 'pin') {
    const v = $('#np').value;
    if (!/^\d{4}$/.test(v)) return;
    if (e.target.dataset.step === '1') return setPin(2, v);
    if (v !== e.target.dataset.first) return setPin(1, '', t('pinMismatch'));
    try { await api('/api/patient/pin', { method: 'POST', body: { pin: v } }); S.me.needsPin = false; start(); } catch (err) { setPin(1, '', err.message); }
  }
});
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) return;
  resetPatientView();
  root.replaceChildren();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) boot(); });
window.addEventListener('hashchange', () => {
  const v = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (S.me?.current && PATIENT_VIEWS.includes(v) && v !== S.view) { S.view = v; draw(); refresh(); }
});

boot();
