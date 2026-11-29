import { api, html, mount, dateLabel, time12, statusBadge } from './core.js';
import { openAppointment, openRegister } from './staff.js';

export default {
  render(root) {
    mount(root, html`<div class="stack workspace-list">
      <form class="card card-b stack" data-patient-search>
        <div class="field"><label for="patient-search">Patient name or mobile number</label>
          <input class="input" id="patient-search" name="q" minlength="2" maxlength="80" required autocomplete="off"></div>
        <div><button class="btn primary">Find patient</button></div>
      </form>
      <div class="stack" data-results aria-live="polite"></div>
    </div>`);
    const form = root.querySelector('[data-patient-search]');
    const results = root.querySelector('[data-results]');
    form.onsubmit = async (event) => {
      event.preventDefault();
      const q = new FormData(form).get('q').trim();
      if (q.length < 2) return;
      const submit = form.querySelector('button');
      submit.disabled = true;
      mount(results, html`<p role="status">Searching…</p>`);
      try {
        const { people } = await api(`/api/patients/search?q=${encodeURIComponent(q)}`);
        mount(results, people.length ? people.map((person) => html`<article class="card card-b stack">
          <div class="row wrap"><h2 class="grow">${person.name}</h2><span class="small muted">${person.age ? person.age + ' years · ' : ''}${person.phoneLast4 ? `Mobile ending ${person.phoneLast4}` : 'No mobile number'}</span>
            ${!person.phoneLast4 ? html`<button type="button" class="btn" data-revisit="${person.id}" data-patient-name="${person.name}">Register visit</button>` : ''}</div>
          ${person.visits.length ? person.visits.map((visit) => html`<div class="row wrap workspace-row">
            <span class="grow">${dateLabel(visit.date)} · ${time12(visit.time)} · ${visit.doctor}</span>
            ${statusBadge(visit.status)}<button type="button" class="btn" data-visit="${visit.id}">Open visit</button>
          </div>`) : html`<p class="muted">No visits recorded.</p>`}
        </article>`) : html`<p>No matching patients.</p><div><button type="button" class="btn" data-new-patient>Register patient</button></div>`);
      } catch (error) {
        mount(results, html`<p role="alert">${error.message}</p>`);
      } finally {
        submit.disabled = false;
      }
    };
    results.onclick = (event) => {
      const visit = event.target.closest('[data-visit]');
      if (visit) openAppointment(Number(visit.dataset.visit));
      const revisit = event.target.closest('[data-revisit]');
      if (revisit) openRegister({ patientId: Number(revisit.dataset.revisit), patientName: revisit.dataset.patientName });
      if (event.target.closest('[data-new-patient]')) openRegister();
    };
  },
};
