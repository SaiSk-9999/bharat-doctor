// Public "Register your clinic" endpoint + the founder's lead list (secret-key protected).
import express from 'express';
import { founderKeyOk, LeadError, listLeads, registerLead, STAGES, updateLead } from '../leads.js';
import { createClinic } from '../clinic.js';
import { all } from '../db.js';
import { grantVoiceCredits } from '../voice-credits.js';
import { AppError } from '../schedule.js';

const r = express.Router();

// Rate limit: 5 registrations per IP per hour, 200 per hour for the whole server (in memory).
const hits = new Map();
let globalHits = [];
const HOUR = 3600_000;
export function allowLead(ip, now = Date.now()) {
  globalHits = globalHits.filter((t) => now - t < HOUR);
  const list = (hits.get(ip) || []).filter((t) => now - t < HOUR);
  if (list.length >= 5 || globalHits.length >= 200) { hits.set(ip, list); return false; }
  list.push(now); hits.set(ip, list); globalHits.push(now);
  if (hits.size > 5000) hits.clear();
  return true;
}
export const resetLeadLimits = () => { hits.clear(); globalHits = []; };

r.post('/leads', (req, res, next) => {
  try {
    const b = req.body || {};
    // Bot checks: a hidden "website" field humans never fill, and a form filled in under 3 seconds.
    const started = Number(b.started_at);
    const bot = (b.website && String(b.website).trim()) || (started && Date.now() - started < 3000);
    if (bot) return res.status(202).json({ ok: true, ref: null, message: 'Thanks for registering.' });
    if (!allowLead(req.ip || 'unknown')) return res.status(429).json({ error: 'Too many registrations from this network. Please try again in an hour.', code: 'rate_limited', retryInSec: 3600 });
    const out = registerLead(b, { source: b.source });
    res.status(out.duplicate ? 200 : 201).json({ ok: true, ref: out.ref, duplicate: out.duplicate, message: 'Thanks for registering. Our team will contact you on your preferred channel.' });
  } catch (e) {
    if (e instanceof LeadError) return res.status(e.status).json({ error: e.message, code: e.code, fields: e.fields });
    next(e);
  }
});

// Founder lead list. Without FOUNDER_KEY on the server, these routes do not exist (404).
function founderOnly(req, res, next) {
  if (!process.env.FOUNDER_KEY) return res.status(404).json({ error: 'Not found.' });
  if (!founderKeyOk(req.get('x-founder-key'))) return res.status(401).json({ error: 'Founder key required.', code: 'founder_key' });
  res.setHeader('Cache-Control', 'no-store');
  next();
}
r.get('/founder/leads', founderOnly, (req, res) => {
  const stage = STAGES.includes(req.query.stage) ? req.query.stage : null;
  res.json({ ...listLeads({ stage }), stages: STAGES });
});
r.patch('/founder/leads/:id', founderOnly, (req, res, next) => {
  try { res.json({ ok: true, lead: updateLead(Number(req.params.id), req.body || {}) }); }
  catch (e) { if (e instanceof LeadError) return res.status(e.status).json({ error: e.message, code: e.code, fields: e.fields }); next(e); }
});
// Clinic provisioning (5.0 priority 1): the founder creates a new, independent, clinic-scoped
// tenant - this never happens from public sign-up. The new clinic's owner still has to be set up
// as staff separately (today, by someone with direct database/ops access - no admin UI for that
// yet; tracked as a remaining gap, not hidden).
r.post('/founder/clinics', founderOnly, (req, res, next) => {
  try { res.json({ ok: true, clinic: createClinic(req.body?.name, { name: 'Founder', role: 'founder' }) }); }
  catch (e) { if (e instanceof AppError) return res.status(e.status).json({ error: e.message, code: e.code }); next(e); }
});

// Explicit founder allocation/top-ups. No checkout and no payment is implied.
r.get('/founder/voice-credits', founderOnly, (req, res) => res.json({
  clinics: all('SELECT id, name, slug, voice_credits AS remaining, voice_topup_requested_at AS requestedAt FROM clinic ORDER BY name'),
}));
r.post('/founder/voice-credits/:id/grant', founderOnly, (req, res, next) => {
  try { res.json({ ok: true, credits: grantVoiceCredits(Number(req.params.id), req.body?.amount) }); }
  catch (e) { if (e instanceof AppError) return res.status(e.status).json({ error: e.message, code: e.code }); next(e); }
});

export default r;
