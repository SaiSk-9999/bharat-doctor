// Vitals Mode: the next patient, three readings, save, next. Say it or type it; nothing saves without a tap.
import { api, html, mount, ic, $, delegate, toast, toastError, busy, ago } from './core.js';
import { createRecorder } from './voice.js';
import { app } from './staff.js';

let el;
let list = { pending: [], done: [] };
let sel = null;
let f = {};
let heard = '';
let warn = [];
let state = 'idle';
const rec = createRecorder({ endSilenceMs: 1500, noSpeechMs: 8000, maxMs: 25000 });

export default {
  async render(root, { params }) {
    el = root;
    delegate(root, actions);
    root.addEventListener('input', (e) => { if (e.target.dataset.f) { f[e.target.dataset.f] = e.target.value; e.target.classList.remove('filled'); } });
    root.addEventListener('submit', onLine);
    sel = Number(params[0]) || null;
    await load();
  },
  onChange: () => load(true),
  destroy() { el = null; rec.cancel(); },
};

async function load(quiet) {
  try { list = await api('/api/vitals/next'); } catch (err) { if (!quiet) toastError(err); return; }
  if (!sel || ![...list.pending].some((p) => p.id === sel)) {
    if (!(sel && list.done.some((p) => p.id === sel) && quiet)) sel = list.pending[0]?.id || null;
  }
  draw();
}

function current() { return list.pending.find((p) => p.id === sel) || list.done.find((p) => p.id === sel) || null; }

function draw() {
  if (!el) return;
  const p = current();
  mount(el, html`<div class="vm">
    <aside class="card vm-list"><div class="card-h">${ic('heart')}<h3 class="grow">Waiting for vitals</h3><span class="badge outline num">${list.pending.length}</span></div>
      ${list.pending.map((x) => html`<button class="q-item vm-item ${x.red_flag ? 'urgent' : ''}" data-act="pick" data-id="${x.id}" aria-current="${x.id === sel}"><span class="tok ${x.red_flag ? 'urgent' : ''}">${x.token_no}</span>
        <span class="grow" style="min-width:0"><b class="ellipsis">${x.name}</b><span class="ellipsis">${x.doctor} · arrived ${ago(x.checked_in_at)}</span></span></button>`)}
      ${!list.pending.length ? html`<p class="small faint" style="padding:14px">Everyone who has arrived has vitals. New arrivals appear here.</p>` : ''}
      ${list.done.length ? html`<details style="padding:8px 14px"><summary class="small strong muted" style="cursor:pointer">Recorded today (${list.done.length})</summary>
        ${list.done.map((x) => html`<div class="small" style="padding:6px 0;border-top:1px solid var(--line-2)"><span class="tok">${x.token_no}</span> ${x.name} · <span class="num muted">${x.vitals?.bp_sys ? `${x.vitals.bp_sys}/${x.vitals.bp_dia}` : ''}${x.vitals?.sugar ? ` · ${x.vitals.sugar}` : ''}${x.vitals?.weight ? ` · ${x.vitals.weight}kg` : ''}</span></div>`)}</details>` : ''}
    </aside>
    <section class="vm-main">${p ? html`
      <div class="card vm-card">
        <div class="vm-id"><span class="tok ${p.red_flag ? 'urgent' : ''}" style="height:44px;min-width:52px;font-size:22px">${p.token_no}</span>
          <div class="grow"><h2>${p.name}</h2><div class="muted">${[p.age && `${p.age} y`, p.gender].filter(Boolean).join(' · ')} · ${p.doctor} · slot ${p.label}</div></div>
          ${p.red_flag ? html`<span class="badge solid-red">${ic('alert', 's')} ${p.red_flag}</span>` : ''}</div>
        ${app.voice.stt ? html`<div class="vm-voice"><button class="mic-btn ${state === 'listening' ? 'listening' : state === 'busy' ? 'busy' : ''}" data-act="mic" aria-label="Say the readings">${ic(state === 'listening' ? 'stop' : 'mic', 'l')}</button>
          <div class="grow"><b>${state === 'listening' ? 'Listening… say the readings' : state === 'busy' ? 'Reading that…' : 'Say: “Token ' + p.token_no + ', BP 150 by 90, sugar 210, weight 68”'}</b>
          ${heard ? html`<div class="small muted">Heard: “${heard}”. Check the boxes below, then save.</div>` : html`<div class="small muted">Values fill the boxes below for you to check. Nothing saves until you tap Save.</div>`}</div></div>` : ''}
        <form class="vm-line" data-line="1"><label class="sr-only" for="vm-text">Type the readings</label><input id="vm-text" class="input" placeholder="Or type: BP 150/90, sugar 210, weight 68" autocomplete="off"><button class="btn">Fill</button></form>
        <div class="vm-fields">
          ${field('bp_sys', 'BP top', 'mmHg', warn.includes('bp_sys') || warn.includes('bp_order'))}${field('bp_dia', 'BP bottom', 'mmHg', warn.includes('bp_dia') || warn.includes('bp_order'))}
          ${field('sugar', 'Blood sugar', 'mg/dL', warn.includes('sugar'))}${field('weight', 'Weight', 'kg', warn.includes('weight'))}
        </div>
        ${warn.length ? html`<div class="banner caution">${ic('alert')}<div>A highlighted value is outside the usual recording range. Re-check it. It will still save if correct.</div></div>` : ''}
        <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" data-act="clear">Clear</button><button class="btn primary lg" data-act="save">${ic('check')} Save & next patient</button></div>
        <p class="xs faint">Saved as “Desk” with your name and the time. The doctor sees it immediately. No interpretation is added.</p>
      </div>` : html`<div class="card"><div class="empty">${ic('checkCircle')}<h3>No one is waiting for vitals</h3><p>Check patients in from the OPD Command Center; they appear here.</p><a class="btn" href="#/opd" style="margin-top:10px">Open OPD Command Center</a></div></div>`}
    </section></div>`);
}
const field = (k, label, unit, isWarn) => html`<div class="field vm-f"><label for="vm-${k}">${label}</label><div class="input-group"><input id="vm-${k}" class="input lg num ${isWarn ? 'warn' : ''} ${f[k] != null && f[k] !== '' && heard ? 'filled' : ''}" inputmode="decimal" data-f="${k}" value="${f[k] ?? ''}"><span class="addon">${unit}</span></div></div>`;

async function applyText(text) {
  const out = await api('/api/vitals/parse', { method: 'POST', body: { text } });
  if (out.token != null) {
    const hit = list.pending.find((x) => x.token_no === out.token) || list.done.find((x) => x.token_no === out.token);
    const same = list.pending.filter((x) => x.token_no === out.token);
    if (same.length > 1) toast(`Two patients have token ${out.token}. Tap the right one on the left.`, 'error');
    else if (hit && hit.id !== sel) { sel = hit.id; toast(`Switched to token ${hit.token_no}, ${hit.name}.`, 'info'); }
    else if (!hit) toast(`Token ${out.token} isn't waiting for vitals. Check it in first.`, 'error');
  }
  f = { ...f, ...Object.fromEntries(Object.entries(out.vitals).map(([k, v]) => [k, String(v)])) };
  warn = out.warnings;
  heard = text;
  if (!Object.keys(out.vitals).length) toast('No readings found. Try “BP 130 by 80, sugar 140, weight 65”.', 'error');
  draw();
}
async function onLine(e) {
  if (!e.target.matches('[data-line]')) return;
  e.preventDefault();
  const v = $('#vm-text', el).value.trim();
  if (v) await applyText(v).catch(toastError);
}

const actions = {
  pick: (b) => { sel = Number(b.dataset.id); f = {}; heard = ''; warn = []; draw(); },
  clear: () => { f = {}; heard = ''; warn = []; draw(); },
  mic: async () => {
    if (rec.active) { rec.stop(); return; }
    state = 'listening';
    draw();
    try {
      const r = await rec.listen();
      if (r.silent || r.cancelled) { state = 'idle'; draw(); return; }
      state = 'busy';
      draw();
      const stt = await api('/api/voice/stt', { method: 'POST', raw: r.wav, headers: { 'Content-Type': 'audio/wav' } });
      state = 'idle';
      await applyText(stt.transcript || '');
    } catch (err) { state = 'idle'; toastError(err); draw(); }
  },
  save: (b) => busy(b, async () => {
    const p = current();
    const body = { bp_sys: f.bp_sys, bp_dia: f.bp_dia, sugar: f.sugar, weight: f.weight, via: heard ? 'voice' : 'manual' };
    if ((f.bp_sys && !f.bp_dia) || (!f.bp_sys && f.bp_dia)) return toast('Enter both BP numbers (top and bottom).', 'error');
    try {
      const out = await api(`/api/appointments/${p.id}/vitals`, { method: 'POST', body });
      toast(`Saved for token ${p.token_no}, ${p.name}.${out.vitals.warnings?.length ? ' Unusual value flagged for the doctor.' : ''}`, 'success');
      f = {}; heard = ''; warn = []; sel = null;
      await load();
    } catch (err) { toastError(err); }
  }),
};
