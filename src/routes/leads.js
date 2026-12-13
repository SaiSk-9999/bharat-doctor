// Public "Register your clinic" endpoint + the founder's lead list (secret-key protected).
import express from 'express';
import { founderKeyOk, LeadError, listLeads, registerLead, STAGES, updateLead } from '../leads.js';
import { createClinic, saveStaff } from '../clinic.js';
import { all, audit, nowISO, one, run, tx } from '../db.js';
import { grantVoiceCredits } from '../voice-credits.js';
import { AppError } from '../schedule.js';
import { backupLead } from '../leadsBackup.js';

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
  const result = listLeads({ stage });
  const clinics = new Map(all('SELECT id, slug, lead_ref FROM clinic WHERE lead_ref IS NOT NULL').map((clinic) => [clinic.lead_ref, clinic]));
  res.json({ ...result, leads: result.leads.map((lead) => ({ ...lead, clinic: clinics.get(lead.ref) || null })), stages: STAGES });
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

// Founder-assisted bootstrap. A duplicate request returns the same clinic and never resets a PIN.
r.post('/founder/leads/:id/provision', founderOnly, (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const result = tx(() => {
      const lead = one('SELECT ref, clinic_name, stage FROM leads WHERE id = ?', id);
      if (!lead) throw new AppError('lead_not_found', 'Lead not found.', 404);
      const existing = one('SELECT id, slug FROM clinic WHERE lead_ref = ?', lead.ref);
      if (existing) return { clinic: existing, created: false };
      if (lead.stage !== 'agreed') throw new AppError('lead_not_agreed', 'Review the lead and set its stage to Agreed before provisioning.', 409);
      const pin = String(req.body?.pin || '');
      const ownerName = String(req.body?.ownerName || '').trim();
      if (!ownerName || ownerName.length > 100) throw new AppError('bad_name', 'Enter the first owner’s name.');
      if (!/^\d{4}$/.test(pin) || /^(\d)\1{3}$/.test(pin) || ['1234', '4321', '0123', '9876'].includes(pin)) {
        throw new AppError('weak_pin', 'Choose a temporary four-digit PIN without a common sequence.');
      }
      const founder = { name: 'Founder', role: 'founder' };
      const clinic = createClinic(lead.clinic_name, founder);
      // A founder-provisioned clinic is a pilot tenant. Demo OTP must be disabled from creation.
      run('UPDATE clinic SET lead_ref = ?, real_data = 1 WHERE id = ?', lead.ref, clinic.id);
      saveStaff({ name: ownerName, role: 'owner', pin }, { ...founder, clinic_id: clinic.id }, clinic.id);
      const now = nowISO();
      run("UPDATE leads SET stage = 'onboarding', updated_at = ? WHERE id = ?", now, id);
      run("INSERT INTO lead_activity (lead_id, action, detail, at) VALUES (?, 'stage', 'agreed → onboarding', ?)", id, now);
      audit({ ...founder, clinic_id: clinic.id }, 'clinic.first_owner_provisioned', 'clinic', clinic.id, null, { leadRef: lead.ref });
      return { clinic: { id: clinic.id, slug: clinic.slug }, created: true };
    });
    if (result.created) backupLead(id).catch(() => {});
    res.status(result.created ? 201 : 200).json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof AppError) return res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  }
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
