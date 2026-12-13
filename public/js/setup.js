// Owner setup: clinic brand, doctors + weekly schedules, staff, kiosk, demo reset.
import { api, html, mount, ic, $, $$, delegate, toast, toastError, overlay, confirmDialog, busy, LANG_NATIVE, LANG_LABEL, initials, time12 } from './core.js';
import { app, loadDoctors } from './staff.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
let el;
let tab = 'doctors';
let data;

export default {
  async render(root) {
    el = root;
    delegate(root, actions);
    await load();
  },
  onChange: (e) => (e.type === 'setup' ? load() : null),
  destroy() { el = null; },
};

async function load() {
  try { data = await api('/api/setup'); } catch (err) { return mount(el, html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`); }
  draw();
}

function draw() {
  if (!el) return;
  const T = [['clinic', 'Clinic'], ['doctors', 'Doctors & schedules'], ['staff', 'Staff'], ['kiosk', 'Check-in & demo']];
  const o = data.otp || {};
  const scheduledDoctors = data.doctors.filter(d => d.active && d.sessions.length > 0);
  const clinicianLinked = data.staff.some(s => s.active && !s.must_change_pin && s.role === 'doctor' &&
    scheduledDoctors.some(d => d.id === s.doctor_id));
  const receptionActive = data.staff.some(s => s.active && !s.must_change_pin && s.role === 'desk');
  const readiness = [
    ['clinic', 'Review clinic profile', Boolean(data.clinic.name && data.clinic.address)],
    ['doctors', 'Add a doctor and weekly hours', scheduledDoctors.length > 0],
    ['staff', 'Activate a doctor and reception staff', clinicianLinked && receptionActive],
    ['kiosk', 'Review patient sign-in', Boolean(o.usable)],
  ];
  mount(el, html`<div style="max-width:980px">
    ${o.demo && !o.realData ? html`<div class="banner caution" role="note" style="margin-bottom:12px">${ic('alert')}<div><b>Demo phone sign-in is on.</b> Patients sign in with the last 4 digits of their mobile as the code, and their app PIN starts the same way. Anyone who knows a patient's number could open their records, so use fictional data only. Before real patients, set up text-message or WhatsApp codes and mark this clinic as holding real data (Check-in &amp; demo tab).</div></div>` : ''}
    ${o.realData && !o.usable ? html`<div class="banner critical" role="note" style="margin-bottom:12px">${ic('alert')}<div><b>Patient phone sign-up is off.</b> This clinic holds real data, so the demo code is refused. Patients can still sign in with the PIN from their slip.</div></div>` : ''}
    <section class="card clinic-readiness" aria-label="Clinic readiness">
      <div class="card-b">
        <div class="row wrap"><h2 class="grow">Clinic readiness</h2><button class="btn sm" type="button" data-bd-learn="onboarding" aria-haspopup="dialog">Help &amp; Learn</button></div>
        <ul>${readiness.map(([target,label,ready])=>html`<li><button class="btn ghost sm" type="button" data-act="tab" data-t="${target}">${label}</button><span class="badge ${ready?'teal':'amber'}">${ready?'Ready':'Review'}</span></li>`)}</ul>
      </div>
    </section>
    <div class="tabs" role="tablist">${T.map(([k, l]) => html`<button role="tab" aria-selected="${tab === k}" data-act="tab" data-t="${k}">${l}</button>`)}</div>
    <div role="tabpanel">${{ clinic: clinicTab, doctors: doctorsTab, staff: staffTab, kiosk: kioskTab }[tab]()}</div></div>`);
}

function clinicTab() {
  const c = data.clinic;
  return html`<form class="card" id="clinic-form"><div class="card-b stack" style="gap:16px">
    <div class="row" style="gap:16px;align-items:flex-start"><div class="avatar" style="width:72px;height:72px;border-radius:18px;font-size:24px;overflow:hidden" id="logo-prev">${c.logo ? html`<img src="${c.logo}" alt="" style="width:100%;height:100%;object-fit:cover">` : initials(c.name)}</div>
      <div class="stack" style="gap:6px"><label class="btn sm" style="width:max-content">${ic('upload', 's')} Upload logo<input type="file" id="logo" accept="image/png,image/jpeg,image/svg+xml,image/webp" class="sr-only"></label>
        <span class="xs faint">Optional. PNG, JPG, SVG or WebP under 300 KB. Shown to patients on Bharat Doctor, the app, slips and prescriptions.</span>${c.logo ? html`<button type="button" class="btn ghost sm" data-act="rmLogo" style="width:max-content">Remove logo</button>` : ''}</div></div>
    <div class="field"><label for="c-name">Clinic name</label><input id="c-name" class="input" value="${c.name}" required></div>
    <div class="field"><label for="c-addr">Address</label><input id="c-addr" class="input" value="${c.address || ''}"></div>
    <div class="field"><span class="label">Languages patients speak</span><div class="chips">${['te-IN', 'hi-IN', 'kn-IN', 'en-IN'].map((l) => html`<button type="button" class="chip-btn" data-act="toggleLang" data-l="${l}" aria-pressed="${c.languages.includes(l)}">${LANG_NATIVE[l]} <span class="faint xs">${LANG_LABEL[l]}</span></button>`)}</div>
      <span class="hint">Bharat Doctor starts in the default language and switches automatically to the language the patient speaks.</span></div>
    <div class="field"><label for="c-def">Default language</label><select id="c-def" class="input" style="max-width:240px">${['te-IN', 'hi-IN', 'kn-IN', 'en-IN'].map((l) => html`<option value="${l}" ${c.defaultLang === l ? 'selected' : ''}>${LANG_LABEL[l]}</option>`)}</select></div>
  </div><div class="drawer-f" style="border-radius:0 0 12px 12px"><button type="button" class="btn primary" data-act="saveClinic">Save clinic</button></div></form>`;
}

const summarize = (sessions) => {
  if (!sessions.length) return 'No working days yet';
  const byDay = ORDER.filter((d) => sessions.some((s) => s.weekday === d)).map((d) => `${DAYS[d].slice(0, 3)} ${sessions.filter((s) => s.weekday === d).map((s) => `${time12(s.start)}–${time12(s.end)}`).join(', ')}`);
  return byDay.join(' · ');
};
const weeklySlots = (doc) => doc.sessions.reduce((n, s) => n + Math.floor((toMin(s.end) - toMin(s.start)) / doc.slot_minutes), 0);
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

function doctorsTab() {
  return html`<div class="stack" style="gap:12px"><div class="row"><p class="muted grow">Slots are created automatically from each schedule for today and the next 14 days. Changing a schedule never moves or cancels booked patients: any that no longer fit are listed for you to handle. New doctors start with 15-minute slots.</p>
    <button class="btn primary" data-act="editDoc">${ic('plus')} Add doctor</button></div>
    <div class="card"><div class="card-b row wrap" style="gap:12px;align-items:end"><div class="field grow" style="min-width:220px"><label class="label" for="walkin">Kept for walk-ins</label>
      <span class="xs faint">Share of each session the patient app can't book, so people who walk in still get a slot. Desk bookings are not limited. 0–80%, default 40%.</span></div>
      <div class="row" style="gap:6px"><input id="walkin" class="input num" style="width:84px" inputmode="numeric" maxlength="2" value="${data.walkinPct ?? 40}" aria-describedby="walkin-u"><span id="walkin-u">%</span>
      <button class="btn" data-act="saveWalkin">Save</button></div></div></div>
    <div class="card">${data.doctors.map((d) => html`<div class="doc-card ${d.active ? '' : 'inactive'}"><span class="avatar" style="background:${d.color}">${initials(d.name)}</span>
      <div class="grow" style="min-width:0"><b>${d.name}</b> <span class="muted small">${d.speciality || ''}</span> ${d.active ? '' : html`<span class="badge">Deactivated</span>`}
        <div class="sched-sum">${summarize(d.sessions)}</div><div class="xs faint">${d.slot_minutes}-minute slots · ${weeklySlots(d)} slots a week${d.reg_no ? ` · Reg. ${d.reg_no}` : html` · <span style="color:var(--caution)">registration no. missing (needed on prescriptions)</span>`}</div></div>
      <button class="btn sm" data-act="editDoc" data-id="${d.id}">${ic('edit', 's')} Edit</button></div>`)}</div></div>`;
}

function staffTab() {
  const R = { owner: 'Owner', doctor: 'Doctor', desk: 'Front desk' };
  return html`<div class="stack" style="gap:12px"><div class="row"><p class="muted grow">Add each person yourself and give them a first PIN. They choose their own PIN the first time they sign in. Doctors only see their own patients and schedule.</p><button class="btn primary" data-act="editStaff">${ic('plus')} Add staff</button></div>
    <div class="card">${data.staff.map((s) => html`<div class="doc-card ${s.active ? '' : 'inactive'}"><span class="avatar">${initials(s.name)}</span>
      <div class="grow"><b>${s.name}</b> <span class="badge ${s.role === 'owner' ? 'teal' : s.role === 'desk' ? 'violet' : 'blue'}">${R[s.role]}</span> ${s.active ? '' : html`<span class="badge">Inactive</span>`}
        ${s.must_change_pin && s.active ? html`<span class="badge amber">Must choose own PIN</span>` : ''}
        ${s.doctor || s.mobile ? html`<div class="xs faint">${s.doctor ? `Doctor profile: ${s.doctor}` : ''}${s.doctor && s.mobile ? ' · ' : ''}${s.mobile ? `Mobile ${s.mobile}` : ''}</div>` : ''}</div>
      <button class="btn sm" data-act="editStaff" data-id="${s.id}">${ic('edit', 's')} Edit</button></div>`)}</div></div>`;
}

function kioskTab() {
  return html`<div class="stack" style="gap:16px">
    <div class="card"><div class="card-h">${ic('monitor')}<h3 class="grow">Bharat Doctor · waiting-room voice check-in</h3></div><div class="card-b stack" style="gap:10px">
      <p>Any tablet or laptop can run Bharat Doctor. Open the link below on it, then enter any staff PIN once to lock it to this clinic.</p>
      <div class="row wrap"><code style="padding:8px 12px;background:var(--surface-2);border:1px solid var(--line);border-radius:8px">${location.origin}/kiosk</code><a class="btn" href="/kiosk" target="_blank" rel="noopener">${ic('arrowR', 's')} Open check-in</a></div>
      <ul class="small muted" style="margin:0;padding-left:18px"><li>Put it in a quieter corner: patients say their symptoms aloud.</li><li>The microphone needs https on a deployed server (localhost is fine for testing).</li><li>Leaving Bharat Doctor needs a staff PIN. The screen clears itself 60 seconds after each patient.</li></ul></div></div>
    <div class="card"><div class="card-h">${ic('qr')}<h3 class="grow">Clinic QR code</h3></div><div class="card-b stack" style="gap:10px">
      <p class="small">Patients scan it to open the patient app for this clinic. The front desk shows it on screen (OPD → Check in → Clinic QR) and can print an A4 poster.</p>
      <p class="small muted">If a poster is misused or you want to retire it, make a new code. The old QR stops working at once.</p>
      <div class="row wrap"><a class="btn" href="/print/clinic-qr" target="_blank" rel="noopener">${ic('printer', 's')} Print poster</a><button class="btn danger-ghost" data-act="regenQr">Make a new clinic QR</button></div></div></div>
    <div class="card"><div class="card-h">${ic('shield')}<h3 class="grow">Real patient data</h3></div><div class="card-b stack" style="gap:10px">
      ${data.otp?.realData ? html`<p class="small"><b>This clinic is marked as holding real patient data.</b> The demo sign-in code and last-4-digit PINs are refused. This can't be undone from the app.</p>`
        : html`<p class="small">Mark the clinic before you enter any real patient. The demo sign-in code (last 4 digits of the mobile) and last-4-digit PINs are then refused. New patients get a random PIN on their slip. This can't be undone from the app.</p>
      <div><button class="btn" data-act="realData">Mark as holding real patient data</button></div>`}</div></div>
    <div class="card" style="border-color:var(--critical-line)"><div class="card-h">${ic('alert')}<h3 class="grow">Demo data</h3></div><div class="card-b stack" style="gap:10px">
      <p class="small">Resets everything to the fictional Rao Family Clinic: doctors, patients, today's queue and history. Use it only for demos: <b>all changes are lost</b>.</p>
      <div><button class="btn danger-ghost" data-act="reset">Reset demo data</button></div></div></div></div>`;
}

// ---------- Doctor editor with weekly schedule ----------
function editDoctor(id) {
  const src = data.doctors.find((d) => d.id === Number(id));
  const doc = src ? JSON.parse(JSON.stringify(src)) : { name: '', speciality: '', reg_no: '', slot_minutes: 15, active: true, sessions: [] };
  let err = null;
  const { el: d, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow">${src ? `Edit ${src.name}` : 'Add a doctor'}</h2><button class="btn ghost icon sm" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-b" id="de"></div><div class="drawer-f"><button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save doctor</button></div>`, { label: 'Doctor', wide: true });
  const paint = () => mount($('#de', d), html`<div class="stack" style="gap:14px">
    <div class="grid2"><div class="field"><label for="d-name">Name</label><input id="d-name" class="input" value="${doc.name}" placeholder="Dr. Anita Sharma"></div>
      <div class="field"><label for="d-spec">Speciality</label><input id="d-spec" class="input" value="${doc.speciality || ''}" placeholder="General Physician"></div></div>
    <div class="grid2"><div class="field"><label for="d-reg">Registration number</label><input id="d-reg" class="input" value="${doc.reg_no || ''}" placeholder="Printed on prescriptions"></div>
      <div class="field"><span class="label">Slot length</span><div class="seg" role="group">${[10, 15, 20].map((n) => html`<button data-act="slot" data-n="${n}" aria-pressed="${doc.slot_minutes === n}">${n} min</button>`)}</div></div></div>
    <div class="field"><span class="label">Weekly schedule</span><div class="week-edit">${ORDER.map((wd) => {
      const ses = doc.sessions.map((s, i) => ({ ...s, i })).filter((s) => s.weekday === wd);
      return html`<div class="wk-row ${ses.length ? '' : 'off'}"><label class="switch"><input type="checkbox" data-act="day" data-wd="${wd}" ${ses.length ? 'checked' : ''}> ${DAYS[wd]}</label>
        <div class="sess">${ses.length ? ses.map((s) => html`<span class="sess-item"><input type="time" value="${s.start}" data-sess="${s.i}" data-f="start" aria-label="${DAYS[wd]} start" step="300">–<input type="time" value="${s.end}" data-sess="${s.i}" data-f="end" aria-label="${DAYS[wd]} end" step="300">
          <button class="btn ghost icon sm" data-act="rmSess" data-i="${s.i}" aria-label="Remove session">${ic('x', 's')}</button></span>`) : html`<span class="small faint">Not working</span>`}
          ${ses.length ? html`<button class="btn ghost sm" data-act="addSess" data-wd="${wd}">${ic('plus', 's')} Session</button>` : ''}
          ${ses.length && wd === 1 ? html`<button class="btn ghost sm" data-act="copyMon">Copy Monday to all working days</button>` : ''}</div></div>`;
    })}</div><span class="hint">${weeklySlots(doc)} slots a week. Sessions on the same day can't overlap.</span></div>
    ${src ? html`<label class="switch"><input type="checkbox" id="d-active" ${doc.active ? 'checked' : ''}> Active (deactivated doctors take no new bookings; existing ones stay)</label>` : ''}
    ${err ? html`<div class="banner critical" role="alert">${ic('alert')}<div>${err}</div></div>` : ''}</div>`);
  paint();
  const read = () => {
    doc.name = $('#d-name', d).value;
    doc.speciality = $('#d-spec', d).value;
    doc.reg_no = $('#d-reg', d).value;
    if ($('#d-active', d)) doc.active = $('#d-active', d).checked;
  };
  d.addEventListener('change', (e) => {
    if (e.target.dataset.sess != null) { doc.sessions[Number(e.target.dataset.sess)][e.target.dataset.f] = e.target.value; read(); paint(); }
    if (e.target.dataset.act === 'day') {
      read();
      const wd = Number(e.target.dataset.wd);
      if (e.target.checked) doc.sessions.push({ weekday: wd, start: '10:00', end: '13:00' });
      else doc.sessions = doc.sessions.filter((s) => s.weekday !== wd);
      paint();
    }
  });
  delegate(d, {
    slot: (b) => { read(); doc.slot_minutes = Number(b.dataset.n); paint(); },
    addSess: (b) => { read(); const wd = Number(b.dataset.wd); const last = doc.sessions.filter((s) => s.weekday === wd).sort((a, c) => a.end.localeCompare(c.end)).at(-1); doc.sessions.push({ weekday: wd, start: last?.end > '17:00' ? last.end : '17:00', end: '21:00' }); paint(); },
    rmSess: (b) => { read(); doc.sessions.splice(Number(b.dataset.i), 1); paint(); },
    copyMon: () => { read(); const mon = doc.sessions.filter((s) => s.weekday === 1); const days = [...new Set(doc.sessions.map((s) => s.weekday))].filter((x) => x !== 1); doc.sessions = [...doc.sessions.filter((s) => s.weekday === 1), ...days.flatMap((wd) => mon.map((s) => ({ ...s, weekday: wd })))]; paint(); },
    save: (b) => busy(b, async () => {
      read();
      try {
        const out = await api('/api/setup/doctors', { method: 'POST', body: { ...doc, id: src?.id } });
        toast(`${doc.name} saved. Slots updated.`, 'success');
        close();
        await loadDoctors();
        load();
        const aff = out.doctor?.affected || [];
        if (aff.length) {
          confirmDialog({ title: `${aff.length} booking${aff.length === 1 ? '' : 's'} no longer fit${aff.length === 1 ? 's' : ''} the new timings`,
            body: html`Nothing was cancelled. Please move or cancel ${aff.length === 1 ? 'this patient' : 'these patients'} from the Calendar:<ul style="margin:8px 0 0;padding-left:18px">${aff.slice(0, 8).map((a) => html`<li>${a.patient} · ${a.date} ${time12(a.time)} · token ${a.token_no}</li>`)}</ul>${aff.length > 8 ? html`<p>and ${aff.length - 8} more.</p>` : ''}`,
            confirm: 'OK', cancel: 'Close' });
        }
      } catch (e2) { err = e2.message; paint(); }
    }),
  });
}

function editStaff(id) {
  const src = data.staff.find((s) => s.id === Number(id));
  const s = src ? { ...src } : { name: '', role: 'desk', doctor_id: null, active: true };
  let err = null;
  const { el: d, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow">${src ? `Edit ${src.name}` : 'Add staff'}</h2><button class="btn ghost icon sm" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-b" id="se"></div><div class="drawer-f"><button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button></div>`, { label: 'Staff' });
  const paint = () => mount($('#se', d), html`<div class="stack" style="gap:14px">
    <div class="field"><label for="s-name">Name</label><input id="s-name" class="input" value="${s.name}"></div>
    <div class="field"><span class="label">Role</span><div class="seg" role="group">${[['desk', 'Front desk'], ['doctor', 'Doctor'], ['owner', 'Owner']].map(([v, l]) => html`<button data-act="role" data-v="${v}" aria-pressed="${s.role === v}">${l}</button>`)}</div>
      <span class="hint">${{ desk: 'Calendar, queue, registration, blocking, call list and export.', doctor: 'Own queue, own patients, prescriptions and own schedule only.', owner: 'Everything, including setup and the audit log.' }[s.role]}</span></div>
    ${s.role !== 'desk' ? html`<div class="field"><label for="s-doc">Doctor profile ${s.role === 'owner' ? '(optional: lets the owner consult)' : ''}</label><select id="s-doc" class="input"><option value="">${s.role === 'owner' ? 'None' : 'Choose…'}</option>${data.doctors.map((x) => html`<option value="${x.id}" ${s.doctor_id === x.id ? 'selected' : ''}>${x.name}</option>`)}</select></div>` : ''}
    <div class="field"><label for="s-mobile">Mobile number (optional)</label><input id="s-mobile" class="input" type="tel" inputmode="numeric" maxlength="16" value="${s.mobile || ''}" placeholder="10-digit mobile" style="max-width:240px"></div>
    <div class="field"><label for="s-pin">${src ? 'Reset PIN (leave empty to keep the current one)' : 'First PIN (4 digits)'}</label><input id="s-pin" class="input num" inputmode="numeric" maxlength="4" autocomplete="new-password" style="max-width:160px">
      <span class="hint">${src && src.id === app.me.id ? 'This is your own PIN.' : 'Tell them this PIN in person. They must choose their own PIN when they next sign in.'}</span></div>
    ${src ? html`<label class="switch"><input type="checkbox" id="s-active" ${s.active ? 'checked' : ''}> Active (inactive staff are signed out and can't sign in)</label>` : ''}
    ${err ? html`<div class="banner critical" role="alert">${ic('alert')}<div>${err}</div></div>` : ''}</div>`);
  paint();
  const read = () => { s.name = $('#s-name', d).value; s.doctor_id = $('#s-doc', d) ? Number($('#s-doc', d).value) || null : null; s.pin = $('#s-pin', d).value; s.mobile = $('#s-mobile', d).value; if ($('#s-active', d)) s.active = $('#s-active', d).checked; };
  delegate(d, {
    role: (b) => { read(); s.role = b.dataset.v; paint(); },
    save: (b) => busy(b, async () => {
      read();
      try { await api('/api/setup/staff', { method: 'POST', body: { ...s, id: src?.id, pin: s.pin || undefined } }); toast('Saved.', 'success'); close(); load(); } catch (e2) { err = e2.message; paint(); }
    }),
  });
}

const actions = {
  tab: (b) => { tab = b.dataset.t; draw(); },
  editDoc: (b) => editDoctor(b.dataset.id),
  editStaff: (b) => editStaff(b.dataset.id),
  toggleLang: (b) => { const l = b.dataset.l; const L = data.clinic.languages; data.clinic.languages = L.includes(l) ? L.filter((x) => x !== l) : [...L, l]; b.setAttribute('aria-pressed', data.clinic.languages.includes(l)); },
  rmLogo: () => { data.clinic.logo = ''; draw(); },
  saveClinic: (b) => busy(b, async () => {
    try {
      const out = await api('/api/setup/clinic', { method: 'PUT', body: { name: $('#c-name', el).value, address: $('#c-addr', el).value, languages: data.clinic.languages, defaultLang: $('#c-def', el).value, logo: data.clinic.logo } });
      data.clinic = out.clinic;
      app.clinic = out.clinic;
      toast('Clinic saved.', 'success');
    } catch (err) { toastError(err); }
  }),
  saveWalkin: async () => {
    const pct = Number($('#walkin').value);
    if (!Number.isInteger(pct) || pct < 0 || pct > 80) { toast('Enter a whole number from 0 to 80.', 'error'); $('#walkin').focus(); return; }
    try { data.walkinPct = (await api('/api/setup/walkin', { method: 'PUT', body: { pct } })).walkinPct; toast(`${data.walkinPct}% of each session is now kept for walk-ins.`, 'success'); } catch (err) { toastError(err); }
  },
  regenQr: async () => {
    const ok = await confirmDialog({ title: 'Make a new clinic QR code?', body: 'Printed posters with the old code stop working. Print the new poster afterwards.', confirm: 'Make new code', danger: true });
    if (!ok) return;
    try { await api('/api/setup/clinic-qr/regenerate', { method: 'POST' }); toast('New clinic QR made. Print the new poster.', 'success'); } catch (err) { toastError(err); }
  },
  realData: async () => {
    const v = await confirmDialog({ title: 'Mark this clinic as holding real patient data?', body: 'Phone sign-up with the demo code stops, and new patients get a random PIN. This can’t be undone from the app.', confirm: 'Mark as real data', input: { label: 'Type REAL DATA to confirm', required: true, placeholder: 'REAL DATA' } });
    if (v !== 'REAL DATA') { if (v) toast('Type REAL DATA exactly to confirm.', 'error'); return; }
    try { await api('/api/setup/real-data', { method: 'POST', body: { confirm: 'REAL DATA' } }); toast('Marked as holding real patient data.', 'success'); load(); } catch (err) { toastError(err); }
  },
  reset: async () => {
    const v = await confirmDialog({ title: 'Reset all demo data?', body: 'Every appointment, patient and prescription returns to the fictional starting state. This can’t be undone.', confirm: 'Reset everything', danger: true, input: { label: 'Type RESET to confirm', required: true, placeholder: 'RESET' } });
    if (v !== 'RESET') { if (v) toast('Type RESET exactly to confirm.', 'error'); return; }
    try { await api('/api/demo/reset', { method: 'POST', body: { confirm: 'RESET' } }); toast('Demo data reset.', 'success'); setTimeout(() => location.reload(), 600); } catch (err) { toastError(err); }
  },
};

document.addEventListener('change', async (e) => {
  if (e.target.id !== 'logo' || !el) return;
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 300000) return toast('That logo is over 300 KB. Please use a smaller image.', 'error');
  const reader = new FileReader();
  reader.onload = () => { data.clinic.logo = reader.result; draw(); toast('Logo ready: press Save clinic.', 'info'); };
  reader.readAsDataURL(file);
});
