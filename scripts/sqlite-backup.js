// Run with the app stopped to keep the database and its referenced files consistent.
import fs from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { readReport, closeReportStorage } from '../src/report-storage.js';

const [command, sourceArg, targetArg, mediaArg] = process.argv.slice(2);
if (!['backup', 'restore'].includes(command) || !sourceArg || !targetArg) {
  throw new Error('Usage: sqlite-backup.js backup <database> <new-bundle-dir> [media-dir] | restore <bundle-dir> <new-data-dir>');
}
const source = path.resolve(sourceArg);
const target = path.resolve(targetArg);
const originalDb = command === 'backup' ? source : path.join(source, 'bharat.db');
const mediaRoot = command === 'backup' ? path.resolve(mediaArg || path.dirname(source)) : source;

function verify(db) {
  const integrity = db.prepare('PRAGMA integrity_check').all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) {
    throw new Error('Database integrity or foreign key validation failed.');
  }
}

const sourceDb = new DatabaseSync(originalDb, { readOnly: true });
let created = false;
try {
  fs.mkdirSync(target, { mode: 0o700 });
  created = true;
  const targetDb = path.join(target, 'bharat.db');
  await backup(sourceDb, targetDb);
  fs.chmodSync(targetDb, 0o600);
  const copy = new DatabaseSync(targetDb);
  try {
    verify(copy);
    for (const [table, column, directory] of [['uploads', 'file', 'uploads'], ['prescriptions', 'voice_file', 'audio']]) {
      const root = path.join(mediaRoot, directory);
      const output = path.join(target, directory);
      fs.mkdirSync(output, { mode: 0o700 });
      const update = copy.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`);
      for (const row of copy.prepare(`SELECT id, ${column} AS filename FROM ${table} WHERE ${column} IS NOT NULL`).all()) {
        if (command === 'backup' && table === 'uploads' && row.filename.startsWith('pg:')) {
          const owner = copy.prepare(`SELECT p.id AS patientId, p.clinic_id AS clinicId, u.mime
            FROM uploads u JOIN patients p ON p.id = u.patient_id WHERE u.id = ?`).get(row.id);
          const data = owner && await readReport(row.filename, { ...owner, directory: root });
          if (!data) throw new Error(`Missing database document in uploads row ${row.id}.`);
          const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'application/pdf': 'pdf' }[owner.mime] || 'bin';
          const destination = path.join(output, `database-report-${row.id}.${extension}`);
          fs.writeFileSync(destination, data, { mode: 0o600, flag: 'wx' });
          update.run(path.relative(target, destination), row.id);
          continue;
        }
        const file = command === 'backup' ? path.resolve(row.filename) : path.resolve(mediaRoot, row.filename);
        if (path.dirname(file) !== root || fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) {
          throw new Error(`Unsafe media reference in ${table} row ${row.id}.`);
        }
        const destination = path.join(output, path.basename(file));
        if (!fs.existsSync(destination)) {
          fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL);
          fs.chmodSync(destination, 0o600);
        }
        update.run(command === 'backup' ? path.relative(target, destination) : destination, row.id);
      }
    }
    if (command === 'restore') {
      // Session and one-time credential state must not become valid again after rollback.
      for (const table of ['staff_sessions', 'patient_sessions', 'kiosk_devices', 'handoffs', 'otp_challenges', 'visit_codes']) {
        if (copy.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)) copy.exec(`DELETE FROM ${table}`);
      }
    }
    verify(copy);
  } finally {
    copy.close();
  }
  process.stdout.write(`${command} verified\n`);
} catch (error) {
  if (created) fs.rmSync(target, { recursive: true, force: true });
  throw error;
} finally {
  sourceDb.close();
  await closeReportStorage();
}
