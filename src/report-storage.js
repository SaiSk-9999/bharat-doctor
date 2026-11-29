// Report bytes are private. Only authorized application routes and the offline
// backup utility call this store with the owning clinic and patient IDs.
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const connectionString = process.env.BHARAT_REPORT_DATABASE_URL?.trim();
const pool = connectionString ? new pg.Pool({ connectionString, max: 4 }) : null;
pool?.on('error', () => console.warn('An idle report database connection was lost.'));
let ready;

function database() {
  if (!pool) throw new Error('The configured report database is unavailable.');
  ready ??= pool.query(`CREATE TABLE IF NOT EXISTS bharat_report_files (
    id UUID PRIMARY KEY,
    clinic_id BIGINT NOT NULL,
    patient_id BIGINT NOT NULL,
    content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760)
  )`).catch((error) => { ready = null; throw error; });
  return ready.then(() => pool);
}

const remoteId = (ref) => /^pg:([0-9a-f-]{36})$/.exec(ref)?.[1];

export async function writeReport(data, { clinicId, patientId, directory, extension }) {
  const id = randomUUID();
  if (pool) {
    const db = await database();
    await db.query('INSERT INTO bharat_report_files (id, clinic_id, patient_id, content) VALUES ($1, $2, $3, $4)', [id, clinicId, patientId, data]);
    return 'pg:' + id;
  }
  const file = path.join(directory, id + '.' + extension);
  await fs.writeFile(file, data, { flag: 'wx', mode: 0o600 });
  return file;
}

export async function readReport(ref, { clinicId, patientId, directory }) {
  const id = remoteId(ref);
  if (id) {
    const db = await database();
    const result = await db.query('SELECT content FROM bharat_report_files WHERE id = $1 AND clinic_id = $2 AND patient_id = $3', [id, clinicId, patientId]);
    return result.rows[0]?.content ?? null;
  }
  try {
    const root = await fs.realpath(directory);
    const requested = path.resolve(ref);
    const file = await fs.realpath(requested);
    if (path.dirname(file) !== root || path.basename(file) !== path.basename(requested)) return null;
    return await fs.readFile(file);
  } catch (error) {
    if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

export async function discardReport(ref, { clinicId, patientId }) {
  const id = remoteId(ref);
  if (id) {
    const db = await database();
    await db.query('DELETE FROM bharat_report_files WHERE id = $1 AND clinic_id = $2 AND patient_id = $3', [id, clinicId, patientId]);
  } else {
    await fs.rm(ref, { force: true });
  }
}

export async function closeReportStorage() {
  await pool?.end();
}
