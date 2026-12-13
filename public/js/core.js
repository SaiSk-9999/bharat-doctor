// Shared front-end core: API client, safe HTML templating, toasts, dialogs,
// live updates (SSE with reconnect) and formatting helpers.
import { icon } from './icons.js';
export { icon };

// ---------- API ----------
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.code = body?.code;
    this.issues = body?.issues;
    this.body = body;
  }
}

export async function api(path, { method = 'GET', body, raw, headers = {}, signal } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin', signal };
  if (raw) {
    opts.body = raw;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, { error: 'No connection. Check the internet and try again.', code: 'offline' });
  }
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) throw new ApiError(res.status, typeof data === 'object' ? data : { error: data });
  return data;
}

// ---------- Safe templating ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s ?? '');
const flat = (v) => {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(flat).join('');
  return esc(v);
};
// html`<p>${userText}</p>` escapes; nested html`` and raw() pass through.
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += flat(v) + strings[i + 1]; });
  return new Raw(out);
}
export const ic = (name, cls) => raw(icon(name, cls));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(el, content) {
  el.innerHTML = flat(content);
  return el;
}

// Delegated actions: <button data-act="save" data-id="3">. Handlers get (el, event).
export function delegate(root, handlers, events = ['click']) {
  for (const type of events) {
    root.addEventListener(type, (e) => {
      const el = e.target.closest(`[data-${type === 'click' ? 'act' : `on${type}`}]`);
      if (!el || !root.contains(el)) return;
      const name = el.dataset[type === 'click' ? 'act' : `on${type}`];
      const fn = handlers[name];
      if (fn) {
        // Views are nested inside the app shell; the innermost handler wins so one tap never runs twice.
        if (e.__bdHandled) return;
        e.__bdHandled = true;
        if (el.tagName === 'A' && type === 'click') e.preventDefault();
        fn(el, e);
      }
    });
  }
}

// ---------- Toasts ----------
let toastBox;
export function toast(message, kind = 'info', ms = 3800) {
  if (!toastBox) {
    toastBox = document.createElement('div');
    toastBox.className = 'toasts';
    toastBox.setAttribute('role', 'status');
    toastBox.setAttribute('aria-live', 'polite');
    document.body.append(toastBox);
  }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.innerHTML = `${icon(kind === 'error' ? 'alert' : kind === 'success' ? 'checkCircle' : 'bell')}<span>${esc(message)}</span>`;
  toastBox.append(t);
  setTimeout(() => t.remove(), ms);
}
export const toastError = (err) => toast(err?.message || 'Something went wrong.', 'error', 5200);

// ---------- Dialogs ----------
let lastFocus = null;
function trapFocus(container) {
  const sel = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  container.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = $$(sel, container).filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  });
}

// Opens a drawer (side panel) or modal. Returns { el, close }.
export function overlay(kind, content, { onClose, label = 'Dialog', wide = false } = {}) {
  lastFocus = document.activeElement;
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  const panel = document.createElement('div');
  panel.className = kind === 'drawer' ? `drawer${wide ? ' wide' : ''}` : 'modal';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', label);
  panel.innerHTML = flat(content);
  document.body.append(scrim, panel);
  document.body.style.overflow = 'hidden';
  trapFocus(panel);
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    scrim.remove();
    panel.remove();
    if (!$('.drawer, .modal')) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    lastFocus?.focus?.();
    onClose?.(result);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  scrim.addEventListener('click', () => close());
  panel.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  requestAnimationFrame(() => (panel.querySelector('[autofocus]') || panel.querySelector('input, select, textarea, button:not([data-close])'))?.focus());
  return { el: panel, close };
}

export function confirmDialog({ title, body = '', confirm = 'Confirm', cancel = 'Cancel', danger = false, input = null }) {
  return new Promise((resolve) => {
    const { el, close } = overlay('modal', html`<div class="modal-b"><h2>${title}</h2><div class="muted">${body}</div>
      ${input ? html`<div class="field" style="margin-top:14px"><label for="dlg-input">${input.label}</label>
        ${input.options ? html`<select id="dlg-input" class="input">${input.options.map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>`
          : html`<input id="dlg-input" class="input" placeholder="${input.placeholder || ''}" value="${input.value || ''}" autocomplete="off">`}</div>` : ''}
      </div><div class="modal-f"><button class="btn" data-close>${cancel}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok autofocus>${confirm}</button></div>`,
    { onClose: (r) => resolve(r ?? false), label: title });
    el.querySelector('[data-ok]').addEventListener('click', () => {
      if (input) {
        const v = el.querySelector('#dlg-input').value.trim();
        if (input.required && !v) { el.querySelector('#dlg-input').classList.add('invalid'); return; }
        close(v || true);
      } else close(true);
    });
    el.querySelector('#dlg-input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector('[data-ok]').click(); });
  });
}

// ---------- Busy buttons ----------
export async function busy(btn, fn) {
  if (!btn || btn.classList.contains('loading')) return;
  const html0 = btn.innerHTML;
  btn.classList.add('loading');
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${btn.dataset.busy ? esc(btn.dataset.busy) : html0.replace(/<svg[\s\S]*?<\/svg>/, '')}`;
  try {
    return await fn();
  } finally {
    if (btn.isConnected) {
      btn.classList.remove('loading');
      btn.removeAttribute('aria-busy');
      btn.innerHTML = html0;
    }
  }
}

// ---------- Live updates ----------
// Calls onChange(evt) on server changes; onState(true/false) for the connection indicator.
// After a reconnect it calls onChange({ type: 'resync' }) so screens refetch an authoritative snapshot.
export function live(url, onChange, onState = () => {}) {
  let es;
  let wasDown = false;
  let timer;
  const connect = () => {
    es = new EventSource(url);
    es.addEventListener('hello', () => {
      onState(true);
      if (wasDown) onChange({ type: 'resync' });
      wasDown = false;
    });
    es.addEventListener('change', (e) => {
      try { onChange(JSON.parse(e.data)); } catch { /* ignore */ }
    });
    es.onerror = () => {
      onState(false);
      wasDown = true;
      es.close();
      clearTimeout(timer);
      timer = setTimeout(connect, 3000);
    };
  };
  connect();
  return () => { clearTimeout(timer); es?.close(); };
}

// Coalesce bursts of events into one refresh.
export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------- Formatting ----------
export function time12(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
export const dateLabel = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });
export const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const nowHHMM = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
export const clock = (isoTs) => new Date(isoTs).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
export function ago(isoTs) {
  const s = Math.max(0, Math.round((Date.now() - new Date(isoTs).getTime()) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 45) return `${Math.round(s / 86400)} days ago`;
  return new Date(isoTs).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}
export const initials = (name) => String(name || '').replace(/^(Dr\.?\s+)/i, '').replace(/\(.*?\)/g, '').split(/\s+/).filter((w) => /\p{L}/u.test(w)).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
export const maskPhone = (p) => (p ? `${p.slice(0, 2)}••• ••${p.slice(-3)}` : '');
export const fmtPhone = (p) => (String(p || '').startsWith('demo-guest:') ? 'Demo visitor' : p ? `${p.slice(0, 5)} ${p.slice(5)}` : '');

export const STATUS = {
  registered: { label: 'Registered', cls: 'blue' },
  vitals: { label: 'Ready for doctor', cls: 'violet' }, // past the vitals step; readings may be absent (shown separately)
  waiting: { label: 'Waiting', cls: 'amber' },
  with_doctor: { label: 'With doctor', cls: 'teal' },
  rx_pending: { label: 'Rx pending', cls: 'teal' },
  done: { label: 'Done', cls: 'green' },
  no_show: { label: 'No-show', cls: '' },
  cancelled: { label: 'Cancelled', cls: '' },
};
export const statusBadge = (s) => html`<span class="badge ${STATUS[s]?.cls || ''}"><span class="dot"></span>${STATUS[s]?.label || s}</span>`;

export const DOC_STATUS = {
  not_arrived: { label: 'Not arrived', cls: '' },
  arrived: { label: 'In clinic', cls: 'green' },
  running_late: { label: 'Running late', cls: 'amber' },
  break: { label: 'On a break', cls: 'amber' },
  emergency: { label: 'Emergency', cls: 'red' },
  done_for_today: { label: 'Done for today', cls: '' },
};
export const docStatusLabel = (st) => (st?.status === 'running_late' ? `Running ${st.delay_min} min late` : DOC_STATUS[st?.status]?.label || 'Not arrived');

export const LANG_LABEL = { 'te-IN': 'Telugu', 'hi-IN': 'Hindi', 'kn-IN': 'Kannada', 'en-IN': 'English' };
export const LANG_NATIVE = { 'te-IN': 'తెలుగు', 'hi-IN': 'हिन्दी', 'kn-IN': 'ಕನ್ನಡ', 'en-IN': 'English' };

// ---------- Audio ----------
let audioCtx;
export function thinkingTone(on) {
  // A soft, slow two-note chime so silence never feels broken while we process.
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (!on) return;
    const t = audioCtx.currentTime;
    [523.25, 659.25].forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.18);
      g.gain.linearRampToValueAtTime(0.05, t + i * 0.18 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.5);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + i * 0.18);
      o.stop(t + i * 0.18 + 0.55);
    });
  } catch { /* audio not available */ }
}

export function alertSound() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'triangle';
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t + i * 0.32);
      g.gain.linearRampToValueAtTime(0.18, t + i * 0.32 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.32 + 0.24);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + i * 0.32);
      o.stop(t + i * 0.32 + 0.26);
    }
  } catch { /* ignore */ }
}

// Live synthesis occasionally takes several seconds. The result is already visible
// while audio is pending, so give the provider time before using the device voice.
export const VOICE_AUDIO_TIMEOUT_MS = 5500;
let currentAudio = null;
let finishPlayback = null;
export function stopSpeaking() {
  currentAudio?.pause();
  currentAudio = null;
  finishPlayback?.(false);
  window.speechSynthesis?.cancel();
}
// Plays base64 WAV; resolves when finished (or immediately if blocked).
export function playB64(b64, onPlaying) {
  stopSpeaking();
  return new Promise((resolve) => {
    const a = new Audio(`data:audio/wav;base64,${b64}`);
    currentAudio = a;
    const started = performance.now();
    const finish = (ok) => {
      if (finishPlayback !== finish) return;
      finishPlayback = null;
      if (currentAudio === a) currentAudio = null;
      resolve(ok);
    };
    finishPlayback = finish;
    a.onplaying = () => {
      a.onplaying = null;
      performance.measure('bd.voice.playback-start', { start: started });
      onPlaying?.();
    };
    a.onended = () => finish(true);
    a.onerror = () => finish(false);
    a.play().catch(() => finish(false));
  });
}
// Browser speech fallback. Resolves false when no suitable voice exists.
export function speakBrowser(text, lang, onPlaying) {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth || !text) return resolve(false);
    const voices = synth.getVoices();
    const voice = voices.find((v) => v.lang === lang) || voices.find((v) => v.lang?.startsWith(lang.slice(0, 2)));
    if (!voice && lang !== 'en-IN') return resolve(false);
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = 0.92;
    u.onstart = () => onPlaying?.();
    const finish = (ok) => {
      if (finishPlayback !== finish) return;
      finishPlayback = null;
      resolve(ok);
    };
    finishPlayback = finish;
    u.onend = () => finish(true);
    u.onerror = () => finish(false);
    try { synth.speak(u); } catch { finish(false); }
  });
}
