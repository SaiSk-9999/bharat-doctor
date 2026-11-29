// OPD Command Center: the receptionist's single workspace for the day.
// Expected → Needs vitals → Ready for doctor → With doctor → Done, with the next action on every card.
import { api, html, mount, ic, $, delegate, toast, toastError, busy, statusBadge, docStatusLabel, DOC_STATUS, LANG_LABEL, ago, time12, dateLabel, speakBrowser } from './core.js';
import { app, openRegister, openAppointment, loadDoctors } from './staff.js';
import { openCommand } from './command.js';

let el;
let data = null;
export default {
  async render(root) {
    el = root;
    delegate(root, actions);
    root.addEventListener('change', onStatus);
    await draw();
  },
  onChange: () => draw(true),
  destroy() { el = null; },
};

async function draw(quiet) {
  try {
    const [q, tasks, alerts] = await Promise.all([api('/api/queue'), api('/api/opd/tasks'), api('/api/alerts')]);
    data = { q, tasks, alerts: alerts.alerts };
  } catch (err) {
    if (!quiet && el) mount(el, html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`);
    return;
  }
  if (!el) return;
  const all = data.q.queues.flatMap((q) => [...q.active, ...q.other].map((r) => ({ ...r, doctor: q.doctor })));
  const lane = {
    expected: all.filter((r) => ['registered', 'vitals', 'waiting'].includes(r.status) && !r.arrived),
    vitals: all.filter((r) => r.arrived && r.status === 'registered' && !r.has_vitals),
    ready: all.filter((r) => r.arrived && (['vitals', 'waiting'].includes(r.status) || (r.status === 'registered' && r.has_vitals))),
    room: all.filter((r) => ['with_doctor', 'rx_pending'].includes(r.status)),
    done: all.filter((r) => r.status === 'done'),
  };
  const urgent = all.filter((r) => r.red_flag && !['done', 'cancelled', 'no_show'].includes(r.status));
  const help = data.alerts.filter((a) => a.type === 'kiosk_help' || a.type === 'urgent_update');
  const t = data.tasks;
  mount(el, html`<div class="opd">
    <div class="opd-top">
      <div class="kpis opd-kpis">
        ${kpi('Expected', lane.expected.length, 'booked, not arrived')}${kpi('Needs vitals', lane.vitals.length, 'arrived')}${kpi('Ready for doctor', lane.ready.length, '')}
        ${kpi('With doctor', lane.room.length, '')}${kpi('Done', lane.done.length, 'today')}${kpi('Urgent', urgent.length, '', urgent.length ? 'alert' : '')}
      </div>
      <div class="opd-quick">
        <button class="btn primary" data-act="register">${ic('userPlus')} Register</button>
        <button class="btn soft" data-act="speak">${app.voice.stt ? html`${ic('mic')} Speak a task` : html`${ic('keyboard')} Type a task`}</button>
        <a class="btn" href="#/vitals">${ic('heart')} Vitals Mode</a>
        <a class="btn" href="#/calendar">${ic('calendar')} Calendar</a>
      </div>
    </div>
    <section class="opd-docs" aria-label="Doctor availability">${data.q.queues.map((q) => {
      const st = q.status;
      const waiting = q.active.filter((r) => r.wait_min != null).length;
      const val = st?.status === 'running_late' ? `running_late:${st.delay_min}` : st?.status || 'not_arrived';
      return html`<div class="opd-doc" style="--doc:${app.doctors.find((d) => d.id === q.doctor.id)?.color || 'var(--primary)'}">
        <div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${q.doctor.name}</b><span class="xs muted">${waiting} in line · ~${q.avgConsult} min each${q.measured ? '' : ' (est.)'}</span></div>
        <label class="sr-only" for="od-${q.doctor.id}">${q.doctor.name} status</label>
        <select id="od-${q.doctor.id}" class="status-select ${DOC_STATUS[st?.status]?.cls || ''}" data-doc="${q.doctor.id}">${[['not_arrived', 'Not arrived'], ['arrived', 'In clinic'], ['running_late:15', 'Late 15 min'], ['running_late:30', 'Late 30 min'], ['running_late:60', 'Late 60 min'], ['break', 'On a break'], ['emergency', 'Emergency'], ['done_for_today', 'Done for today']]
          .map(([v, l]) => html`<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`)}</select></div>`;
    })}</section>
    <div class="opd-main">
      <div class="lanes">
        ${laneCol('Expected today', 'clock', lane.expected, (r) => html`${late15(r) ? html`<span class="badge amber">15+ min late</span><button class="btn sm" data-act="noshow" data-id="${r.id}">No-show?</button>` : ''}<button class="btn sm primary" data-act="checkin" data-id="${r.id}">${ic('check', 's')} Arrived</button>`, 'Booked patients who haven’t arrived. Check them in when they reach the desk.')}
        ${laneCol('Needs vitals', 'heart', lane.vitals, (r) => html`<a class="btn sm soft" href="#/vitals/${r.id}">${ic('heart', 's')} Vitals</a>`, 'Arrived. Take BP, sugar and weight.')}
        ${laneCol('Ready for doctor', 'users', lane.ready, (r) => (r.wait_min != null ? html`<span class="wait">${r.position === 1 ? 'Next' : `${r.position}${ord(r.position)}`}${r.wait_min > 0 ? html` · ~<b>${r.wait_min}</b>m` : ''}</span>` : ''), 'Waiting for the doctor, in order.')}
        ${laneCol('With doctor', 'stethoscope', lane.room, () => html`<span class="badge teal">In room</span>`, '')}
      </div>
      <aside class="opd-side">
        ${urgent.length ? html`<section class="card" style="border-color:var(--critical-line)"><div class="card-h" style="color:var(--critical)">${ic('alert')}<h3>Urgent now</h3></div>
          ${urgent.map((r) => html`<button class="opd-task" data-act="open" data-id="${r.id}"><span class="tok urgent">${r.token_no}</span><span class="grow"><b>${r.patient}</b><span>${r.red_flag} · ${r.doctor.name}</span></span></button>`)}</section>` : ''}
        <section class="card"><div class="card-h">${ic('bell')}<h3 class="grow">Needs a person</h3></div>
          ${help.map((a) => html`<div class="opd-task"><span class="tok" style="background:var(--caution)">${ic('help', 's')}</span><span class="grow"><b>${a.type === 'kiosk_help' ? 'Sahayak help' : 'Patient report'}</b><span>${a.message}</span></span><button class="btn ghost sm" data-act="ack" data-id="${a.id}">Done</button></div>`)}
          ${t.calls ? html`<a class="opd-task" href="#/calls"><span class="tok" style="background:var(--caution)">${ic('phone', 's')}</span><span class="grow"><b>${t.calls} patient${t.calls > 1 ? 's' : ''} to phone</b><span>Booking changed; not on the app</span></span>${ic('chevR', 's')}</a>` : ''}
          ${t.needsConfirmation.map((x) => html`<button class="opd-task" data-act="open" data-id="${x.id}"><span class="tok">${x.token_no}</span><span class="grow"><b>${x.name}: confirm new day</b><span>${x.doctor} · ${dateLabel(x.date)} ${x.label}</span></span></button>`)}
          ${t.updates.map((u) => html`<div class="opd-task"><span class="tok" style="background:${u.red_flag ? 'var(--critical)' : 'var(--violet)'}">${ic('smartphone', 's')}</span><span class="grow"><b>${u.name}</b><span>“${u.text}” · ${ago(u.created_at)}</span></span></div>`)}
          ${!help.length && !t.calls && !t.needsConfirmation.length && !t.updates.length ? html`<p class="small faint" style="padding:12px 16px">Nothing waiting for you.</p>` : ''}
          ${t.followUpsTomorrow ? html`<p class="xs muted" style="padding:0 16px 12px">${t.followUpsTomorrow} follow-up${t.followUpsTomorrow > 1 ? 's' : ''} due tomorrow (reminded in the app at 6 PM).</p>` : ''}
        </section>
        <section class="card"><div class="card-h">${ic('checkCircle')}<h3 class="grow">Done today</h3><span class="badge outline num">${lane.done.length}</span></div>
          ${lane.done.slice(-6).reverse().map((r) => html`<div class="opd-task"><span class="tok" style="background:var(--success)">${r.token_no}</span><span class="grow"><b>${r.patient}</b><span>${r.doctor.name}${r.rx_id ? ' · prescription ready' : ''}</span></span>
            ${r.rx_id ? html`<button class="btn sm" data-act="open" data-id="${r.id}" title="Play the voice note for the patient">${ic('volume', 's')} Play</button>` : ''}</div>`)}
          ${!lane.done.length ? html`<p class="small faint" style="padding:12px 16px">No consultations finished yet.</p>` : ''}</section>
      </aside>
    </div></div>`);
}
// Suggest (never apply) no-show once a booking is 15+ minutes past its slot.
const late15 = (r) => { const now = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }); const [h, m] = r.time.split(':').map(Number); const [H, M] = now.split(':').map(Number); return r.date === app.today && H * 60 + M - (h * 60 + m) >= 15; };
const ord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const kpi = (k, v, s, cls = '') => html`<div class="kpi ${cls}"><div class="v">${v}</div><div class="k">${k}</div>${s ? html`<div class="s">${s}</div>` : ''}</div>`;

function laneCol(title, icon, rows, action, hint) {
  return html`<section class="lane" aria-label="${title}"><div class="lane-h">${ic(icon, 's')}<b>${title}</b><span class="badge outline num">${rows.length}</span></div>
    <div class="lane-b">${rows.length ? rows.map((r) => html`<div class="lane-card ${r.red_flag ? 'urgent' : ''}">
      <button class="lane-main" data-act="open" data-id="${r.id}"><span class="tok ${r.red_flag ? 'urgent' : ''}">${r.token_no}</span>
        <span class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${r.patient}</b><span class="xs muted ellipsis" style="display:block">${r.doctor.name.replace('Dr. ', 'Dr ')} · ${r.label}${r.source === 'kiosk' ? ' · Sahayak' : r.source === 'app' ? ' · app' : ''}</span>
        ${r.red_flag ? html`<span class="badge solid-red" style="margin-top:4px">${r.red_flag}</span>` : r.complaint ? html`<span class="xs ellipsis" style="display:block;color:var(--ink-2)">${r.complaint}</span>` : ''}</span></button>
      <div class="lane-act">${action(r)}</div></div>`) : html`<p class="xs faint" style="padding:8px 4px">${hint || 'None'}</p>`}</div></section>`;
}

async function onStatus(e) {
  const sel = e.target.closest('select[data-doc]');
  if (!sel) return;
  const [status, delay] = sel.value.split(':');
  try {
    await api(`/api/doctors/${sel.dataset.doc}/status`, { method: 'POST', body: { status, delay: Number(delay) || undefined } });
    toast('Doctor status updated. Waiting patients see the new estimate.', 'success');
    await loadDoctors();
    draw(true);
  } catch (err) { toastError(err); draw(true); }
}

const actions = {
  register: () => openRegister(),
  speak: () => openCommand(true),
  open: (b) => openAppointment(Number(b.dataset.id)),
  checkin: (b) => busy(b, async () => {
    try { const a = await api(`/api/appointments/${b.dataset.id}/checkin`, { method: 'POST' }); toast(`Token ${a.token_no}, ${a.patient}: checked in.`, 'success'); draw(true); } catch (err) { toastError(err); }
  }),
  noshow: async (b) => {
    if (!confirm('Mark as no-show? Only if the patient has not come.')) return;
    try { await api(`/api/appointments/${b.dataset.id}/status`, { method: 'POST', body: { status: 'no_show' } }); draw(true); } catch (err) { toastError(err); }
  },
  ack: async (b) => { await api(`/api/alerts/${b.dataset.id}/ack`, { method: 'POST' }).catch(toastError); draw(true); },
};
export { statusBadge, docStatusLabel, LANG_LABEL, time12, speakBrowser };
