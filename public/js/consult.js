import { recordedVitals, VITAL_FIELDS } from './vital-fields.js';
// Doctor workspace: my queue · 10-second glance + since last visit · prescription composer.
// The AI only drafts. "Approve & share" is the only way anything reaches the patient.
import { api, html, mount, ic, $, $$, delegate, toast, toastError, overlay, confirmDialog, busy, time12, dateLabel, statusBadge, LANG_LABEL, debounce, ago, clock, speakBrowser, stopSpeaking } from './core.js';
import { createRecorder, createSegmentRecorder } from './voice.js';
import { app } from './staff.js';
import { askCommand } from './command.js';

let el;
let currentId = null;
let data = null;
let myQueue = null;
let rx = null; // working draft
let issues = [];
let saveState = 'saved';
let dictation = { state: 'idle', heard: '', err: null };
let rec = null;
// Consultation recording (consented, visible, stops itself). Bound to ONE appointment.
let recSess = null;   // server view of the session
let recDev = null;    // segment recorder
let recUi = { phase: 'idle', uploads: 0, pending: 0, err: null, fields: null };
let recTimer = null;

export default {
  async render(root, { params }) {
    el = root;
    delegate(root, actions);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    const id = Number(params[0]) || null;
    await loadQueue();
    const pick = id || myQueue?.active.find((r) => r.status === 'with_doctor')?.id || null;
    await select(pick);
  },
  async onChange(evt) {
    if (!el) return;
    await loadQueue();
    drawQueue();
    if (currentId && (evt.type === 'rx' || evt.type === 'uploads' || evt.type === 'appointments' || evt.type === 'resync')) {
      const fresh = await api(`/api/consult/${currentId}`).catch(() => null);
      if (fresh && fresh.appointment.id === currentId) {
        data = fresh;
        if (!rx || rx.status !== 'draft') rx = fresh.rx.draft;
        drawMain();
      }
    }
  },
  destroy() { stopRecording('left'); el = null; rec?.release(); stopSpeaking(); },
};

async function loadQueue() {
  if (!app.me.doctor_id) return;
  try {
    const q = await api(`/api/queue?doctors=${app.me.doctor_id}`);
    myQueue = q.queues[0];
  } catch { /* keep last */ }
}

async function select(id) {
  if (saveState === 'saving') await flushSave();
  currentId = id;
  app.ctx = { appointmentId: id };
  if (id) history.replaceState(null, '', `#/consult/${id}`);
  dictation = { state: 'idle', heard: '', err: null };
  issues = [];
  // Switching patient ends any recording: speech is never carried to another patient's record.
  if (recSess && recSess.appointmentId !== id) await stopRecording('switched');
  recSess = null; recUi = { phase: 'idle', uploads: 0, pending: 0, err: null, fields: null };
  if (!id) { data = null; rx = null; drawShell(); return; }
  drawShell(true);
  try {
    const d = await api(`/api/consult/${id}`);
    if (currentId !== id) return; // a later selection won; ignore this late response
    data = d;
    rx = d.rx.draft;
    recSess = d.recording || null;
    if (recSess?.status === 'recording') recSess.status = 'stopped'; // a reload never resumes recording by itself
    drawMain();
  } catch (err) {
    if (currentId === id) mount($('#c-main', el), html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`);
  }
}

function drawShell(loading) {
  mount(el, html`<div class="consult">
    <aside class="card my-queue" aria-label="My queue"><div class="card-h"><span class="worklist-icon">${ic('users','s')}</span><h3 class="grow">My queue</h3><span class="badge outline num" id="q-count"></span></div><div id="c-queue"></div></aside>
    <section id="c-main" class="stack" style="min-width:0">${loading ? html`<div class="skel" style="height:72px"></div><div class="skel" style="height:260px"></div>` : emptyMain()}</section>
    <aside id="c-rx" class="card rx" aria-label="Prescription">${loading ? html`<div class="skel" style="height:300px;margin:14px"></div>` : html`<div class="empty">${ic('file')}<p>The prescription opens with the patient.</p></div>`}</aside>
  </div>`);
  drawQueue();
}

function emptyMain() {
  const next = myQueue?.active.find((r) => ['registered', 'vitals', 'waiting'].includes(r.status));
  return html`<div class="card consult-ready"><div class="empty"><div class="consult-ready-icon">${ic('stethoscope','xl')}</div><span class="section-kicker">CONSULTATION</span><h3>${next ? 'Ready for the next patient' : 'No one waiting'}</h3>
    <p>${next ? html`Token ${next.token_no}: ${next.patient}${next.red_flag ? html` · <b style="color:var(--critical)">URGENT</b>` : ''}` : 'New patients appear here as they register.'}</p>
    ${next ? html`<button class="btn primary lg" style="margin-top:14px" data-act="call" data-id="${next.id}">${ic('arrowR')} Call token ${next.token_no}</button>` : ''}</div></div>`;
}

function drawQueue() {
  const box = $('#c-queue', el);
  if (!box || !myQueue) return;
  $('#q-count', el).textContent = `${myQueue.active.length} waiting`;
  mount(box, myQueue.active.length ? myQueue.active.map((r) => html`<button class="q-item ${r.red_flag ? 'urgent' : ''}" data-act="${r.status === 'with_doctor' || r.id === currentId ? 'open' : 'call'}" data-id="${r.id}" aria-current="${r.id === currentId}">
      <span class="tok ${r.red_flag ? 'urgent' : ''}">${r.token_no}</span><span class="grow" style="min-width:0"><b class="ellipsis">${r.patient}</b>
      <span class="ellipsis" style="display:block">${r.red_flag ? html`<b style="color:var(--critical)">${r.red_flag}</b>` : r.complaint || ''}</span></span>
      ${r.status === 'with_doctor' ? html`<span class="badge teal">In room</span>` : r.wait_min != null ? html`<span class="xs faint num">${r.wait_min}m</span>` : ''}</button>`)
    : html`<p class="small faint" style="padding:14px">Queue is clear.</p>`);
}

// ---------- Main clinical column ----------
function drawMain() {
  if (!data) return drawShell();
  drawQueue();
  const a = data.appointment;
  const p = data.patient;
  const i = data.intake || {};
  const v = data.vitalsToday;
  const allergy = p.allergies_status === 'listed' ? html`<span style="color:var(--critical)">${ic('alert', 's')} ${p.allergies}</span>` : p.allergies_status === 'none' ? 'No known allergies' : html`<span class="na">Not recorded</span>`;
  const meds = (i.medicines?.length ? i.medicines : p.medicines) || [];
  const src = i.source === 'kiosk' ? html`<span class="src patient">Patient · kiosk</span>` : i.source === 'app' ? html`<span class="src patient">Patient app</span>` : i.source ? html`<span class="src desk">Desk</span>` : '';
  const newUploads = data.uploads.filter((u) => !u.opened_at).length;
  mount($('#c-main', el), html`
    <div class="idbar">
      <span class="tok ${a.red_flag ? 'urgent' : ''}" style="height:34px;min-width:40px;font-size:16px">${a.token_no}</span>
      <div class="grow" style="min-width:0"><div class="section-kicker">PATIENT IN CONTEXT</div><h2>${p.name}</h2><div class="facts">${[p.age && `${p.age} y`, p.gender, `Speaks ${p.langName}`, p.phoneLast4 && `phone ••${p.phoneLast4}`].filter(Boolean).join(' · ')}${p.conditions ? html` · <b>${p.conditions}</b>` : ''}</div></div>
      ${statusBadge(a.status)}
      ${data.history.length ? html`<span class="badge outline">${data.history.length} earlier visit${data.history.length > 1 ? 's' : ''}</span>` : html`<span class="badge blue">First visit</span>`}
      ${a.status !== 'with_doctor' && a.status !== 'done' && data.canPrescribe ? html`<button class="btn primary sm" data-act="call" data-id="${a.id}">${ic('arrowR', 's')} Start consultation</button>` : ''}
    </div>
    <div class="mem-bar" role="group" aria-label="Ask about this patient">${ic('mic', 's')}<span class="xs muted">Ask:</span>
      ${['What changed since the last visit?', 'Show the previous prescription', 'Show the last five BP readings', 'Show reported adherence'].map((q) => html`<button class="chip-btn" data-act="mem" data-q="${q}">${q.replace('Show the ', '').replace('Show ', '')}</button>`)}</div>
    ${a.red_flag ? html`<div class="redflag" role="alert">${ic('alert', 'l')}<div>Danger sign reported: ${a.red_flag}. The patient was told to see staff immediately.</div></div>` : ''}
    <section class="card" aria-labelledby="g-h"><div class="card-h">${ic('eye')}<h3 id="g-h" class="grow">At a glance</h3>${i.transcript?.length ? html`<button class="btn ghost sm" data-act="transcript">${ic('ear', 's')} What they said</button>` : ''}</div>
      <div class="glance">
        <div class="g-row"><span class="k">Problem</span><span class="v">${i.complaint || html`<span class="na">Not recorded</span>`}${i.duration && !String(i.complaint || '').toLowerCase().includes(String(i.duration).toLowerCase()) ? html` <span class="muted" style="font-weight:500">· ${i.duration}</span>` : ''} ${src}</span></div>
        <div class="g-row"><span class="k">Medicines</span><span class="v">${meds.length ? meds.map((m, k) => html`${k ? ', ' : ''}${m.unsure ? html`<mark class="unsure" title="Unclear when spoken${m.options ? `: ${m.options.join(' or ')}?` : ''}">${m.name}</mark>` : m.name}`) : html`<span class="na">None reported</span>`} <span class="src patient">Patient-reported</span></span></div>
        <div class="g-row"><span class="k">Allergies</span><span class="v">${allergy}</span></div>
        <div class="g-row"><span class="k">Vitals today</span><span class="v">${v ? html`<span class="num">${recordedVitals(v).map(([label,value])=>`${label} ${value}`).join(' · ')}</span> ${v.warnings?.length ? html`<span class="badge amber">Unusual value: confirm</span>` : ''} <span class="src desk">Desk · ${clock(v.created_at)}</span>` : html`<span class="na">Not taken yet</span>`}</span></div>
        <div class="g-row"><span class="k">New uploads</span><span class="v">${newUploads ? html`<a href="#uploads" data-act="scrollUploads">${newUploads} new from the patient</a> <span class="src patient">Not verified</span>` : html`<span class="na">None</span>`}</span></div>
      </div></section>
    <section class="card rec-card" id="c-rec" aria-labelledby="rec-h"></section>
    ${sinceLast()}
    ${data.uploads.length ? html`<section class="card" id="uploads"><div class="card-h">${ic('file')}<h3 class="grow">Reports and uploads</h3></div><div class="uploads">${data.uploads.map((u) => html`
      <button class="up" data-act="upload" data-id="${u.id}"><div class="thumb">${u.kind === 'image' ? html`<img src="/media/upload/${u.id}" alt="" loading="lazy">` : ic(u.kind === 'voice' ? 'mic' : 'file', 'xl')}</div>
        <div class="cap"><b class="ellipsis" style="display:block">${u.title || u.kind}</b><span class="faint">${ago(u.created_at)} · by patient</span>${u.opened_at ? '' : html`<br><span class="badge violet">New · not verified</span>`}</div></button>`)}</div></section>` : ''}
    ${data.history.length ? html`<section class="card"><div class="card-h">${ic('history')}<h3 class="grow">Earlier visits</h3></div><div class="timeline">${data.history.map((h) => html`
      <div class="tl"><span class="d">${dateLabel(h.date)}<br><span class="faint">${h.doctor.replace('Dr. ', 'Dr ')}</span></span>
      <div><b>${h.complaint || '—'}</b>${h.diagnosis_note ? html` · <span class="muted">${h.diagnosis_note}</span> <span class="src doctor">Doctor</span>` : ''}
        ${h.rx_items.length ? html`<div class="rxl">℞ ${h.rx_items.map((x) => `${x.drug} ${x.strength} ${x.dose_pattern} × ${x.days}d`).join(' · ')}</div>` : ''}${h.advice ? html`<div class="rxl">${h.advice}</div>` : ''}</div></div>`)}</div></section>` : ''}
    <section class="card"><div class="card-h">${ic('edit')}<h3 class="grow">Private notes</h3><span class="xs faint">Clinic staff only, unless shared</span></div>
      <div class="card-b stack" style="gap:10px">${data.notes.map((n) => html`<div class="small"><b>${n.author || 'Doctor'}</b> <span class="faint">${dateLabel(n.created_at.slice(0, 10))}</span>${n.shared ? html` <span class="badge teal">Shared</span>` : ''}<br>${n.text}</div>`)}
        <div class="field"><label class="sr-only" for="note">Add a note</label><textarea id="note" class="input" placeholder="Add a note for the next visit…"></textarea></div>
        <div class="row"><label class="switch small"><input type="checkbox" id="note-share"> Share with patient</label><span class="spacer"></span><button class="btn sm" data-act="note">Save note</button></div></div></section>`);
  drawRx();
  drawRec();
}

function sinceLast() {
  const t = data.trend;
  const prev = data.history[0];
  const f = data.followUps[0];
  const ad = data.adherence;
  if (!t.length && !prev && !data.lastRx && !data.updates?.length) return '';
  const cols = t.slice(-5);
  const now = data.vitalsToday;
  const cell = (k, r) => (k === 'bp' ? (r.bp_sys ? `${r.bp_sys}/${r.bp_dia}` : '—') : r[k] ?? '—');
  const arrow = (k) => {
    const vals = cols.map((r) => (k === 'bp' ? r.bp_sys : r[k])).filter((x) => x != null);
    if (vals.length < 2) return '';
    const d = vals.at(-1) - vals.at(-2);
    return d ? html`<span class="delta">${ic(d > 0 ? 'arrowUp' : 'arrowDown', 's')}${Math.abs(Math.round(d * 10) / 10)}</span>` : html`<span class="delta">no change</span>`;
  };
  return html`<section class="card"><div class="card-h">${ic('activity')}<h3 class="grow">Since last visit</h3>${prev ? html`<span class="small muted">Last visit ${dateLabel(prev.date)} (${ago(prev.date + 'T12:00:00Z')})</span>` : ''}</div>
    ${cols.length ? html`<div style="overflow-x:auto"><table class="trend"><thead><tr><th></th>${cols.map((r) => html`<th class="num">${r.date ? dateLabel(r.date, { day: 'numeric', month: 'short' }) : 'Today'}</th>`)}<th>Change</th></tr></thead><tbody>
      ${[['bp', 'BP'], ...VITAL_FIELDS.filter(([key])=>!key.startsWith('bp_')).map(([key,label])=>[key,label])].filter(([k]) => cols.some((r) => (k === 'bp' ? r.bp_sys : r[k]) != null)).map(([k, l]) => html`<tr><td><b>${l}</b></td>${cols.map((r) => html`<td class="${now && r.id === now.id ? 'now' : ''}">${cell(k, r)}</td>`)}<td>${arrow(k)}</td></tr>`)}
    </tbody></table></div>` : ''}
    <div class="card-b stack" style="gap:8px;font-size:14px;border-top:1px solid var(--line-2)">
      ${data.lastRx ? html`<div><span class="muted">Last prescription</span> (${data.lastRx.doctor}, ${dateLabel(data.lastRx.approved_at.slice(0, 10))}): <b>${data.lastRx.items.map((x) => `${x.drug} ${x.strength} ${x.dose_pattern}`).join(' · ')}</b></div>` : ''}
      ${f ? html`<div><span class="muted">Follow-up due ${dateLabel(f.due)}:</span> ${{ on_time: html`<span class="badge green">Came on time</span>`, late: html`<span class="badge amber">Came late (${dateLabel(f.came)})</span>`, missed: html`<span class="badge red">Missed</span>`, upcoming: html`<span class="badge">Upcoming</span>` }[f.state]}</div>` : ''}
      ${data.updates?.length ? html`<div><span class="muted">Patient-reported since last visit:</span> ${data.updates.map((u) => html`<div class="small" style="margin-top:4px">${u.red_flag ? html`<span class="badge red">${u.red_flag}</span> ` : ''}“${u.text}” <span class="src patient">Patient app · ${ago(u.created_at)}</span></div>`)}</div>` : ''}
      ${ad ? html`<div><span class="muted">Medicines marked taken:</span> <b class="num">${ad.percent}%</b> <span class="small muted">(${ad.taken} of ${ad.scheduled} doses, self-reported in the app)</span></div>` : ''}
    </div></section>`;
}

// ---------- Prescription composer ----------
const FORMS = [['', 'Unspecified'], ['tab', 'Tab'], ['cap', 'Cap'], ['syrup', 'Syrup'], ['drops', 'Drops'], ['cream', 'Cream'], ['inj', 'Inj'], ['other', 'Other']];
const COUNTS = ['0', '0.5', '1', '2'];
const CL = { 0: '0', 0.5: '½', 1: '1', 2: '2' };

function drawRx() {
  const box = $('#c-rx', el);
  if (!box || !data) return;
  const approved = data.rx.approved;
  const canWrite = data.canPrescribe;
  if (!canWrite) {
    return mount(box, html`<div class="rx-h"><h3>Prescription</h3></div><div class="empty"><p>Only ${data.appointment.doctor} can prescribe for this visit.</p></div>`);
  }
  if (!rx && approved) return mount(box, approvedView(approved));
  const items = rx?.items || [];
  mount(box, html`
    <div class="rx-h"><h3 class="grow">Prescription</h3>${rx ? html`<span class="rx-state draft">Draft · not shared</span><span class="xs faint" id="save-state">${saveState === 'saving' ? 'Saving…' : 'Saved'}</span>` : ''}</div>
    <div class="rx-tools">
      ${app.voice.stt ? html`<button class="btn ${dictation.state === 'listening' ? 'danger' : 'primary'} sm" data-act="dictate">${ic(dictation.state === 'listening' ? 'stop' : 'mic', 's')} ${dictation.state === 'listening' ? 'Stop' : 'Dictate'}</button>` : ''}
      <button class="btn sm" data-act="same" ${data.lastRx ? '' : 'disabled title="No earlier prescription"'}>${ic('refresh', 's')} Same as last time</button>
      <button class="btn sm" data-act="addItem">${ic('plus', 's')} Add medicine</button>
      <button class="btn ghost sm" data-act="typeDictation">${ic('keyboard', 's')} Type dictation</button>
    </div>
    <div class="rx-b">
      ${dictation.state !== 'idle' ? html`<div class="dictating ${dictation.state === 'heard' ? 'heard' : ''}" aria-live="polite">${dictation.state === 'listening' ? html`<span class="mic-btn listening" style="width:32px;height:32px;box-shadow:none">${ic('mic', 's')}</span><span class="grow small"><b>Listening.</b> Say each medicine with dose and days. It stops when you pause.</span>`
        : dictation.state === 'working' ? html`<span class="spin" style="width:18px;height:18px;border-radius:50%;border:2px solid var(--primary);border-right-color:transparent;animation:spin .7s linear infinite"></span><span class="grow small">Drafting from your dictation…</span>`
        : dictation.state === 'typing' ? html`<div class="grow stack" style="gap:6px"><label class="small strong" for="dict-text">Type what you would say</label><textarea id="dict-text" class="input" placeholder="Continue Metformin 500 1-0-1 for 30 days. Add Telma 40 1-0-0 30 days after food. Review in 1 month."></textarea><div class="row"><span class="spacer"></span><button class="btn ghost sm" data-act="cancelDictation">Cancel</button><button class="btn primary sm" data-act="sendDictation">Draft it</button></div></div>`
        : dictation.state === 'error' ? html`<span class="grow small" style="color:var(--critical)">${dictation.err}</span><button class="btn ghost sm" data-act="cancelDictation">OK</button>`
        : html`<span class="grow small">${ic('ear', 's')} Heard: “${dictation.heard}”</span><button class="btn ghost sm" data-act="cancelDictation">${ic('x', 's')}</button>`}</div>` : ''}
      ${!rx && !items.length ? html`<div class="empty" style="padding:20px 10px">${ic('pill')}<h3>Start the prescription</h3><p class="small">Dictate it, copy the last one, or add medicines by hand. Nothing is shared until you approve.</p></div>` : ''}
      ${rx?.dictation ? html`<details class="small"><summary>Original dictation</summary><p style="white-space:pre-wrap">${rx.dictation}</p></details>` : ''}
      ${items.map((it, k) => itemView(it, k))}
      ${rx ? html`
        <div class="field"><label for="rx-advice">Advice</label><textarea id="rx-advice" class="input" data-rx="advice" placeholder="e.g. Walk 30 minutes daily">${rx.advice || ''}</textarea></div>
        <div class="field"><label for="rx-tests">Tests</label><input id="rx-tests" class="input" data-rx="tests" value="${rx.tests || ''}" placeholder="e.g. HbA1c before next visit" autocomplete="off"></div>
        <div class="field"><label for="rx-fu">Follow-up</label><div class="row wrap"><input id="rx-fu" type="date" class="input" data-rx="follow_up_date" value="${rx.follow_up_date || ''}" min="${app.today}" style="width:auto">
          ${[[7, '1 week'], [14, '2 weeks'], [30, '1 month']].map(([n, l]) => html`<button class="chip-btn" data-act="fu" data-n="${n}">${l}</button>`)}${rx.follow_up_date ? html`<button class="btn ghost sm" data-act="fu" data-n="0">Clear</button>` : ''}</div></div>
        <div class="field"><label for="rx-dx">Diagnosis note <span class="faint">(private)</span></label><input id="rx-dx" class="input" data-rx="diagnosis_note" value="${rx.diagnosis_note || ''}" autocomplete="off"></div>` : ''}
    </div>
    ${rx ? html`<div class="rx-f">
      ${issues.length ? html`<ul class="issues" role="alert">${issues.map((x) => html`<li>${x.message}</li>`)}</ul>` : ''}
      <button class="btn primary lg block" data-act="approve">${ic('checkCircle')} Approve & share with patient</button>
      <p class="xs faint" style="text-align:center">Sends the prescription, a ${LANG_LABEL[data.patient.lang]} voice note and medicine reminders to the patient's app.${data.patient.langPendingReview ? ' Kannada wording is pending native review.' : ''}</p>
    </div>` : ''}`);
}

function itemView(it, k) {
  const c = it.dose_pattern ? String(it.dose_pattern).split('-') : ['', '', ''];
  return html`<div class="rx-item ${it.unsure ? 'unsure' : ''} ${issues.some((x) => x.index === k) ? 'err' : ''}" data-k="${k}">
    <div class="r1"><span class="tok" style="background:var(--line);color:var(--ink)">${k + 1}</span>
      <select class="input" style="width:82px" data-item="form" data-k="${k}" aria-label="Form">${FORMS.map(([v, l]) => html`<option value="${v}" ${(it.form || '') === v ? 'selected' : ''}>${l}</option>`)}</select>
      <input class="input grow" data-item="drug" data-k="${k}" value="${it.drug}" placeholder="Medicine" list="rx-drugs" aria-label="Medicine name" autocomplete="off">
      <input class="input" style="width:76px" data-item="strength" data-k="${k}" value="${it.strength}" placeholder="mg" aria-label="Strength" autocomplete="off">
      <button class="btn ghost icon sm" data-act="rmItem" data-k="${k}" aria-label="Remove ${it.drug || 'medicine'}">${ic('trash', 's')}</button></div>
    ${it.heard ? html`<details class="xs muted"><summary>Dictation evidence</summary><p>“${it.heard}”</p>${Object.entries(it.evidence || {}).map(([field, quote]) => html`<div>${({ drug: 'Medicine', strength: 'Strength', form: 'Form', dose_pattern: 'Dose and schedule', frequency: 'Frequency', food: 'Food timing', days: 'Duration' })[field]}: “${quote}”</div>`)}</details>` : ''}
    ${it.unsure ? html`<div class="unsure-note">${ic('alert', 's')} Check the medicine name and any corrections against the dictation.
      ${it.alternatives?.length ? html`Did you mean ${it.alternatives.map((alt) => html`<button class="chip-btn" style="min-height:28px;padding:2px 10px" data-act="alt" data-k="${k}" data-v="${alt}">${alt}</button>`)}?` : ''}
      <button class="btn sm" data-act="sure" data-k="${k}">${ic('check', 's')} Name is right</button></div>` : ''}
    <div class="r2">
      <div><div class="mini">Morning · Noon · Night</div><div class="dose">${[0, 1, 2].map((j) => html`<select class="input" data-dose="${j}" data-k="${k}" aria-label="${['Morning', 'Afternoon', 'Night'][j]} dose">${!it.dose_pattern ? html`<option value="" selected>?</option>` : ''}${COUNTS.map((n) => html`<option value="${n}" ${c[j] !== '' && Number(c[j]) === Number(n) ? 'selected' : ''}>${CL[n]}</option>`)}</select>`)}</div></div>
      <div><div class="mini">Food</div><select class="input" data-item="food" data-k="${k}" aria-label="Food timing"><option value="" ${!it.food ? 'selected' : ''}>Unspecified</option><option value="after" ${it.food === 'after' ? 'selected' : ''}>After food</option><option value="before" ${it.food === 'before' ? 'selected' : ''}>Before food</option><option value="any" ${it.food === 'any' ? 'selected' : ''}>Any time</option></select></div>
      <div><div class="mini">Days</div><input class="input num ${!it.days ? 'invalid' : ''}" style="width:64px" data-item="days" data-k="${k}" value="${it.days ?? ''}" placeholder="?" inputmode="numeric" aria-label="Days"></div>
      <div><div class="mini">Qty${it.quantity_edited ? '' : ' (auto)'}</div><input class="input num" style="width:64px" data-item="quantity" data-k="${k}" value="${it.quantity ?? ''}" placeholder="—" inputmode="numeric" aria-label="Quantity"></div>
    </div>
    ${!it.food ? html`<p class="xs muted">Food timing unspecified.</p>` : ''}
    ${it.missing?.length ? html`<div class="unsure-note" style="color:var(--critical)">${ic('alert', 's')} Needs review: ${it.missing.map((m) => ({ days: 'duration', dose_pattern: 'dose and time of day' })[m]).join(' and ')}. Set it before approving.</div>` : ''}</div>`;
}

function approvedView(a) {
  const voice = { ready: html`<span class="badge green">Voice note ready</span>`, preparing: html`<span class="badge amber">Preparing voice note…</span>`, pending: html`<span class="badge amber">Preparing voice note…</span>`, failed: html`<span class="badge amber">Voice note failed: the patient can retry or read it</span>`, unavailable: html`<span class="badge">Voice key not set: written prescription only</span>` }[a.voice_status] || '';
  return html`<div class="rx-h"><h3 class="grow">Prescription</h3><span class="rx-state approved">Approved v${a.version}</span></div>
    <div class="approved-box">
      <div class="banner success">${ic('checkCircle')}<div><b>Shared with ${data.patient.name.split(' ')[0]}.</b> Approved ${clock(a.approved_at)}. The app shows the prescription, a ${LANG_LABEL[a.voice_lang]} voice note and reminders.</div></div>
      ${a.items.map((it, k) => html`<div class="small"><b>${k + 1}. ${it.drug} ${it.strength}</b> · <span class="num">${it.dose_pattern}</span> · ${it.food === 'any' ? 'any time' : it.food ? `${it.food} food` : 'food timing unspecified'} · ${it.days} days · qty ${it.quantity}</div>`)}
      ${a.advice ? html`<div class="small"><span class="muted">Advice:</span> ${a.advice}</div>` : ''}
      ${a.follow_up_date ? html`<div class="small"><span class="muted">Follow-up:</span> ${dateLabel(a.follow_up_date)}</div>` : ''}
      <div class="voice-chip">${ic('volume')}<div class="grow small">${voice}<div class="xs muted" style="margin-top:4px">${a.voice_text?.slice(0, 120)}…</div></div><button class="btn sm" data-act="playVoice">${ic('play', 's')} Play</button></div>
      <div class="row wrap"><a class="btn" href="/print/rx/${a.id}" target="_blank" rel="noopener">${ic('printer')} Print / PDF</a><span class="spacer"></span>
        <button class="btn ghost" data-act="newVersion">${ic('edit')} Edit (new version)</button></div>
      <p class="xs faint">Editing creates version ${a.version + 1}. The patient keeps seeing version ${a.version} until you approve the new one.</p>
    </div>`;
}

// ---------- Editing (autosaved draft) ----------
const scheduleSave = debounce(() => flushSave(), 600);
let saveQueue = Promise.resolve();
async function flushSave() {
  if (!rx || rx.status !== 'draft') return null;
  const snapshot = JSON.stringify(rx);
  const draft = JSON.parse(snapshot);
  saveState = 'saving';
  const status = $('#save-state', el);
  if (status) status.textContent = 'Saving…';
  const pending = saveQueue.then(() => api(`/api/rx/${draft.id}`, { method: 'PUT', body: draft }));
  saveQueue = pending.catch(() => {});
  try {
    const { rx: saved } = await pending;
    if (rx?.id === saved.id && JSON.stringify(rx) === snapshot) rx = saved;
    saveState = 'saved';
    const text = $('#save-state', el);
    if (text) text.textContent = 'Saved';
    $$('[data-item="quantity"]', el).forEach((input) => {
      const item = rx?.items[Number(input.dataset.k)];
      if (item && !item.quantity_edited && document.activeElement !== input) input.value = item.quantity;
    });
    return saved;
  } catch (err) {
    saveState = 'error';
    const text = $('#save-state', el);
    if (text) text.textContent = 'Could not save';
    toastError(err);
    return null;
  }
}
function onInput(e) {
  if (e.target.dataset?.recf) { recUi.fields = collectRecFields(); if (e.target.dataset.recf === '__note') recUi.note = e.target.value; return; }
  const t = e.target;
  if (!rx) return;
  const k = Number(t.dataset.k);
  if (t.dataset.item) {
    const it = rx.items[k];
    if (t.dataset.item === 'quantity') { it.quantity = Number(t.value) || 0; it.quantity_edited = true; } else if (t.dataset.item === 'days') { it.days = Number(t.value) || null; } else it[t.dataset.item] = t.value;
    // Dictated names keep their review flag until the clinician explicitly confirms the corrected name.
    issues = issues.filter((x) => x.index !== k);
    scheduleSave();
    if (e.type === 'input' && t.dataset.item === 'drug') suggest(t.value);
  } else if (t.dataset.dose) {
    const parts = rx.items[k].dose_pattern ? String(rx.items[k].dose_pattern).split('-') : ['0', '0', '0'];
    parts[Number(t.dataset.dose)] = t.value || '0';
    rx.items[k].dose_pattern = parts.join('-');
    scheduleSave();
  } else if (t.dataset.rx) {
    rx[t.dataset.rx] = t.value;
    scheduleSave();
  }
}
const suggest = debounce(async (q) => {
  let list = $('#rx-drugs', el);
  if (!list) { list = document.createElement('datalist'); list.id = 'rx-drugs'; el.append(list); }
  try { const { drugs } = await api(`/api/drugs?q=${encodeURIComponent(q)}`); list.innerHTML = drugs.map((d) => `<option value="${d.replace(/"/g, '&quot;')}">`).join(''); } catch { /* ignore */ }
}, 200);

async function ensureDraft() {
  if (rx) return rx;
  const out = await api(`/api/consult/${currentId}/rx/draft`, { method: 'POST' });
  rx = out.rx;
  return rx;
}

// ---------- Consultation recording → reviewed draft ----------
const FIELD_ORDER = [
  ['chief_complaint', 'Chief complaint'], ['duration', 'Duration'], ['symptoms', 'Symptoms reported'], ['history', 'Relevant history'],
  ['current_medicines', 'Medicines taken now'], ['allergies', 'Allergies mentioned'], ['vitals', 'Readings said aloud'], ['observations', 'Your observations'],
  ['assessment', 'Your assessment'], ['instructions', 'Your instructions'], ['investigations', 'Tests requested'], ['follow_up', 'Follow-up'],
];
const SRC_TAG = { patient: ['patient', 'Patient said'], doctor: ['doctor', 'You said'], uncertain: ['desk', 'Speaker unclear: check'], not_stated: ['', 'Not stated'] };
let uploadChain = Promise.resolve();

function drawRec() {
  const box = $('#c-rec', el);
  if (!box || !data) return;
  const can = data.canPrescribe;
  const s = recSess;
  const st = recUi.phase !== 'idle' ? recUi.phase : s?.status || 'none';
  const head = (extra = '') => html`<div class="card-h">${ic('mic')}<h3 id="rec-h" class="grow">Consultation notes from the conversation</h3>${extra}</div>`;
  if (!can) return mount(box, html`${head()}<div class="card-b small faint">Only this patient’s doctor can record the consultation.</div>`);
  if (!app.voice.stt) return mount(box, html`${head()}<div class="card-b small faint">Voice key not set: write notes by hand below.</div>`);
  const segs = s?.segments || [];
  const live = segs.length ? html`<div class="rec-live" aria-live="polite">${segs.slice(-3).map((x) => html`<p>${x.text}</p>`)}</div>` : '';
  if (st === 'none' || st === 'discarded') {
    return mount(box, html`${head()}<div class="card-b row wrap" style="gap:12px"><p class="small grow" style="min-width:240px">With the patient’s permission, record the conversation. The app writes a draft of your notes; you review everything. Audio is not stored.</p>
      <button class="btn primary" data-act="recStart">${ic('mic', 's')} Record consultation</button></div>`);
  }
  if (st === 'recording' || st === 'paused') {
    return mount(box, html`${head(html`<span class="rec-dot ${st === 'paused' ? 'paused' : ''}" aria-hidden="true"></span><b class="num" id="rec-time">${fmtSec(recDev?.seconds || 0)}</b>`)}
      <div class="card-b stack" style="gap:10px"><div class="banner ${st === 'paused' ? 'info' : 'caution'}" role="status">${ic(st === 'paused' ? 'pause' : 'mic')}<div><b>${st === 'paused' ? 'Paused.' : 'Recording with consent.'}</b> ${st === 'paused' ? 'Nothing is being captured.' : 'Speak normally. It stops by itself after 20 minutes.'}${recUi.pending ? ` · Transcribing ${recUi.pending} part${recUi.pending > 1 ? 's' : ''}…` : ''}</div></div>
      ${live}
      <div class="row wrap" style="gap:8px">${st === 'paused' ? html`<button class="btn" data-act="recResume">${ic('mic', 's')} Resume</button>` : html`<button class="btn" data-act="recPause">${ic('pause', 's')} Pause</button>`}
        <button class="btn primary" data-act="recFinish">${ic('check', 's')} Stop &amp; generate draft</button><span class="spacer"></span><button class="btn ghost danger-ghost" data-act="recDiscard">Discard</button></div>
      ${recUi.err ? html`<p class="small" style="color:var(--critical)">${recUi.err}</p>` : ''}</div>`);
  }
  if (st === 'stopped' || st === 'failed' || st === 'transcribing' || st === 'generating') {
    const working = st === 'transcribing' || st === 'generating';
    const step = (on, done, label) => html`<li class="${done ? 'done' : on ? 'on' : ''}">${done ? ic('check', 's') : on ? html`<span class="spin-s"></span>` : ''} ${label}</li>`;
    return mount(box, html`${head()}<div class="card-b stack" style="gap:10px">
      ${working || st === 'stopped' ? html`<ol class="rec-steps">${step(false, true, 'Recording completed')}${step(st === 'transcribing', st === 'generating', `Transcribing the conversation${recUi.pending ? ` (${recUi.pending} left)` : ''}`)}${step(st === 'generating', false, 'Picking out what was said')}${step(false, false, 'Draft ready for your review')}</ol>` : ''}
      ${st === 'failed' ? html`<div class="banner critical">${ic('alert')}<div>${s?.error || recUi.err || 'The draft could not be prepared.'} The transcript is kept.</div></div>` : ''}
      ${segs.length ? html`<details class="rec-tr"><summary>Transcript so far (${segs.length} part${segs.length > 1 ? 's' : ''})</summary>${segs.map((x) => html`<p>${x.text}</p>`)}</details>` : ''}
      ${!working && !segs.length ? html`<div class="banner info">${ic('mic')}<div><b>No speech was picked up in this recording.</b> Check that the microphone is close and not muted, then record again, or write the notes yourself. Nothing was saved.</div></div>
        <div class="row wrap" style="gap:8px"><button class="btn primary" data-act="recResume">${ic('mic', 's')} Record again</button><button class="btn" data-act="recWrite">${ic('edit', 's')} Write notes instead</button><span class="spacer"></span><button class="btn ghost" data-act="recDiscard">Discard</button></div>` : ''}
      ${!working && segs.length ? html`<div class="row wrap" style="gap:8px"><button class="btn primary" data-act="recGenerate">${ic('sparkle', 's')} ${st === 'failed' ? 'Try again' : 'Generate draft'}</button><button class="btn" data-act="recResume">${ic('mic', 's')} Record more</button><span class="spacer"></span><button class="btn ghost" data-act="recDiscard">Discard</button></div>` : ''}
      ${recUi.err && st !== 'failed' ? html`<p class="small" style="color:var(--critical)">${recUi.err}</p>` : ''}</div>`);
  }
  // ready / saved: review workspace
  const d = s.draft || { fields: {}, prescription: [] };
  const f = recUi.fields || d.fields || {};
  const saved = st === 'saved';
  return mount(box, html`${head(html`<span class="badge ${saved ? 'green' : 'violet'}">${saved ? 'Saved as private note' : 'Draft · review every field'}</span>`)}
    <div class="card-b stack" style="gap:12px">
      ${d.via === 'rules' ? html`<div class="banner caution">${ic('alert')}<div><b>${d.aiError ? 'AI was unavailable.' : 'AI key not set.'}</b> Only readings and dictated medicines were picked out by rules. Read the transcript and fill the rest.</div></div>` : html`<p class="xs faint">Speakers are inferred from the words, not the voices. Patient statements stay labelled “Patient said”. Nothing here is shared with the patient.</p>`}
      <div class="rec-fields">${FIELD_ORDER.map(([k, label]) => { const x = f[k] || { value: '', source: 'not_stated' }; const [cls, tag] = SRC_TAG[x.source] || SRC_TAG.uncertain; return html`<div class="field rec-f ${x.value ? '' : 'empty'}"><label for="rf-${k}">${label} ${x.value ? html`<span class="src ${cls}">${tag}</span>` : html`<span class="faint xs">Not stated</span>`}</label>
        <textarea id="rf-${k}" class="input" rows="1" data-recf="${k}" placeholder="Not stated">${x.value || ''}</textarea>${x.evidence ? html`<div class="xs faint rec-ev">“${x.evidence}”</div>` : ''}</div>`; })}</div>
      <div class="field"><label for="rf-note">Summary note</label><textarea id="rf-note" class="input" data-recf="__note" rows="2">${recUi.note ?? d.note ?? ''}</textarea></div>
      ${d.prescription?.length ? html`<div class="rec-rx"><h4 class="small strong">Medicines you dictated (${d.prescription.length})</h4>
        ${d.prescription.map((it, k) => html`<label class="row rec-rx-i"><input type="checkbox" data-recrx="${k}" checked><span class="grow"><b>${it.drug} ${it.strength}</b> <span class="muted small">${it.dose_pattern || 'dose not said'} · ${it.days ? `${it.days} days` : 'days not said'}</span>${it.quote ? html`<br><span class="xs faint">“${it.quote}”</span>` : ''}</span><span class="src ${(SRC_TAG[it.source] || SRC_TAG.uncertain)[0]}">${(SRC_TAG[it.source] || SRC_TAG.uncertain)[1]}</span></label>`)}
        <button class="btn sm" data-act="recToRx">${ic('pill', 's')} Add ticked medicines to the prescription draft</button><p class="xs faint">They arrive marked “unclear” so you confirm each one before approving.</p></div>` : ''}
      <details class="rec-tr"><summary>Full transcript (${(s.segments || []).length} parts)</summary>${(s.segments || []).map((x) => html`<p>${x.text}</p>`)}</details>
      <div class="row wrap" style="gap:8px"><button class="btn primary" data-act="recSave">${ic('check', 's')} ${saved ? 'Update note' : 'Save clinical note'}</button><button class="btn ghost" data-act="recResume">${ic('mic', 's')} Record more</button></div>
    </div>`);
}
function collectRecFields() {
  const base = recSess?.draft?.fields || {};
  const out = {};
  for (const [k] of FIELD_ORDER) {
    const v = $(`[data-recf="${k}"]`, el)?.value ?? base[k]?.value ?? '';
    const was = base[k] || { value: '', source: 'not_stated' };
    // A field the doctor typed or changed is the doctor's now.
    out[k] = { value: v.trim(), source: v.trim() === (was.value || '').trim() ? was.source : (v.trim() ? 'doctor' : 'not_stated'), evidence: v.trim() === (was.value || '').trim() ? was.evidence : '' };
  }
  return out;
}
const fmtSec = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

function queueSegment(wav, seq, sid, apptId) {
  recUi.pending++;
  drawRecSoon();
  uploadChain = uploadChain.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const v = await api(`/api/consult/${apptId}/recording/${sid}/segment?seq=${seq}`, { method: 'POST', raw: wav, headers: { 'Content-Type': 'audio/wav' } });
        if (recSess?.id === sid && currentId === apptId) recSess = { ...v, status: recSess.status === 'recording' ? 'recording' : v.status };
        recUi.err = null;
        break;
      } catch (err) {
        if (attempt === 2) recUi.err = `One part (${seq + 1}) could not be transcribed: ${err.message}`;
        else await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
    recUi.pending--;
    drawRecSoon();
  });
}
const drawRecSoon = debounce(() => { if (el) drawRec(); }, 120);

async function stopRecording(why) {
  clearInterval(recTimer);
  if (recDev && recDev.state !== 'stopped' && recDev.state !== 'idle') recDev.stop(); // releases the mic
  recDev = null;
  if (recSess && (recUi.phase === 'recording' || recUi.phase === 'paused')) {
    const { id, appointmentId } = recSess;
    recUi.phase = 'idle';
    await uploadChain.catch(() => {});
    api(`/api/consult/${appointmentId}/recording/${id}/stop`, { method: 'POST' }).then((v) => { if (recSess?.id === id) recSess = v; drawRecSoon(); }).catch(() => {});
    if (why === 'switched' || why === 'left') toast('Recording stopped: you left this patient.', 'info');
  }
}

async function beginRecording(sid, apptId) {
  recDev = createSegmentRecorder({
    onSegment: (wav, seq) => queueSegment(wav, seq + (recUi.seqBase || 0), sid, apptId),
    onAutoStop: () => { recUi.phase = 'stopped'; toast('Recording stopped after 20 minutes.', 'info'); stopRecording('limit'); drawRec(); },
  });
  recUi.seqBase = Math.floor(Date.now() / 1000) * 100; // increasing and unique across pauses/resumes; the server ignores repeats
  try {
    await recDev.start();
  } catch (err) {
    recDev = null;
    recUi.phase = 'idle';
    recUi.err = `${err.message} Write the notes by hand instead.`;
    api(`/api/consult/${apptId}/recording/${sid}/stop`, { method: 'POST' }).catch(() => {});
    recSess = { ...recSess, status: 'stopped' };
    return drawRec();
  }
  recUi.phase = 'recording';
  clearInterval(recTimer);
  recTimer = setInterval(() => { const t = $('#rec-time', el); if (t && recDev) t.textContent = fmtSec(recDev.seconds); }, 1000);
  drawRec();
}

const actions = {
  recStart: () => {
    const { el: m, close } = overlay('modal', html`<div class="modal-b"><h2>Ask the patient first</h2>
      <p>Say: <i>“May I record our conversation so the app can write my notes? The recording itself is not kept.”</i></p>
      <label class="switch" style="margin-top:12px"><input type="checkbox" id="rec-consent"> <span>${data.patient.name.split(' ')[0]} agreed to the recording</span></label></div>
      <div class="modal-f"><button class="btn" data-x="no">They said no: I’ll write notes</button><button class="btn primary" data-x="yes" disabled>${ic('mic', 's')} Start recording</button></div>`, { label: 'Recording consent' });
    const yes = m.querySelector('[data-x=yes]');
    m.querySelector('#rec-consent').onchange = (e) => { yes.disabled = !e.target.checked; };
    m.querySelector('[data-x=no]').onclick = () => { close(); $('#note', el)?.focus(); };
    yes.onclick = async () => {
      close();
      const apptId = currentId;
      try {
        const v = await api(`/api/consult/${apptId}/recording`, { method: 'POST', body: { patientConsent: true } });
        if (currentId !== apptId) return;
        recSess = v;
        recUi = { phase: 'idle', uploads: 0, pending: 0, err: null, fields: null };
        await beginRecording(v.id, apptId);
      } catch (err) { toastError(err); }
    };
  },
  recPause: () => { recDev?.pause(); recUi.phase = 'paused'; drawRec(); },
  recResume: async () => {
    if (recDev && recUi.phase === 'paused') { await recDev.resume(); recUi.phase = 'recording'; return drawRec(); }
    const apptId = currentId;
    try { const v = await api(`/api/consult/${apptId}/recording`, { method: 'POST', body: { patientConsent: true } }); recSess = v; recUi.fields = null; await beginRecording(v.id, apptId); } catch (err) { toastError(err); }
  },
  recFinish: async () => {
    await stopRecording('done');
    // Generate exactly once, and only when speech was actually transcribed; otherwise show the empty state.
    if ((recSess?.segments || []).length) actions.recGenerate();
    else { recUi.phase = 'stopped'; drawRec(); }
  },
  recWrite: () => { const n = $('#note', el); n?.scrollIntoView({ behavior: 'smooth', block: 'center' }); n?.focus(); },
  recGenerate: async () => {
    if (!recSess || recUi.phase === 'transcribing' || recUi.phase === 'generating') return; // one generation at a time
    const { id, appointmentId } = recSess;
    recUi.phase = 'transcribing';
    drawRec();
    await uploadChain.catch(() => {});
    if (recSess?.id !== id || currentId !== appointmentId) return;
    recUi.phase = 'generating';
    drawRec();
    try {
      const v = await api(`/api/consult/${appointmentId}/recording/${id}/generate`, { method: 'POST' });
      if (recSess?.id !== id || currentId !== appointmentId) return; // another patient is open now: ignore
      recSess = v;
      recUi = { phase: 'idle', uploads: 0, pending: 0, err: null, fields: null };
    } catch (err) { recUi.phase = 'idle'; recSess = { ...recSess, status: 'failed', error: err.message }; }
    drawRec();
    $('#c-rec', el)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  recSave: (b) => busy(b, async () => {
    const { id, appointmentId } = recSess;
    const fields = collectRecFields();
    try {
      const v = await api(`/api/consult/${appointmentId}/recording/${id}/save`, { method: 'POST', body: { fields, note: $('#rf-note', el)?.value || '' } });
      if (currentId !== appointmentId) return;
      recSess = v; recUi.fields = null; recUi.note = undefined;
      data = await api(`/api/consult/${appointmentId}`);
      toast('Saved as a private clinical note. Nothing was shared with the patient.', 'success');
      drawMain();
    } catch (err) { toastError(err); }
  }),
  recToRx: (b) => busy(b, async () => {
    const { id, appointmentId } = recSess;
    const items = recSess.draft.prescription.filter((_, k) => $(`[data-recrx="${k}"]`, el)?.checked);
    if (!items.length) return toast('Tick at least one medicine.', 'error');
    const fields = collectRecFields();
    try {
      await flushSave();
      const out = await api(`/api/consult/${appointmentId}/recording/${id}/to-rx`, { method: 'POST', body: { items, tests: fields.investigations?.value || '', advice: fields.instructions?.value || '' } });
      if (currentId !== appointmentId) return;
      rx = out.rx;
      drawRx();
      toast(`${out.added} added to the prescription draft${out.skipped ? ` (${out.skipped} already there)` : ''}. Confirm each before approving.`, 'success');
    } catch (err) { toastError(err); }
  }),
  recDiscard: async () => {
    if (!recSess || !confirm('Discard this recording’s transcript and draft? Notes you saved stay.')) return;
    const { id, appointmentId } = recSess;
    await stopRecording('discard');
    try { await api(`/api/consult/${appointmentId}/recording/${id}/discard`, { method: 'POST' }); } catch (err) { toastError(err); }
    recSess = null; recUi = { phase: 'idle', uploads: 0, pending: 0, err: null, fields: null };
    drawRec();
  },
  call: (b) => busy(b, async () => {
    const id = Number(b.dataset.id);
    try { data = await api(`/api/consult/${id}/call`, { method: 'POST' }); currentId = id; rx = data.rx.draft; history.replaceState(null, '', `#/consult/${id}`); drawShell(true); drawMain(); loadQueue().then(drawQueue); } catch (err) { toastError(err); }
  }),
  open: (b) => select(Number(b.dataset.id)),
  mem: (b) => askCommand(b.dataset.q),
  transcript: () => {
    const t = data.intake.transcript;
    overlay('modal', html`<div class="modal-b"><h2>In their words</h2><p class="small muted" style="margin-bottom:12px">Original language, ${data.intake.source === 'kiosk' ? 'as heard at the Bharat Doctor check-in' : data.intake.source === 'app' ? 'as written in the patient app' : 'as heard at the desk'}.</p>
      <div class="stack" style="gap:8px">${t.map((x) => html`<div class="small" lang="${x.lang}"><b>${x.who === 'patient' ? 'Patient' : 'Assistant'}:</b> ${x.text}</div>`)}</div></div>
      <div class="modal-f"><button class="btn" data-close>Close</button></div>`, { label: 'Transcript' });
  },
  scrollUploads: () => $('#uploads', el)?.scrollIntoView({ behavior: 'smooth' }),
  upload: async (b) => {
    const u = data.uploads.find((x) => x.id === Number(b.dataset.id));
    api(`/api/uploads/${u.id}/open`, { method: 'POST' }).catch(() => {});
    u.opened_at = new Date().toISOString();
    overlay('modal', html`<div class="modal-b"><h2>${u.title || 'Upload'}</h2><p class="xs faint" style="margin-bottom:10px">Added by the patient ${ago(u.created_at)}. Not verified by the clinic.</p>
      ${u.kind === 'image' ? html`<img src="/media/upload/${u.id}" alt="${u.title || 'Uploaded report'}" style="width:100%;border-radius:10px;border:1px solid var(--line)">`
      : u.kind === 'voice' ? html`<div class="banner info">${ic('mic')}<div><b>Voice note (audio deleted after transcription):</b><br>${u.transcript}</div></div>`
      : html`<a class="btn" href="/media/upload/${u.id}" target="_blank" rel="noopener">${ic('file')} Open PDF</a>`}</div>
      <div class="modal-f"><button class="btn" data-close>Close</button></div>`, { label: 'Upload' });
    drawMain();
  },
  note: (b) => busy(b, async () => {
    const text = $('#note', el).value.trim();
    if (!text) return toast('Write the note first.', 'error');
    try { await api(`/api/consult/${currentId}/notes`, { method: 'POST', body: { text, shared: $('#note-share', el).checked } }); toast('Note saved.', 'success'); data = await api(`/api/consult/${currentId}`); drawMain(); } catch (err) { toastError(err); }
  }),
  same: (b) => busy(b, async () => {
    try {
      if (rx?.items.length && !(await confirmDialog({ title: 'Replace the current draft?', body: 'The medicines in this draft will be replaced by the last prescription.', confirm: 'Replace' }))) return;
      const out = await api(`/api/consult/${currentId}/rx/same`, { method: 'POST' });
      rx = out.rx;
      issues = [];
      toast(`Copied the prescription from ${dateLabel(out.copiedFrom.slice(0, 10))}. Review it, then approve.`, 'success');
      drawRx();
    } catch (err) { toastError(err); }
  }),
  addItem: async () => {
    try { await ensureDraft(); } catch (err) { return toastError(err); }
    rx.items.push({ drug: '', strength: '', form: 'tab', dose_pattern: '', food: 'any', days: null, quantity: null, quantity_edited: false, unsure: false, alternatives: [], missing: ['dose_pattern', 'days'] });
    drawRx();
    $$('[data-item="drug"]', el).at(-1)?.focus();
    scheduleSave();
  },
  rmItem: (b) => { rx.items.splice(Number(b.dataset.k), 1); issues = []; drawRx(); scheduleSave(); },
  alt: (b) => { const it = rx.items[Number(b.dataset.k)]; const [drug, ...rest] = b.dataset.v.split(' '); it.drug = drug; if (rest.length) it.strength = rest.join(' '); it.unsure = false; drawRx(); scheduleSave(); },
  sure: (b) => { rx.items[Number(b.dataset.k)].unsure = false; issues = issues.filter((x) => x.index !== Number(b.dataset.k)); drawRx(); scheduleSave(); },
  fu: (b) => {
    const n = Number(b.dataset.n);
    if (n) { const d = new Date(`${app.today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); rx.follow_up_date = d.toISOString().slice(0, 10); } else rx.follow_up_date = null;
    drawRx();
    scheduleSave();
  },
  dictate: async () => {
    if (dictation.state === 'listening') { rec?.stop(); return; }
    rec = rec || createRecorder({ endSilenceMs: 2200, noSpeechMs: 8000, maxMs: 60000 });
    dictation = { state: 'listening', heard: '' };
    drawRx();
    try {
      const r = await rec.listen({ maxMs: 60000 });
      if (r.cancelled) return;
      if (r.silent) { dictation = { state: 'error', err: 'I didn’t hear anything. Try again, or type the dictation.' }; return drawRx(); }
      dictation = { state: 'working' };
      drawRx();
      await saveFirst();
      const out = await api(`/api/consult/${currentId}/rx/dictate`, { method: 'POST', raw: r.wav, headers: { 'Content-Type': 'audio/wav' } });
      applyDictation(out);
    } catch (err) { dictation = { state: 'error', err: err.message }; drawRx(); }
  },
  typeDictation: () => { dictation = { state: 'typing' }; drawRx(); $('#dict-text', el)?.focus(); },
  cancelDictation: () => { dictation = { state: 'idle' }; drawRx(); },
  sendDictation: async () => {
    const text = $('#dict-text', el).value.trim();
    if (!text) return;
    dictation = { state: 'working' };
    drawRx();
    try { await saveFirst(); applyDictation(await api(`/api/consult/${currentId}/rx/dictate`, { method: 'POST', body: { text } })); } catch (err) { dictation = { state: 'error', err: err.message }; drawRx(); }
  },
  approve: (b) => busy(b, async () => {
    if (!rx || dictation.state === 'working' || dictation.state === 'listening') return;
    const reviewed = await flushSave();
    if (!reviewed || rx !== reviewed) return;
    try {
      const result = await api(`/api/rx/${reviewed.id}/issues`);
      if (result.issues.length) { issues = result.issues; drawRx(); $('.issues', el)?.scrollIntoView({ block: 'center' }); return; }
      const snapshot = JSON.stringify(reviewed);
      if (!(await confirmDialog({ title: 'Approve and share this prescription?', body: 'Confirm that you reviewed the medicine names, doses, schedule and instructions. This shares the approved version with the patient.', confirm: 'Approve and share' }))) return;
      if (JSON.stringify(rx) !== snapshot) return toast('The prescription changed. Review it again.', 'error');
      const out = await api(`/api/rx/${reviewed.id}/approve`, { method: 'POST', body: { revision: reviewed.revision } });
      issues = [];
      data = await api(`/api/consult/${currentId}`);
      rx = null;
      toast(`Approved and shared. ${data.patient.name.split(' ')[0]}'s app has the prescription now.`, 'success');
      drawMain();
      loadQueue().then(drawQueue);
      return out;
    } catch (err) {
      if (err.issues) { issues = err.issues; drawRx(); $('.issues', el)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } else toastError(err);
    }
  }),
  newVersion: async () => {
    try { rx = (await api(`/api/consult/${currentId}/rx/draft`, { method: 'POST' })).rx; drawRx(); } catch (err) { toastError(err); }
  },
  playVoice: async (b) => {
    const a = data.rx.approved;
    if (a.voice_status === 'ready' && a.voice_url) {
      const audio = new Audio(a.voice_url);
      b.disabled = true;
      audio.onended = () => (b.disabled = false);
      audio.play().catch(() => (b.disabled = false));
    } else if (!(await speakBrowser(a.voice_text, a.voice_lang))) toast('This device has no voice for that language.', 'error');
  },
};

async function saveFirst() {
  await ensureDraft();
  if (!(await flushSave())) throw new Error('Save the draft successfully before adding dictation.');
}
function applyDictation(out) {
  rx = out.rx;
  issues = [];
  dictation = out.heard ? { state: 'heard', heard: out.heard } : { state: 'idle' };
  const unsure = out.rx.items.filter((x) => x.unsure).length;
  toast(`${out.added} medicine${out.added === 1 ? '' : 's'} drafted${unsure ? `, ${unsure} to check` : ''}.`, unsure ? 'info' : 'success');
  drawRx();
}
