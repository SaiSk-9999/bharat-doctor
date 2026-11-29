// Free-tier safety net for "Register your clinic" leads.
//
// Why this exists: Render's free web service has no persistent disk, so the whole SQLite file
// (src/db.js) — fictional demo data AND real clinic registrations alike — is wiped and re-seeded
// on every restart (a redeploy, or just the free instance sleeping and waking up). That's fine for
// the fictional demo; it is NOT fine for a real visitor's "Register your clinic" submission, which
// is the one piece of real-world data this app collects. This module mirrors every lead to a small,
// separate Postgres database (Render's free tier, $0/month, expires after 30 days — plenty for a
// hackathon submission, revisit before then) and restores them into the fresh SQLite file on boot.
//
// Entirely optional: with no LEADS_DATABASE_URL set, every function here is a no-op, so local dev,
// tests and a server with no linked database behave exactly as before this file existed. A mirror
// write failure never blocks or fails the lead registration itself — it's best-effort durability,
// not a new hard dependency.
import pg from 'pg';
import { all, run } from './db.js';

const url = (process.env.LEADS_DATABASE_URL || '').trim();
const pool = url ? new pg.Pool({ connectionString: url, max: 3, ssl: /render\.com/.test(url) ? { rejectUnauthorized: false } : false }) : null;

let ready = null;
function ensureSchema() {
  if (!pool) return Promise.resolve(false);
  if (!ready) {
    ready = pool.query(`
      CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE,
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
      CREATE TABLE IF NOT EXISTS lead_activity (
        id INTEGER PRIMARY KEY, lead_id INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT, at TEXT NOT NULL
      );
    `).then(() => true).catch((err) => { console.warn('[leadsBackup] schema setup failed:', err.message); ready = null; return false; });
  }
  return ready;
}

const COLS = ['id', 'ref', 'clinic_name', 'clinic_key', 'contact_name', 'mobile', 'city', 'locality', 'doctors', 'daily_patients', 'contact_pref',
  'email', 'specialty', 'languages', 'current_software', 'best_time', 'message', 'consent_version', 'consent_at', 'source',
  'stage', 'next_action', 'next_date', 'notes', 'created_at', 'updated_at'];

// Mirrors one lead row after it's written locally. Never throws into the caller: a backup hiccup
// must never fail or delay a real visitor's registration.
export async function backupLead(id) {
  if (!pool) return;
  try {
    if (!(await ensureSchema())) return;
    const row = one_(id);
    if (!row) return;
    const vals = COLS.map((c) => row[c]);
    const placeholders = COLS.map((_, i) => `$${i + 1}`).join(',');
    const sets = COLS.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(',');
    await pool.query(`INSERT INTO leads (${COLS.join(',')}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${sets}`, vals);
  } catch (err) { console.warn('[leadsBackup] mirror failed (lead kept locally only):', err.message); }
}

function one_(id) { return all('SELECT * FROM leads WHERE id = ?', id)[0] || null; }

// Called once at boot. If the local leads table is empty (a fresh restart) and the backup has rows,
// pulls them back in so a restart never actually loses a real registration — only the fictional
// demo data resets.
export async function restoreLeads() {
  if (!pool) return;
  try {
    if (all('SELECT 1 FROM leads LIMIT 1').length) return; // already has rows: nothing to restore
    if (!(await ensureSchema())) return;
    const { rows } = await pool.query(`SELECT ${COLS.join(',')} FROM leads ORDER BY id`);
    if (!rows.length) return;
    for (const r of rows) {
      run(`INSERT OR IGNORE INTO leads (${COLS.join(',')}) VALUES (${COLS.map(() => '?').join(',')})`, ...COLS.map((c) => r[c]));
    }
    console.log(`[leadsBackup] restored ${rows.length} lead(s) from the backup database after a restart.`);
  } catch (err) { console.warn('[leadsBackup] restore failed (starting with no leads):', err.message); }
}
