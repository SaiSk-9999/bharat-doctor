import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

test('SQLite backup restores IDs and linked files into a fresh directory and revokes sessions', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bharat-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, 'input');
  const bundle = path.join(root, 'bundle');
  const restored = path.join(root, 'restored');
  const dbPath = path.join(input, 'bharat.db');
  fs.mkdirSync(path.join(input, 'uploads'), { recursive: true });
  const pdf = path.join(input, 'uploads', 'fixture.pdf');
  fs.writeFileSync(pdf, '%PDF-fixture');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE patients(id INTEGER PRIMARY KEY);
    CREATE TABLE uploads(id INTEGER PRIMARY KEY, patient_id INTEGER REFERENCES patients(id), file TEXT);
    CREATE TABLE prescriptions(id INTEGER PRIMARY KEY, patient_id INTEGER REFERENCES patients(id), voice_file TEXT);
    CREATE TABLE patient_sessions(token TEXT PRIMARY KEY);
    INSERT INTO patients VALUES (42);
    INSERT INTO prescriptions VALUES (15, 42, NULL);
    INSERT INTO patient_sessions VALUES ('fixture-session');
  `);
  db.prepare('INSERT INTO uploads VALUES (7, 42, ?)').run(pdf);
  db.close();

  const command = (...args) => spawnSync(process.execPath, ['scripts/sqlite-backup.js', ...args], { encoding: 'utf8' });
  let result = command('backup', dbPath, bundle);
  assert.equal(result.status, 0, result.stderr);
  result = command('restore', bundle, restored);
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(command('restore', bundle, restored).status, 0);
  const copy = new DatabaseSync(path.join(restored, 'bharat.db'), { readOnly: true });
  try {
    const row = copy.prepare('SELECT * FROM uploads WHERE id = 7').get();
    assert.equal(row.patient_id, 42);
    assert.equal(row.file, path.join(restored, 'uploads', 'fixture.pdf'));
    assert.equal(fs.readFileSync(row.file, 'utf8'), '%PDF-fixture');
    assert.equal(copy.prepare('SELECT patient_id FROM prescriptions WHERE id = 15').get().patient_id, 42);
    assert.equal(copy.prepare('SELECT count(*) AS count FROM patient_sessions').get().count, 0);
    assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    copy.close();
  }
});
