// SQLite persistence (Node's built-in driver: no native build step).
// One file, survives restarts. Path: data/bharat.db (a Docker volume).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'audio'), { recursive: true });

export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'bharat.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');

db.exec(`
CREATE TABLE IF NOT EXISTS clinic (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, address TEXT, logo TEXT, languages TEXT NOT NULL DEFAULT '["te-IN","hi-IN","kn-IN","en-IN"]',
  default_lang TEXT NOT NULL DEFAULT 'te-IN', setup_done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, speciality TEXT, reg_no TEXT,
  slot_minutes INTEGER NOT NULL DEFAULT 15, active INTEGER NOT NULL DEFAULT 1, color TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id), date TEXT NOT NULL,
  start TEXT NOT NULL, end TEXT NOT NULL, reason TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL, removed_at TEXT
);
CREATE TABLE IF NOT EXISTS doctor_status (
  doctor_id INTEGER NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, delay_min INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL, PRIMARY KEY (doctor_id, date)
);
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','doctor','desk')),
  doctor_id INTEGER REFERENCES doctors(id), pin_hash TEXT NOT NULL, failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS staff_sessions (token TEXT PRIMARY KEY, staff_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kiosk_devices (token TEXT PRIMARY KEY, created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS phones (
  phone TEXT NOT NULL, pin_hash TEXT, pin_plain_once TEXT, failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0, first_login_at TEXT,
  clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id),
  PRIMARY KEY (clinic_id, phone)
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY, phone TEXT, name TEXT NOT NULL, age INTEGER, gender TEXT,
  lang TEXT NOT NULL DEFAULT 'en-IN', conditions TEXT, allergies TEXT, allergies_status TEXT NOT NULL DEFAULT 'unknown',
  medicines TEXT NOT NULL DEFAULT '[]', reminder_times TEXT NOT NULL DEFAULT '{"m":"08:00","a":"14:00","n":"21:00"}',
  created_at TEXT NOT NULL,
  clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id),
  FOREIGN KEY (clinic_id, phone) REFERENCES phones(clinic_id, phone)
);
CREATE INDEX IF NOT EXISTS patients_phone ON patients(phone);
CREATE TABLE IF NOT EXISTS patient_sessions (
  token TEXT PRIMARY KEY, phone TEXT NOT NULL, patient_id INTEGER, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)
);
CREATE TABLE IF NOT EXISTS handoffs (
  token TEXT PRIMARY KEY, patient_id INTEGER NOT NULL, appointment_id INTEGER, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctors(id), patient_id INTEGER NOT NULL REFERENCES patients(id),
  date TEXT NOT NULL, time TEXT NOT NULL, token_no INTEGER NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL,
  red_flag TEXT, needs_confirmation INTEGER NOT NULL DEFAULT 0, moved_from TEXT, move_reason TEXT, cancel_reason TEXT,
  created_at TEXT NOT NULL, checked_in_at TEXT, started_at TEXT, ended_at TEXT, glance_opened_at TEXT, turn_near_sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS appt_day ON appointments(date, doctor_id);
CREATE TABLE IF NOT EXISTS intakes (
  id INTEGER PRIMARY KEY, appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  complaint TEXT, duration TEXT, medicines TEXT NOT NULL DEFAULT '[]', allergies TEXT, allergies_status TEXT NOT NULL DEFAULT 'unknown',
  transcript TEXT NOT NULL DEFAULT '[]', lang TEXT, unsure TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vitals (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, appointment_id INTEGER, bp_sys INTEGER, bp_dia INTEGER,
  sugar INTEGER, weight REAL, source TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prescriptions (
  id INTEGER PRIMARY KEY, appointment_id INTEGER NOT NULL, patient_id INTEGER NOT NULL, doctor_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL CHECK (status IN ('draft','approved','superseded')),
  items TEXT NOT NULL DEFAULT '[]', advice TEXT, tests TEXT, follow_up_date TEXT, diagnosis_note TEXT,
  dictation TEXT, approved_by INTEGER, approved_at TEXT, start_date TEXT,
  voice_lang TEXT, voice_text TEXT, voice_status TEXT, voice_file TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, appointment_id INTEGER, author_id INTEGER, text TEXT NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT, file TEXT, mime TEXT, size INTEGER,
  transcript TEXT, source TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, opened_at TEXT
);
CREATE TABLE IF NOT EXISTS dose_logs (
  id INTEGER PRIMARY KEY, rx_id INTEGER NOT NULL, item INTEGER NOT NULL, date TEXT NOT NULL, slot TEXT NOT NULL,
  taken_at INTEGER NOT NULL, UNIQUE (rx_id, item, date, slot)
);
CREATE TABLE IF NOT EXISTS refills (id INTEGER PRIMARY KEY, rx_id INTEGER NOT NULL, item INTEGER NOT NULL, quantity REAL NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}', dedupe TEXT UNIQUE, created_at TEXT NOT NULL, read_at TEXT, resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS call_list (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, appointment_id INTEGER, message TEXT NOT NULL,
  created_at TEXT NOT NULL, called_at TEXT, called_by INTEGER
);
CREATE TABLE IF NOT EXISTS staff_alerts (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}',
  doctor_id INTEGER, created_at TEXT NOT NULL, ack_at TEXT, ack_by INTEGER
);
CREATE TABLE IF NOT EXISTS consult_sessions (
  id INTEGER PRIMARY KEY, appointment_id INTEGER NOT NULL, patient_id INTEGER NOT NULL, doctor_id INTEGER NOT NULL,
  consent_by INTEGER NOT NULL, consent_at TEXT NOT NULL, status TEXT NOT NULL,
  segments TEXT NOT NULL DEFAULT '[]', draft TEXT, gen_key TEXT, note_id INTEGER, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS voice_plays (id INTEGER PRIMARY KEY, rx_id INTEGER NOT NULL, at TEXT NOT NULL, where_ TEXT);
CREATE TABLE IF NOT EXISTS patient_updates (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, lang TEXT,
  data TEXT NOT NULL DEFAULT '{}', red_flag TEXT, created_by TEXT, created_at TEXT NOT NULL, seen_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, role TEXT, intent TEXT, outcome TEXT, ms INTEGER, meta TEXT NOT NULL DEFAULT '{}', at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, actor TEXT NOT NULL, role TEXT, action TEXT NOT NULL, entity TEXT, entity_id INTEGER,
  before TEXT, after TEXT, at TEXT NOT NULL
);
`);

// Rebuild legacy tables whose old constraints cannot be removed with ALTER TABLE.
function removeLegacyConstraint(table, constraint) {
  const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?");
  if (!constraint.test(schema.get(table).sql)) return;
  const replacement = table + '_upgrade';
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const sql = schema.get(table).sql;
    if (constraint.test(sql)) {
      const dependents = db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND type IN ('index','trigger') AND sql IS NOT NULL").all(table);
      const tableName = new RegExp(`^CREATE TABLE (?:"${table}"|${table})(?=\\s|\\()`, 'i');
      db.exec(sql.replace(tableName, 'CREATE TABLE ' + replacement).replace(constraint, ''));
      db.exec(`INSERT INTO ${replacement} SELECT * FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${replacement} RENAME TO ${table};`);
      for (const entry of dependents) db.exec(entry.sql);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error(`${table} migration failed foreign key check`);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
removeLegacyConstraint('clinic', /\s+CHECK\s*\(\s*id\s*=\s*1\s*\)/i);

// Additive migrations for databases created before a column existed.
const hasCol = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
for (const field of ['pulse', 'temperature_c', 'spo2', 'respiratory_rate', 'height_cm']) {
  if (!hasCol('vitals', field)) db.exec(`ALTER TABLE vitals ADD COLUMN ${field} REAL`);
}
if (!hasCol('staff', 'mobile')) db.exec('ALTER TABLE staff ADD COLUMN mobile TEXT');
// real_data = 1 marks a clinic holding real patient records: the demo OTP is then refused.
// Optional clinic-specific voice allowance; legacy and keyless demo stay unmetered.
if (!hasCol('clinic', 'voice_credits')) db.exec('ALTER TABLE clinic ADD COLUMN voice_credits INTEGER CHECK (voice_credits IS NULL OR voice_credits >= 0)');
if (!hasCol('clinic', 'voice_topup_requested_at')) db.exec('ALTER TABLE clinic ADD COLUMN voice_topup_requested_at TEXT');
if (!hasCol('clinic', 'real_data')) db.exec('ALTER TABLE clinic ADD COLUMN real_data INTEGER NOT NULL DEFAULT 0');
if (!hasCol('clinic', 'lead_ref')) db.exec('ALTER TABLE clinic ADD COLUMN lead_ref TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS clinic_lead_ref ON clinic(lead_ref) WHERE lead_ref IS NOT NULL');
if (!hasCol('staff', 'must_change_pin')) db.exec('ALTER TABLE staff ADD COLUMN must_change_pin INTEGER NOT NULL DEFAULT 0');

// ---------- Multi-clinic foundation (5.0 priority 1, first slice) ----------
// clinic_id scopes the clinic's own operational data: which doctors/staff it has, which
// appointments and bills belong to it. Existing rows default to clinic 1, so nothing already
// seeded moves or breaks.
// Clinical and operational routes still require their own authorization audit before pilot.
if (!hasCol('doctors', 'clinic_id')) db.exec('ALTER TABLE doctors ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)');
if (!hasCol('staff', 'clinic_id')) db.exec('ALTER TABLE staff ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)');
if (!hasCol('patients', 'clinic_id')) db.exec('ALTER TABLE patients ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)');
if (!hasCol('appointments', 'clinic_id')) db.exec('ALTER TABLE appointments ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)');
// Upgrade a pre-5.0 global phone registry without copying its credentials to another clinic.
// Keep original patient IDs (clinical tables reference them). Old sessions are revoked because
// their authentication was not tenant-bound. Other tenants must issue their own PIN or verify OTP.
// Preserve historical alerts when ownership is recoverable from a linked record.
if (!hasCol('staff_alerts', 'clinic_id')) {
  db.exec(`BEGIN;
    ALTER TABLE staff_alerts ADD COLUMN clinic_id INTEGER REFERENCES clinic(id);
    UPDATE staff_alerts SET clinic_id = COALESCE(
      (SELECT clinic_id FROM appointments WHERE id = json_extract(CASE WHEN json_valid(staff_alerts.data) THEN staff_alerts.data END, '$.appointmentId')),
      (SELECT clinic_id FROM patients WHERE id = json_extract(CASE WHEN json_valid(staff_alerts.data) THEN staff_alerts.data END, '$.patientId')),
      (SELECT clinic_id FROM doctors WHERE id = staff_alerts.doctor_id),
      (SELECT MIN(id) FROM clinic HAVING COUNT(*) = 1)
    );
    COMMIT;`);
}
// Unattributed historical rows remain available for offline review. Only a single-clinic
// database gives us enough context to attribute its old audit and telemetry rows.
for (const table of ['audit', 'events']) {
  if (!hasCol(table, 'clinic_id')) {
    db.exec(`BEGIN;
      ALTER TABLE ${table} ADD COLUMN clinic_id INTEGER;
      UPDATE ${table} SET clinic_id = (SELECT MIN(id) FROM clinic HAVING COUNT(*) = 1);
      COMMIT;`);
  }
}
if (!hasCol('phones', 'clinic_id')) {
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE phones_v5 (
        phone TEXT NOT NULL, pin_hash TEXT, pin_plain_once TEXT, failed INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER NOT NULL DEFAULT 0, first_login_at TEXT,
        clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id), PRIMARY KEY (clinic_id, phone)
      );
      INSERT INTO phones_v5 (phone,pin_hash,pin_plain_once,failed,locked_until,first_login_at,clinic_id)
        SELECT ph.phone,ph.pin_hash,ph.pin_plain_once,ph.failed,ph.locked_until,ph.first_login_at,1 FROM phones ph
        WHERE EXISTS (SELECT 1 FROM patients p WHERE p.phone = ph.phone AND p.clinic_id = 1)
          AND NOT EXISTS (SELECT 1 FROM patients p WHERE p.phone = ph.phone AND p.clinic_id != 1);
      INSERT OR IGNORE INTO phones_v5 (clinic_id,phone) SELECT DISTINCT clinic_id,phone FROM patients;
      CREATE TABLE patients_v5 (
        id INTEGER PRIMARY KEY, phone TEXT, name TEXT NOT NULL, age INTEGER, gender TEXT,
        lang TEXT NOT NULL DEFAULT 'en-IN', conditions TEXT, allergies TEXT, allergies_status TEXT NOT NULL DEFAULT 'unknown',
        medicines TEXT NOT NULL DEFAULT '[]', reminder_times TEXT NOT NULL DEFAULT '{"m":"08:00","a":"14:00","n":"21:00"}',
        created_at TEXT NOT NULL, clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id),
        FOREIGN KEY (clinic_id, phone) REFERENCES phones(clinic_id,phone)
      );
      INSERT INTO patients_v5 (id,phone,name,age,gender,lang,conditions,allergies,allergies_status,medicines,reminder_times,created_at,clinic_id)
        SELECT id,phone,name,age,gender,lang,conditions,allergies,allergies_status,medicines,reminder_times,created_at,clinic_id FROM patients;
      DROP TABLE patients;
      DROP TABLE phones;
      ALTER TABLE phones_v5 RENAME TO phones;
      ALTER TABLE patients_v5 RENAME TO patients;
      CREATE INDEX patients_phone ON patients(phone);
      DELETE FROM patient_sessions;
      DELETE FROM handoffs;
    `);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Tenant phone migration failed foreign key check');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
removeLegacyConstraint('patients', /(?<=\bphone\s+TEXT)\s+NOT NULL\b/i);
if (!hasCol('patient_sessions', 'clinic_id')) db.exec('ALTER TABLE patient_sessions ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id); DELETE FROM patient_sessions;');
db.exec('CREATE INDEX IF NOT EXISTS patients_clinic_phone ON patients(clinic_id,phone)');

// A unique, URL-safe handle for /clinic/:slug links - discovery/routing only (see src/routes/public.js),
// never used for authorization by itself. SQLite's ALTER TABLE ADD COLUMN can't carry a UNIQUE
// constraint directly, so the column and its uniqueness are added as two separate statements.
if (!hasCol('clinic', 'slug')) db.exec('ALTER TABLE clinic ADD COLUMN slug TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS clinic_slug ON clinic(slug)');
// Disposable evaluator workspaces, separate from the shared demo and all real clinics.
db.exec(`CREATE TABLE IF NOT EXISTS experience_sessions (
  token_hash TEXT PRIMARY KEY, clinic_id INTEGER NOT NULL UNIQUE REFERENCES clinic(id),
  doctor_id INTEGER NOT NULL, desk_id INTEGER NOT NULL, clinician_id INTEGER NOT NULL, owner_id INTEGER NOT NULL,
  patient_id INTEGER, appointment_id INTEGER, revisit_id INTEGER, scenario_date TEXT NOT NULL,
  slot_time TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'patient', pending TEXT,
  delay_result TEXT, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, ip_hash TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0
)`);

// Backfill: any clinic without a slug yet (created before the column existed, or just seeded -
// seed() runs after this module loads) gets one derived from its name, so every clinic has a
// working /clinic/:slug link, not just newly created ones. Called again after seed() in server.js.
export function ensureClinicSlugs() {
  for (const c of db.prepare('SELECT id, name FROM clinic WHERE slug IS NULL').all()) {
    let base = String(c.name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clinic';
    let slug = base; let n = 1;
    while (db.prepare('SELECT 1 FROM clinic WHERE slug = ? AND id != ?').get(slug, c.id)) slug = `${base}-${++n}`;
    db.prepare('UPDATE clinic SET slug = ? WHERE id = ?').run(slug, c.id);
  }
}
ensureClinicSlugs();

export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

let depth = 0;
// Runs fn atomically. Nested calls join the outer transaction.
export function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

export const nowISO = () => new Date().toISOString();
export const json = (s, fallback = null) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};

// Who did what, when, before/after. Called for every staff mutation.
export function audit(actor, action, entity, entityId, before, after) {
  run(
    'INSERT INTO audit (actor, role, action, entity, entity_id, before, after, at, clinic_id) VALUES (?,?,?,?,?,?,?,?,?)',
    actor?.name || String(actor || 'system'),
    actor?.role || null,
    action,
    entity || null,
    entityId ?? null,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
    nowISO(),
    actor?.clinic_id ?? null,
  );
}

// Measured product events (voice commands, kiosk completions, vitals source). Never patient content.
export function track(kind, { role = null, intent = null, outcome = null, ms = null, meta = {}, clinicId = null } = {}) {
  run('INSERT INTO events (kind, role, intent, outcome, ms, meta, at, clinic_id) VALUES (?,?,?,?,?,?,?,?)', kind, role, intent, outcome, ms, JSON.stringify(meta), nowISO(), clinicId);
}

export function wipe() {
  // Optional modules may own rows referencing visits or clinics. Delete children first.
  // Leads are independent of demo encounters and survive a reset.
  for (const table of ['ai_threads', 'ai_knowledge_entries', 'payments', 'bill_items', 'bills', 'visit_codes', 'otp_challenges']) {
    if (one("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table)) run(`DELETE FROM ${table}`);
  }
  for (const t of ['consult_sessions', 'events', 'patient_updates', 'voice_plays', 'staff_alerts', 'call_list', 'notices', 'refills', 'dose_logs', 'uploads', 'notes',
    'prescriptions', 'vitals', 'intakes', 'appointments', 'handoffs', 'patient_sessions', 'patients', 'phones',
    'kiosk_devices', 'staff_sessions', 'experience_sessions', 'staff', 'doctor_status', 'blocks', 'sessions', 'doctors', 'clinic', 'audit']) {
    run(`DELETE FROM ${t}`);
  }
  for (const dir of ['uploads', 'audio']) {
    for (const f of fs.readdirSync(path.join(DATA_DIR, dir))) fs.rmSync(path.join(DATA_DIR, dir, f), { force: true });
  }
}
