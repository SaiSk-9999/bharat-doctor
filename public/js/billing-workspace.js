import { api, html, mount, time12 } from './core.js';
import { app, openAppointment } from './staff.js';

const amount = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
let reload;

export default {
  render(root) {
    mount(root, html`<div class="stack workspace-list">
      <div class="field"><label for="bill-date">Visit date</label>
        <input type="date" id="bill-date" class="input" value="${app.today}" style="width:max-content"></div>
      <div class="stack" data-billing-visits aria-live="polite"></div>
    </div>`);
    const date = root.querySelector('#bill-date');
    const list = root.querySelector('[data-billing-visits]');
    let request = 0;
    let loaded = false;
    reload = async () => {
      if (!date.value) return;
      const id = ++request;
      if (!loaded) mount(list, html`<p role="status">Loading visits…</p>`);
      try {
        const { visits } = await api(`/api/billing/visits?date=${encodeURIComponent(date.value)}`);
        if (id !== request) return;
        loaded = true;
        mount(list, visits.length ? visits.map((visit) => {
          const issued = visit.billStatus === 'issued';
          const outstanding = issued ? visit.totalPaise - visit.paidPaise : 0;
          const status = issued ? (outstanding > 0 ? `${amount(outstanding)} outstanding` : 'Paid') :
            ({ draft: 'Draft bill', void: 'Voided bill' }[visit.billStatus] || 'No bill');
          return html`<article class="card card-b row wrap workspace-row">
            <div class="grow"><b>${visit.patient}</b><div class="small muted">Token ${visit.token_no} · ${time12(visit.time)}</div></div>
            <div><b>${status}</b>${visit.pending ? html`<div class="small muted">Payment verification pending</div>` : ''}</div>
            <button type="button" class="btn" data-bill-visit="${visit.id}">Open billing</button>
          </article>`;
        }) : html`<p class="muted">No visits to bill on this date.</p>`);
      } catch (error) {
        if (id === request) mount(list, html`<p role="alert">${error.message}</p>`);
      }
    };
    date.onchange = reload;
    list.onclick = (event) => {
      const visit = event.target.closest('[data-bill-visit]');
      if (visit) openAppointment(Number(visit.dataset.billVisit), { section: 'billing', onClose: reload });
    };
    return reload();
  },
  onChange(event) { if (event.type === 'appointments' || event.type === 'resync') reload?.(); },
  destroy() { reload = null; },
};
