// Staff workspace shell: sign-in, role navigation, live updates, alerts.
import { guide } from './role-guide.js';
import { brandMark, brandLockup, voiceWave } from './voice-visual.js';
import { api, html, raw, mount, ic, $, $$, delegate, toast, toastError, live, debounce, initials, todayIST, dateLabel, alertSound, confirmDialog, esc, ApiError, busy, overlay } from './core.js';

export const app = { me: null, clinic: null, voice: {}, doctors: [], today: todayIST(), online: true, alerts: [], calls: 0, view: null, ctx: {} };
const root = $('#root');

const VIEWS = {
  opd: { label: 'OPD Command Center', icon: 'home', load: () => import('./opd.js') },
  vitals: { label: 'Vitals', icon: 'heart', load: () => import('./vitals.js') },
  today: { label: 'Today', icon: 'gauge', load: () => import('./owner.js') },
  patients: { label: 'Patients', icon: 'user', load: () => import('./patients.js') },
  billing: { label: 'Billing', icon: 'file', load: () => import('./billing-workspace.js') },
  calendar: { label: 'Calendar', icon: 'calendar', load: () => import('./calendar.js') },
  queue: { label: 'Queue', icon: 'queue', load: () => import('./queue.js') },
  consult: { label: 'Consultations', icon: 'stethoscope', load: () => import('./consult.js') },
  calls: { label: 'Call list', icon: 'phone', load: () => import('./calls.js') },
  export: { label: 'Export', icon: 'download', load: () => import('./export.js') },
  audit: { label: 'Audit log', icon: 'shield', load: () => import('./audit.js') },
  setup: { label: 'Clinic setup', icon: 'settings', load: () => import('./setup.js') },
};
const NAV = {
  owner: ['today', 'patients', 'billing', 'opd', 'calendar', 'vitals', 'consult', 'queue', 'calls', 'export', 'audit', 'setup'],
  desk: ['opd', 'patients', 'billing', 'calendar', 'vitals', 'queue', 'calls', 'export'],
  doctor: ['consult', 'calendar'],
};
const PRIMARY = { owner: ['today', 'patients', 'billing'], desk: ['opd', 'patients', 'billing'], doctor: ['consult', 'calendar'] };
const GROUPS = [['Workspace', ['today','opd','patients','consult','queue','calendar','vitals','calls','billing']], ['Management', ['export','audit','setup']]];
const roleTitle = role => ({ owner: 'Clinic owner', doctor: 'Doctor', desk: 'Front desk' })[role];
export function refreshVoiceBadges() {
  const paused = app.voice.status === 'credits_exhausted';
  $$('[data-voice-status]').forEach(el => { el.textContent = paused ? 'Paused' : app.voice.stt ? 'Ready' : 'Text'; el.dataset.state = paused ? 'paused' : app.voice.stt ? 'ready' : 'fallback'; });
  $$('[data-voice-balance]').forEach(el => { el.textContent = app.voice.metered ? (app.voice.remaining + ' voice credits remaining') : ''; el.hidden = !app.voice.metered; });
  $$('[data-voice-action]').forEach(el => { el.innerHTML = paused ? 'View availability' : app.voice.stt ? 'Tap to speak' : 'Tap to ask'; });
}
export async function refreshVoiceStatus() {
  try { app.voice = await api('/api/voice/status'); refreshVoiceBadges(); } catch { /* keep last-known state */ }
  return app.voice;
}
const ASSISTANT_STARTERS = {
  desk: 'Register a patient, check the queue or update an appointment.',
  doctor: 'Find a patient, review their history or draft a prescription.',
  owner: 'Review collection totals, check waiting patients or manage the day.',
};
const HOME = { owner: 'today', desk: 'opd', doctor: 'consult' };
const allowed = (name) => NAV[app.me.role].includes(name) && (name !== 'consult' || app.me.doctor_id);

// ---------- Boot ----------
boot();
async function boot(knownPin = null) {
  try {
    const me = await api('/api/staff/me');
    if (me.me.must_change_pin) return choosePin(me.me, knownPin);
    Object.assign(app, me);
    await loadDoctors();
    shell();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return signIn();
    mount(root, html`<div class="empty">${ic('wifiOff')}<h3>Can't reach the clinic server</h3><p>${err.message}</p><button class="btn primary" onclick="location.reload()" style="margin-top:12px">Try again</button></div>`);
  }
}

export async function loadDoctors() {
  app.doctors = (await api('/api/doctors')).doctors;
  return app.doctors;
}
export const doctorById = (id) => app.doctors.find((d) => d.id === Number(id));

// One colour per role, used on every avatar so a person looks the same everywhere.
const roleColor = (role) => (role === 'desk' ? 'var(--violet)' : role === 'owner' ? 'var(--primary)' : 'var(--info)');

// ---------- First sign-in: choose your own PIN (the owner set or reset it) ----------
function choosePin(me, knownPin) {
  let err = '';
  const paint = () => mount(root, html`<div style="max-width:440px;margin:8vh auto;padding:0 16px">
    <form class="card" id="pin-form"><div class="card-b stack" style="gap:14px">
      <div><h2 style="font-size:20px">Choose your own PIN, ${me.name}</h2><p class="muted small" style="margin-top:4px">The clinic owner set your first PIN. Pick a new 4-digit PIN that only you know. You'll use it every time you sign in.</p></div>
      ${knownPin ? '' : html`<div class="field"><label for="cp-cur">PIN you were given</label><input id="cp-cur" class="input num" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password" style="max-width:160px"></div>`}
      <div class="field"><label for="cp-new">New PIN</label><input id="cp-new" class="input num" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" style="max-width:160px"></div>
      <div class="field"><label for="cp-again">New PIN again</label><input id="cp-again" class="input num" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" style="max-width:160px"></div>
      ${err ? html`<div class="banner critical" role="alert">${ic('alert')}<div>${err}</div></div>` : ''}
      <div class="row"><button type="button" class="btn ghost" data-act="cpOut">Sign out</button><span class="grow"></span><button class="btn primary" type="submit">Save my PIN</button></div>
    </div></form></div>`);
  const focus = () => ($('#cp-cur') || $('#cp-new')).focus();
  paint();
  focus();
  root.onsubmit = async (e) => {
    if (e.target.id !== 'pin-form') return;
    e.preventDefault();
    const current = knownPin || $('#cp-cur').value;
    const pin = $('#cp-new').value;
    if (!/^\d{4}$/.test(pin)) { err = 'The new PIN must be 4 digits.'; paint(); return focus(); }
    if (pin !== $('#cp-again').value) { err = 'The two new PINs don’t match.'; paint(); return focus(); }
    try {
      await api('/api/staff/pin', { method: 'POST', body: { current, pin } });
      root.onsubmit = null;
      toast('Your PIN is saved.', 'success');
      boot();
    } catch (e2) { err = e2.message; if (e2.body?.code === 'wrong_pin') knownPin = null; paint(); focus(); }
  };
  delegate(root, { cpOut: async () => { root.onsubmit = null; await api('/api/staff/logout', { method: 'POST' }).catch(() => {}); location.reload(); } });
}

// ---------- Sign in ----------
async function signIn() {
  let data;
  try {
    data = await api('/api/public/clinic');
  } catch (err) {
    return mount(root, html`<div class="empty">${ic('wifiOff')}<h3>Can't reach the clinic server</h3><p>${err.message}</p></div>`);
  }
  const { clinic, staff } = data;
  let who = null;
  let pin = '';
  const ROLE = { owner: 'Owner', doctor: 'Doctor', desk: 'Front desk' };
  const render = () => mount(root, html`
    <div class="signin">
      <section class="signin-brand">
        <div>
          <div class="signin-product">${brandLockup()}</div><div class="mark">${clinic.logo ? raw(`<img src="${esc(clinic.logo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:14px">`) : initials(clinic.name)}</div>
          <h1>${clinic.name}</h1>
          <p class="lede">${clinic.address || ''}</p>
          <ul>
            <li>${ic('mic')}<span>Patients tell their story once, in their own language.</span></li>
            <li>${ic('stethoscope')}<span>Doctors see the patient’s history before the consultation.</span></li>
            <li>${ic('volume')}<span>Elders hear their prescription in their own language.</span></li>
          </ul>
        </div>
        <p class="promise">Tell your story once · Bharat Doctor</p>
      </section>
      <section class="signin-panel" aria-labelledby="si-h">
        ${!who ? html`
          <div><h2 id="si-h">Who's signing in?</h2><p class="muted small" style="margin-top:4px">Choose your name, then enter your 4-digit PIN.</p></div>
          <div class="who-list">${staff.map((s) => html`
            <button class="who" data-act="who" data-id="${s.id}"><span class="avatar" style="background:${roleColor(s.role)}">${initials(s.name)}</span>
            <span class="grow"><b>${s.name}</b><span>${ROLE[s.role]}</span></span>${ic('chevR')}</button>`)}</div>
          ${data.demo ? html`<details class="demo-pins" open><summary>Demo clinic PINs</summary><p style="margin-top:6px">Owner (Dr. Rao) 1111 · Dr. Fatima 2222 · Dr. Kiran 3333 · Front desk 4444. Fictional data only.</p></details>` : ''}
          <p class="small muted">Waiting-room check-in? <a href="/kiosk">Open check-in</a> · Patient? <a href="/app">Open the patient app</a></p>`
        : html`
          <button class="btn ghost sm" data-act="back" style="align-self:flex-start">${ic('arrowL', 's')} Not you?</button>
          <div style="text-align:center"><span class="avatar" style="margin:0 auto 10px;width:56px;height:56px;font-size:18px;background:${roleColor(who.role)}">${initials(who.name)}</span>
            <h2 id="si-h">${who.name}</h2><p class="muted small">${ROLE[who.role]} · enter your PIN</p></div>
          <div class="pin-dots" id="dots" aria-hidden="true">${[0, 1, 2, 3].map((i) => html`<span class="${i < pin.length ? 'on' : ''}"></span>`)}</div>
          <label class="sr-only" for="pin-in">PIN</label>
          <input id="pin-in" class="sr-only" inputmode="numeric" autocomplete="one-time-code" maxlength="4" value="${pin}">
          <div class="keypad" role="group" aria-label="PIN keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<button data-act="digit" data-d="${n}">${n}</button>`)}
            <button class="fn" data-act="clear">Clear</button><button data-act="digit" data-d="0">0</button><button class="fn" data-act="del" aria-label="Delete">${ic('arrowL')}</button></div>
          <p class="lockout" id="lockout" role="alert"></p>`}
      </section>
    </div>`);
  render();
  const focusPin = () => $('#pin-in')?.focus();
  async function submit() {
    try {
      await api('/api/staff/login', { method: 'POST', body: { staffId: who.id, pin } });
      boot(pin);
    } catch (err) {
      pin = '';
      render();
      focusPin();
      $('#dots').classList.add('shake');
      let left = err.body?.retryInSec;
      const el = $('#lockout');
      if (left) {
        const tick = () => {
          if (!el.isConnected) return;
          el.textContent = left > 0 ? `Locked. Try again in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '';
          if (left-- > 0) setTimeout(tick, 1000);
        };
        tick();
      } else el.textContent = err.message;
    }
  }
  const add = (d) => {
    if (pin.length >= 4) return;
    pin += d;
    $$('#dots span').forEach((s, i) => s.classList.toggle('on', i < pin.length));
    if (pin.length === 4) submit();
  };
  delegate(root, {
    who: (el) => { who = staff.find((s) => s.id === Number(el.dataset.id)); pin = ''; render(); focusPin(); },
    back: () => { who = null; render(); },
    digit: (el) => add(el.dataset.d),
    clear: () => { pin = ''; render(); focusPin(); },
    del: () => { pin = pin.slice(0, -1); render(); focusPin(); },
  });
  // Typed or pasted digits (some keyboards and autofill send input events, not key presses).
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'pin-in') return;
    const digits = e.target.value.replace(/\D/g, '');
    e.target.value = '';
    for (const d of digits) add(d);
  });
  root.addEventListener('keydown', (e) => {
    if (!who || e.target.id === 'pin-in' && !/^\d$|Backspace/.test(e.key)) return;
    if (/^\d$/.test(e.key)) { e.preventDefault(); add(e.key); }
    else if (e.key === 'Backspace') { pin = pin.slice(0, -1); render(); focusPin(); }
  });
}

// ---------- Shell ----------
function shell() {
  const nav = NAV[app.me.role].filter(allowed);
  const walkthrough = app.demo ? guide(app.me.role) : null;
  const paintGuide = () => { if (walkthrough && $('#role-guide')) mount($('#role-guide'), walkthrough.paint()); };
  const desktopLink = name => html`<a class="nav-a" href="#/${name}" data-nav="${name}">${ic(VIEWS[name].icon)}<span>${app.me.role === 'desk' && name === 'opd' ? 'Today’s OPD' : VIEWS[name].label}</span>${name === 'calls' ? html`<span class="count hidden" data-count="calls"></span>` : ''}</a>`;
  const groups = () => GROUPS.map(([label, names]) => {
    const items = names.filter(name => nav.includes(name));
    return items.length ? html`<div class="rail-section"><div class="rail-label">${label}</div>${items.map(desktopLink)}</div>` : '';
  });
  const canOpenKiosk = app.me.role !== 'doctor';
  const kioskLink = () => canOpenKiosk ? html`<a class="nav-a" href="/clinic/${app.clinic.slug}/kiosk" target="_blank" rel="noopener">${ic('monitor')}<span>Waiting-room check-in</span></a>` : '';
  const assistantLink = () => html`<button type="button" class="rail-assistant" data-act="assistant" aria-haspopup="dialog"><span class="rail-agent-icon">${brandMark()}</span><span class="grow"><b>Bharat Doctor</b><small>${roleTitle(app.me.role)} assistant</small></span><span class="voice-status" data-voice-status></span></button>`;
  const mobileLinks = PRIMARY[app.me.role].filter(allowed).slice(0,2).map(desktopLink);
  mount(root, html`
    <div class="shell" data-role="${app.me.role}">
      <nav class="rail" aria-label="Main">
        <a class="rail-product" href="/" aria-label="Bharat Doctor home">${brandLockup()}</a>
        <div class="brand"><div class="mark">${app.clinic.logo ? raw(`<img src="${esc(app.clinic.logo)}" alt="">`) : initials(app.clinic.name)}</div>
          <div class="grow"><b>${app.clinic.name}</b><span>${roleTitle(app.me.role)} workspace</span></div></div>
        ${app.me.role !== 'doctor' ? html`<button class="btn primary" data-act="register" style="margin:0 2px 10px">${ic('userPlus')} New registration</button>` : ''}
        ${assistantLink()}
        <div class="rail-scroll">${groups()}${kioskLink()}</div>
        ${app.me.role === 'owner' ? html`<div class="rail-balance" data-voice-balance hidden></div>` : ''}
        <div class="sep"></div>
        <div class="me"><span class="avatar sm" style="background:${roleColor(app.me.role)}">${initials(app.me.name)}</span><div class="grow"><b class="ellipsis">${app.me.name}</b><span>${app.me.role === 'desk' ? 'Front desk' : app.me.role}</span></div>
          <button class="btn ghost icon sm" data-act="logout" aria-label="Sign out" title="Sign out">${ic('logout', 's')}</button></div>
      </nav>
      <div class="main">
        <header class="topbar">
          <button type="button" class="btn ghost icon mobile-menu" data-act="menu" aria-label="Open all clinic tools">${ic('queue')}</button>
          <a class="workspace-brand-mobile" href="/" aria-label="Bharat Doctor home">${brandMark()}</a>
          <div class="workspace-heading grow" style="min-width:0"><div class="workspace-kicker">${roleTitle(app.me.role)} workspace</div><h1 id="view-title">…</h1><div class="sub" id="view-sub"></div></div>
          <div id="cmd" class="cmd-host"></div>
          <span class="live" id="live" title="Live updates"><span class="pulse"></span><span class="hide-sm">Live clinic</span></span>
          ${app.me.role !== 'doctor' ? html`<button class="btn primary sm hide-desktop" data-act="register" id="reg-top">${ic('userPlus', 's')}<span class="hide-sm">Register</span></button>` : ''}
          <button class="btn ghost icon sm" data-act="logout" aria-label="Sign out" id="logout-top">${ic('logout', 's')}</button>
        </header>
        <div class="workspace-scroll" aria-label="Clinic workspace content">
        <div class="alerts" id="alerts" aria-live="assertive"></div>
        <section class="assistant-home" id="assistant-home" aria-label="Bharat Doctor assistant" hidden>
          <button type="button" class="assistant-card" data-act="assistant" aria-haspopup="dialog">
            <span class="assistant-card-icon">${brandMark()}${voiceWave()}</span>
            <span class="assistant-card-copy"><small>VOICE WORKSPACE</small><strong>Bharat Doctor</strong><span>${ASSISTANT_STARTERS[app.me.role]}</span></span>
            <span class="assistant-card-action" data-voice-action></span>
          </button>

        </section>
        ${walkthrough ? html`<div class="role-guide-host" id="role-guide"></div>` : ''}
        <main class="content" id="view" tabindex="-1"></main>
        </div>
      </div>
      <nav class="mobile-nav" aria-label="Main">${mobileLinks}<button class="nav-a mobile-agent" data-act="assistant" aria-haspopup="dialog">${ic('mic')}<span>Bharat Doctor</span></button><button class="nav-a nav-more" data-act="menu">${ic('queue')}<span>All tools</span></button></nav>
    </div>`);
  const mq = matchMedia('(min-width: 1025px)');
  const fixTop = () => { $('#reg-top')?.classList.toggle('hidden', mq.matches); $('#logout-top')?.classList.toggle('hidden', mq.matches); };
  mq.addEventListener('change', fixTop);
  fixTop();

  paintGuide();
  delegate(root, {
    guideOpen: () => { walkthrough?.open(); paintGuide(); },
    guideDismiss: () => { walkthrough?.dismiss(); paintGuide(); },
    guideNext: () => { walkthrough?.next(); paintGuide(); },
    guideBack: () => { walkthrough?.back(); paintGuide(); },
    guideAction: b => { if (b.dataset.target === 'voice') import('./command.js').then(m => m.guideCommand(b.dataset.sample)); else if (allowed(b.dataset.target)) location.hash = '#/' + b.dataset.target; },
    menu: () => {
      const dlg = overlay('modal', html`<div class="drawer-h"><h2 class="grow">Clinic workspace</h2><button class="btn ghost icon" data-close aria-label="Close menu">${ic('x')}</button></div>
        <nav class="modal-b stack mobile-tool-list" aria-label="All clinic tools">
          <button class="rail-assistant" data-assistant-menu><span class="rail-agent-icon">${brandMark()}</span><span class="grow"><b>Bharat Doctor</b><small>${roleTitle(app.me.role)} assistant</small></span></button>
          ${groups()}${kioskLink()}
        </nav>`, { label: 'All clinic tools' });
      dlg.el.querySelector('[data-assistant-menu]').addEventListener('click', () => { dlg.close(); import('./command.js').then(m => m.openCommand(true)); });
      dlg.el.querySelectorAll('a').forEach(a => a.setAttribute('data-close',''));
    },
    assistant: () => import('./command.js').then((m) => m.openCommand(true)),
    register: () => openRegister(),
    logout: async () => {
      await api('/api/staff/logout', { method: 'POST' }).catch(() => {});
      location.hash = '';
      location.reload();
    },
    ackAlert: async (el) => {
      await api(`/api/alerts/${el.dataset.id}/ack`, { method: 'POST' }).catch(toastError);
      loadAlerts();
    },
    openAppt: (el) => openAppointment(Number(el.dataset.id)),
  });

  window.addEventListener('hashchange', route);
  import('./command.js').then((m) => m.mountCommandBar($('#cmd')));
  refreshVoiceBadges();
  route();
  loadAlerts();
  loadCalls();
  live('/api/staff/events', onLive, (ok) => {
    app.online = ok;
    const el = $('#live');
    el.classList.toggle('off', !ok);
    el.querySelector('span:last-child').textContent = ok ? 'Live' : 'Reconnecting…';
    el.title = ok ? 'Live updates on' : 'Connection lost: showing the last data we received. Reconnecting…';
  });
}

let current = null;
let previousRoute = null;
async function route() {
  const [, name = HOME[app.me.role], ...rest] = (location.hash || '').replace(/^#/, '').split('/');
  if (name === 'register') {
    history.replaceState(null, '', `#/${app.view || HOME[app.me.role]}`);
    return openRegister();
  }
  const target = allowed(name) ? name : HOME[app.me.role];
  if (target !== name) return void (location.hash = `#/${target}`);
  $$('[data-nav]').forEach((a) => (a.getAttribute('data-nav') === target ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const el = $('#view');
  const routeKey = [target, ...rest].join('/');
  if (previousRoute !== routeKey) {
    const scroll = $('.workspace-scroll');
    if (scroll) scroll.scrollTop = 0;
    previousRoute = routeKey;
  }
  if (app.view !== target) {
    current?.destroy?.();
    el.innerHTML = '<div class="skel" style="height:120px"></div>';
  }
  const assistantHome = $('#assistant-home');
  if (assistantHome) assistantHome.hidden = target !== HOME[app.me.role] || rest.length > 0;
  app.view = target;
  el.dataset.view = target;
  app.ctx = {};
  const mod = (await VIEWS[target].load()).default;
  current = mod;
  setTitle(VIEWS[target].label);
  try {
    await mod.render(el, { params: rest, setTitle });
  } catch (err) {
    mount(el, html`<div class="banner critical">${ic('alert')}<div><b>This screen couldn't load.</b> ${err.message} <button class="btn sm" onclick="location.reload()">Reload</button></div></div>`);
  }
}
export function setTitle(title, sub = '') {
  $('#view-title').textContent = title;
  $('#view-title').title = title;
  $('#view-sub').textContent = sub;
  $('#view-sub').title = sub;
  document.title = `${title} · ${app.clinic.name}`;
}

const refreshView = debounce((evt) => current?.onChange?.(evt), 200);
async function onLive(evt) {
  if (evt.type === 'voiceCredits' || evt.type === 'resync') refreshVoiceStatus();
  if (evt.type === 'reset') return location.reload();
  if (evt.type === 'alert' || evt.type === 'resync') loadAlerts(evt);
  if (evt.type === 'calls' || evt.type === 'resync' || evt.type === 'appointments') loadCalls();
  if (evt.type === 'setup' || evt.type === 'doctorStatus' || evt.type === 'resync') await loadDoctors();
  refreshView(evt);
}

let seenCritical = new Set(JSON.parse(sessionStorage.getItem('bd_seen_alerts') || '[]'));
async function loadAlerts() {
  let alerts = [];
  try { alerts = (await api('/api/alerts')).alerts; } catch { return; }
  app.alerts = alerts;
  const critical = alerts.filter((a) => a.level === 'critical');
  const other = alerts.filter((a) => a.level !== 'critical').slice(0, 3);
  if (critical.some((a) => !seenCritical.has(a.id))) {
    alertSound();
    critical.forEach((a) => seenCritical.add(a.id));
    try { sessionStorage.setItem('bd_seen_alerts', JSON.stringify([...seenCritical])); } catch { /* ignore */ }
  }
  mount($('#alerts'), html`
    ${critical.map((a) => html`<div class="alert-urgent" role="alert">${ic('alert')}<div class="grow"><b>${a.message}</b><div class="xs" style="opacity:.85">${new Date(a.created_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</div></div>
      ${a.data?.appointmentId ? html`<button class="btn sm" data-act="openAppt" data-id="${a.data.appointmentId}">Open</button>` : ''}
      <button class="btn sm" data-act="ackAlert" data-id="${a.id}">I'm on it</button></div>`)}
    ${other.map((a) => html`<div class="alert-row ${a.level}">${ic(a.type === 'moved' ? 'calendar' : a.type === 'kiosk_help' ? 'help' : 'bell')}<span class="grow">${a.message}</span>
      <button class="btn ghost sm" data-act="ackAlert" data-id="${a.id}">Dismiss</button></div>`)}`);
  $('#alerts').classList.toggle('hidden', !alerts.length);
}

async function loadCalls() {
  if (app.me.role === 'doctor') return;
  try {
    const { calls } = await api('/api/calls');
    app.calls = calls.length;
    $$('[data-count="calls"]').forEach((el) => { el.textContent = calls.length; el.classList.toggle('hidden', !calls.length); });
  } catch { /* ignore */ }
}

// ---------- Cross-view actions ----------
export async function openRegister(prefill = {}) {
  if (app.me.role === 'doctor') return;
  const mod = await import('./register.js');
  mod.openRegister(prefill);
}
export async function openAppointment(id, options) {
  const mod = await import('./appointment.js');
  mod.openAppointment(id, options);
}
export { toast, confirmDialog, busy, dateLabel };
