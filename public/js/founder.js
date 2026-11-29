// Founder lead list: real registration counts by stage, and per-lead stage / next action / notes.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let key = sessionStorage.getItem('bd_founder') || '';
let filter = null;
let stages = [];

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', 'x-founder-key': key } });
  if (r.status === 401 || r.status === 404) { const e = new Error(r.status === 404 ? 'The founder list is turned off on this server (FOUNDER_KEY not set).' : 'That key did not match.'); e.gate = true; throw e; }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Request failed.');
  return r.json();
}

function gate(msg = '') { $('main').hidden = true; $('gate').hidden = false; $('gate-err').textContent = msg; $('key').focus(); }

async function load() {
  try {
    const d = await api('/api/founder/leads' + (filter ? `?stage=${encodeURIComponent(filter)}` : ''));
    stages = d.stages;
    $('gate').hidden = true; $('main').hidden = false;
    $('kpis').innerHTML = `<button class="kpi" data-s="" aria-pressed="${!filter}"><b>${d.total}</b><span>All registrations</span></button>` +
      stages.map((s) => `<button class="kpi" data-s="${s}" aria-pressed="${filter === s}"><b>${d.counts[s]}</b><span>${s.replace('_', ' ')}</span></button>`).join('');
    $('rows').innerHTML = d.leads.length ? d.leads.map((l) => `<tr data-id="${l.id}">
      <td><span class="mono">${esc(l.ref)}</span><div class="sub">${esc(new Date(l.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}</div></td>
      <td><b>${esc(l.clinic_name)}</b><div class="sub">${esc(l.locality)}, ${esc(l.city)}${l.specialty ? ' · ' + esc(l.specialty) : ''}</div>${l.message ? `<div class="sub">“${esc(l.message)}”</div>` : ''}</td>
      <td>${esc(l.contact_name)}<div class="sub">${esc(l.mobile)} · prefers ${esc(l.contact_pref)}</div>${l.email ? `<div class="sub">${esc(l.email)}</div>` : ''}${l.best_time ? `<div class="sub">Best time: ${esc(l.best_time)}</div>` : ''}</td>
      <td>${esc(l.doctors)} dr<div class="sub">${esc(l.daily_patients)}/day</div>${l.languages.length ? `<div class="sub">${esc(l.languages.join(', '))}</div>` : ''}${l.current_software ? `<div class="sub">Uses: ${esc(l.current_software)}</div>` : ''}</td>
      <td><select data-f="stage" aria-label="Stage">${stages.map((s) => `<option value="${s}" ${s === l.stage ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}</select></td>
      <td><input data-f="next_action" value="${esc(l.next_action)}" placeholder="e.g. Call Tue" aria-label="Next action"><input data-f="next_date" type="date" value="${esc(l.next_date)}" aria-label="Next date"></td>
      <td><input data-f="notes" value="${esc(l.notes)}" placeholder="Notes" aria-label="Notes"></td></tr>`).join('')
      : `<tr><td colspan="7" class="muted">No registrations${filter ? ' in this stage' : ' yet'}.</td></tr>`;
  } catch (e) { if (e.gate) { sessionStorage.removeItem('bd_founder'); gate(key ? e.message : ''); } else alert(e.message); }
}

$('gate').addEventListener('submit', (e) => { e.preventDefault(); key = $('key').value; sessionStorage.setItem('bd_founder', key); load(); });
$('refresh').addEventListener('click', load);
$('out').addEventListener('click', () => { sessionStorage.removeItem('bd_founder'); key = ''; gate(); });
$('kpis').addEventListener('click', (e) => { const b = e.target.closest('.kpi'); if (!b) return; filter = b.dataset.s || null; load(); });
$('rows').addEventListener('change', async (e) => {
  const f = e.target.dataset.f; const tr = e.target.closest('tr'); if (!f || !tr) return;
  try { await api(`/api/founder/leads/${tr.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ [f]: e.target.value }) }); if (f === 'stage') load(); }
  catch (err) { alert(err.message); }
});

if (key) load(); else gate();
