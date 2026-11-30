// Live queue per doctor: urgent always first, estimated waits, one-tap next actions.
import { api, html, mount, ic, $, delegate, toast, toastError, busy, statusBadge, time12, DOC_STATUS, docStatusLabel, LANG_LABEL } from './core.js';
import { app, openAppointment, openRegister } from './staff.js';

let el;
let data = null;
export default {
  async render(root) {
    el = root;
    delegate(root, actions);
    await draw();
  },
  onChange: () => draw(true),
  destroy() { el = null; },
};

async function draw(quiet) {
  try {
    data = await api('/api/queue');
  } catch (err) {
    if (!quiet && el) mount(el, html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`);
    return;
  }
  if (!el) return;
  const total = data.queues.reduce((n, q) => n + q.active.length, 0);
  mount(el, html`
    <div class="queue-toolbar"><div class="grow"><h2>Live patient queue</h2><p class="muted">${total ? `${total} patient${total > 1 ? 's' : ''} in the clinic now. Waits are estimates from today's real consultation times.` : 'No one is waiting right now.'}</p></div>
      ${app.me.role !== 'doctor' ? html`<button class="btn primary sm" data-act="register">${ic('userPlus', 's')} New registration</button>` : ''}</div>
    <div class="queue-panels">${data.queues.map(panel)}</div>`);
}

function panel(q) {
  const st = q.status;
  const cls = DOC_STATUS[st?.status]?.cls;
  const canAct = app.me.role !== 'doctor' || q.doctor.id === app.me.doctor_id;
  return html`<section class="card queue-panel" aria-label="${q.doctor.name} queue">
    <div class="q-head"><div class="q-doctor grow"><h3>${q.doctor.name}</h3><div class="xs muted">${q.doctor.speciality || ''} · avg ${q.avgConsult} min per patient ${q.measured ? '(measured today)' : '(slot length, until measured)'}</div></div>
      <div class="q-doctor-badges"><span class="badge ${cls || ''}"><span class="dot"></span>${docStatusLabel(st)}</span>
      <span class="badge outline num">${q.active.length} in queue</span></div></div>
    ${q.active.length ? q.active.map((r) => row(r, canAct)) : html`<div class="empty" style="padding:24px">${ic('checkCircle')}<p>Queue is clear.</p></div>`}
    ${q.other.length ? html`<details class="q-done"><summary>Earlier and upcoming today (${q.other.length})</summary>
      ${q.other.map((r) => html`<div class="row small" style="padding:6px 0;border-top:1px solid var(--line-2);cursor:pointer" data-act="open" data-id="${r.id}"><span class="tok">${r.token_no}</span><span class="grow">${r.patient}</span><span class="num faint">${r.label}</span>${statusBadge(r.status)}</div>`)}</details>` : ''}
  </section>`;
}

function row(r, canAct) {
  const next = {
    registered: { label: 'Add vitals', act: 'open', icon: 'heart' },
    vitals: { label: 'Ready', act: 'ready', icon: 'check' },
    waiting: null,
    with_doctor: null,
  }[r.status];
  return html`<div class="q-row ${r.red_flag ? 'urgent' : ''}">
    <span class="tok ${r.red_flag ? 'urgent' : ''}" style="height:28px;min-width:34px;font-size:14px">${r.token_no}</span>
    <div class="q-patient">
      <div class="who-line"><b>${r.patient}</b><span class="small muted">${[r.age && `${r.age}y`, r.gender, LANG_LABEL[r.lang]].filter(Boolean).join(' · ')}</span>
        ${r.red_flag ? html`<span class="badge solid-red">${ic('alert', 's')} ${r.red_flag}</span>` : ''}
        ${r.returning ? html`<span class="badge outline">Returning</span>` : html`<span class="badge blue">New</span>`}
        ${r.new_uploads ? html`<span class="badge violet">${ic('file', 's')} ${r.new_uploads} new</span>` : ''}
        ${r.source === 'kiosk' ? html`<span class="kiosk-mark">via kiosk</span>` : ''}</div>
      <div class="cc ellipsis">${r.complaint || html`<span class="faint">No complaint recorded</span>`}${r.duration ? ` · ${r.duration}` : ''}</div>
      <div class="q-status-line">${statusBadge(r.status)}
        <span class="wait">${r.wait_min != null ? html`${r.position === 1 ? 'Next' : `${ordinal(r.position)} in line`} · about <b>${r.wait_min}</b> min` : r.status === 'with_doctor' ? 'In the consultation room' : ''}</span>
        <span class="xs faint num q-slot">Slot ${r.label}</span></div>
    </div>
    <div class="act">
      ${canAct && app.me.role === 'doctor' && ['registered', 'vitals', 'waiting'].includes(r.status) ? html`<a class="btn sm primary" href="#/consult/${r.id}">Open</a>` : ''}
      ${canAct && app.me.role !== 'doctor' && next ? html`<button class="btn sm ${next.act === 'ready' ? 'soft' : ''}" data-act="${next.act}" data-id="${r.id}">${ic(next.icon, 's')} ${next.label}</button>` : ''}
      <button class="btn ghost sm" data-act="open" data-id="${r.id}" aria-label="Details for ${r.patient}">${ic('more', 's')}</button>
    </div>
  </div>`;
}
const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

const actions = {
  open: (b) => openAppointment(Number(b.dataset.id)),
  register: () => openRegister(),
  ready: (b) => busy(b, async () => {
    try { await api(`/api/appointments/${b.dataset.id}/status`, { method: 'POST', body: { status: 'waiting' } }); toast('Ready for the doctor.', 'success'); draw(true); } catch (err) { toastError(err); }
  }),
};
export { time12 };
