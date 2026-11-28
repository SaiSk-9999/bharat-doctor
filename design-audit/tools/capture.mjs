// Design-audit screenshot capture. Read-only with respect to the product: it starts a throwaway
// server on a fresh, fictional seed database (temp folder), drives headless Chrome over the DevTools
// protocol, and writes PNGs to design-audit/screenshots/. Fake microphone/camera flags let the real
// listening/processing states render; no real audio is captured.
//   node design-audit/tools/capture.mjs            (with the keys in .env: live voice states)
//   NO_KEYS=1 node design-audit/tools/capture.mjs  (typed-only / fallback states)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : path.join(ROOT, 'design-audit', 'screenshots');
const NO_KEYS = !!process.env.NO_KEYS;
const PORT = NO_KEYS ? 3078 : 3077;
const BASE = `http://localhost:${PORT}`;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-design-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];

// ---------- server ----------
const env = { ...process.env, PORT: String(PORT), DATA_DIR: TMP, DB_FILE: path.join(TMP, 'bharat.db') };
if (NO_KEYS) { env.SARVAM_API_KEY = ''; env.LLM_API_KEY = ''; }
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, env, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { /* starting */ } await sleep(200); }

// ---------- chrome ----------
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(TMP, 'chrome')}`, '--no-first-run',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
  '--unsafely-treat-insecure-origin-as-secure=' + BASE, 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) { try { wsUrl = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch { /* starting */ } await sleep(200); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let mid = 0; const waiters = new Map(); const events = [];
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } else if (m.method) events.push(m); });
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++mid; waiters.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
await send('Page.enable'); await send('Runtime.enable');
await send('Browser.grantPermissions', { origin: BASE, permissions: ['audioCapture', 'notifications'] }).catch(() => {});

const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed'); return r.result.value; };
let cur = { w: 1440, h: 900, mobile: false };
async function size(w, h, mobile = w < 768) { cur = { w, h, mobile }; await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile }); await send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); }
async function nav(url, wait = 1500) { await send('Page.navigate', { url: 'about:blank' }); await sleep(150); events.length = 0; await send('Page.navigate', { url: BASE + url }); for (let i = 0; i < 100 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) await sleep(100); await sleep(wait); }
async function waitFor(sel, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(`return !!document.querySelector(${JSON.stringify(sel)})`)) return true; await sleep(150); } return false; }
const click = (sel) => ev(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true;`);
const api = (method, url, body) => ev(`const r = await fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers: { 'Content-Type': 'application/json' }, body: ${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'} }); return { s: r.status, d: await r.json().catch(() => null) };`);
async function shot(name, note, { full = false } = {}) {
  const dir = path.join(OUT, name.split('/')[0]); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(OUT, `${name}.png`);
  let params = { format: 'png' };
  if (full) {
    const m = await send('Page.getLayoutMetrics');
    const h = Math.min(Math.ceil(m.cssContentSize.height), 6000);
    params = { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: cur.w, height: h, scale: 1 } };
  }
  const { data } = await send('Page.captureScreenshot', params);
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  log.push({ file: path.relative(ROOT, file), width: cur.w, height: full ? 'full page' : cur.h, note, keys: NO_KEYS ? 'no keys (fallback)' : 'live keys' });
  console.log('✓', name);
}
const staffLogin = async (id, pin) => { await nav('/staff', 600); return api('POST', '/api/staff/login', { staffId: id, pin }); };
const W = [[1440, 900], [768, 1024], [375, 812]];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const step = async (label, fn) => { if (ONLY && !ONLY.includes(label)) return; try { await fn(); } catch (err) { console.warn('✗', label, err.message); log.push({ file: null, note: `${label} FAILED: ${err.message}` }); } };

if (!NO_KEYS) {
  // ---------- 01 Landing ----------
  await step('landing', async () => { for (const [w, h] of W) { await size(w, h); await nav('/'); await shot(`01-landing/landing-${w}`, 'Landing page (/) — three doors to kiosk, workspace, patient app', { full: true }); } });

  // ---------- 02 Staff sign-in ----------
  await step('signin', async () => {
    for (const [w, h] of [[1440, 900], [375, 812]]) { await size(w, h); await nav('/staff'); await shot(`02-staff-signin/signin-${w}`, 'Staff sign-in: who is signing in'); }
    await size(1440, 900); await nav('/staff'); await click('[data-act=who][data-id="4"]'); await sleep(400); await shot('02-staff-signin/signin-pin-1440', 'Staff PIN pad after choosing Swathi (front desk)');
    for (const d of '9999') { await click(`[data-act=digit][data-d="${d}"]`); await sleep(120); }
    await sleep(800); await shot('02-staff-signin/signin-wrong-pin-1440', 'Error state: wrong PIN');
  });

  // ---------- 03 Desk: OPD command center, calendar, queue, vitals, registration ----------
  await step('desk', async () => {
    await staffLogin(4, '4444');
    for (const [w, h] of W) { await size(w, h); await nav('/staff#/opd', 2200); await shot(`03-desk/opd-command-center-${w}`, 'Desk home: OPD Command Center (lanes Expected → Done)', { full: w !== 1440 }); }
    for (const [w, h] of W) { await size(w, h); await nav('/staff#/calendar', 2000); await shot(`03-desk/calendar-day-${w}`, 'Calendar, day view, one column per doctor'); }
    await size(1440, 900); await nav('/staff#/calendar', 1500); await click('[data-act=mode][data-mode="week"]') || await ev(`[...document.querySelectorAll('.seg button')].find(b => /week/i.test(b.textContent))?.click()`); await sleep(1200); await shot('03-desk/calendar-week-1440', 'Calendar, week view');
    for (const [w, h] of [[1440, 900], [375, 812]]) { await size(w, h); await nav('/staff#/queue', 1800); await shot(`03-desk/queue-${w}`, 'Queue with honest wait estimates', { full: w === 375 }); }
    for (const [w, h] of [[1440, 900], [375, 812]]) { await size(w, h); await nav('/staff#/vitals', 1800); await shot(`03-desk/vitals-mode-${w}`, 'Vitals Mode: next patient selected, voice line + 4 fields', { full: w === 375 }); }
    for (const [w, h] of [[1440, 900], [375, 812]]) { await size(w, h); await nav('/staff#/opd', 1500); await click('[data-act=register]'); await sleep(900); await shot(`03-desk/registration-drawer-${w}`, 'New registration drawer (voice panel + typed fields)', { full: w === 375 }); }
    await size(1440, 900); await nav('/staff#/calls', 1500); await shot('03-desk/call-list-1440', 'Call list (patients without the app)');
    await nav('/staff#/export', 1200); await shot('03-desk/export-1440', 'Export');
  });

  // ---------- 04 Rescheduling: block a doctor hour on the next working day ----------
  await step('reschedule', async () => {
    await staffLogin(4, '4444');
    const days = await ev(`const r = await fetch('/api/calendar/week?start=' + new Date(Date.now() + 864e5).toISOString().slice(0,10)); return r.ok ? (await r.json()) : null;`).catch(() => null);
    // book three fictional patients on Dr. Rao's next working day, 18:00–18:30, then block 18:00–19:00
    let d = null;
    for (let i = 1; i < 8 && !d; i++) { const day = new Date(Date.now() + 5.5 * 36e5 + i * 864e5).toISOString().slice(0, 10); const s = await api('GET', `/api/slots?doctor=1&date=${day}`); if (s.d?.slots?.some((x) => x.time === '18:00')) d = day; }
    for (const [i, t] of ['18:00', '18:15', '18:30'].entries()) await api('POST', '/api/appointments', { phone: `90000800${i}0`.slice(0, 10), name: ['Ravi Teja', 'Sunita Rao', 'Farhan Ali'][i], complaint: 'Follow-up', doctorId: 1, date: d, time: t, allowDuplicate: true });
    await size(1440, 900); await nav('/staff#/calendar', 1500);
    await click(`[data-act=pick][data-date="${d}"]`); await sleep(1200); await shot('04-reschedule/calendar-before-block-1440', `Calendar ${d} before blocking Dr. Rao 18:00–19:00`);
    const r = await api('POST', '/api/blocks', { doctorId: 1, date: d, start: '18:00', end: '19:00', reason: 'emergency' });
    await nav('/staff#/calendar', 1500); await click(`[data-act=pick][data-date="${d}"]`); await sleep(1500);
    await shot('04-reschedule/calendar-after-block-1440', `After block: ${r.d?.moved?.length ?? '?'} patients moved in order; alert banner`);
    await size(375, 812); await nav('/staff#/calendar', 1500); await click(`[data-act=pick][data-date="${d}"]`); await sleep(1200); await shot('04-reschedule/calendar-after-block-375', 'After block, mobile', { full: true });
  });

  // ---------- 05 Speak to Bharat Doctor (command panel) ----------
  await step('command', async () => {
    await staffLogin(4, '4444'); await size(1440, 900); await nav('/staff#/opd', 1800);
    await ev(`document.querySelector('.cmd-trigger')?.click()`); await sleep(900); await shot('05-voice-command/panel-open-1440', 'Speak to Bharat Doctor: panel with suggestions');
    const say = async (text, name, note, ms = 4500) => { await ev(`const i = document.querySelector('#cmd-in'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit();`); await sleep(ms); await shot(name, note); };
    await say('How many patients are waiting?', '05-voice-command/answer-read-only-1440', 'Read-only answer');
    await click('[data-act=again]'); await sleep(300);
    await say('Dr. Rao will be 30 minutes late', '05-voice-command/preview-change-1440', 'Change preview: confirm by tap or spoken yes (awaiting state)');
    await click('[data-act=cancel]'); await sleep(500); await click('[data-act=again]'); await sleep(300);
    await say('Show Lakshmi', '05-voice-command/clarify-or-answer-1440', 'Clarification / navigation answer');
    await click('[data-act=again]'); await sleep(300);
    await say('Approve the prescription', '05-voice-command/refused-approval-1440', 'Voice approval refused (safety rule)');
    await click('[data-act=again]'); await sleep(300);
    await click('[data-act=mic]'); await sleep(1500); await shot('05-voice-command/listening-1440', 'Listening state (fake microphone input)');
    await sleep(6000); await shot('05-voice-command/after-listening-1440', 'After listening: processing/result with fake (non-speech) audio');
    await size(375, 812); await nav('/staff#/opd', 1500); await ev(`document.body.focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`); await sleep(700); await shot('05-voice-command/panel-open-375', 'Command panel, mobile');
  });

  // ---------- 06 Doctor consult, Rx, recording ----------
  await step('doctor', async () => {
    await staffLogin(1, '1111');
    const appts = await api('GET', '/api/consult/queue').catch(() => null);
    const apptId = await ev(`const r = await fetch('/api/consult/16'); return r.ok ? 16 : null;`);
    for (const [w, h] of W) { await size(w, h); await nav(`/staff#/consult/${apptId}`, 2500); await shot(`06-doctor/consult-glance-${w}`, 'Doctor workspace: queue, identity bar, 10-second glance, Rx panel', { full: w !== 1440 }); }
    await size(1440, 900); await nav(`/staff#/consult/${apptId}`, 2000);
    await ev(`window.scrollTo(0, 400)`); await sleep(400); await shot('06-doctor/consult-history-trends-1440', 'Since last visit: trends, timeline, uploads (scrolled)');
    await api('POST', `/api/consult/${apptId}/rx/same`);
    await api('POST', `/api/consult/${apptId}/rx/dictate`, { text: 'Add Telma 40 once daily' });
    await nav(`/staff#/consult/${apptId}`, 2500); await shot('06-doctor/rx-draft-unsure-1440', 'Rx draft: copied + dictated item with missing fields highlighted; approval blocked');
    await ev(`window.scrollTo(0, 0)`);
    await click('[data-act=recStart]'); await sleep(700); await shot('06-doctor/recording-consent-1440', 'Consultation recording: consent gate');
    await ev(`document.querySelector('.modal input[type=checkbox]')?.click()`); await sleep(300);
    await shot('06-doctor/recording-consent-ticked-1440', 'Consent ticked: Start recording enabled');
    await ev(`[...document.querySelectorAll('.modal button')].find(b => /start/i.test(b.textContent))?.click()`); await sleep(2500);
    await shot('06-doctor/recording-live-1440', 'Recording live (fake microphone): red dot, timer, pause/stop');
    await ev(`[...document.querySelectorAll('button')].find(b => /pause/i.test(b.textContent))?.click()`); await sleep(800); await shot('06-doctor/recording-paused-1440', 'Recording paused');
    // a fully generated draft (typed transcript of a fictional consultation, live AI extraction)
    await nav('/staff#/opd', 500);
    const ap2 = 18;
    const s = await api('POST', `/api/consult/${ap2}/recording`, { patientConsent: true });
    const lines = ['Doctor: Hello Imran, what brings you in?', 'Patient: I have an itchy rash on both arms for five days. It started after I used a new soap.', 'Patient: No allergies that I know. I am not taking any medicines.', 'Doctor: I see red patches on both forearms, no blisters.', 'Doctor: Stop the new soap. Apply Candid cream twice a day for 14 days. Come back in two weeks if it is not better.'];
    for (let i = 0; i < lines.length; i++) await api('POST', `/api/consult/${ap2}/recording/${s.d.id}/segment?seq=${i}`, { text: lines[i] });
    await api('POST', `/api/consult/${ap2}/recording/${s.d.id}/stop`);
    await size(1440, 900); await nav(`/staff#/consult/${ap2}`, 1500);
    await ev(`document.querySelector('.rec-card')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -80)`); await sleep(400); await shot('06-doctor/recording-stopped-ready-to-generate-1440', 'Stopped: Save & generate draft');
    await api('POST', `/api/consult/${ap2}/recording/${s.d.id}/generate`);
    await nav(`/staff#/consult/${ap2}`, 2000); await ev(`document.querySelector('.rec-card')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -80)`); await sleep(400);
    await shot('06-doctor/recording-draft-review-1440', 'Generated draft for review: source tags, evidence, Not stated', { full: true });
    // approval
    const cd = await api('GET', `/api/consult/${apptId}`);
    const rx = cd.d?.rx?.draft || cd.d?.rx?.current || cd.d?.rx;
    const rxId = rx?.id;
    if (rxId) { const items = (rx.items || []).map((i) => ({ ...i, dose_pattern: i.dose_pattern || '1-0-0', days: i.days || 30, unsure: false })); await ev(`await fetch('/api/rx/${rxId}', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...${JSON.stringify(rx)}, items: ${JSON.stringify(items)} }) })`); }
    await nav(`/staff#/consult/${apptId}`, 2000); await shot('06-doctor/rx-ready-to-approve-1440', 'Rx complete: Approve & share enabled');
    if (rxId) await api('POST', `/api/rx/${rxId}/approve`);
    await sleep(6000); await nav(`/staff#/consult/${apptId}`, 6000); await shot('06-doctor/rx-approved-voice-note-1440', 'Approved v1: shared, voice note status/player for the desk');
  });

  // ---------- 07 Owner ----------
  await step('owner', async () => {
    await staffLogin(1, '1111');
    for (const [w, h] of W) { await size(w, h); await nav('/staff#/today', 2200); await shot(`07-owner/today-dashboard-${w}`, 'Owner: Today dashboard (KPIs, doctor strips, effort saved)', { full: true }); }
    await size(1440, 900);
    await nav('/staff#/setup', 1500); await shot('07-owner/setup-clinic-1440', 'Clinic setup', { full: true });
    await ev(`[...document.querySelectorAll('.tabs button')][1]?.click()`); await sleep(800); await shot('07-owner/setup-doctors-1440', 'Clinic setup: doctors & timings', { full: true });
    await nav('/staff#/audit', 1500); await shot('07-owner/audit-log-1440', 'Audit log');
  });

  // ---------- 08 Kiosk ----------
  await step('kiosk', async () => {
    await nav('/kiosk', 300); await api('POST', '/api/kiosk/lock');
    for (const [w, h] of [[768, 1024]]) { await size(w, h); await nav('/kiosk', 1500); await shot(`08-kiosk/locked-${w}`, 'Kiosk locked (staff PIN to set up)'); }
    await api('POST', '/api/kiosk/unlock', { pin: '4444' });
    for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) { await size(w, h); await nav('/kiosk', 1800); await shot(`08-kiosk/welcome-${w}`, 'Kiosk welcome: invitation in 4 languages + Tap and speak orb'); }
    await size(768, 1024); await nav('/kiosk', 1500); await click('[data-act=lang][data-l="te-IN"]'); await sleep(500); await shot('08-kiosk/welcome-telugu-768', 'Kiosk welcome in Telugu');
    await click('[data-act=lang][data-l="en-IN"]'); await sleep(300);
    // live conversation (fake microphone feeds non-speech audio)
    await click('[data-act=start]');
    const seen = new Set();
    for (let i = 0; i < 60 && seen.size < 3; i++) {
      const st = await ev(`const o = document.querySelector('.orb'); return o ? o.className : ''`);
      for (const k of ['speaking', 'listening', 'thinking']) if (st.includes(k) && !seen.has(k)) { seen.add(k); await shot(`08-kiosk/talk-consent-${k}-768`, `Kiosk conversation, consent step: orb ${k}`); }
      await sleep(250);
    }
    await click('[data-act=value][data-v=yes]'); await sleep(2500); await shot('08-kiosk/talk-phone-768', 'Phone number step');
    await click('[data-act=padOpen]'); await sleep(400);
    for (const dgt of '9848012345') { await click(`[data-act=digit][data-d="${dgt}"]`); await sleep(60); }
    await shot('08-kiosk/talk-phone-keypad-768', 'Phone keypad (private typing)');
    await click('[data-act=phoneOk]'); await sleep(3500); await shot('08-kiosk/talk-phone-confirm-768', 'Number read-back: spoken yes or tap (small orb keeps listening)');
    await click('[data-act=value][data-v=yes]'); await sleep(4500); await shot('08-kiosk/talk-returning-patient-768', 'Returning patient recognised (next step)');
    await sleep(3000); await shot('08-kiosk/talk-next-step-768', 'Following step');
    await size(375, 812); await shot('08-kiosk/talk-next-step-375', 'Same step at 375px');
    // typed form → booked + QR
    await size(768, 1024); await nav('/kiosk', 1200); await click('[data-act=typeForm]'); await sleep(600);
    await shot('08-kiosk/typed-form-768', 'Typed alternative form', { full: true });
    await ev(`const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('f-phone','9000090001'); set('f-name','Kiran Babu'); set('f-age','35'); set('f-complaint','Fever and body pain'); set('f-duration','2 days'); document.querySelector('.k-form').requestSubmit();`);
    await sleep(4500); await shot('08-kiosk/booked-qr-768', 'Booked: token + one-time QR (10 min)', { full: true });
    await size(1440, 900); await shot('08-kiosk/booked-qr-1440', 'Booked screen, landscape');
    // urgent
    await size(768, 1024); await nav('/kiosk', 1200); await click('[data-act=typeForm]'); await sleep(600);
    await ev(`const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('f-phone','9000090002'); set('f-name','Mahesh Kumar'); set('f-complaint','Severe chest pain and sweating'); document.querySelector('.k-form').requestSubmit();`);
    await sleep(3500); await shot('08-kiosk/urgent-768', 'Danger sign: emergency screen (fixed 108 line, staff alerted)');
    await size(375, 812); await shot('08-kiosk/urgent-375', 'Emergency screen, mobile');
    // staff sees urgent alert
    await staffLogin(4, '4444'); await size(1440, 900); await nav('/staff#/opd', 2000); await shot('03-desk/urgent-alert-banner-1440', 'Desk: critical urgent alert banner after kiosk danger sign');
  });

  // ---------- 09 Patient app ----------
  await step('patient', async () => {
    await nav('/app', 300); await api('POST', '/api/patient/logout');
    for (const [w, h] of [[375, 812], [1440, 900]]) { await size(w, h); await nav('/app', 1200); await shot(`09-patient/login-${w}`, 'Patient sign-in (phone + PIN)'); }
    await size(375, 812); await nav('/app', 800);
    await ev(`const i = document.querySelectorAll('input'); i[0].value = '9900156789'; i[0].dispatchEvent(new Event('input', {bubbles:true})); i[1].value = '0000'; i[1].dispatchEvent(new Event('input', {bubbles:true})); i[0].form?.requestSubmit?.() ?? [...document.querySelectorAll('button')].find(b => /sign/i.test(b.textContent))?.click();`);
    await sleep(1200); await shot('09-patient/login-error-375', 'Error state: wrong PIN');
    await api('POST', '/api/patient/login', { phone: '9900156789', pin: '6789' });
    await nav('/app', 1500); await shot('09-patient/who-picker-375', 'Family phone: whose details?');
    const me = await api('GET', '/api/patient/me'); const priya = me.d.people.find((p) => p.name === 'Priya Sharma');
    await api('POST', '/api/patient/select', { patientId: priya.id });
    for (const [w, h] of W) { await size(w, h); await nav('/app#/today', 2000); await shot(`09-patient/today-token-${w}`, 'Today: token hero, queue position, doctor status', { full: true }); }
    await size(375, 812);
    await nav('/app#/meds', 1800); await shot('09-patient/medicines-375', 'Medicines: morning/afternoon/night, Taken, running out', { full: true });
    await nav('/app#/visits', 1800); await shot('09-patient/visits-player-375', 'Visits: prescription + Listen player + caption', { full: true });
    await click('[data-act=play]'); await sleep(1200); await shot('09-patient/player-preparing-or-loading-375', 'Player right after tapping Listen');
    await sleep(7000); await shot('09-patient/player-playing-375', 'Player playing: progress, replay, speed');
    await nav('/app#/notices', 1500); await shot('09-patient/notices-375', 'Notices', { full: true });
    await nav('/app#/today', 1500); await click('.ask-fab'); await sleep(900); await shot('09-patient/ask-sheet-375', 'Ask sheet (voice question to own records)');
    // Telugu patient (Lakshmi): set PIN on first use
    await api('POST', '/api/patient/logout'); await api('POST', '/api/patient/login', { phone: '9848012345', pin: '2345' });
    await nav('/app', 1500); await shot('09-patient/first-pin-setup-telugu-375', 'First use: set family PIN (Telugu)');
    await api('POST', '/api/patient/pin', { pin: '5791' });
    const me2 = await api('GET', '/api/patient/me'); await api('POST', '/api/patient/select', { patientId: me2.d.people[0].id });
    await nav('/app#/visits', 2000); await shot('09-patient/visits-telugu-375', 'Visits in Telugu (script rendering)', { full: true });
    await nav('/app#/meds', 1500); await shot('09-patient/medicines-telugu-375', 'Medicines in Telugu', { full: true });
    await size(768, 1024); await nav('/app#/visits', 1500); await shot('09-patient/visits-telugu-768', 'Visits at tablet width');
    // printable prescription
    await size(1440, 900);
  });

  // ---------- 10 Print ----------
  await step('print', async () => {
    await staffLogin(1, '1111');
    const rxs = await api('GET', '/api/consult/16');
    const rxId = rxs.d?.rx?.approved?.id || 3; // fall back to a seeded approved prescription
    if (rxId) { await size(1440, 900); await nav(`/print/rx/${rxId}`, 1500); await shot('10-print/prescription-a4-1440', 'Printable A4 prescription', { full: true }); }
    // What actually prints: render the print media to PDF (saved next to the PNGs) and a phone view.
    if (rxId) {
      const { data } = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(path.join(OUT, '10-print', 'prescription-a4-print.pdf'), Buffer.from(data, 'base64')); console.log('✓ 10-print/prescription-a4-print.pdf');
      await size(375, 812); await nav(`/print/rx/${rxId}`, 1200); await shot('10-print/prescription-375', 'Prescription page opened on a phone (patient app → Print / PDF)', { full: true });
    }
    await staffLogin(4, '4444'); await size(1440, 900); await nav(`/print/slip/1`, 1500); await shot('10-print/token-slip-1440', 'Printable token slip with QR (desk)', { full: true });
  });
} else {
  // ---------- Fallback states with no keys ----------
  await step('nokeys', async () => {
    await nav('/kiosk', 300); await api('POST', '/api/kiosk/unlock', { pin: '4444' });
    await size(768, 1024); await nav('/kiosk', 1500); await shot('11-fallback-no-keys/kiosk-welcome-typed-only-768', 'No speech key: kiosk typed-only welcome + demo button');
    await staffLogin(4, '4444'); await size(1440, 900); await nav('/staff#/opd', 1800); await ev(`document.body.focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))`); await sleep(600); await shot('11-fallback-no-keys/command-typing-only-1440', 'No key: command panel typing only');
    await staffLogin(1, '1111'); await nav('/staff#/consult/16', 2000); await ev(`document.querySelector('.rec-card')?.scrollIntoView(); window.scrollBy(0,-80)`); await sleep(300); await shot('11-fallback-no-keys/consult-no-voice-1440', 'No key: consult without Dictate / recording');
    await nav('/app', 300); await api('POST', '/api/patient/login', { phone: '9900156789', pin: '6789' });
    const me = await api('GET', '/api/patient/me'); await api('POST', '/api/patient/select', { patientId: me.d.people.find((p) => p.name === 'Priya Sharma').id });
    await size(375, 812); await nav('/app#/visits', 1800); await shot('11-fallback-no-keys/patient-player-unavailable-375', 'No key: talking prescription unavailable state', { full: true });
    await click('[data-act=play]'); await sleep(2000); await shot('11-fallback-no-keys/patient-player-device-voice-375', 'No key: tapping Listen → device voice fallback / message');
  });
}

fs.writeFileSync(path.join(OUT, `_index-${NO_KEYS ? 'nokeys' : 'live'}${ONLY ? '-' + ONLY.join('-') : ''}.json`), JSON.stringify({ capturedAt: new Date().toISOString(), base: 'isolated server, fresh fictional seed', shots: log }, null, 1));
ws.close(); chrome.kill(); server.kill();
await sleep(800); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* chrome still exiting; temp folder is left for the OS */ }
console.log(`done: ${log.filter((l) => l.file).length} screenshots`);
process.exit(0);
