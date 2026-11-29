// Reopen a legacy SQLite file in a separate process. Verify records and IDs survive a
// transactional migration, but previously shared credentials/sessions are not inherited.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

test('old phone registry migrates atomically; shared credentials and sessions are revoked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-tenant-upgrade-'));
  try {
    const file = path.join(dir, 'legacy.db');
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE clinic(id INTEGER PRIMARY KEY,name TEXT NOT NULL,address TEXT,logo TEXT,languages TEXT NOT NULL DEFAULT '[]',default_lang TEXT NOT NULL DEFAULT 'en-IN',setup_done INTEGER NOT NULL DEFAULT 0);
      INSERT INTO clinic(id,name) VALUES(1,'A'),(2,'B');
      CREATE TABLE phones(phone TEXT PRIMARY KEY,pin_hash TEXT,pin_plain_once TEXT,failed INTEGER NOT NULL DEFAULT 0,locked_until INTEGER NOT NULL DEFAULT 0,first_login_at TEXT);
      INSERT INTO phones(phone,pin_hash) VALUES('9876543210','legacy-shared'),('9876543211','legacy-only-a');
      CREATE TABLE patients(id INTEGER PRIMARY KEY,phone TEXT NOT NULL REFERENCES phones(phone),name TEXT NOT NULL,age INTEGER,gender TEXT,lang TEXT NOT NULL DEFAULT 'en-IN',conditions TEXT,allergies TEXT,allergies_status TEXT NOT NULL DEFAULT 'unknown',medicines TEXT NOT NULL DEFAULT '[]',reminder_times TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL,clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id));
      INSERT INTO patients(id,phone,name,created_at,clinic_id) VALUES (41,'9876543210','A shared','2026-01-01',1),(42,'9876543210','B shared','2026-01-01',2),(43,'9876543211','Only A','2026-01-01',1);
      CREATE TABLE patient_sessions(token TEXT PRIMARY KEY,phone TEXT NOT NULL,patient_id INTEGER,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
      INSERT INTO patient_sessions VALUES('old','9876543210',41,1,9999999999999);
      CREATE TABLE handoffs(token TEXT PRIMARY KEY,patient_id INTEGER NOT NULL,appointment_id INTEGER,expires_at INTEGER NOT NULL,used_at INTEGER);
      INSERT INTO handoffs VALUES('old-qr',41,NULL,9999999999999,NULL);
      CREATE TABLE linked_record(id INTEGER PRIMARY KEY,patient_id INTEGER REFERENCES patients(id));
      INSERT INTO linked_record VALUES(1,42);
    `);
    db.close();
    const modulePath = pathToFileURL(path.resolve('src/db.js')).href;
    const child = spawnSync(process.execPath,['--input-type=module','-e',`import {db,all} from '${modulePath}';console.log(JSON.stringify({patients:all('SELECT id,phone,clinic_id FROM patients ORDER BY id'),phones:all('SELECT clinic_id,phone,pin_hash FROM phones ORDER BY clinic_id,phone'),sessions:all('SELECT * FROM patient_sessions'),handoffs:all('SELECT * FROM handoffs'),linked:all('SELECT * FROM linked_record'),fk:all('PRAGMA foreign_key_check')}));db.close();`],{env:{...process.env,DATA_DIR:dir,DB_FILE:file},encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
    const got=JSON.parse(child.stdout);
    assert.deepEqual(got.patients.map(x=>x.id),[41,42,43]);
    assert.deepEqual(got.phones.map(x=>x.pin_hash),[null,'legacy-only-a',null]);
    assert.deepEqual(got.sessions,[]);
    assert.deepEqual(got.handoffs,[]);
    assert.equal(got.linked[0].patient_id,42);
    assert.deepEqual(got.fk,[]);
    // Restarting the migration is safe.
    const again = spawnSync(process.execPath,['--input-type=module','-e',`import {db} from '${modulePath}';db.close();`],{env:{...process.env,DATA_DIR:dir,DB_FILE:file},encoding:'utf8'});
    assert.equal(again.status,0,again.stderr);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
