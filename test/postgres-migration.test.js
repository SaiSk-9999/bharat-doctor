import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const connectionString = process.env.BHARAT_MIGRATION_DATABASE_URL;

test('PostgreSQL rehearsal preserves clinical and billing records and refuses an existing schema', {
  skip: !connectionString,
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pg-fixture-'));
  const schema = 'bd_test_' + randomBytes(8).toString('hex');
  const file = path.join(dir, 'bharat.db');
  const target = new pg.Client({ connectionString });
  t.after(async () => {
    try {
      await target.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await target.end();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  await target.connect();
  const fixture = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { run } from './src/db.js';
    import './src/booking.js';
    import './src/visits.js';
    import './src/leads.js';
    import './src/otp.js';
    import { seed } from './src/seed.js';
    import * as bills from './src/billing.js';
    seed();
    run("INSERT INTO appointments (id, doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (10001, 1, 1, '2030-01-01', '10:00', 1, 'done', 'desk', '2030-01-01')");
    run("INSERT INTO prescriptions (id, appointment_id, patient_id, doctor_id, version, status, created_at) VALUES (10002, 10001, 1, 1, 1, 'approved', '2030-01-01')");
    run("INSERT INTO staff_sessions (token, staff_id, created_at) VALUES ('fixture-login', 1, 1)");
    const desk = { name: 'Fixture desk', role: 'desk', clinic_id: 1 };
    const bill = bills.ensureDraft(10001, 1, desk);
    bills.setItems(bill.id, 1, [{ name: 'Visit fee', unitPricePaise: 25000 }], desk);
    bills.issueBill(bill.id, 1, desk);
    const owner = { name: 'Fixture owner', role: 'owner', clinic_id: 1 };
    const paid = bills.recordPayment(bill.id, 1, { amountPaise: 25000, method: 'cash' }, desk);
    bills.verifyPayment(paid.payments[0].id, 1, owner);
  `], { env: { ...process.env, DB_FILE: file, DATA_DIR: dir, LEADS_DATABASE_URL: '' }, encoding: 'utf8' });
  assert.equal(fixture.status, 0, fixture.stderr);
  const importSnapshot = () => spawnSync(process.execPath, ['scripts/sqlite-to-postgres.js', file, schema], { encoding: 'utf8' });
  const first = importSnapshot();
  assert.equal(first.status, 0, first.stderr);
  assert.notEqual(importSnapshot().status, 0);
  await target.query(`SET search_path TO "${schema}", pg_catalog`);
  const { rows: [record] } = await target.query(`
    SELECT a.id AS visit_id, a.patient_id, r.id AS prescription_id, p.amount_paise, p.status
    FROM appointments a JOIN prescriptions r ON r.appointment_id = a.id
    JOIN bills b ON b.appointment_id = a.id JOIN payments p ON p.bill_id = b.id
    WHERE a.id = 10001`);
  assert.deepEqual(record, { visit_id: '10001', patient_id: '1', prescription_id: '10002', amount_paise: '25000', status: 'verified' });
  assert.equal((await target.query('SELECT count(*) FROM staff_sessions')).rows[0].count, '0');
  const created = await target.query("INSERT INTO clinic (name) VALUES ('New clinic') RETURNING id");
  assert.ok(Number(created.rows[0].id) > 1);
  await assert.rejects(target.query("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (99999, 1, '2030-01-01', '10:00', 1, 'done', 'desk', '2030-01-01')"), { code: '23503' });
});

test('protected PostgreSQL report bytes can be recovered with a SQLite backup', {
  skip: !connectionString,
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pg-media-'));
  const schema = 'bd_media_test_' + randomBytes(8).toString('hex');
  const target = new pg.Client({ connectionString });
  t.after(async () => {
    try {
      await target.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await target.end();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  await target.connect();
  await target.query(`CREATE SCHEMA "${schema}"`);
  const mediaURL = new URL(connectionString);
  mediaURL.searchParams.set('options', '-c search_path=' + schema);
  const file = path.join(dir, 'bharat.db');
  const env = { ...process.env, DB_FILE: file, DATA_DIR: dir, BHARAT_REPORT_DATABASE_URL: mediaURL.toString() };
  const fixture = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { run } from './src/db.js';
    import { seed } from './src/seed.js';
    import { writeReport, readReport, closeReportStorage } from './src/report-storage.js';
    seed();
    const report = Buffer.from('%PDF-fixture');
    const owner = { clinicId: 1, patientId: 1 };
    const ref = await writeReport(report, owner);
    assert.equal(await readReport(ref, { ...owner, clinicId: 2 }), null);
    assert.equal(await readReport(ref, { ...owner, patientId: 2 }), null);
    assert.deepEqual(await readReport(ref, owner), report);
    run("INSERT INTO uploads(id, patient_id, kind, file, mime, source, created_at) VALUES (10001, 1, 'pdf', ?, 'application/pdf', 'patient', '2030-01-01')", ref);
    await closeReportStorage();
  `], { env, encoding: 'utf8' });
  assert.equal(fixture.status, 0, fixture.stderr);
  const bundle = path.join(dir, 'backup');
  const restored = path.join(dir, 'restored');
  for (const args of [['backup', file, bundle], ['restore', bundle, restored]]) {
    const result = spawnSync(process.execPath, ['scripts/sqlite-backup.js', ...args], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(fs.readFileSync(path.join(restored, 'uploads', 'database-report-10001.pdf'), 'utf8'), '%PDF-fixture');
});
