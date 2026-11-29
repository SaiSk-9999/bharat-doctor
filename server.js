// Bharat Doctor: a voice-first front desk + doctor workspace + patient app for small clinics.
// One container, one port. Starts with no keys (typed intake, rules fallbacks, browser speech).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config, keys, providerState } from './src/config.js';
import { isEmpty, seed } from './src/seed.js';
import { audit } from './src/db.js';
import { startTicker } from './src/meds.js';
import staff from './src/routes/staff.js';
import intake from './src/routes/intake.js';
import patient from './src/routes/patient.js';
import print from './src/routes/print.js';
import leads from './src/routes/leads.js';
import { restoreLeadsFromBackup } from './src/leads.js';
import { clinicQrValid } from './src/visits.js';
import { rateLimit } from './src/rateLimit.js';

if (isEmpty()) {
  seed();
  console.log('Seeded the fictional demo clinic (Rao Family Clinic).');
}
// On a host with no persistent disk, this restart just wiped the leads table along with the rest
// of the fictional demo data. Pull real "Register your clinic" leads back from the backup database
// (see src/leadsBackup.js) before anything else runs; a no-op with no LEADS_DATABASE_URL configured.
await restoreLeadsFromBackup();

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
app.use(express.json({ limit: '1mb' }));

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/api/status', (req, res) => {
  const missing = [providerState().sarvam === 'not_set' && 'SARVAM_API_KEY', !keys.llm && 'LLM_API_KEY'].filter(Boolean);
  res.json({ ok: true, live: keys.sarvam, demo: config.demoMode, keys: { sarvam: keys.sarvam, llm: keys.llm }, providers: providerState(), missing, models: { stt: config.sarvamSttModel, tts: config.sarvamTtsModel, llm: keys.llm ? config.llmModel : null } });
});

app.use('/api', rateLimit);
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
// Clinic QR: opens the patient app (check in or book). A regenerated QR retires the old link.
app.get('/c/:key', (req, res) => {
  if (clinicQrValid(req.params.key)) return res.redirect(302, '/app#/login');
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

app.listen(config.port, () => {
  console.log(`Bharat Doctor on http://localhost:${config.port}  (voice: ${keys.sarvam ? 'Sarvam live' : 'key not set → typed + browser speech'}, understanding: ${keys.llm ? config.llmModel : 'rules'})`);
  startTicker();
});
