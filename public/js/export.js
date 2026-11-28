// Export patients and visits for any date range: CSV (opens in Excel) and print/PDF.
import { api, html, mount, ic, $, delegate, toastError, addDays, dateLabel } from './core.js';
import { app } from './staff.js';

let el;
const st = { from: null, to: null, rows: null, err: null };
export default {
  async render(root) {
    el = root;
    st.from = st.from || app.today;
    st.to = st.to || app.today;
    root.addEventListener('change', (e) => {
      if (e.target.id === 'ex-from') st.from = e.target.value;
      if (e.target.id === 'ex-to') st.to = e.target.value;
      load();
    });
    delegate(root, { range: (b) => { st.to = app.today; st.from = addDays(app.today, -Number(b.dataset.n)); load(); } });
    await load();
  },
  destroy() { el = null; },
};
async function load() {
  st.err = st.to < st.from ? 'The end date is before the start date.' : null;
  if (!st.err) {
    try { st.rows = (await api(`/api/export?from=${st.from}&to=${st.to}`)).rows; } catch (err) { st.err = err.message; }
  }
  if (!el) return;
  mount(el, html`<div class="stack" style="gap:16px;max-width:1100px">
    <div class="card"><div class="card-b row wrap" style="gap:12px;align-items:flex-end">
      <div class="field"><label for="ex-from">From</label><input id="ex-from" type="date" class="input" value="${st.from}"></div>
      <div class="field"><label for="ex-to">To</label><input id="ex-to" type="date" class="input" value="${st.to}"></div>
      <div class="chips">${[[0, 'Today'], [6, 'Last 7 days'], [29, 'Last 30 days']].map(([n, l]) => html`<button class="chip-btn" data-act="range" data-n="${n}">${l}</button>`)}</div>
      <span class="spacer"></span>
      <a class="btn ${st.err ? '' : 'primary'}" ${st.err ? 'aria-disabled="true"' : html`href="/api/export.csv?from=${st.from}&to=${st.to}"`} download>${ic('download')} Download CSV</a>
      <a class="btn" ${st.err ? 'aria-disabled="true"' : html`href="/print/export?from=${st.from}&to=${st.to}"`} target="_blank" rel="noopener">${ic('printer')} Print / PDF</a>
    </div></div>
    ${st.err ? html`<div class="banner critical">${ic('alert')}<div>${st.err}</div></div>` : html`
      <p class="small muted">${st.rows.length} visit${st.rows.length === 1 ? '' : 's'} from ${dateLabel(st.from)} to ${dateLabel(st.to)}. Columns: date, token, doctor, patient, age, phone, complaint, vitals, prescription, status. Every export is recorded in the audit log.</p>
      <div class="card" style="overflow:auto;max-height:60vh"><table class="table"><thead><tr><th>Date</th><th>Token</th><th>Doctor</th><th>Patient</th><th>Complaint</th><th>Vitals</th><th>Prescription</th><th>Status</th></tr></thead>
        <tbody>${st.rows.length ? st.rows.map((r) => html`<tr><td class="num">${dateLabel(r.date)}<br><span class="xs faint">${r.time}</span></td><td class="num">${r.token}</td><td>${r.doctor}</td><td><b>${r.patient}</b><br><span class="xs faint">${r.age ? `${r.age} y · ` : ''}${r.phone}</span></td><td>${r.complaint}</td><td class="small">${r.vitals}</td><td class="small">${r.rx}</td><td>${r.status}</td></tr>`)
        : html`<tr><td colspan="8"><div class="empty">No visits in this range.</div></td></tr>`}</tbody></table></div>`}
  </div>`);
}
