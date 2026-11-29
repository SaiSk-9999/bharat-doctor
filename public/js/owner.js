// Owner: what needs attention now, per-doctor strips, and the day summary.
import { api, html, mount, ic, $, delegate, dateLabel, docStatusLabel, DOC_STATUS, clock, addDays } from './core.js';
import { app, openAppointment, setTitle } from './staff.js';

let el;
let date = null;
export default {
  async render(root) {
    el = root;
    date = date || app.today;
    delegate(root, {
      open: (b) => openAppointment(Number(b.dataset.id)),
      day: (b) => { date = b.dataset.date; draw(); },
    });
    root.addEventListener('change', (e) => { if (e.target.id === 'ov-date' && e.target.value) { date = e.target.value; draw(); } });
    await draw();
  },
  onChange: () => draw(true),
  destroy() { el = null; },
};

async function draw(quiet) {
  let d;
  try { d = await api(`/api/owner/overview?date=${date}`); } catch (err) { if (!quiet && el) mount(el, html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`); return; }
  if (!el) return;
  let billing = null;
  try { billing = await api(`/api/billing/today?date=${date}`); } catch { /* billing not available yet */ }
  const rs = (paise) => `₹${(paise / 100).toFixed(2)}`;
  setTitle(date === app.today ? 'Today' : dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long' }), app.clinic.name);
  const t = d.perDoctor.reduce((a, x) => ({ registered: a.registered + x.registered, waiting: a.waiting + x.waiting, withDoctor: a.withDoctor + x.withDoctor, seen: a.seen + x.seen, urgent: a.urgent + x.urgent, noShow: a.noShow + x.noShow }), { registered: 0, waiting: 0, withDoctor: 0, seen: 0, urgent: 0, noShow: 0 });
  const waits = d.perDoctor.map((x) => x.avgWait).filter((x) => x != null);
  const cons = d.perDoctor.map((x) => x.avgConsult).filter((x) => x != null);
  const s = d.summary;
  const avg = (a) => (a.length ? Math.round(a.reduce((p, c) => p + c, 0) / a.length) : null);
  mount(el, html`<div class="stack owner-workspace" style="gap:18px">
    <div class="row wrap"><button class="btn sm" data-act="day" data-date="${addDays(date, -1)}">${ic('chevL', 's')} Previous day</button>
      <input type="date" id="ov-date" class="input" value="${date}" style="width:auto;min-height:32px">
      ${date !== app.today ? html`<button class="btn sm" data-act="day" data-date="${app.today}">Today</button>` : ''}
      <span class="spacer"></span><span class="xs faint">${date === app.today ? html`Live · updated ${clock(d.updatedAt)}` : 'End-of-day figures'}</span></div>
    ${(() => {
      const busiest = [...d.perDoctor].filter((x) => x.working).sort((a, b) => (b.registered + b.waiting) - (a.registered + a.waiting))[0];
      const slow = [...d.perDoctor].filter((x) => x.avgWait != null).sort((a, b) => b.avgWait - a.avgWait)[0];
      if (!busiest || busiest.registered + busiest.waiting === 0) return '';
      return html`<div class="banner caution">${ic('activity')}<div><b>Longest queue: ${busiest.doctor.name}, ${busiest.registered + busiest.waiting} waiting</b> (${docStatusLabel(busiest.status)}).${slow ? html` Longest measured wait today: ${slow.doctor.name}, ${slow.avgWait} min average from check-in to doctor.` : ' Wait times not measured yet today.'} <a href="#/opd">Open OPD</a></div></div>`;
    })()}
    ${t.urgent ? html`<div class="banner critical">${ic('alert')}<div><b>${t.urgent} urgent patient${t.urgent > 1 ? 's' : ''} in the clinic.</b> They are pinned to the top of their doctor's queue.</div></div>` : ''}
    <section class="owner-overview" aria-label="Clinic overview">
      <div class="dashboard-heading"><div><span class="section-kicker">AT A GLANCE</span><h2>Clinic performance</h2></div><span class="small muted">${dateLabel(date)}</span></div>
      <div class="owner-metrics">
        ${metric('Patients seen', t.seen, 'checkCircle', 'Completed consultations')}
        ${metric('Waiting for doctor', t.waiting, 'users', 'In the waiting queue')}
        ${metric('Verified collections', billing ? rs(billing.collectedPaise) : '—', 'file', billing ? `${billing.bills} issued bills` : 'Not available')}
        ${metric('Average wait', avg(waits) != null ? `${avg(waits)} min` : '—', 'clock', avg(waits) == null ? 'Not measured yet' : 'Check-in to doctor')}
      </div>
      <div class="owner-flow">
        <div class="owner-flow-item"><span class="flow-spot"></span><span>Registered / vitals</span><b>${t.registered}</b></div>
        <div class="owner-flow-item"><span class="flow-spot"></span><span>With doctor</span><b>${t.withDoctor}</b></div>
        <div class="owner-flow-item ${t.urgent ? 'urgent' : ''}"><span class="flow-spot"></span><span>Urgent</span><b>${t.urgent}</b></div>
        <div class="owner-flow-item"><span class="flow-spot"></span><span>No-shows</span><b>${t.noShow}</b></div>
        <div class="owner-flow-item"><span>Average consult</span><b>${avg(cons) != null ? `${avg(cons)} min` : '—'}</b></div>
      </div>
    </section>
    <section class="card"><div class="card-h">${ic('stethoscope')}<h3 class="grow">Doctors</h3><a class="btn ghost sm" href="#/queue">Open queue ${ic('arrowR', 's')}</a></div>
      ${d.perDoctor.map((x) => html`<div class="docstrip">
        <div class="row" style="min-width:0"><span style="width:10px;height:36px;border-radius:4px;background:${x.doctor.color}"></span><div style="min-width:0"><b class="ellipsis" style="display:block">${x.doctor.name}</b>
          ${x.working ? html`<span class="badge ${DOC_STATUS[x.status.status]?.cls || ''}"><span class="dot"></span>${docStatusLabel(x.status)}</span>` : html`<span class="badge">Off today</span>`}</div></div>
        ${[['registered', 'Registered'], ['waiting', 'Waiting'], ['withDoctor', 'In room'], ['seen', 'Seen'], ['urgent', 'Urgent']].map(([k, l]) => html`<div class="n"><b style="${k === 'urgent' && x[k] ? 'color:var(--critical)' : ''}">${x[k]}</b><span>${l}</span></div>`)}
        <div class="mini-q">${x.queue.length ? x.queue.map((q) => html`<button class="chip-btn" style="min-height:30px;padding:2px 10px" data-act="open" data-id="${q.id}"><span class="tok ${q.red_flag ? 'urgent' : ''}">${q.token}</span>${q.patient.split(' ')[0]}${q.wait_min != null ? html`<span class="faint xs num">${q.wait_min}m</span>` : ''}</button>`) : html`<span class="small faint">Queue clear</span>`}</div>
      </div>`)}</section>
    <div class="grid2" style="align-items:start">
      <section class="card"><div class="card-h">${ic('clipboard')}<h3 class="grow">Day summary</h3><span class="xs faint">${dateLabel(date)}</span></div>
        <div class="card-b"><div class="kpis" style="grid-template-columns:repeat(2,1fr)">
          ${kpi('Patients', s.total, `${s.seen} seen · ${s.viaKiosk} via kiosk`)}${kpi('New vs repeat', `${s.newPatients} / ${s.repeatPatients}`, 'first visit vs returning')}
          ${kpi('Prescriptions approved', s.rxApproved)}${kpi('Voice notes played', s.voiceNotesPlayed, s.rxApproved ? `of ${s.rxApproved} prescriptions today` : '')}
          ${kpi('Glance before consult', s.glanceBeforeConsult ? `${s.glanceBeforeConsult.percent}%` : '—', s.glanceBeforeConsult ? `of ${s.glanceBeforeConsult.of} consultations · target 70%` : 'No consultations yet')}
          ${kpi('Doses marked taken', s.adherenceAvg ? `${s.adherenceAvg.percent}%` : '—', s.adherenceAvg ? `self-reported · ${s.adherenceAvg.patients} patients, 30 days` : 'No app data yet')}
        </div></div></section>
      <section class="card"><div class="card-h">${ic('sparkle')}<h3 class="grow">Effort saved · measured today</h3><span class="xs faint">from real events, not targets</span></div>
        <div class="card-b"><div class="kpis" style="grid-template-columns:repeat(2,1fr)">
          ${kpi('Bharat Doctor check-ins', s.roi.kioskCompleted, s.roi.kioskCompleted ? `${s.roi.kioskUnassisted} without staff help` : 'None yet today')}
          ${kpi('Kiosk time (median)', s.roi.kioskMedianSecReturning != null || s.roi.kioskMedianSecNew != null ? `${s.roi.kioskMedianSecReturning ?? '—'}s / ${s.roi.kioskMedianSecNew ?? '—'}s` : '—', 'returning / new · target 60s / 120s')}
          ${kpi('Voice requests', s.roi.voiceCommands, `${s.roi.voiceExecuted} actions done · ${s.roi.voiceAnswered} answered · ${s.roi.voiceClarified} clarified · ${s.roi.voiceRejected} refused`)}
          ${kpi('Vitals entered by voice', `${s.roi.vitalsByVoice}`, `${s.roi.vitalsManual} typed`)}
          ${kpi('Prescription prep (median)', s.roi.rxMedianSec != null ? `${s.roi.rxMedianSec}s` : '—', 'draft opened → approved · target 30s')}
          ${kpi('Talking prescriptions played', s.voiceNotesPlayed, s.rxApproved ? `of ${s.rxApproved} approved today` : '')}
        </div></div></section>
      ${billing ? html`<section class="card"><div class="card-h">${ic('file')}<h3 class="grow">Collections</h3><span class="xs faint">verified only</span></div>
        <div class="card-b"><div class="kpis" style="grid-template-columns:repeat(2,1fr)">
          ${kpi('Collected', rs(billing.collectedPaise), `${billing.bills} issued bill${billing.bills === 1 ? '' : 's'}`)}
          ${kpi('Outstanding', rs(billing.outstandingPaise), billing.outstandingPaise ? 'not yet collected' : 'fully reconciled')}
          ${kpi('Cash', rs(billing.byMethodPaise.cash || 0))}${kpi('UPI', rs(billing.byMethodPaise.upi || 0))}
        </div></div></section>` : ''}
      <section class="card"><div class="card-h">${ic('calendar')}<h3 class="grow">Follow-ups due tomorrow</h3><span class="badge outline num">${s.followUpsTomorrow.length}</span></div>
        <div class="card-b">${s.followUpsTomorrow.length ? html`<ul style="margin:0;padding-left:18px" class="small">${s.followUpsTomorrow.map((f) => html`<li><b>${f.name}</b> · ${f.doctor}</li>`)}</ul>
          <p class="xs faint" style="margin-top:8px">They get an in-app reminder at 6 PM today.</p>` : html`<p class="small faint">No follow-ups due tomorrow.</p>`}
          ${s.noShows ? html`<p class="small" style="margin-top:10px">${ic('ban', 's')} ${s.noShows} no-show${s.noShows > 1 ? 's' : ''} today.</p>` : ''}</div></section>
    </div></div>`);
}
const kpi = (k, v, sub = '', cls = '') => html`<div class="kpi ${cls}"><div class="v">${v}</div><div class="k">${k}</div>${sub ? html`<div class="s">${sub}</div>` : ''}</div>`;

const metric = (label, value, icon, note) => html`<div class="owner-metric"><div class="metric-top"><span>${ic(icon,'s')}</span><b>${label}</b></div><strong>${value}</strong><small>${note}</small></div>`;
