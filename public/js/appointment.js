// Appointment drawer for the desk: check-in, vitals, reschedule, cancel, slip, PIN,
// and "Play for patient" once the doctor has approved the prescription.
import { api, html, mount, ic, $, delegate, toast, toastError, overlay, confirmDialog, busy, time12, dateLabel, statusBadge, LANG_LABEL, fmtPhone, speakBrowser, playB64, stopSpeaking } from './core.js';
import { app, doctorById } from './staff.js';

export async function openAppointment(id, { section, onClose } = {}) {
  const { el, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow" id="ap-title">Appointment</h2><button class="btn ghost icon sm" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-b" id="ap-b"><div class="skel" style="height:160px"></div></div><div class="drawer-f" id="ap-f"></div>`, { label: 'Appointment', onClose: () => { stopSpeaking(); onClose?.(); } });
  let d;
  let mode = 'view';
  let bill = null;
  let billError = null; // billing (5.0 priority 4): loaded lazily, only for desk/owner
  const load = async () => {
    try {
      d = await api(`/api/appointments/${id}`);
      if (app.me.role !== 'doctor') {
        billError = null;
        try { ({ bill } = await api(`/api/appointments/${id}/bill`)); }
        catch (error) { billError = error.message; }
      }
      draw();
    } catch (err) { mount($('#ap-b', el), html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`); }
  };
  function draw() {
    const a = d.appointment;
    const i = d.intake;
    const v = d.vitals[0];
    $('#ap-title', el).textContent = `Token ${a.token_no} · ${a.patient}`;
    const isDoctor = app.me.role === 'doctor';
    const next = { registered: ['vitals', 'Add vitals'], vitals: ['waiting', 'Ready for doctor'], waiting: null };
    mount($('#ap-b', el), html`<div class="stack">
      ${a.red_flag ? html`<div class="redflag">${ic('alert', 'l')}<div>Urgent: ${a.red_flag}. Pinned to the top of ${a.doctor}'s queue.</div></div>` : ''}
      ${a.needs_confirmation ? html`<div class="banner caution">${ic('calendar')}<div><b>Moved to another day: needs the patient's confirmation.</b> ${a.moved_from ? `Was ${time12(a.moved_from.time)} on ${dateLabel(a.moved_from.date)}.` : ''}</div></div>` : ''}
      <div class="card"><div class="card-b stack" style="gap:8px">
        <div class="row wrap">${statusBadge(a.status)} ${a.source === 'kiosk' ? html`<span class="kiosk-mark">via kiosk</span>` : ''} <span class="spacer"></span>
          <span class="small muted num">${dateLabel(a.date)} · ${a.label}</span></div>
        <div class="row"><span class="tok ${a.red_flag ? 'urgent' : ''}" style="height:30px;min-width:36px;font-size:15px">${a.token_no}</span><div class="grow"><b style="font-size:17px">${a.patient}</b>
          <div class="small muted">${[a.age && `${a.age} y`, a.gender, LANG_LABEL[a.lang]].filter(Boolean).join(' · ')} · ${fmtPhone(a.phone)}</div></div></div>
        <div class="small">With <b>${a.doctor}</b>${a.wait?.position ? html` · <span class="num">${ordinal(a.wait.position)} in queue · about ${a.wait.wait_min} min</span>` : ''}</div>
      </div></div>
      ${!isDoctor && section === 'billing' ? billingCard() : ''}
      ${i ? html`<div class="card"><div class="card-h">${ic('clipboard')}<h3>Today's story</h3><span class="src ${i.source === 'kiosk' ? 'patient' : 'desk'}">${i.source === 'kiosk' ? 'Patient-reported (kiosk)' : 'Desk'}</span></div>
        <div class="card-b stack" style="gap:6px;font-size:14px">
          <div><span class="muted">Complaint:</span> <b>${i.complaint || '—'}</b>${i.duration ? html` · ${i.duration}` : ''}</div>
          <div><span class="muted">Medicines:</span> ${i.medicines.length ? i.medicines.map((m, k) => html`${k ? ', ' : ''}${m.unsure ? html`<mark class="unsure" title="Unclear: check with the patient">${m.name}</mark>` : m.name}`) : html`<span class="faint">${i.source ? 'None reported' : '—'}</span>`}</div>
          <div><span class="muted">Allergies:</span> ${i.allergies_status === 'listed' ? html`<b>${i.allergies}</b>` : i.allergies_status === 'none' ? 'No known allergies' : html`<span class="faint">Not recorded</span>`}</div>
        </div></div>` : ''}
      <div class="card"><div class="card-h">${ic('heart')}<h3 class="grow">Vitals</h3>${mode !== 'vitals' && !isDoctor ? html`<button class="btn sm" data-act="vitalsMode">${ic('plus', 's')} ${v ? 'Update' : 'Add'}</button>` : ''}</div>
        <div class="card-b">${mode === 'vitals' ? vitalsForm() : v ? html`<div class="row wrap small" style="gap:16px">
          ${v.bp_sys ? html`<span>${ic('activity', 's')} BP <b class="num">${v.bp_sys}/${v.bp_dia}</b></span>` : ''}${v.sugar ? html`<span>${ic('drop', 's')} Sugar <b class="num">${v.sugar}</b> mg/dL</span>` : ''}${v.weight ? html`<span>${ic('scale', 's')} <b class="num">${v.weight}</b> kg</span>` : ''}
          ${v.warnings?.length ? html`<span class="badge amber">Check: unusual value</span>` : ''}<span class="faint xs">by ${v.created_by}</span></div>` : html`<p class="small faint">Not taken yet.</p>`}</div></div>
      ${d.approvedRx ? html`<div class="card"><div class="card-h">${ic('volume')}<h3 class="grow">Prescription voice note</h3><span class="badge green">Approved v${d.approvedRx.version}</span></div>
        <div class="card-b stack" style="gap:8px"><p class="small muted">Play it for the patient before they leave. ${LANG_LABEL[d.approvedRx.voice_lang]}.</p>
          <div class="row"><button class="btn primary" data-act="play">${ic('play')} Play for patient</button><a class="btn" href="/print/rx/${d.approvedRx.id}" target="_blank" rel="noopener">${ic('printer')} Print</a></div>
          ${d.approvedRx.voice_status === 'preparing' ? html`<p class="xs faint">Voice note is being prepared…</p>` : ''}</div></div>` : ''}
      ${mode === 'move' ? moveForm() : ''}
      ${!isDoctor && section !== 'billing' ? billingCard() : ''}
      ${String(a.phone || '').startsWith('demo-guest:') ? html`<div class="card card-b row wrap">${ic('smartphone')}<div class="grow"><b>Demo patient app</b><p class="small muted">Temporary fictional profile · no PIN required</p></div></div>` : a.phone ? html`<div class="card"><div class="card-h">${ic('smartphone')}<h3 class="grow">Patient app</h3>${d.app.loggedIn ? html`<span class="badge green">Using the app</span>` : html`<span class="badge">Not opened yet</span>`}</div>
        <div class="card-b small stack" style="gap:8px">${d.app.printablePin ? html`<div class="pin-box">${ic('lock', 's')} PIN <b>${d.app.printablePin}</b></div>` : html`<p class="muted">The family uses their own PIN.</p>`}
          ${!isDoctor ? html`<div class="row wrap"><a class="btn sm" href="/print/slip/${a.id}" target="_blank" rel="noopener">${ic('printer', 's')} Print slip with QR</a><button class="btn ghost sm" data-act="resetPin">Reset PIN</button></div>` : ''}</div></div>` :
        !isDoctor ? html`<div><a class="btn" href="/print/slip/${a.id}" target="_blank" rel="noopener">${ic('printer', 's')} Print token slip</a></div>` : ''}
    </div>`);
    const can = !isDoctor && ['registered', 'vitals', 'waiting'].includes(a.status);
    mount($('#ap-f', el), html`
      ${['registered', 'vitals', 'waiting'].includes(a.status) && !a.red_flag ? html`<button class="btn danger-ghost" data-act="urgent">${ic('alert')} Mark urgent</button>` : ''}
      ${can ? html`<button class="btn danger-ghost" data-act="cancel">Cancel appointment</button><button class="btn" data-act="moveMode">${ic('calendar')} Reschedule</button>` : ''}
      ${can && a.date === app.today ? html`<button class="btn" data-act="noshow">No-show</button>` : ''}
      ${can && next[a.status] ? html`<button class="btn primary" data-act="${next[a.status][0] === 'vitals' ? 'vitalsMode' : 'ready'}">${next[a.status][1]}</button>` : ''}
      ${!can ? html`<button class="btn" data-close>Close</button>` : ''}`);
  }
  function vitalsForm() {
    return html`<div class="stack" style="gap:10px">
      <div class="field"><label for="v-text">Say or type all vitals in one line</label><input id="v-text" class="input" placeholder="BP 130 by 80, sugar 140, weight 65" autocomplete="off"></div>
      <div class="grid4"><div class="field"><label for="v-sys">BP (top)</label><input id="v-sys" class="input num" inputmode="numeric"></div>
        <div class="field"><label for="v-dia">BP (bottom)</label><input id="v-dia" class="input num" inputmode="numeric"></div>
        <div class="field"><label for="v-sug">Sugar mg/dL</label><input id="v-sug" class="input num" inputmode="numeric"></div>
        <div class="field"><label for="v-wt">Weight kg</label><input id="v-wt" class="input num" inputmode="decimal"></div></div>
      <div class="row"><span class="spacer"></span><button class="btn" data-act="viewMode">Cancel</button><button class="btn primary" data-act="saveVitals">Save vitals</button></div></div>`;
  }
  const rs = (paise) => `₹${(paise / 100).toFixed(2)}`;
  function billingCard() {
    if (billError) return html`<div class="card card-b"><h3>Billing</h3><p role="alert">${billError}</p></div>`;
    if (!bill) return html`<div class="card"><div class="card-h">${ic('file')}<h3 class="grow">Billing</h3></div>
      <div class="card-b"><button class="btn sm" data-act="billStart">${ic('plus', 's')} Start a bill</button></div></div>`;
    const canEdit = bill.status === 'draft';
    return html`<div class="card"><div class="card-h">${ic('file')}<h3 class="grow">Billing</h3>
        <span class="badge ${bill.status === 'issued' ? 'green' : bill.status === 'void' ? '' : ''}">${bill.status}</span>${bill.receiptNo ? html` <span class="xs faint">${bill.receiptNo}</span>` : ''}</div>
      <div class="card-b stack" style="gap:8px">
        ${bill.items.map((i) => html`<div class="row small"><span class="grow">${i.name} ${i.quantity > 1 ? `×${i.quantity}` : ''}</span><span class="num">${rs(i.lineTotalPaise)}</span></div>`)}
        ${!bill.items.length ? html`<p class="small faint">No items yet.</p>` : ''}
        ${canEdit ? html`<div class="row wrap" style="gap:6px">
          <input id="bi-name" class="input sm" style="max-width:140px" placeholder="Item name">
          <input id="bi-qty" class="input sm num" style="max-width:56px" inputmode="numeric" value="1" placeholder="Qty">
          <input id="bi-price" class="input sm num" style="max-width:90px" inputmode="decimal" placeholder="₹ price">
          <button class="btn sm" data-act="billAddItem">${ic('plus', 's')} Add</button></div>` : ''}
        <div class="row small" style="border-top:1px solid var(--line);padding-top:6px"><b class="grow">Total</b><b class="num">${rs(bill.totalPaise)}</b></div>
        ${bill.status === 'issued' ? html`
          <div class="row small"><span class="grow muted">Paid (verified)</span><span class="num">${rs(bill.paidPaise)}</span></div>
          <div class="row small"><span class="grow muted">Outstanding</span><span class="num">${rs(bill.outstandingPaise)}</span></div>
          ${bill.payments.map((p) => html`<div class="row small"><span class="grow">${p.method.toUpperCase()} ${rs(p.amountPaise)}</span>
            ${p.status === 'pending' ? html`<span class="xs muted">Pending verification</span><button class="btn xs" data-act="billVerify" data-id="${p.id}">Verify</button><button class="btn xs" data-act="billCancelPayment" data-id="${p.id}">Cancel entry</button>` : html`<span class="xs">${p.status === 'voided' ? 'Cancelled' : 'Verified'}</span>`}</div>`)}
          ${bill.availablePaise > 0 ? html`<div class="row wrap" style="gap:6px">
            <input id="bp-amt" class="input sm num" style="max-width:90px" inputmode="decimal" placeholder="₹ amount" value="${(bill.availablePaise / 100).toFixed(2)}">
            <select id="bp-method" class="input sm"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="other">Other</option></select>
            <button class="btn sm" data-act="billPay">${ic('plus', 's')} Record payment</button></div>` : bill.outstandingPaise > 0 ? html`<p class="small muted">The remaining balance is pending verification.</p>` : html`<p class="small" style="color:var(--good,#1a7f37)">Paid in full.</p>`}` : ''}
        ${canEdit && bill.items.length ? html`<button class="btn primary sm" data-act="billIssue">${ic('check', 's')} Issue bill</button>` : ''}
      </div></div>`;
  }
  let moveDays = [];
  function moveForm() {
    return html`<div class="card" id="move"><div class="card-h">${ic('calendar')}<h3 class="grow">Reschedule</h3></div><div class="card-b stack" style="gap:10px">
      <div class="grid2"><div class="field"><label for="m-doc">Doctor</label><select id="m-doc" class="input">${app.doctors.filter((x) => x.active).map((x) => html`<option value="${x.id}" ${x.id === d.appointment.doctor_id ? 'selected' : ''}>${x.name}</option>`)}</select></div>
      <div class="field"><label for="m-date">Date</label><input id="m-date" type="date" class="input" min="${app.today}" value="${d.appointment.date < app.today ? app.today : d.appointment.date}"></div></div>
      <div id="m-slots" class="chips"><span class="small faint">Loading free slots…</span></div>
      <div class="row"><span class="spacer"></span><button class="btn" data-act="viewMode">Cancel</button></div></div></div>`;
  }
  async function loadMoveSlots() {
    const doc = $('#m-doc', el).value;
    const date = $('#m-date', el).value;
    try {
      const { slots } = await api(`/api/slots?doctor=${doc}&date=${date}`);
      moveDays = slots;
      mount($('#m-slots', el), slots.length ? slots.map((s) => html`<button class="chip-btn num" data-act="moveTo" data-time="${s.time}">${s.label}</button>`) : html`<span class="small muted">No free slots that day.</span>`);
    } catch (err) { toastError(err); }
  }
  el.addEventListener('change', (e) => { if (['m-doc', 'm-date'].includes(e.target.id)) loadMoveSlots(); });
  delegate(el, {
    urgent: async () => {
      const flag = await confirmDialog({ title: `Mark token ${d.appointment.token_no} as urgent?`, body: 'They move to the top of the queue and the doctor gets a red alert.', confirm: 'Mark urgent', danger: true,
        input: { label: 'Danger sign', required: true, options: ['chest pain', 'breathlessness', 'heavy bleeding', 'fainting / unconscious', 'stroke signs', 'seizure', 'other (staff concern)'].map((v) => ({ value: v, label: v })) } });
      if (!flag) return;
      try { await api(`/api/appointments/${id}/urgent`, { method: 'POST', body: { flag } }); toast('Marked urgent. The doctor has been alerted.', 'success'); await load(); } catch (err) { toastError(err); }
    },
    vitalsMode: () => { mode = 'vitals'; draw(); $('#v-text', el)?.focus(); },
    viewMode: () => { mode = 'view'; draw(); },
    moveMode: () => { mode = 'move'; draw(); loadMoveSlots(); $('#move', el)?.scrollIntoView({ behavior: 'smooth' }); },
    saveVitals: (b) => busy(b, async () => {
      const body = { text: $('#v-text', el).value, bp_sys: $('#v-sys', el).value, bp_dia: $('#v-dia', el).value, sugar: $('#v-sug', el).value, weight: $('#v-wt', el).value };
      try {
        const { vitals } = await api(`/api/appointments/${id}/vitals`, { method: 'POST', body });
        toast(vitals.warnings?.length ? 'Saved. One value looks unusual: please double-check it.' : 'Vitals saved.', vitals.warnings?.length ? 'info' : 'success');
        mode = 'view';
        await load();
      } catch (err) { toastError(err); }
    }),
    ready: (b) => busy(b, async () => { try { await api(`/api/appointments/${id}/status`, { method: 'POST', body: { status: 'waiting' } }); toast('Marked ready for the doctor.', 'success'); await load(); } catch (err) { toastError(err); } }),
    noshow: async () => {
      if (!(await confirmDialog({ title: 'Mark as no-show?', body: 'Use this only if the patient has left or never arrived.', confirm: 'Mark no-show' }))) return;
      try { await api(`/api/appointments/${id}/status`, { method: 'POST', body: { status: 'no_show' } }); await load(); } catch (err) { toastError(err); }
    },
    cancel: async () => {
      const reason = await confirmDialog({ title: `Cancel token ${d.appointment.token_no}?`, body: 'The slot is freed and the patient is told. Patients without the app go on the call list.', confirm: 'Cancel appointment', cancel: 'Keep', danger: true,
        input: { label: 'Reason', required: true, options: [{ value: 'Patient asked to cancel', label: 'Patient asked to cancel' }, { value: 'Doctor unavailable', label: 'Doctor unavailable' }, { value: 'Booked by mistake', label: 'Booked by mistake' }, { value: 'Duplicate booking', label: 'Duplicate booking' }] } });
      if (!reason) return;
      try { await api(`/api/appointments/${id}/cancel`, { method: 'POST', body: { reason } }); toast('Appointment cancelled. The patient has been notified.', 'success'); close(); } catch (err) { toastError(err); }
    },
    moveTo: async (b) => {
      try {
        await api(`/api/appointments/${id}/reschedule`, { method: 'POST', body: { doctorId: Number($('#m-doc', el).value), date: $('#m-date', el).value, time: b.dataset.time } });
        toast(`Moved to ${time12(b.dataset.time)}. The patient has been notified.`, 'success');
        mode = 'view';
        await load();
      } catch (err) { toastError(err); loadMoveSlots(); }
    },
    resetPin: async () => {
      if (!(await confirmDialog({ title: 'Reset the app PIN?', body: 'The old PIN stops working for everyone on this phone number. Give the new PIN only to the patient or their family, in person.', confirm: 'Reset PIN' }))) return;
      try { const { pin } = await api(`/api/appointments/${id}/reset-pin`, { method: 'POST' }); await load(); toast(`New PIN: ${pin}`, 'success', 8000); } catch (err) { toastError(err); }
    },
    billStart: async () => { try { ({ bill } = await api(`/api/appointments/${id}/bill`, { method: 'POST' })); draw(); } catch (err) { toastError(err); } },
    billAddItem: async () => {
      const name = $('#bi-name', el)?.value.trim();
      const price = Number($('#bi-price', el)?.value);
      if (!name || !(price > 0)) { toast('Enter an item name and a price.', 'error'); return; }
      const qty = Math.max(1, Math.round(Number($('#bi-qty', el)?.value) || 1));
      const items = [...bill.items.map((i) => ({ name: i.name, kind: i.kind, quantity: i.quantity, unitPricePaise: i.unitPricePaise, discountPaise: i.discountPaise })),
        { name, kind: 'service', quantity: qty, unitPricePaise: Math.round(price * 100) }];
      try { bill = (await api(`/api/bills/${bill.id}/items`, { method: 'PUT', body: { items } })).bill; draw(); } catch (err) { toastError(err); }
    },
    billIssue: async () => {
      if (!(await confirmDialog({ title: 'Issue this bill?', body: 'Once issued, items can’t be edited - void and start a new bill instead if something is wrong.', confirm: 'Issue bill' }))) return;
      try { bill = (await api(`/api/bills/${bill.id}/issue`, { method: 'POST' })).bill; draw(); toast(`Issued as ${bill.receiptNo}.`, 'success'); } catch (err) { toastError(err); }
    },
    billPay: (b) => busy(b, async () => {
      const amount = Number($('#bp-amt', el)?.value);
      if (!(amount > 0)) { toast('Enter an amount greater than zero.', 'error'); return; }
      const method = $('#bp-method', el)?.value;
      try {
        bill = (await api(`/api/bills/${bill.id}/payments`, { method: 'POST', body: { amountPaise: Math.round(amount * 100), method, expectedRevision: bill.paymentRevision } })).bill;
        draw();
        toast('Payment entry recorded. Check its verification status below.', 'info');
      } catch (err) {
        toastError(err);
        await load();
      }
    }),
    billVerify: (b) => busy(b, async () => {
      try { bill = (await api(`/api/payments/${b.dataset.id}/verify`, { method: 'POST' })).bill; draw(); toast('Payment verified.', 'success'); } catch (err) { toastError(err); }
    }),
    billCancelPayment: (b) => busy(b, async () => {
      const reason = window.prompt('Why are you cancelling this pending payment entry?');
      if (!reason?.trim()) return;
      try { bill = (await api(`/api/payments/${b.dataset.id}/void`, { method: 'POST', body: { reason, pendingOnly: true } })).bill; draw(); toast('Payment entry cancelled.', 'info'); } catch (err) { toastError(err); await load(); }
    }),
    play: (b) => busy(b, async () => {
      const rx = d.approvedRx;
      api(`/api/rx/${rx.id}/play`, { method: 'POST' }).catch(() => {});
      if (rx.voice_url && rx.voice_status === 'ready') {
        const audio = new Audio(rx.voice_url);
        await new Promise((res) => { audio.onended = res; audio.onerror = res; audio.play().catch(res); });
      } else if (!(await speakBrowser(rx.voice_text, rx.voice_lang))) {
        toast('No voice available on this device. Read the prescription to the patient.', 'error');
      }
    }),
  });
  await load();
  return close;
}

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
export { ordinal, doctorById, playB64 };
