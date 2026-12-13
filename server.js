// Bharat Doctor: a voice-first front desk + doctor workspace + patient app for small clinics.
// One container, one port. Starts with no keys (typed intake, rules fallbacks, browser speech).
import path from 'node:path';
import { cleanReferral } from './src/clean-url.js';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, keys, providerState } from './src/config.js';
import { isEmpty, seed } from './src/seed.js';
import { seedDemoReceipts } from './src/demo-billing.js';
import { audit, ensureClinicSlugs } from './src/db.js';
import { startTicker } from './src/meds.js';
import staff from './src/routes/staff.js';
import experience from './src/routes/experience.js';
import { cleanupExpired } from './src/experience.js';
import intake from './src/routes/intake.js';
import patient from './src/routes/patient.js';
import print from './src/routes/print.js';
import leads from './src/routes/leads.js';
import { restoreLeadsFromBackup } from './src/leads.js';
import { clinicIdForQrKey } from './src/visits.js';
import { rateLimit } from './src/rateLimit.js';
import { clinicBySlug } from './src/clinic.js';
import { setCookie } from './src/auth.js';

if (isEmpty()) {
  seed();
  const demoBillCount = seedDemoReceipts();
  console.log('Seeded the fictional demo clinic (Rao Family Clinic). Fictional demo bills:', demoBillCount);
}
ensureClinicSlugs(); // the seeded demo clinic (or any clinic from before `slug` existed) gets one too
// On a host with no persistent disk, this restart just wiped the leads table along with the rest
// of the fictional demo data. Pull real "Register your clinic" leads back from the backup database
// (see src/leadsBackup.js) before anything else runs; a no-op with no LEADS_DATABASE_URL configured.
await restoreLeadsFromBackup();

import workspace from './src/routes/workspace.js';

const app = express();
const root = path.dirname(fileURLToPath(import.meta.url));
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self)');
  next();
});
app.use(cleanReferral);
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/api/status', (req, res) => {
  const missing = [providerState().sarvam === 'not_set' && 'SARVAM_API_KEY', !keys.llm && 'LLM_API_KEY'].filter(Boolean);
  res.json({ ok: true, live: keys.sarvam, demo: config.demoMode, keys: { sarvam: keys.sarvam, llm: keys.llm }, providers: providerState(), missing, models: { stt: config.sarvamSttModel, tts: config.sarvamTtsModel, llm: keys.llm ? config.llmModel : null } });
});

app.use(['/api', '/print', '/media'], (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});
app.use('/api', rateLimit);
app.use('/api/workspace', workspace);
app.use('/api', experience);
app.use('/api', leads);
app.use('/api', staff);
app.use('/api', intake);
app.use('/api/patient', patient);
app.use('/', print);

// Pages (no build step).
const pub = path.join(root, 'public');
// Always revalidate (ETag → 304), so a deploy reaches every screen on the next load.
app.use(express.static(pub, { extensions: ['html'], setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.get(['/staff'], (req, res) => res.sendFile(path.join(pub, 'staff.html')));
app.get(['/kiosk'], (req, res) => res.sendFile(path.join(pub, 'kiosk.html')));
app.get(['/app'], (req, res) => res.sendFile(path.join(pub, 'app.html')));

// Clinic URL slugs (5.0 priority 1): /clinic/:slug resolves which clinic a browser means before
// any sign-in happens, and remembers it in a plain routing cookie for the public sign-in screens
// and the kiosk unlock to read. This is discovery only - it decides which clinic's names and QR
// to show, never who is authorized. The actual tenant boundary is enforced server-side, entirely
// independent of this cookie, by each signed-in staff/patient session's own clinic_id (see
// src/auth.js, src/clinic.js, src/billing.js) - a forged or stale cookie can at worst point someone
// at the wrong clinic's login screen, never let them act as a clinic they don't belong to.
function enterClinic(req, res, clinicId) {
  setCookie(res, 'bd_clinic', String(clinicId), 180 * 24 * 3600 * 1000);
}
app.get('/clinic/:slug', (req, res) => {
  const c = clinicBySlug(req.params.slug);
  if (!c) return res.status(404).type('html').send('<!doctype html><title>Clinic not found</title><body style="font-family:system-ui;padding:32px">No clinic uses this link.</body>');
  enterClinic(req, res, c.id);
  res.redirect(302, '/app#/login'); // the patient-facing booking link, per /clinic/:slug's own purpose
});
app.get('/clinic/:slug/staff', (req, res) => {
  const c = clinicBySlug(req.params.slug);
  if (!c) return res.status(404).send('No clinic uses this link.');
  enterClinic(req, res, c.id);
  res.sendFile(path.join(pub, 'staff.html'));
});
app.get('/clinic/:slug/app', (req, res) => {
  const c = clinicBySlug(req.params.slug);
  if (!c) return res.status(404).send('No clinic uses this link.');
  enterClinic(req, res, c.id);
  res.sendFile(path.join(pub, 'app.html'));
});
app.get('/clinic/:slug/kiosk', (req, res) => {
  const c = clinicBySlug(req.params.slug);
  if (!c) return res.status(404).send('No clinic uses this link.');
  enterClinic(req, res, c.id);
  res.sendFile(path.join(pub, 'kiosk.html'));
});
// Clinic QR: opens the patient app (check in or book). A regenerated QR retires the old link.
// The key itself resolves to whichever clinic it belongs to - same routing cookie as /clinic/:slug.
app.get('/c/:key', (req, res) => {
  const clinicId = clinicIdForQrKey(req.params.key);
  if (clinicId) { enterClinic(req, res, clinicId); return res.redirect(302, '/app#/login'); }
  res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Old QR code</title><body style="font-family:system-ui;padding:32px;max-width:480px;margin:auto"><h1 style="font-size:22px">This QR code is no longer used</h1><p>Please scan the clinic’s current QR code at the front desk, or ask the staff.</p></body>');
});
app.get(['/founder'], (req, res) => { res.setHeader('X-Robots-Tag', 'noindex'); res.sendFile(path.join(pub, 'founder.html')); });

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Errors: friendly message + code; never leak stack traces or keys.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large.', code: 'too_large' });
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', err);
  if (status === 403 && req.staff) audit(req.staff, 'denied.scope', 'route', null, null, { method: req.method, path: req.originalUrl.split('?')[0], reason: err.message });
  const { code, issues, retryInSec, triesLeft, weekday } = err;
  res.status(status).json({ error: status >= 500 ? "Something went wrong on our side. Your data is safe; please try again." : err.message, code, issues, retryInSec, triesLeft, weekday, existing: status === 409 ? err.existing : undefined });
});

app.listen({ port: config.port, host: process.env.BIND_HOST || undefined }, () => {
  console.log(`Bharat Doctor on http://localhost:${config.port}  (voice: ${keys.sarvam ? 'Sarvam live' : 'key not set → typed + browser speech'}, understanding: ${keys.llm ? config.llmModel : 'rules'})`);
  startTicker();
  const cleanup=()=>{try{cleanupExpired();}catch{console.warn('[experience] Expired demo cleanup could not complete; will retry.');}};
  cleanup();setInterval(cleanup,15*60_000).unref();
});
