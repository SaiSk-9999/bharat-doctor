// "Speak to Bharat Doctor": one voice/typing entry point for every staff role.
// Shows what was heard and understood, asks only for what's missing, previews changes,
// and executes only after an explicit confirmation. Read-only questions answer directly.
import { openBharatDoctor } from './assistant-drawer.js';
import { brandMark, voiceWave } from './voice-visual.js';
import { api, html, mount, ic, $, delegate, toastError, esc, debounce, playB64, speakBrowser, stopSpeaking, VOICE_AUDIO_TIMEOUT_MS } from './core.js';
import { createRecorder } from './voice.js';
import { app, openRegister, openAppointment, refreshVoiceStatus, refreshVoiceBadges } from './staff.js';

const S = { open: false, state: 'ready', res: null, text: '', examples: [], err: null, mode: 'voice', epoch: 0 };
const rec = createRecorder({ endSilenceMs: 1400, noSpeechMs: 7000, maxMs: 20000 });
let panel;
let bar;
const deferredAudio = '?voice=1&audio=deferred';

export function mountCommandBar(host) {
  bar = host;
  // Without a speech key the bar must not promise voice: same panel, typing wording and icon.
  const voice = !!app.voice.stt;
  const label = voice ? 'Speak to Bharat Doctor' : 'Ask Bharat Doctor';
  mount(host, html`<button class="cmd-trigger" data-act="cmdOpen" aria-haspopup="dialog" aria-expanded="false" title="${label} (press /)">
    <span class="cmd-mic">${ic(voice ? 'mic' : 'keyboard', 's')}</span><span class="cmd-ph">Bharat Doctor</span><kbd>/</kbd></button>`);
  delegate(host, { cmdOpen: () => openCommand(!!app.voice.stt) });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement?.tagName || '') && !document.querySelector('.drawer, .modal')) { e.preventDefault(); openCommand(); }
    if (e.key === 'Escape' && S.open) close();
  });
  api('/api/voice/examples').then((r) => { S.examples = r.examples; if (S.open && !S.res && S.state === 'ready') draw(); }).catch(() => {});
}

async function open(startListening = false) {
  if (S.open) return;
  S.open = true;
  S.epoch++;
  S.locale = 'en-IN';
  const epoch = S.epoch;
  S.micBroken = false;
  S.mode = app.voice.stt && !S.micBroken ? 'voice' : 'type';
  S.trigger = document.activeElement;
  bar?.querySelector('.cmd-trigger')?.setAttribute('aria-expanded', 'true');
  document.querySelectorAll('[data-act=assistant]').forEach(b => b.setAttribute('aria-expanded','true'));
  panel = document.createElement('div');
  panel.className = 'cmd-wrap';
  panel.innerHTML = '<div class="cmd-scrim" data-act="close"></div><section class="cmd-panel" role="dialog" aria-modal="true" aria-label="Speak to Bharat Doctor"></section>';
  document.body.append(panel);
  delegate(panel, actions);
  panel.addEventListener('submit', (e) => { if (e.target.matches('[data-clarify]')) return; e.preventDefault(); const v = panel.querySelector('#cmd-in')?.value.trim(); if (v) awaitingAnswer(S.res) ? answerAloud(S.res, { text: v }) : send({ text: v }); });
  S.state = 'processing';
  draw();
  await refreshVoiceStatus();
  if (!S.open || epoch !== S.epoch) return;
  S.state = 'ready';
  S.mode = app.voice.stt ? 'voice' : 'type';
  draw();
  if (S.mode === 'type') panel.querySelector('#cmd-in')?.focus();
  else panel.querySelector('.assistant-orb')?.focus();
  if (startListening && S.mode === 'voice') listen();
}
function close() {
  rec.release();
  stopSpeaking();
  S.epoch++;
  if (awaitingAnswer(S.res)) api(`/api/voice/command/${S.res.id}/cancel`, { method: 'POST' }).catch(() => {});
  S.open = false;
  Object.assign(S, { state: 'ready', res: null, audioReply: null, text: '', err: null, hint: null, lastVoice: false, wantsAudio: false, voiceOutput: null });
  panel?.remove();
  bar?.querySelector('.cmd-trigger')?.setAttribute('aria-expanded', 'false');
  document.querySelectorAll('[data-act=assistant]').forEach(b => b.setAttribute('aria-expanded','false'));
  S.trigger?.focus();
}

const STATE_LABEL = {
  ready: 'Tap to speak',
  speaking: 'Preparing audio…',
  listening: 'Listening… it stops when you pause.',
  processing: 'Understanding…',
  executing: 'Doing it…',
  awaiting: 'Listening for your answer: say “yes”, “no”, or pick one…',
};

function draw() {
  if (!S.open || !panel) return;
  const r = S.res;
  const paused = app.voice.status === 'credits_exhausted';
  const role = { owner: 'CLINIC OWNER', doctor: 'DOCTOR', desk: 'FRONT DESK' }[app.me.role];
  const header = html`<header class="assistant-dialog-head"><div class="assistant-brand-head">${brandMark()}<div><div class="assistant-eyebrow">${role} · ${app.clinic.name}</div><h2>Bharat Doctor</h2></div></div><button type="button" class="btn ghost icon" data-act="close" aria-label="Close">${ic('x')}</button></header>`;
  if (paused && !app.demo && !awaitingAnswer(r)) {
    mount(panel.querySelector('.cmd-panel'), html`${header}
      <div class="assistant-stage assistant-paused"><div class="assistant-orb is-fallback">${ic('pause','xl')}</div>
      <div class="assistant-status">Your voice assistant is paused</div>
      <p class="assistant-hint">${app.me.role === 'owner' ? 'Your clinic has used its voice allowance. Add more credits to speak again. All your clinic tools and records are still available.' : 'Your clinic’s voice assistant is temporarily unavailable. You can continue working using all the clinic tools.'}</p>
      ${app.me.role === 'owner' ? html`<div class="credit-meter"><b>0</b><span>voice credits remaining</span></div><button class="btn primary" data-act="topup" ${app.voice.requestedAt ? 'disabled' : ''}>${app.voice.requestedAt ? 'Top-up requested' : 'Request top-up'}</button>` : ''}
      <button class="btn" data-act="close">Continue manually</button><button class="btn ghost" data-act="recheck">${ic('refresh','s')} Check availability</button></div>${r ? result(r) : ''}`);
    return;
  }
  const voiceOk = app.voice.stt && !S.micBroken;
  const state = S.state;
  const type = (!paused || app.demo) && (S.mode === 'type' || !voiceOk);
  const status = S.err || (S.hint && state === 'ready' ? S.hint : paused && state === 'ready' ? (app.demo ? 'Voice paused · type your command instead.' : 'Voice paused · use the confirmation buttons below.') : type && state === 'ready' ? 'Type your request below.' : state === 'speaking' && S.audioStarted ? 'Speaking…' : STATE_LABEL[state] || 'Tap to speak');
  mount(panel.querySelector('.cmd-panel'), html`
    ${header}
    <div class="assistant-layout"><div class="assistant-stage ${r ? 'compact' : ''}" data-state="${state}">
      ${voiceOk ? html`<button type="button" class="assistant-orb ${['listening','awaiting'].includes(state) ? 'is-listening' : state === 'processing' || state === 'executing' ? 'is-working' : state === 'speaking' && S.audioStarted ? 'is-speaking' : ''}" data-act="mic" aria-label="${['listening','awaiting'].includes(state) ? 'Stop listening' : 'Speak'}" ${['processing','executing'].includes(state) ? 'disabled' : ''}>${ic(['listening','awaiting'].includes(state) ? 'stop' : state === 'speaking' ? 'volume' : 'mic', 'xl')}</button>` : html`<div class="assistant-orb is-fallback" aria-hidden="true">${ic('keyboard', 'xl')}</div>`}
      ${voiceWave()}<div class="assistant-status" role="status" aria-live="polite">${status}</div>
      ${S.voiceOutput ? html`<p class="assistant-hint" role="status">${S.voiceOutput}</p>` : ''}
      ${S.audioReply?.result === r && !['processing','executing','speaking'].includes(state) ? html`
        ${S.audioReply.audio ? html`<button type="button" class="assistant-text-toggle" data-act="replayVoice">Replay Sarvam voice</button>` : ''}
        ${S.audioReply.failed ? html`<button type="button" class="assistant-text-toggle" data-act="deviceVoice">Use device voice</button>` : ''}` : ''}
      ${!voiceOk ? html`<p class="assistant-hint">${paused ? (app.demo ? 'Demo voice allowance exhausted. Typed commands still work.' : 'Complete this existing request with the buttons, then continue using the manual tools.') : app.voice.stt ? 'Microphone unavailable. Typing is always available.' : 'Speech is unavailable. You can continue by typing.'}</p>` : html`<button class="assistant-text-toggle" type="button" data-act="toggleType">${ic('keyboard','s')} ${type ? 'Hide keyboard' : 'Type instead'}</button>`}
    </div>
    <div class="assistant-work">${type ? html`<form class="cmd-row assistant-type-row" autocomplete="off"><label class="sr-only" for="cmd-in">Ask or tell Bharat Doctor</label><input id="cmd-in" class="cmd-input" placeholder="${placeholder()}" value="${S.text}" ${['listening','awaiting'].includes(state) ? 'disabled' : ''}><button class="btn primary" type="submit" ${['processing', 'executing'].includes(state) ? 'disabled' : ''}>Send</button></form>` : ''}
    ${r?.speechLang && r.speechLang !== 'en-IN' && r.speechText ? html`<div class="cmd-body"><div class="cmd-card" lang="${r.speechLang}"><div class="cmd-kicker">Bharat Doctor</div><p role="status">${r.speechText}</p></div></div>` : ''}
    ${r ? result(r) : suggestions()}</div></div>
    ${app.me.role === 'owner' && app.voice.metered && !paused ? html`<div class="assistant-credit-footer"><span>${app.voice.remaining} voice credits remaining</span><button class="btn sm" data-act="topup" ${app.voice.requestedAt ? 'disabled' : ''}>${app.voice.requestedAt ? 'Top-up requested' : 'Request top-up'}</button></div>` : ''}`);
}

const placeholder = () => awaitingAnswer(S.res) ? 'Type your answer or confirmation' : ({ desk: 'e.g. “Token 14 has arrived” or “Dr. Rao is 30 minutes late”', doctor: 'e.g. “What changed since her last visit?”', owner: 'e.g. “How many patients did we see today?”' }[app.me.role]);

function suggestions() {
  const preferred = { desk: ['count.waiting','register.open','appointment.checkin','doctor.status'], doctor: ['patient.open','memory.changes','rx.dictate','memory.lastRx'], owner: ['count.seen','billing.collections','billing.unpaid','count.waiting'] }[app.me.role] || [];
  const list = [...S.examples].sort((a,b) => (preferred.includes(a.id) ? preferred.indexOf(a.id) : 99) - (preferred.includes(b.id) ? preferred.indexOf(b.id) : 99)).slice(0, 4);
  return html`<div class="cmd-body"><div class="cmd-h">${app.voice.stt && !S.micBroken ? 'Try saying' : 'Try asking'}</div><div class="cmd-sugs">${list.map((e) => html`<button class="chip-btn" data-act="try" data-t="${e.example}">${e.example}</button>`)}</div>
    <p class="xs faint" style="margin-top:12px">Changes are always shown first and need your confirmation. Your role decides what you can ask for.</p></div>`;
}

function understood(r) {
  return html`<div class="cmd-heard"><span class="faint">${S.lastVoice ? 'You said' : 'You typed'}:</span> “${r.heard}”${r.intentLabel ? html` <span class="badge teal">${r.intentLabel}</span>` : ''}${r.via === 'llm' ? html` <span class="badge outline" title="Understood by AI; every value is checked against clinic records">AI</span>` : ''}${r.aiUnavailable ? html` <span class="badge amber">AI unavailable: rules used</span>` : ''}</div>`;
}

function rows(items) {
  return items?.length ? html`<div class="cmd-rows">${items.map((i) => html`<${i.appointmentId ? 'button' : 'div'} class="cmd-item ${i.warn ? 'warn' : ''}" ${i.appointmentId ? html`data-act="openAppt" data-id="${i.appointmentId}"` : ''}>
    <span class="grow"><b>${i.label}</b>${i.sub ? html`<span class="sub">${i.sub}</span>` : ''}</span>${i.value ? html`<span class="val">${i.warn ? ic('alert', 's') : ''}${i.value}</span>` : ''}</${i.appointmentId ? 'button' : 'div'}>`)}</div>` : '';
}

function result(r) {
  const nav = r.navigate ? navLabel(r.navigate) : null;
  switch (r.status) {
    case 'answer':
      return html`<div class="cmd-body">${understood(r)}<div class="cmd-card"><h3>${r.title}</h3>${rows(r.items)}
        ${nav ? html`<div class="cmd-actions"><button class="btn" data-act="go">${nav} ${ic('arrowR', 's')}</button></div>` : ''}</div></div>`;
    case 'preview':
      return html`<div class="cmd-body">${understood(r)}${r.uncertain ? html`<div class="banner caution">${ic('wifiOff')}<div><b>Connection lost: we couldn’t confirm whether this happened.</b> Tap Confirm again when you’re back online; it is safe and won’t repeat.</div></div>` : ''}<div class="cmd-card preview"><div class="cmd-kicker">${ic('eye', 's')} Check before it happens</div><h3>${r.title}</h3>${rows(r.items)}
        ${r.effects?.length ? html`<ul class="cmd-effects">${r.effects.map((e) => html`<li>${e}</li>`)}</ul>` : ''}
        <div class="cmd-actions"><button class="btn primary" data-act="confirm" autofocus>${ic('check', 's')} ${r.confirmLabel || 'Confirm'}</button><button class="btn" data-act="cancel">Cancel</button>
          <button class="btn ghost" data-act="edit">${ic('edit', 's')} Change what I said</button></div></div></div>`;
    case 'clarify':
      return html`<div class="cmd-body">${understood(r)}<div class="cmd-card"><div class="cmd-kicker">${ic('help', 's')} One more detail</div><h3>${r.question}</h3>
        ${r.options?.length ? html`<div class="cmd-opts">${r.options.map((o, k) => html`<button class="cmd-opt" data-act="pick" data-k="${k}"><b>${o.label}</b>${o.sub ? html`<span>${o.sub}</span>` : ''}</button>`)}</div>` : ''}
        ${r.needsText ? html`<form class="cmd-row" data-clarify="1" style="margin-top:10px"><input id="cmd-clar" class="cmd-input" placeholder="Type the answer" autocomplete="off"><button class="btn primary">Continue</button></form>` : ''}
        <div class="cmd-actions"><button class="btn ghost" data-act="cancel">Cancel</button></div></div></div>`;
    case 'done':
      return html`<div class="cmd-body">${understood(r)}<div class="cmd-card done"><h3>${ic('checkCircle')} ${r.message}</h3>
        ${r.moved?.length ? rows(r.moved.map((m) => ({ label: m.patient, value: `${m.from.time} → ${m.to.time}`, sub: m.nextDay ? `${m.to.date} · needs confirmation` : m.call ? 'Call needed' : 'Notified' }))) : ''}
        <div class="cmd-actions">${nav ? html`<button class="btn" data-act="go">${nav} ${ic('arrowR', 's')}</button>` : ''}<button class="btn ghost" data-act="again">Say something else</button></div></div></div>`;
    case 'navigate':
      return html`<div class="cmd-body">${understood(r)}<div class="cmd-card"><h3>${r.message}</h3><div class="cmd-actions"><button class="btn primary" data-act="go">${nav || 'Open'} ${ic('arrowR', 's')}</button></div></div></div>`;
    case 'urgent':
      return html`<div class="cmd-body">${understood(r)}<div class="redflag">${ic('alert', 'l')}<div>${r.message}</div></div>
        ${r.options?.length && !r.marked ? html`<div class="cmd-card"><div class="cmd-kicker">${ic('help', 's')} Which patient?</div><div class="cmd-opts">${r.options.map((o, k) => html`<button class="cmd-opt" data-act="pick" data-k="${k}"><b>${o.label}</b>${o.sub ? html`<span>${o.sub}</span>` : ''}</button>`)}</div></div>` : ''}
        ${r.marked && r.appointmentId ? html`<div class="cmd-actions"><button class="btn" data-act="go">Open appointment ${ic('arrowR', 's')}</button><button class="btn ghost" data-act="undoUrgent" data-id="${r.appointmentId}">Undo: not urgent</button></div>` : ''}</div>`;
    case 'refused':
      return html`<div class="cmd-body"><div class="banner caution">${ic('shield')}<div>${r.message}</div></div></div>`;
    case 'rejected':
      return html`<div class="cmd-body">${understood(r)}<div class="banner caution">${ic('lock')}<div>${r.message}</div></div></div>`;
    case 'failed': case 'expired':
      return html`<div class="cmd-body">${understood(r)}<div class="banner critical">${ic('alert')}<div>${r.message || 'That didn’t work. Nothing was changed.'}</div></div></div>`;
    case 'cancelled':
      return html`<div class="cmd-body"><div class="banner info">${ic('ban')}<div>${r.message}</div></div>${suggestions()}</div>`;
    default:
      return html`<div class="cmd-body">${r.heard ? understood(r) : ''}<div class="banner info">${ic('help')}<div>${r.message || 'I didn’t understand that.'}</div></div>${S.examples.length ? suggestions() : ''}</div>`;
  }
}

function navLabel(n) {
  if (n.open) return 'Open appointment';
  if (n.view === 'register') return 'Open registration';
  if (n.view === 'consult') return n.appointmentId ? 'Open patient' : 'Open my queue';
  return { opd: 'Open front desk', billing: 'Open Billing', queue: 'Open queue', today: 'Open Today', calendar: 'Open calendar', calls: 'Open call list', export: 'Open export', vitals: 'Open Vitals Mode' }[n.view] || 'Open';
}
function go(n) {
  close();
  if (!n) return;
  if (n.open) return openAppointment(n.open);
  if (n.view === 'register') return openRegister({ phone: n.phone, doctorId: n.doctorId || undefined });
  if (n.printRx) window.open(`/print/rx/${n.printRx}`, '_blank', 'noopener');
  if (n.view === 'consult') { location.hash = n.appointmentId ? `#/consult/${n.appointmentId}` : '#/consult'; return; }
  if (n.view) location.hash = `#/${n.view}`;
}

async function send(body, { speak = false } = {}) {
  if (!S.open || (app.voice.status === 'credits_exhausted' && (!app.demo || body instanceof Blob)) || ['processing', 'executing'].includes(S.state)) return;
  rec.cancel(); stopSpeaking();
  const epoch = S.epoch;
  if (awaitingAnswer(S.res)) { const old = S.res; S.res = null; api(`/api/voice/command/${old.id}/cancel`, { method: 'POST' }).catch(() => {}); }
  S.state = 'processing';
  S.err = null;
  S.hint = null;
  S.audioReply = null;
  S.lastVoice = body instanceof Blob;
  S.wantsAudio = S.lastVoice || (speak && S.mode === 'voice' && app.voice.tts);
  S.voiceOutput = null;
  // A recorded Blob also has a .text() method: only copy typed text, never the function.
  if (!(body instanceof Blob) && typeof body.text === 'string') S.text = body.text;
  draw();
  const ctx = { view: app.view, appointmentId: app.ctx?.appointmentId || null, date: app.ctx?.date || null };
  const lang = 'lang=' + encodeURIComponent(S.locale);
  try {
    const res = body instanceof Blob
      ? await api('/api/voice/command' + deferredAudio + '&' + lang, { method: 'POST', raw: body, headers: { 'Content-Type': 'audio/wav', 'X-Ctx': encodeURIComponent(JSON.stringify(ctx)) } })
      : await api('/api/voice/command' + (S.wantsAudio ? deferredAudio + '&' : '?') + lang, { method: 'POST', body: { text: body.text, ctx } });
    if (!S.open || epoch !== S.epoch) { if (res.id && ['preview','clarify'].includes(res.status)) api(`/api/voice/command/${res.id}/cancel`, { method: 'POST' }).catch(() => {}); return; }
    S.res = res;
    S.locale = res.speechLang || S.locale;
    if (res.providerDown) { S.micBroken = true; S.mode = 'type'; }
    if (res.heard) S.text = res.heard;
    if (awaitingAnswer(res)) S.text = '';
    S.state = 'ready';
    void refreshVoiceStatus().then(() => { if (S.open) draw(); });
    afterResult(res);
  } catch (err) {
    if (!S.open || epoch !== S.epoch) return;
    S.state = 'ready';
    if (err.code === 'voice_credits_exhausted') { await refreshVoiceStatus(); S.mode = 'type'; S.micBroken = true; }
    else if (err.code === 'key_not_set') { app.voice.stt = false; S.micBroken = true; S.err = 'Voice is unavailable right now. Type your request instead.'; }
    else S.err = err.code === 'offline' ? 'No connection: nothing was sent. Use the screen, or try again.' : err.message;
  }
  draw();
}
const awaitingAnswer = (r) => r?.id && !r.result && (r.status === 'preview' || r.status === 'clarify' || (r.status === 'urgent' && r.options?.length));

// A request that was spoken gets a spoken answer: after a preview or a question, listen once
// for "yes" / "no" / "the second one". The buttons stay. Silence just stops listening.
async function followUp(tries = 0) {
  if (!app.voice.stt || !S.lastVoice || !awaitingAnswer(S.res) || S.micBroken || !S.open || S.mode === 'type' || S.state !== 'ready') return;
  const keep = S.res;
  S.state = 'awaiting';
  S.hint = null;
  draw();
  let r;
  try { r = await rec.listen({ maxMs: 9000 }); } catch (err) { S.micBroken = true; S.state = 'ready'; draw(); return; }
  if (r.cancelled || S.res !== keep) return;
  if (r.silent) { S.state = 'ready'; S.hint = 'I didn’t hear your reply. Say yes or no, or answer the question.'; draw(); if (tries < 2) return followUp(tries + 1); return; }
  await answerAloud(keep, r.wav, tries);
}
async function answerAloud(keep, input, tries = 0) {
  S.state = 'processing';
  draw();
  try {
    const res = await api(`/api/voice/command/${keep.id}/reply` + (S.wantsAudio ? deferredAudio : ''), input instanceof Blob ? { method: 'POST', raw: input, headers: { 'Content-Type': 'audio/wav' } } : { method: 'POST', body: input });
    if (S.res !== keep) return;
    if (res.providerDown) { S.state = 'ready'; S.hint = 'Voice unavailable. Type your reply or use the confirmation buttons.'; S.micBroken = true; S.mode = 'type'; draw(); return; }
    if (res.keep) { S.state = 'ready'; S.hint = res.message; draw(); if (input instanceof Blob && tries < 2) { const reply = { ...keep, speechText: res.speechText || res.message, audio: res.audio, speechTicket: res.speechTicket, speechLang: res.speechLang }; S.res = reply; afterResult(reply, tries + 1); } return; }
    S.text = '';
    S.locale = res.speechLang || S.locale;
    S.res = { ...res, heard: res.heard ? `${keep.heard} → “${res.heard}”` : keep.heard };
    S.state = 'ready';
    draw();
    afterResult(S.res);
  } catch (err) {
    if (err.code === 'voice_credits_exhausted') { await refreshVoiceStatus(); S.micBroken = true; }
    // Lost connection mid-answer: keep the preview; a confirm is idempotent, so trying again is safe.
    if (!S.open || S.res !== keep) return;
    S.res = err.code === 'offline' ? { ...keep, uncertain: true } : keep;
    S.state = 'ready';
    S.hint = err.code === 'offline' ? null : err.message;
    draw();
  }
}

function afterResult(res, tries = 0) {
  if (res.status === 'urgent') import('./core.js').then((m) => m.alertSound());
  if ((S.lastVoice || S.wantsAudio) && S.open && res.status !== 'urgent') {
    const epoch = S.epoch;
    const details = (res.items || []).slice(0, 6).map(i => [i.label, i.value, i.sub].filter(Boolean).join(', ')).join('. ');
    const line = res.speechText || (res.status === 'preview' ? `${res.title || 'Please review the change.'}. ${details}. ${(res.effects || []).join('. ')}. Say yes to confirm or no to cancel.` : res.question || res.message || [res.title, details].filter(Boolean).join('. '));
    if (line) {
      const playback = { result: res, line, audio: null, failed: false };
      S.audioReply = playback;
      S.state = 'speaking'; S.audioStarted = false; S.voiceOutput = null; draw();
      const onPlaying = (provider) => () => {
        if (!S.open || S.epoch !== epoch || S.res !== res || S.state !== 'speaking') return;
        S.audioStarted = true; S.voiceOutput = provider; draw();
      };
      let timer;
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), 35000); });
      const speak = async () => {
        // Prefer Sarvam's generated audio. Only fall back on missing audio or playback failure.
        let audio = res.audio;
        if (res.speechTicket) {
          const started = performance.now();
          const result = await api('/api/voice/speech/' + encodeURIComponent(res.speechTicket), {
            method: 'POST', signal: AbortSignal.timeout(VOICE_AUDIO_TIMEOUT_MS),
          }).catch(() => null);
          performance.measure('bd.voice.speech-request', { start: started });
          audio = result?.audio;
        }
        if (!S.open || S.epoch !== epoch || S.res !== res || S.state !== 'speaking') return false;
        playback.audio = audio;
        return audio ? playB64(audio, onPlaying('Sarvam voice')) : false;
      };
      Promise.race([speak().catch(() => false), timeout]).then(spoken => {
        clearTimeout(timer);
        if (!S.open || S.epoch !== epoch || S.res !== res || S.state !== 'speaking') return;
        stopSpeaking(); S.state = 'ready'; S.audioStarted = false;
        if (!spoken) {
          playback.failed = true;
          S.voiceOutput = null;
          S.hint = 'Sarvam audio did not play. You can read the result or choose device voice.';
        }
        draw();
        if (!spoken) return;
        if (awaitingAnswer(res)) followUp(tries);
        else if (res.status === 'navigate' && res.navigate) go(res.navigate);
        else if (res.status === 'done' && res.navigate?.view === 'consult') go(res.navigate);
        else if (S.lastVoice && app.voice.stt && S.mode === 'voice' && ['answer','done','cancelled','unknown','unclear'].includes(res.status)) listen();
      });
    } else if (awaitingAnswer(res)) setTimeout(() => followUp(), 200);
  } else if (S.lastVoice && awaitingAnswer(res)) setTimeout(() => followUp(), 200);
  // Done actions that change what's on screen: refresh the current view through live updates (SSE) automatically.
  if (!S.lastVoice && !S.wantsAudio && res.status === 'done' && res.navigate?.view === 'consult') go(res.navigate);
  if (!S.lastVoice && !S.wantsAudio && res.status === 'navigate' && res.navigate) go(res.navigate);
}

async function listen() {
  if (rec.active) { rec.stop(); return; }
  if (!S.open || !app.voice.stt || ['processing','executing','listening','awaiting'].includes(S.state)) return;
  stopSpeaking();
  // Something is waiting for an answer: the mic answers it rather than starting a new request.
  if (awaitingAnswer(S.res)) {
    S.state = 'awaiting';
    draw();
    try {
      const r = await rec.listen({ maxMs: 9000 });
      if (r.cancelled) return;
      if (r.silent) { S.state = 'ready'; S.hint = 'No spoken answer heard.'; draw(); return; }
      return answerAloud(S.res, r.wav, 1);
    } catch (err) { S.micBroken = true; S.state = 'ready'; S.err = `${err.message} Use the buttons instead.`; draw(); return; }
  }
  S.state = 'listening';
  S.err = null;
  draw();
  try {
    const r = await rec.listen();
    if (r.cancelled) return;
    if (r.silent) { S.state = 'ready'; S.err = 'I didn’t hear anything. Try again, or type it.'; draw(); return; }
    await send(r.wav);
  } catch (err) {
    S.micBroken = true;
    S.state = 'ready';
    S.err = `${err.message} You can type instead.`;
    draw();
    panel?.querySelector('#cmd-in')?.focus();
  }
}

async function replayVoice(useDeviceVoice) {
  const playback = S.audioReply;
  if (!S.open || !playback || playback.result !== S.res || (!useDeviceVoice && !playback.audio)) return;
  rec.cancel(); stopSpeaking();
  S.state = 'speaking'; S.audioStarted = false; S.err = null; S.hint = null; draw();
  const onPlaying = () => {
    if (!S.open || S.audioReply !== playback || S.state !== 'speaking') return;
    S.audioStarted = true;
    S.voiceOutput = useDeviceVoice ? 'Device voice fallback' : 'Sarvam voice';
    draw();
  };
  let timeout;
  const played = await Promise.race([
    (useDeviceVoice ? speakBrowser(playback.line, playback.result.speechLang || 'en-IN', onPlaying)
      : playB64(playback.audio, onPlaying)).catch(() => false),
    new Promise(resolve => { timeout = setTimeout(() => resolve(false), 35000); }),
  ]);
  clearTimeout(timeout);
  if (!S.open || S.audioReply !== playback || S.state !== 'speaking') return;
  stopSpeaking(); S.state = 'ready'; S.audioStarted = false;
  playback.failed = !played;
  if (!played) { S.voiceOutput = null; S.hint = 'Audio did not play. The result is available on screen.'; }
  draw();
}

const actions = {
  replayVoice: () => replayVoice(false),
  deviceVoice: () => replayVoice(true),
  close: () => close(),
  topup: async () => { try { app.voice = await api('/api/voice/topup-request', { method: 'POST' }); refreshVoiceBadges(); draw(); } catch (err) { toastError(err); } },
  recheck: async () => { await refreshVoiceStatus(); if (app.voice.stt) { S.micBroken = false; S.mode = 'voice'; } draw(); },
  mic: () => listen(),
  toggleType: () => { if (['processing','executing'].includes(S.state)) return; rec.cancel(); stopSpeaking(); S.state = 'ready'; S.mode = S.mode === 'type' ? 'voice' : 'type'; draw(); panel?.querySelector('#cmd-in')?.focus(); },
  try: (b) => send({ text: b.dataset.t }, { speak: true }),
  again: () => { rec.cancel(); stopSpeaking(); S.state = 'ready'; S.res = null; S.audioReply = null; S.text = ''; S.wantsAudio = false; S.lastVoice = false; S.voiceOutput = null; draw(); panel.querySelector('#cmd-in')?.focus(); },
  edit: () => { rec.cancel(); stopSpeaking(); if (S.res?.id) api(`/api/voice/command/${S.res.id}/cancel`, { method: 'POST' }).catch(() => {}); S.res = null; S.mode = 'type'; S.state = 'ready'; draw(); const i = panel.querySelector('#cmd-in'); i?.focus(); i?.select(); },
  cancel: async () => {
    rec.cancel(); stopSpeaking(); S.state = 'ready';
    const keep = S.res;
    const id = keep?.id;
    S.res = id ? await api(`/api/voice/command/${id}/cancel`, { method: 'POST' }).catch(() => ({ ...keep, uncertain: true })) : null;
    draw();
  },
  confirm: async (b) => {
    rec.cancel(); stopSpeaking();
    if (S.state === 'executing') return;
    S.state = 'executing';
    b.disabled = true;
    draw();
    const keep = S.res;
    try { S.res = { ...(await api(`/api/voice/command/${keep.id}/confirm` + (S.wantsAudio ? deferredAudio : ''), { method: 'POST' })), heard: keep.heard }; } catch (err) {
      // We can't know whether the server finished: keep the preview; confirming again is safe (it never runs twice).
      S.res = err.code === 'offline' ? { ...keep, uncertain: true } : { status: 'failed', message: err.message, heard: keep.heard };
    }
    S.state = 'ready';
    draw();
    afterResult(S.res);
  },
  pick: async (b) => {
    rec.cancel(); stopSpeaking();
    const opt = S.res.options[Number(b.dataset.k)];
    S.state = 'processing';
    draw();
    try { const res = await api(`/api/voice/command/${S.res.id}/choose` + (S.wantsAudio ? deferredAudio : ''), { method: 'POST', body: { slot: S.res.slot, value: opt.value } }); S.res = { ...res, heard: S.res.heard }; } catch (err) { toastError(err); }
    S.state = 'ready';
    draw();
    afterResult(S.res);
  },
  go: () => go(S.res?.navigate),
  undoUrgent: async (b) => {
    if (!confirm('Remove the urgent mark? Only if this was a false alarm.')) return;
    try { await api(`/api/appointments/${b.dataset.id}/urgent/clear`, { method: 'POST' }); S.res = { status: 'cancelled', message: 'Urgent mark removed. The alert stays in the history.' }; draw(); } catch (err) { toastError(err); }
  },
  openAppt: (b) => { close(); openAppointment(Number(b.dataset.id)); },
};

document.addEventListener('submit', async (e) => {
  if (!e.target.matches('[data-clarify]')) return;
  e.preventDefault();
  const v = e.target.querySelector('#cmd-clar').value.trim();
  if (!v) return;
  S.state = 'processing';
  draw();
  try { const res = await api(`/api/voice/command/${S.res.id}/choose` + (S.wantsAudio ? deferredAudio : ''), { method: 'POST', body: { slot: S.res.slot, value: v } }); S.res = { ...res, heard: `${S.res.heard} · ${v}` }; } catch (err) { toastError(err); }
  S.state = 'ready';
  draw();
  afterResult(S.res);
}, true);

export function openCommand(start=false) {
  if (app.voice.status==='credits_exhausted' && !app.demo) return open(false);
  openBharatDoctor('staff',{start});
}
export function guideCommand(text) { openBharatDoctor('staff',{task:text,start:Boolean(app.voice.stt)}); }
export function askCommand(text) { openBharatDoctor('staff',{task:text,run:true}); }
export { esc, debounce };
