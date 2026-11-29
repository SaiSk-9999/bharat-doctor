// The desk's primary workspace: a day view with one column per doctor, a week view,
// blocking with automatic, ordered rescheduling, and doctor status.
import { api, html, mount, ic, $, $$, delegate, toast, toastError, overlay, confirmDialog, busy, time12, dateLabel, addDays, nowHHMM, statusBadge, DOC_STATUS, esc } from './core.js';
import { app, openRegister, openAppointment, loadDoctors, doctorById } from './staff.js';

const st = { date: app.today, mode: 'day', filter: null, weekDoctor: null, data: null };
let el;

export default {
  async render(root) {
    el = root;
    st.date = st.date || app.today;
    if (!st.filter) st.filter = app.me.role === 'doctor' ? [app.me.doctor_id] : app.doctors.filter((d) => d.active).map((d) => d.id);
    st.weekDoctor = st.weekDoctor || (app.me.role === 'doctor' ? app.me.doctor_id : st.filter[0]);
    delegate(root, actions);
    root.addEventListener('change', onChangeInput);
    await draw();
  },
  onChange: () => draw(true),
  destroy() { el = null; },
};

async function draw(quiet) {
  if (!el) return;
  const today = app.today;
  const strip = Array.from({ length: 9 }, (_, i) => addDays(st.date, i - 2));
  let body;
  try {
    if (st.mode === 'day') {
      st.data = await api(`/api/calendar?date=${st.date}&doctors=${st.filter.join(',')}`);
      body = dayView(st.data);
    } else {
      const w = await api(`/api/calendar/week?doctor=${st.weekDoctor}&start=${st.date}`);
      body = weekView(w);
    }
  } catch (err) {
    if (quiet) return;
    body = html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`;
  }
  if (!el) return;
  const canFilter = app.me.role !== 'doctor';
  mount(el, html`
    <div class="cal-toolbar">
      <button class="btn sm" data-act="today" ${st.date === today ? 'disabled' : ''}>Today</button>
      <button class="btn ghost icon sm" data-act="shift" data-n="-1" aria-label="Previous day">${ic('chevL')}</button>
      <div class="datestrip" role="group" aria-label="Choose a day">${strip.map((d) => html`
        <button data-act="pick" data-date="${d}" aria-pressed="${d === st.date}" class="${d === today ? 'today' : ''}"><span>${dateLabel(d, { weekday: 'short' })}</span><b>${dateLabel(d, { day: 'numeric' })}</b></button>`)}</div>
      <button class="btn ghost icon sm" data-act="shift" data-n="1" aria-label="Next day">${ic('chevR')}</button>
      <label class="sr-only" for="cal-date">Jump to date</label>
      <input type="date" id="cal-date" class="input" style="width:auto;min-height:34px" value="${st.date}">
      <span class="spacer"></span>
      <div class="seg" role="group" aria-label="View">
        <button data-act="mode" data-mode="day" aria-pressed="${st.mode === 'day'}">Day</button>
        <button data-act="mode" data-mode="week" aria-pressed="${st.mode === 'week'}">Week</button>
      </div>
      <button class="btn sm" data-act="block">${ic('ban', 's')} Block time</button>
    </div>
    ${canFilter ? html`<div class="chips" style="margin-bottom:14px" role="group" aria-label="${st.mode === 'day' ? 'Doctors shown' : 'Doctor'}">
      ${app.doctors.filter((d) => d.active).map((d) => html`<button class="chip-btn" data-act="${st.mode === 'day' ? 'filter' : 'weekdoc'}" data-id="${d.id}"
        aria-pressed="${st.mode === 'day' ? st.filter.includes(d.id) : st.weekDoctor === d.id}"><span style="width:8px;height:8px;border-radius:50%;background:${d.color}"></span>${d.name}</button>`)}
    </div>` : ''}
    <div id="cal-body">${body}</div>`);
}

function dayView(data) {
  const cols = data.columns;
  if (!cols.length) return html`<div class="empty">${ic('calendar')}<h3>No doctors selected</h3><p>Pick at least one doctor above.</p></div>`;
  const isToday = data.date === app.today;
  const now = nowHHMM();
  return html`<div class="cal-grid" style="--cols:${cols.length}">${cols.map((c) => {
    const canAct = app.me.role !== 'doctor' || c.doctor.id === app.me.doctor_id;
    const rows = [];
    let prev = null;
    let nowPlaced = !isToday || data.date < app.today;
    for (const s of c.slots) {
      if (prev && minutes(s.time) - minutes(prev) > c.doctor.slot_minutes) rows.push(html`<div class="session-gap">Break ${time12(addMin(prev, c.doctor.slot_minutes))} – ${s.label}</div>`);
      if (!nowPlaced && s.time > now) { rows.push(html`<div class="now-line" aria-label="Now"></div>`); nowPlaced = true; }
      rows.push(slotRow(c, s, canAct));
      prev = s.time;
    }
    return html`<section class="doc-col" style="--doc:${c.doctor.color || 'var(--primary)'}" aria-label="${c.doctor.name}">
      <div class="doc-col-h">
        <div class="top"><div class="grow"><h3 class="ellipsis">${c.doctor.name}</h3><div class="spec">${c.doctor.speciality || ''} · ${c.doctor.slot_minutes}-min slots</div></div>
          <div class="cnt"><b>${c.count}</b><span>booked</span></div></div>
        ${isToday && c.working ? html`<div class="row">${statusSelect(c.doctor.id, c.status, canAct)}<span class="spacer"></span>
          ${canAct ? html`<button class="btn ghost sm" data-act="block" data-doc="${c.doctor.id}">${ic('ban', 's')} Block</button>` : ''}</div>`
        : c.working && canAct ? html`<div class="row"><span class="spacer"></span><button class="btn ghost sm" data-act="block" data-doc="${c.doctor.id}">${ic('ban', 's')} Block</button></div>` : ''}
      </div>
      ${c.extra.length ? html`<div class="slots" style="border-bottom:1px dashed var(--line)"><div class="xs faint" style="padding:0 4px">Outside the schedule</div>${c.extra.map((a) => bookedRow({ time: a.time, label: a.label }, a))}</div>` : ''}
      ${c.working ? html`<div class="slots">${rows}</div>` : html`<div class="not-working">${ic('moon')} ${c.doctor.name.split(' ').slice(0, 2).join(' ')} doesn't work on ${dateLabel(data.date, { weekday: 'long' })}s.</div>`}
      ${c.cancelled.length ? html`<details class="cancelled-list"><summary>Cancelled (${c.cancelled.length})</summary><ul>${c.cancelled.map((x) => html`<li>${x.label} · #${x.token_no} ${x.patient} <span style="text-decoration:none">(${x.cancel_reason || 'cancelled'})</span></li>`)}</ul></details>` : ''}
    </section>`;
  })}</div>`;
}

function slotRow(c, s, canAct) {
  if (s.state === 'booked') return s.appointments.map((a) => bookedRow(s, a));
  if (s.state === 'blocked') {
    return html`<button class="slot blocked" ${canAct ? html`data-act="unblock" data-id="${s.block.id}"` : 'disabled'} title="${canAct ? 'Remove this block' : ''}">
      <span class="t">${s.label}</span><span class="why">${ic('ban', 's')} Blocked · ${s.block.reason}</span><span></span></button>`;
  }
  if (s.state === 'past') return html`<div class="slot past" aria-label="${s.label} passed"><span class="t">${s.label}</span><span class="xs">Passed</span><span></span></div>`;
  const bookable = app.me.role !== 'doctor';
  return html`<button class="slot free" ${bookable ? html`data-act="book" data-doc="${c.doctor.id}" data-time="${s.time}"` : 'disabled'} aria-label="${s.label} free${bookable ? ', book' : ''}">
    <span class="t">${s.label}</span><span class="add">${bookable ? html`${ic('plus', 's')} Book` : 'Free'}</span><span></span></button>`;
}

function bookedRow(s, a) {
  return html`<button class="slot booked ${a.red_flag ? 'urgent' : ''}" data-act="appt" data-id="${a.id}">
    <span class="t">${s.label}</span>
    <span class="grow" style="min-width:0"><span class="nm ellipsis"><span class="tok ${a.red_flag ? 'urgent' : ''}">${a.token_no}</span> ${a.patient}</span>
      <span class="meta">${a.red_flag ? html`<b style="color:var(--critical)">Urgent · ${a.red_flag}</b>` : ''} ${a.source === 'kiosk' ? html`<span class="kiosk-mark">via Sahayak</span>` : ''} ${a.needs_confirmation ? html`<span class="badge amber">Needs confirmation</span>` : ''}</span></span>
    ${statusBadge(a.status)}</button>`;
}

function weekView(w) {
  const doc = doctorById(w.doctorId);
  return html`<p class="muted small" style="margin-bottom:10px">${doc?.name}: 7 days from ${dateLabel(w.start, { day: 'numeric', month: 'long' })}. Choose a day to open it.</p>
  <div class="week">${w.days.map((d) => html`<button class="week-day" data-act="openday" data-date="${d.date}" ${d.date === app.today ? 'style="border-color:var(--primary)"' : ''}>
    <span class="row"><span class="d">${d.label}</span>${d.date === app.today ? html`<span class="badge teal">Today</span>` : ''}</span>
    ${d.working ? html`<span class="small"><b class="num">${d.booked}</b> booked · <span class="num">${d.free}</span> free${d.blocked ? html` · <span class="num">${d.blocked}</span> blocked` : ''}</span>
      <span class="mini-slots" aria-hidden="true">${d.slots.map((s) => html`<i class="${s.state}"></i>`)}</span>` : html`<span class="small faint">Not working</span>`}
  </button>`)}</div>`;
}

function statusSelect(doctorId, status, canAct) {
  const val = status?.status === 'running_late' ? `running_late:${status.delay_min}` : status?.status || 'not_arrived';
  const cls = DOC_STATUS[status?.status]?.cls || '';
  const opts = [['not_arrived', 'Not arrived'], ['arrived', 'In clinic'], ['running_late:15', 'Running 15 min late'], ['running_late:30', 'Running 30 min late'],
    ['running_late:60', 'Running 60 min late'], ['break', 'On a break'], ['emergency', 'Emergency'], ['done_for_today', 'Done for today']];
  return html`<label class="sr-only" for="ds-${doctorId}">Doctor status</label>
    <select id="ds-${doctorId}" class="status-select ${cls}" data-onchange="docstatus" data-doc="${doctorId}" ${canAct ? '' : 'disabled'}>
    ${opts.map(([v, l]) => html`<option value="${v}" ${v === val ? 'selected' : ''}>${l}</option>`)}</select>`;
}

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const addMin = (t, m) => { const x = minutes(t) + m; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };

async function onChangeInput(e) {
  if (e.target.id === 'cal-date' && e.target.value) { st.date = e.target.value; draw(); }
  if (e.target.dataset.onchange === 'docstatus') {
    const [status, delay] = e.target.value.split(':');
    const doctorId = Number(e.target.dataset.doc);
    try {
      const out = await api(`/api/doctors/${doctorId}/status`, { method: 'POST', body: { status, delay: Number(delay) || undefined } });
      toast(`${doctorById(doctorId)?.name}: ${e.target.selectedOptions[0].textContent}. Waiting patients see the change.`, 'success');
      if (status === 'done_for_today' && out.waitingCount > 0) {
        const ok = await confirmDialog({ title: `${out.waitingCount} patient${out.waitingCount > 1 ? 's are' : ' is'} still waiting`,
          body: 'Move them to the doctor’s next free slots? They will be notified, and anyone without the app is added to the call list.', confirm: 'Move them' });
        if (ok) openBlock({ doctorId, date: app.today, start: nowHHMM(), reason: 'leave' });
      }
      await loadDoctors();
      draw(true);
    } catch (err) { toastError(err); draw(true); }
  }
}

const actions = {
  today: () => { st.date = app.today; draw(); },
  shift: (b) => { st.date = addDays(st.date, Number(b.dataset.n)); draw(); },
  pick: (b) => { st.date = b.dataset.date; draw(); },
  mode: (b) => { st.mode = b.dataset.mode; draw(); },
  openday: (b) => { st.date = b.dataset.date; st.mode = 'day'; draw(); },
  filter: (b) => {
    const id = Number(b.dataset.id);
    st.filter = st.filter.includes(id) ? st.filter.filter((x) => x !== id) : [...st.filter, id].sort((a, c) => a - c);
    if (!st.filter.length) st.filter = [id];
    draw();
  },
  weekdoc: (b) => { st.weekDoctor = Number(b.dataset.id); draw(); },
  book: (b) => openRegister({ doctorId: Number(b.dataset.doc), date: st.date, time: b.dataset.time }),
  appt: (b) => openAppointment(Number(b.dataset.id)),
  block: (b) => openBlock({ doctorId: Number(b.dataset.doc) || (app.me.role === 'doctor' ? app.me.doctor_id : st.filter[0]), date: st.date }),
  unblock: async (b) => {
    const ok = await confirmDialog({ title: 'Remove this block?', body: 'The slots become free for booking. Patients who were moved earlier stay at their new times.', confirm: 'Remove block' });
    if (!ok) return;
    try { await api(`/api/blocks/${b.dataset.id}`, { method: 'DELETE' }); toast('Block removed.', 'success'); draw(true); } catch (err) { toastError(err); }
  },
};

// ---------- Block time (US-2.2, US-2.3) ----------
const REASONS = [['emergency', 'Emergency'], ['surgery', 'Surgery'], ['break', 'Break'], ['leave', 'Leave'], ['other', 'Other']];
export async function openBlock({ doctorId, date, start, end, reason = 'emergency' } = {}) {
  const docs = app.me.role === 'doctor' ? app.doctors.filter((d) => d.id === app.me.doctor_id) : app.doctors.filter((d) => d.active);
  const s = { doctorId: doctorId || docs[0]?.id, date: date || app.today, start, end, reason, times: [], affected: [] };
  const { el: d, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow">Block time</h2><button class="btn ghost icon sm" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-b" id="blk"></div><div class="drawer-f" id="blk-f"></div>`, { label: 'Block time' });

  async function loadTimes() {
    const cal = await api(`/api/calendar?date=${s.date}&doctors=${s.doctorId}`);
    const col = cal.columns[0];
    const step = col?.doctor.slot_minutes || 15;
    const times = col?.slots.map((x) => x.time) || [];
    const ends = [...new Set(times.map((t) => addMin(t, step)))];
    s.times = times;
    s.ends = ends;
    if (!s.start || !times.includes(s.start)) s.start = times.find((t) => !s.start || t >= s.start) || times[0];
    if (!s.end || s.end <= s.start || !ends.includes(s.end)) s.end = ends.find((t) => t > s.start && minutes(t) - minutes(s.start) >= 60) || ends.find((t) => t > s.start);
  }
  async function preview() {
    if (!s.start || !s.end) { s.affected = []; return; }
    s.affected = (await api('/api/blocks/preview', { method: 'POST', body: { doctorId: s.doctorId, date: s.date, start: s.start, end: s.end } })).affected;
  }
  function paint() {
    const doc = doctorById(s.doctorId);
    const urgent = s.affected.filter((a) => a.red_flag);
    mount($('#blk', d), html`<div class="stack">
      <div class="field"><label for="b-doc">Doctor</label><select id="b-doc" class="input" ${docs.length < 2 ? 'disabled' : ''}>${docs.map((x) => html`<option value="${x.id}" ${x.id === s.doctorId ? 'selected' : ''}>${x.name}</option>`)}</select></div>
      <div class="field"><label for="b-date">Date</label><input id="b-date" type="date" class="input" value="${s.date}" min="${app.today}"></div>
      ${s.times.length ? html`<div class="grid2">
        <div class="field"><label for="b-start">From</label><select id="b-start" class="input">${s.times.map((t) => html`<option value="${t}" ${t === s.start ? 'selected' : ''}>${time12(t)}</option>`)}</select></div>
        <div class="field"><label for="b-end">Until</label><select id="b-end" class="input">${s.ends.filter((t) => t > s.start).map((t) => html`<option value="${t}" ${t === s.end ? 'selected' : ''}>${time12(t)}</option>`)}</select></div></div>
      <div class="field"><span class="label">Reason</span><div class="chips">${REASONS.map(([v, l]) => html`<button class="chip-btn" data-act="reason" data-v="${v}" aria-pressed="${s.reason === v}">${l}</button>`)}</div></div>
      <div class="card">
        <div class="card-h">${ic('users')}<h3 class="grow">${s.affected.length ? `${s.affected.length} booked patient${s.affected.length > 1 ? 's' : ''} in this time` : 'No bookings in this time'}</h3></div>
        ${s.affected.length ? html`<div class="card-b stack" style="gap:8px">
          ${s.affected.map((a) => html`<div class="row small"><span class="tok ${a.red_flag ? 'urgent' : ''}">${a.token_no}</span><b class="grow">${a.patient}</b><span class="num muted">${a.label}</span>${a.red_flag ? html`<span class="badge red">Urgent: won't be moved</span>` : ''}</div>`)}
          <p class="small muted">They'll move automatically, in the same order, to ${doc?.name}'s next free slots after ${time12(s.end)}. If today is full, they move to the next working day and are asked to confirm. Each patient gets a notice; anyone without the app goes on the call list.</p>
          ${urgent.length ? html`<div class="banner critical">${ic('alert')}<div>Urgent patients are never moved automatically. Arrange their care first.</div></div>` : ''}</div>` : ''}
      </div></div>` : html`<div class="banner info">${ic('moon')}<div>${doc?.name} doesn't work on this day.</div></div>`}`);
    mount($('#blk-f', d), html`<button class="btn" data-close>Cancel</button><button class="btn danger" data-act="doBlock" ${s.times.length ? '' : 'disabled'}>${ic('ban')} Block ${s.start ? `${time12(s.start)}–${time12(s.end)}` : ''}</button>`);
  }
  async function refresh() {
    try { await loadTimes(); await preview(); } catch (err) { toastError(err); }
    paint();
  }
  d.addEventListener('change', async (e) => {
    if (e.target.id === 'b-doc') { s.doctorId = Number(e.target.value); s.start = null; s.end = null; }
    if (e.target.id === 'b-date') { s.date = e.target.value; s.start = null; s.end = null; }
    if (e.target.id === 'b-start') { s.start = e.target.value; s.end = null; }
    if (e.target.id === 'b-end') s.end = e.target.value;
    await refresh();
  });
  delegate(d, {
    reason: (b) => { s.reason = b.dataset.v; paint(); },
    doBlock: (b) => busy(b, async () => {
      try {
        const out = await api('/api/blocks', { method: 'POST', body: { doctorId: s.doctorId, date: s.date, start: s.start, end: s.end, reason: s.reason } });
        showResult(out);
      } catch (err) {
        mount($('#blk-f', d), html`<div class="banner critical grow">${ic('alert')}<div><b>Nothing was changed.</b> ${err.message}</div></div><button class="btn" data-close>Close</button>`);
      }
    }),
  });
  function showResult(out) {
    const calls = out.moved.filter((m) => m.call).length;
    mount($('#blk', d), html`<div class="stack">
      <div class="banner success">${ic('checkCircle')}<div><b>Blocked ${time12(s.start)}–${time12(s.end)}.</b> ${out.moved.length ? `${out.moved.length} patient${out.moved.length > 1 ? 's' : ''} moved and notified.` : 'No one needed to move.'}</div></div>
      ${out.moved.length ? html`<div class="card"><table class="table"><thead><tr><th>Patient</th><th>Was</th><th>Now</th></tr></thead><tbody>
        ${out.moved.map((m) => html`<tr><td><b>${m.patient}</b>${m.call ? html`<br><span class="badge amber">${ic('phone', 's')} Call needed</span>` : ''}</td>
          <td class="num"><s class="faint">${time12(m.from.time)}</s>${m.from.date !== s.date ? html`<br><span class="xs">${dateLabel(m.from.date)}</span>` : ''}</td>
          <td class="num"><b>${time12(m.to.time)}</b>${m.nextDay ? html`<br><span class="badge amber">${dateLabel(m.to.date)} · needs confirmation</span>` : ''}</td></tr>`)}</tbody></table></div>` : ''}
      ${out.urgentKept.length ? html`<div class="banner critical">${ic('alert')}<div><b>${out.urgentKept.length} urgent patient${out.urgentKept.length > 1 ? 's' : ''} not moved:</b> ${out.urgentKept.map((u) => u.patient).join(', ')}. Arrange their care now.</div></div>` : ''}
      ${calls ? html`<div class="banner caution">${ic('phone')}<div><b>${calls} patient${calls > 1 ? 's' : ''} to phone.</b> They don't use the app yet. They're on the <a href="#/calls" data-close>call list</a>.</div></div>` : ''}
    </div>`);
    mount($('#blk-f', d), html`<button class="btn primary" data-close>Done</button>`);
    if (el) redraw();
  }
  await refresh();
  return close;
}

function redraw() { draw(true); }
