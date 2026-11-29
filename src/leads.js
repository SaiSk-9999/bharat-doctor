// Clinic interest registration ("Register your clinic") and the founder's lead list.
// A registration is a contact request only: it never creates a clinic, account, PIN, trial or credit.
// Leads live outside the clinical tables, so the demo reset (wipe) never deletes them.
import crypto from 'node:crypto';
import { all, db, nowISO, one, run, tx } from './db.js';
import { backupLead, restoreLeads } from './leadsBackup.js';

db.exec(`
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  clinic_name TEXT NOT NULL, clinic_key TEXT NOT NULL,
  contact_name TEXT NOT NULL, mobile TEXT NOT NULL,
  city TEXT NOT NULL, locality TEXT NOT NULL,
  doctors TEXT NOT NULL, daily_patients TEXT NOT NULL, contact_pref TEXT NOT NULL,
  email TEXT, specialty TEXT, languages TEXT NOT NULL DEFAULT '[]', current_software TEXT, best_time TEXT, message TEXT,
  consent_version TEXT NOT NULL, consent_at TEXT NOT NULL,
  source TEXT,
  stage TEXT NOT NULL DEFAULT 'new', next_action TEXT, next_date TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS leads_dedupe ON leads (mobile, clinic_key);
CREATE TABLE IF NOT EXISTS lead_activity (
  id INTEGER PRIMARY KEY, lead_id INTEGER NOT NULL REFERENCES leads(id), action TEXT NOT NULL, detail TEXT, at TEXT NOT NULL
);
`);

export const CONSENT_VERSION = 'contact-v1';
export const OPTIONS = {
  doctors: ['1', '2-3', '4-6', '7+'],
  daily_patients: ['<30', '30-60', '60-100', '100+'],
  contact_pref: ['call', 'whatsapp', 'email'],
  languages: ['te', 'hi', 'kn', 'en', 'ta', 'ur', 'other'],
};
export const STAGES = ['new', 'contacted', 'qualified', 'demo_booked', 'met', 'agreed', 'onboarding', 'active', 'follow_up', 'lost'];

export class LeadError extends Error {
  constructor(message, fields = {}, status = 400) { super(message); this.status = status; this.code = 'invalid_lead'; this.fields = fields; }
}

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const keyOf = (name) => clean(name, 120).toLowerCase().replace(/[^a-z0-9ऀ-෿]+/g, '');

// Indian mobile: 10 digits starting 6-9, with optional +91 / 91 / 0 prefix and spaces or dashes.
export function normaliseMobile(v) {
  let d = String(v ?? '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export function validateLead(body = {}) {
  const f = {};
  const out = {
    clinic_name: clean(body.clinic_name, 120),
    contact_name: clean(body.contact_name, 80),
    mobile: normaliseMobile(body.mobile),
    city: clean(body.city, 60),
    locality: clean(body.locality, 80),
    doctors: String(body.doctors ?? ''),
    daily_patients: String(body.daily_patients ?? ''),
    contact_pref: String(body.contact_pref ?? ''),
    email: clean(body.email, 120).toLowerCase() || null,
    specialty: clean(body.specialty, 80) || null,
    languages: Array.isArray(body.languages) ? [...new Set(body.languages.map(String))].filter((l) => OPTIONS.languages.includes(l)) : [],
    current_software: clean(body.current_software, 80) || null,
    best_time: clean(body.best_time, 60) || null,
    message: clean(body.message, 500) || null,
  };
  if (out.clinic_name.length < 2) f.clinic_name = 'Enter the clinic name.';
  if (out.contact_name.length < 2) f.contact_name = 'Enter your name.';
  if (!out.mobile) f.mobile = 'Enter a 10-digit Indian mobile number.';
  if (out.city.length < 2) f.city = 'Enter the city.';
  if (out.locality.length < 2) f.locality = 'Enter the area or locality.';
  if (!OPTIONS.doctors.includes(out.doctors)) f.doctors = 'Choose the number of doctors.';
  if (!OPTIONS.daily_patients.includes(out.daily_patients)) f.daily_patients = 'Choose patients per day.';
  if (!OPTIONS.contact_pref.includes(out.contact_pref)) f.contact_pref = 'Choose how we should contact you.';
  if (out.contact_pref === 'email' && !out.email) f.email = 'Enter an email address, or choose call or WhatsApp.';
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(out.email)) f.email = 'Enter a valid email address.';
  if (body.consent !== true) f.consent = 'Please agree that we may contact you.';
  if (Object.keys(f).length) throw new LeadError('Please check the highlighted fields.', f);
  return out;
}

const newRef = () => 'BD-' + crypto.randomBytes(4).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6).padEnd(6, '7');

// Stores one lead. Same mobile + same clinic name returns the existing reference (idempotent double submit).
export function registerLead(body, { source = null } = {}) {
  const v = validateLead(body);
  const clinicKey = keyOf(v.clinic_name) || v.clinic_name.toLowerCase();
  let newId = null;
  const out = tx(() => {
    const existing = one('SELECT id, ref FROM leads WHERE mobile = ? AND clinic_key = ?', v.mobile, clinicKey);
    if (existing) {
      run('INSERT INTO lead_activity (lead_id, action, detail, at) VALUES (?,?,?,?)', existing.id, 'resubmitted', null, nowISO());
      return { ref: existing.ref, duplicate: true };
    }
    let ref = newRef();
    while (one('SELECT 1 FROM leads WHERE ref = ?', ref)) ref = newRef();
    const now = nowISO();
    const r = run(`INSERT INTO leads (ref, clinic_name, clinic_key, contact_name, mobile, city, locality, doctors, daily_patients, contact_pref,
        email, specialty, languages, current_software, best_time, message, consent_version, consent_at, source, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ref, v.clinic_name, clinicKey, v.contact_name, v.mobile, v.city, v.locality, v.doctors, v.daily_patients, v.contact_pref,
    v.email, v.specialty, JSON.stringify(v.languages), v.current_software, v.best_time, v.message, CONSENT_VERSION, now, source ? clean(source, 80) : null, now, now);
    newId = Number(r.lastInsertRowid);
    run('INSERT INTO lead_activity (lead_id, action, detail, at) VALUES (?,?,?,?)', newId, 'registered', null, now);
    return { ref, duplicate: false };
  });
  // Mirrored to the backup database after the local write commits; never blocks or fails the registration itself.
  if (newId) backupLead(newId).catch(() => {});
  return out;
}

const shape = (l) => ({ ...l, languages: JSON.parse(l.languages || '[]'), clinic_key: undefined });

export function listLeads({ stage = null } = {}) {
  const rows = stage ? all('SELECT * FROM leads WHERE stage = ? ORDER BY id DESC', stage) : all('SELECT * FROM leads ORDER BY id DESC');
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const r of all('SELECT stage, COUNT(*) AS n FROM leads GROUP BY stage')) counts[r.stage] = r.n;
  return { leads: rows.map(shape), counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

export function updateLead(id, body = {}) {
  const lead = one('SELECT * FROM leads WHERE id = ?', id);
  if (!lead) throw new LeadError('Lead not found.', {}, 404);
  const next = {
    stage: body.stage === undefined ? lead.stage : String(body.stage),
    next_action: body.next_action === undefined ? lead.next_action : clean(body.next_action, 200) || null,
    next_date: body.next_date === undefined ? lead.next_date : (/^\d{4}-\d{2}-\d{2}$/.test(String(body.next_date)) ? String(body.next_date) : null),
    notes: body.notes === undefined ? lead.notes : clean(body.notes, 2000) || null,
  };
  if (!STAGES.includes(next.stage)) throw new LeadError('Unknown stage.', { stage: 'Unknown stage.' });
  const out = tx(() => {
    run('UPDATE leads SET stage = ?, next_action = ?, next_date = ?, notes = ?, updated_at = ? WHERE id = ?', next.stage, next.next_action, next.next_date, next.notes, nowISO(), id);
    if (next.stage !== lead.stage) run('INSERT INTO lead_activity (lead_id, action, detail, at) VALUES (?,?,?,?)', id, 'stage', `${lead.stage} → ${next.stage}`, nowISO());
    return shape(one('SELECT * FROM leads WHERE id = ?', id));
  });
  backupLead(id).catch(() => {});
  return out;
}

// Called once at server boot (see server.js). Pulls leads back from the backup database if the
// local file is a fresh, empty restart — see leadsBackup.js for why this is needed on a free host.
export const restoreLeadsFromBackup = restoreLeads;

// Founder access: a server secret (FOUNDER_KEY env). Unset means the founder API does not exist on this server.
export function founderKeyOk(given) {
  const want = process.env.FOUNDER_KEY || '';
  if (want.length < 12) return false;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
