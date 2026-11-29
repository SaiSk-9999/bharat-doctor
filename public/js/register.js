// New registration (desk). Phone first → returning patient recognised → only today's story.
// Typing is first-class; voice intake is a backup that fills the same form.
import { api, html, mount, ic, $, $$, delegate, toast, toastError, overlay, busy, time12, dateLabel, LANG_NATIVE, LANG_LABEL, debounce, thinkingTone, playB64, speakBrowser, stopSpeaking, esc } from './core.js';
import { createRecorder } from './voice.js';
import { app, openAppointment } from './staff.js';

const DRAFT_KEY = 'bd_reg_draft';
// Keep an unfinished form only in the active staff page's memory.
try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage disabled */ }
let draftInMemory = null;
const readDraft = () => draftInMemory;
const writeDraft = (draft) => { draftInMemory = draft ? { ...draft, savedAt: Date.now() } : null; };

export function openRegister(prefill = {}) {
  // An unfinished registration (drawer closed, interrupted) can be resumed: offered before starting fresh.
  const draft = !prefill.patientId && !prefill.resume && readDraft();
  if (draft && (draft.f.phone || draft.f.name || draft.f.complaint) && Date.now() - draft.savedAt < 2 * 3600 * 1000) {
    const { el: m, close } = overlay('modal', html`<div class="modal-b"><h2>Resume registration?</h2><p class="muted">You started registering <b>${draft.f.name || 'a patient'}</b>${draft.f.phone ? html` (phone ending ${draft.f.phone.slice(-4)})` : ''} and didn’t save it.</p></div>
      <div class="modal-f"><button class="btn" data-x="discard">Discard</button><button class="btn primary" data-x="resume" autofocus>Resume</button></div>`, { label: 'Resume registration' });
    m.querySelector('[data-x=resume]').onclick = () => { close(); openRegister({ ...prefill, resume: draft }); };
    m.querySelector('[data-x=discard]').onclick = () => { writeDraft(null); close(); openRegister({ ...prefill, resume: false }); };
    return;
  }
  const f = {
    phone: prefill.patient?.phone || '', noPhone: !!prefill.patientId && !prefill.patient?.phone, patientId: prefill.patientId || null, name: prefill.patientName || '', age: prefill.patient?.age ?? '', gender: prefill.patient?.gender || '', lang: prefill.patient?.lang || app.clinic.defaultLang || 'te-IN',
    doctorId: prefill.doctorId || 'any', date: prefill.date || null, time: prefill.time || null,
    complaint: '', duration: '', medicines: (prefill.patient?.medicines || []).map(m => typeof m === 'string' ? m : m.name), allergiesMode: prefill.patient?.allergies_status || 'unknown', allergies: prefill.patient?.allergies || '', vitalsText: '', vitals: {},
  };
  const st = { people: null, chosen: !!prefill.patientId, flag: null, errors: {}, done: null, voice: null, newPerson: false };
  if (prefill.resume) { Object.assign(f, prefill.resume.f); Object.assign(st, { chosen: prefill.resume.chosen, newPerson: prefill.resume.newPerson, people: prefill.resume.people }); }
  const saveDraft = () => { if (!st.done) writeDraft({ f, chosen: st.chosen, newPerson: st.newPerson, people: st.people }); };
  const { el, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow">New registration</h2><button class="btn ghost icon sm" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-b" id="rg"></div><div class="drawer-f" id="rg-f"></div>`, { label: 'New registration', wide: true, onClose: () => { st.voice?.stop(); stopSpeaking(); saveDraft(); } });

  const lookup = debounce(async () => {
    if (!/^[6-9]\d{9}$/.test(f.phone)) { st.people = null; draw(); return; }
    const phone = f.phone;
    try {
      const { people } = await api(`/api/patients/lookup?phone=${phone}`);
      if (f.noPhone || f.phone !== phone) return;
      st.people = people;
    } catch (err) {
      if (f.noPhone || f.phone !== phone) return;
      toastError(err);
      st.people = [];
    }
    st.chosen = false;
    st.newPerson = !st.people.length;
    draw();
    if (!st.people.length) $('#r-name', el)?.focus();
  }, 250);
  const checkFlag = debounce(async () => {
    const text = `${f.complaint} ${f.duration}`.trim();
    if (!text) { st.flag = null; drawFlag(); return; }
    try { st.flag = (await api(`/api/safety/check?text=${encodeURIComponent(text)}`)).flag; } catch { /* ignore */ }
    drawFlag();
  }, 350);

  function choose(p) {
    Object.assign(f, { patientId: p.id, name: p.name, age: p.age ?? '', gender: p.gender || '', lang: p.lang, medicines: p.medicines.map((m) => m.name),
      allergiesMode: p.allergies_status === 'listed' ? 'listed' : p.allergies_status === 'none' ? 'none' : 'unknown', allergies: p.allergies || '' });
    st.chosen = true;
    st.newPerson = false;
    draw();
    $('#r-complaint', el)?.focus();
  }

  function draw() {
    if (st.done) return drawDone();
    const docs = app.doctors.filter((d) => d.active);
    const showForm = st.chosen || st.newPerson || f.noPhone;
    const slotLabel = f.time ? `${time12(f.time)}, ${dateLabel(f.date)}` : null;
    mount($('#rg', el), html`<div class="stack" style="gap:16px">
      ${app.voice.stt ? html`<div id="voice-slot">${st.voice ? '' : html`<button class="btn soft block" data-act="voiceStart">${ic('mic')} Let the patient speak instead (voice intake)</button>`}</div>`
        : html`<p class="xs faint">${ic('mic', 's')} Voice intake needs the speech key. Typing works fully.</p>`}
      ${f.noPhone ? html`<div class="row wrap"><span class="muted grow">No mobile number. Give the patient a printed token.</span>${!f.patientId ? html`<button class="btn" data-act="addPhone">Use a mobile number</button>` : ''}</div>` : html`<div class="field"><label for="r-phone">Mobile number</label>
        <input id="r-phone" class="input reg-phone" inputmode="numeric" autocomplete="off" maxlength="10" ${prefill.patientId ? 'readonly' : ''} placeholder="Enter mobile number" value="${f.phone}" aria-describedby="r-phone-h">
        <span class="hint" id="r-phone-h">The number links the family's records and the patient app.</span>${st.errors.phone ? html`<span class="err">${st.errors.phone}</span>` : ''}</div>
      ${prefill.patientId ? '' : html`<div><button class="btn" data-act="skipPhone">Continue without a mobile number</button></div>`}`}
      ${st.people?.length ? html`<div class="stack" style="gap:8px"><div class="section-t">${st.people.length > 1 ? 'Who is the patient?' : 'Returning patient'}</div><div class="person-pick">
        ${st.people.map((p) => html`<button class="person" data-act="choose" data-id="${p.id}" aria-pressed="${f.patientId === p.id}"><span class="avatar">${p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
          <span class="grow"><b>${p.name}</b> <span class="muted small">${p.age ? `${p.age} y` : ''}</span><br><span class="small muted">${p.lastVisit ? `Last visit ${dateLabel(p.lastVisit.date)} with ${p.lastVisit.doctor}` : 'No visits yet'}${p.visits ? ` · ${p.visits} visit${p.visits > 1 ? 's' : ''}` : ''}</span></span>
          ${f.patientId === p.id ? html`<span class="badge teal">${ic('check', 's')} Selected</span>` : ''}</button>`)}
        <button class="person" data-act="newPerson" aria-pressed="${st.newPerson}"><span class="avatar" style="background:var(--line);color:var(--ink)">${ic('plus', 's')}</span><span class="grow"><b>Someone new on this number</b><br><span class="small muted">A family member visiting for the first time</span></span></button></div></div>` : ''}
      ${showForm ? html`
        ${st.chosen ? html`<div class="banner success">${ic('checkCircle')}<div><b>Welcome back, ${f.name.split(' ')[0]}.</b> History and medicines are already on file: just ask about today.</div></div>` : ''}
        <div class="grid3">
          <div class="field" style="grid-column:span 2"><label for="r-name">Patient name</label><input id="r-name" class="input ${st.errors.name ? 'invalid' : ''}" value="${f.name}" autocomplete="off">${st.errors.name ? html`<span class="err">${st.errors.name}</span>` : ''}</div>
          <div class="field"><label for="r-age">Age</label><input id="r-age" class="input num" inputmode="numeric" maxlength="3" value="${f.age}"></div>
        </div>
        <div class="grid2"><div class="field"><span class="label">Gender (optional)</span><div class="seg" role="group">${[['F', 'Female'], ['M', 'Male'], ['O', 'Other']].map(([v, l]) => html`<button data-act="gender" data-v="${v}" aria-pressed="${f.gender === v}">${l}</button>`)}</div></div>
          <div class="field"><span class="label">Patient's language</span><div class="seg" role="group">${['te-IN', 'hi-IN', 'kn-IN', 'en-IN'].map((l) => html`<button data-act="lang" data-v="${l}" aria-pressed="${f.lang === l}" title="${LANG_LABEL[l]}">${LANG_NATIVE[l]}</button>`)}</div></div></div>
        <div class="field"><span class="label">Doctor</span><div class="chips">
          ${f.time ? '' : html`<button class="chip-btn" data-act="doc" data-v="any" aria-pressed="${f.doctorId === 'any'}">${ic('users', 's')} Any available</button>`}
          ${docs.map((d) => html`<button class="chip-btn" data-act="doc" data-v="${d.id}" aria-pressed="${String(f.doctorId) === String(d.id)}" ${!d.workingToday && !f.date ? html`title="Not working today: books the next working day"` : ''}><span style="width:8px;height:8px;border-radius:50%;background:${d.color}"></span>${d.name}${d.workingToday ? '' : html`<span class="faint xs">(not today)</span>`}</button>`)}</div>
          <span class="hint">${slotLabel ? html`Booking <b>${slotLabel}</b> · <a href="#" data-act="clearSlot">use the next free slot instead</a>` : 'Books the next free slot.'}</span></div>
        <div class="section-t">Today's story</div>
        <div id="flag-slot"></div>
        <div class="grid3"><div class="field" style="grid-column:span 2"><label for="r-complaint">Problem today</label><input id="r-complaint" class="input ${st.errors.complaint ? 'invalid' : ''}" value="${f.complaint}" placeholder="e.g. fever and body pain" autocomplete="off">${st.errors.complaint ? html`<span class="err">${st.errors.complaint}</span>` : ''}</div>
          <div class="field"><label for="r-duration">Since when</label><input id="r-duration" class="input" value="${f.duration}" placeholder="e.g. 3 days" autocomplete="off"></div></div>
        ${st.chosen ? '' : html`<div class="field"><label for="r-med">Current medicines</label><div class="tag-input" id="r-med-box">${f.medicines.map((m, i) => html`<span class="tag">${m}<button data-act="rmMed" data-i="${i}" aria-label="Remove ${m}">${ic('x', 's')}</button></span>`)}
          <input id="r-med" placeholder="${f.medicines.length ? 'Add another…' : 'Type a medicine and press Enter'}" autocomplete="off" list="drug-list"></div><datalist id="drug-list"></datalist></div>
          <div class="field"><span class="label">Allergies</span><div class="row wrap"><div class="seg" role="group">${[['unknown', 'Not asked'], ['none', 'None'], ['listed', 'Has allergies']].map(([v, l]) => html`<button data-act="allergy" data-v="${v}" aria-pressed="${f.allergiesMode === v}">${l}</button>`)}</div>
            ${f.allergiesMode === 'listed' ? html`<input id="r-allergies" class="input grow" style="min-width:200px" value="${f.allergies}" placeholder="e.g. Penicillin" autocomplete="off">` : ''}</div></div>`}
        ${st.chosen && (f.medicines.length || f.allergiesMode === 'listed') ? html`<p class="small muted">${ic('pill', 's')} On file: ${f.medicines.join(', ') || 'no medicines'}${f.allergiesMode === 'listed' ? html` · <b style="color:var(--critical)">Allergy: ${f.allergies}</b>` : ''}</p>` : ''}
        <details class="card" ${f.vitalsText ? 'open' : ''}><summary class="card-h" style="cursor:pointer">${ic('heart')}<h3 class="grow">Vitals (optional)</h3><span class="xs faint">or add them later from the queue</span></summary>
          <div class="card-b"><div class="field"><label for="r-vitals">Type them in one line</label><input id="r-vitals" class="input" value="${f.vitalsText}" placeholder="BP 130 by 80, sugar 140, weight 65" autocomplete="off"></div></div></details>
      ` : ''}
    </div>`);
    mount($('#rg-f', el), html`<button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-act="save" ${showForm ? '' : 'disabled'}>${ic('check')} Register & give token</button>`);
    drawFlag();
    if (st.voice) drawVoice();
  }
  function drawFlag() {
    const slot = $('#flag-slot', el);
    if (!slot) return;
    mount(slot, st.flag ? html`<div class="redflag" role="alert">${ic('alert', 'l')}<div>Danger sign: <b>${st.flag}</b>. Saving marks this patient URGENT, puts them first and alerts the doctor. Don't make them wait.</div></div>` : '');
  }
  function drawDone() {
    const { appointment: a, printablePin } = st.done;
    mount($('#rg', el), html`<div class="token-done stack" style="align-items:center;gap:10px">
      <span class="badge green">${ic('check', 's')} Registered</span>
      <div class="muted">Token</div><div class="big ${a.red_flag ? '' : ''}" style="color:${a.red_flag ? 'var(--critical)' : 'var(--ink)'}">${a.token_no}</div>
      <div style="font-size:17px"><b>${a.patient}</b> with ${a.doctor}</div>
      <div class="muted num">${a.date === app.today ? 'Today' : dateLabel(a.date)} · ${a.label}</div>
      ${a.red_flag ? html`<div class="redflag">${ic('alert')} Urgent: ${a.red_flag}. The doctor has been alerted.</div>` : ''}
      ${!a.phone ? html`<p class="small muted">Print a token slip for the patient.</p>` : printablePin ? html`<div class="pin-box">${ic('lock', 's')} App PIN for this family <b>${printablePin}</b></div><p class="small muted" style="max-width:420px">Print the slip: it has a QR code to install the patient app. The PIN is printed on it, never put in the link.</p>` : html`<p class="small muted">This family already has an app PIN.</p>`}
    </div>`);
    mount($('#rg-f', el), html`<button class="btn" data-act="another">${ic('userPlus')} Register another</button><a class="btn" href="/print/slip/${a.id}" target="_blank" rel="noopener">${ic('printer')} Print slip</a><button class="btn primary" data-act="openIt">Open appointment</button>`);
  }

  el.addEventListener('input', (e) => {
    const t = e.target;
    setTimeout(saveDraft, 0);
    if (t.id === 'r-phone') {
      t.value = t.value.replace(/\D/g, '').slice(0, 10);
      f.phone = t.value;
      st.errors.phone = null;
      if (f.phone.length === 10) lookup();
      else if (st.people) { st.people = null; st.chosen = false; st.newPerson = false; f.patientId = null; draw(); $('#r-phone', el).focus(); }
    }
    if (t.id === 'r-name') f.name = t.value;
    if (t.id === 'r-age') f.age = t.value.replace(/\D/g, '');
    if (t.id === 'r-complaint') { f.complaint = t.value; checkFlag(); }
    if (t.id === 'r-duration') { f.duration = t.value; checkFlag(); }
    if (t.id === 'r-allergies') f.allergies = t.value;
    if (t.id === 'r-vitals') f.vitalsText = t.value;
    if (t.id === 'r-med') suggestDrugs(t.value);
  });
  el.addEventListener('keydown', (e) => {
    if (e.target.id === 'r-med' && (e.key === 'Enter' || e.key === ',')) {
      e.preventDefault();
      const v = e.target.value.trim();
      if (v) { f.medicines.push(v); draw(); $('#r-med', el).focus(); }
    }
  });
  const suggestDrugs = debounce(async (q) => {
    if (q.length < 2) return;
    try { const { drugs } = await api(`/api/drugs?q=${encodeURIComponent(q)}`); mount($('#drug-list', el), drugs.map((d) => html`<option value="${d}">`)); } catch { /* ignore */ }
  }, 200);

  delegate(el, {
    skipPhone: () => {
      Object.assign(f, { phone: '', noPhone: true, patientId: null });
      Object.assign(st, { people: null, chosen: false, newPerson: true });
      delete st.errors.phone;
      draw();
      $('#r-name', el)?.focus();
    },
    addPhone: () => { f.noPhone = false; st.newPerson = false; draw(); $('#r-phone', el)?.focus(); },
    choose: (b) => choose(st.people.find((p) => p.id === Number(b.dataset.id))),
    newPerson: () => { Object.assign(f, { patientId: null, name: '', age: '', gender: '', medicines: [], allergiesMode: 'unknown', allergies: '' }); st.chosen = false; st.newPerson = true; draw(); $('#r-name', el)?.focus(); },
    gender: (b) => { f.gender = f.gender === b.dataset.v ? '' : b.dataset.v; draw(); },
    lang: (b) => { f.lang = b.dataset.v; draw(); },
    doc: (b) => { f.doctorId = b.dataset.v === 'any' ? 'any' : Number(b.dataset.v); if (f.time && String(f.doctorId) !== String(prefill.doctorId)) { f.date = null; f.time = null; } draw(); },
    clearSlot: () => { f.date = null; f.time = null; draw(); },
    allergy: (b) => { f.allergiesMode = b.dataset.v; draw(); if (b.dataset.v === 'listed') $('#r-allergies', el)?.focus(); },
    rmMed: (b) => { f.medicines.splice(Number(b.dataset.i), 1); draw(); },
    save: (b) => busy(b, save),
    another: () => { stopSpeaking(); close(); openRegister({}); },
    openIt: () => { const id = st.done.appointment.id; close(); openAppointment(id); },
    voiceStart: () => startVoice(),
    voiceStop: () => { st.voice?.stop(); st.voice = null; draw(); },
    voiceMic: () => st.voice?.mic(),
    voiceSend: () => { const v = $('#vx-text', el)?.value.trim(); if (v) st.voice?.send({ text: v }); },
    voiceYes: () => st.voice?.send({ value: 'yes' }),
    voiceNo: () => st.voice?.send({ value: 'no' }),
  });

  async function save() {
    st.errors = {};
    if (!f.noPhone && !/^[6-9]\d{9}$/.test(f.phone)) st.errors.phone = 'Enter a valid 10-digit mobile number.';
    if (!f.name.trim()) st.errors.name = 'Enter the patient’s name.';
    if (!f.complaint.trim()) st.errors.complaint = 'Write the problem in a few words.';
    if (Object.keys(st.errors).length) { draw(); $('.invalid, .err', el)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const pending = $('#r-med', el)?.value.trim();
    if (pending) f.medicines.push(pending);
    try {
      st.done = await api('/api/appointments', { method: 'POST', body: {
        patientId: f.patientId, phone: f.noPhone ? null : f.phone, name: f.name.trim(), age: f.age ? Number(f.age) : null, gender: f.gender || null, lang: f.lang,
        doctorId: f.doctorId, date: f.time ? f.date : undefined, time: f.time || undefined,
        complaint: f.complaint.trim(), duration: f.duration.trim() || null,
        medicines: st.chosen ? undefined : f.medicines,
        allergies: st.chosen ? undefined : f.allergiesMode === 'listed' ? f.allergies : f.allergiesMode === 'none' ? 'none' : null,
        allergies_status: st.chosen ? undefined : f.allergiesMode,
        vitalsText: f.vitalsText || undefined, transcript: st.transcript || [], allowDuplicate: f.allowDuplicate || undefined,
      } });
      st.voice?.stop();
      writeDraft(null);
      draw();
    } catch (err) {
      if (err.code === 'duplicate') {
        const ex = err.body?.existing;
        const { el: m, close } = overlay('modal', html`<div class="modal-b"><h2>Already registered today</h2><p class="muted">${err.message}</p></div>
          <div class="modal-f"><button class="btn" data-x="again">Book another visit anyway</button><button class="btn primary" data-x="open" autofocus>Open token ${ex?.token_no ?? ''}</button></div>`, { label: 'Already registered' });
        m.querySelector('[data-x=open]').onclick = () => { close(); writeDraft(null); stopSpeaking(); el.closest('.drawer') && document.querySelector('.scrim')?.click(); openAppointment(ex.id); };
        m.querySelector('[data-x=again]').onclick = () => { close(); f.allowDuplicate = true; save(); };
        return;
      }
      if (err.code === 'slot_taken' || err.code === 'slot_blocked' || err.code === 'slot_past') {
        toast(`${err.message} Booking the next free slot instead is one tap away.`, 'error');
        f.date = null; f.time = null; draw();
      } else toastError(err);
    }
  }

  // ---------- Desk voice backup: same engine as the kiosk, fills this form ----------
  function startVoice() {
    const rec = createRecorder();
    const v = { session: null, prompt: null, heard: '', state: 'starting', fields: {}, err: null };
    st.voice = {
      stop() { rec.release(); stopSpeaking(); if (v.session) api(`/api/intake/${v.session}`, { method: 'DELETE' }).catch(() => {}); },
      mic: () => listenTurn(),
      send: (body) => turn(body),
      v,
    };
    draw();
    const apply = (out) => {
      v.prompt = out.reply;
      v.step = out.step;
      v.fields = out.fields || {};
      const ff = out.fields || {};
      if (ff.phone && ff.phone !== f.phone) { f.phone = ff.phone; lookup(); }
      if (ff.name) f.name = ff.name;
      if (ff.age) f.age = String(ff.age);
      if (ff.complaint) f.complaint = ff.complaint;
      if (ff.duration) f.duration = ff.duration;
      if (ff.medicines?.length) f.medicines = ff.medicines.map((m) => (m.unsure ? `${m.name} (unclear)` : m.name));
      if (ff.allergies_status && ff.allergies_status !== 'unknown') { f.allergiesMode = ff.allergies_status; f.allergies = ff.allergies || ''; }
      if (out.lang) f.lang = out.lang;
      if (ff.doctorId) f.doctorId = ff.doctorId;
      if (ff.patientId) { f.patientId = ff.patientId; st.chosen = true; st.newPerson = false; }
      if (out.form?.transcript) st.transcript = out.form.transcript;
      if (out.redFlag) st.flag = out.redFlag;
      if (out.done) {
        v.state = out.outcome === 'filled' ? 'filled' : out.outcome;
        if (!st.chosen && f.phone && !f.patientId) st.newPerson = true;
      }
    };
    const speak = async (reply) => {
      if (!reply?.text) return;
      v.state = 'speaking';
      drawVoice();
      if (reply.audio) await playB64(reply.audio);
      else await speakBrowser(reply.text, reply.lang);
    };
    async function begin() {
      try {
        const out = await api('/api/intake', { method: 'POST', body: { phone: f.phone || undefined } });
        v.session = out.id;
        apply(out);
        draw();
        await speak(out.reply);
        v.state = 'idle';
        drawVoice();
      } catch (err) { v.err = err.message; v.state = 'error'; drawVoice(); }
    }
    async function turn(body) {
      v.state = 'thinking';
      drawVoice();
      thinkingTone(true);
      try {
        const out = await api(`/api/intake/${v.session}/turn`, body instanceof Blob ? { method: 'POST', raw: body, headers: { 'Content-Type': 'audio/wav' } } : { method: 'POST', body });
        v.heard = out.heard || (body instanceof Blob ? '' : body.text ?? '');
        apply(out);
        draw();
        await speak(out.reply);
        if (!out.done) v.state = 'idle';
        drawVoice();
      } catch (err) { v.err = err.message; v.state = 'error'; drawVoice(); }
    }
    async function listenTurn() {
      if (v.state === 'listening') { rec.stop(); return; }
      stopSpeaking();
      v.state = 'listening';
      drawVoice();
      try {
        const r = await rec.listen({ onLevel: (lv) => { const bar = $('#vx-level i', el); if (bar) bar.style.width = `${Math.min(100, lv * 900)}%`; } });
        if (r.cancelled) return;
        if (r.silent) await turn({ silent: true });
        else await turn(r.wav);
      } catch (err) { v.err = err.message; v.state = 'error'; drawVoice(); }
    }
    begin();
  }
  function drawVoice() {
    const slot = $('#voice-slot', el);
    if (!slot || !st.voice) return;
    const v = st.voice.v;
    const yesNo = ['consent', 'phone_confirm', 'readback'].includes(v.step);
    mount(slot, html`<div class="voice-panel" aria-live="polite">
      <div class="row"><span class="badge teal">${ic('mic', 's')} Voice intake</span><span class="small muted grow">The patient answers aloud. Fields fill below; you review before saving.</span><button class="btn ghost sm" data-act="voiceStop">Stop voice</button></div>
      ${v.state === 'filled' ? html`<div class="banner success">${ic('checkCircle')}<div><b>Done.</b> Check the details below, then register.</div></div>`
        : v.state === 'urgent' ? html`<div class="redflag">${ic('alert')} Danger sign heard. Register now: the patient will be marked urgent.</div>`
        : v.state === 'declined' ? html`<div class="banner caution">${ic('ban')}<div>The patient said no to recording. Nothing was stored. Type the details instead if they agree.</div></div>`
        : html`<div class="row" style="gap:12px">
          <button class="mic-btn ${v.state === 'listening' ? 'listening' : v.state === 'thinking' ? 'busy' : ''}" data-act="voiceMic" aria-label="${v.state === 'listening' ? 'Stop listening' : 'Listen'}" ${['thinking', 'starting'].includes(v.state) ? 'disabled' : ''}>${ic(v.state === 'listening' ? 'stop' : 'mic', 'l')}</button>
          <div class="grow"><div class="say" lang="${v.prompt?.lang || 'en'}">${v.prompt?.text || 'Starting…'}</div>
            ${v.prompt?.en && v.prompt.lang !== 'en-IN' ? html`<div class="xs faint">${v.prompt.en}</div>` : ''}
            <div class="xs muted" style="margin-top:4px">${{ listening: 'Listening… it stops by itself when they pause', thinking: 'Understanding…', speaking: 'Speaking…', idle: 'Tap the mic when the patient is ready', starting: 'Starting…', error: v.err }[v.state] || ''}</div></div></div>
          ${v.state === 'listening' ? html`<div class="level" id="vx-level"><i></i></div>` : ''}
          ${v.heard ? html`<div class="heard"><span class="faint xs">Heard:</span> ${v.heard}</div>` : ''}
          <div class="row">${yesNo ? html`<button class="btn sm" data-act="voiceYes">${ic('check', 's')} Yes</button><button class="btn sm" data-act="voiceNo">${ic('x', 's')} No</button>` : ''}
            <input id="vx-text" class="input grow" placeholder="…or type the answer" autocomplete="off" style="min-height:34px"><button class="btn sm" data-act="voiceSend">Send</button></div>`}
    </div>`);
    $('#vx-text', el)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') st.voice?.send({ text: e.target.value.trim() }); });
  }

  if (prefill.phone) { f.phone = prefill.phone; lookup(); }
  draw();
  setTimeout(() => $('#r-phone', el)?.focus(), 50);
  return close;
}
export { esc };
