import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const node = promisify(execFile);

test('independent processes cannot book the same slot and the winner survives restart', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bharat-booking-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, DATA_DIR: root, DB_FILE: path.join(root, 'bharat.db') };
  const run = (script, extra = {}) => node(process.execPath, ['--input-type=module', '-e', script], { env: { ...env, ...extra } });
  const initialize = await run(`
    const { run } = await import('./src/db.js');
    const { addDaysISO, todayISO } = await import('./src/time.js');
    const date = addDaysISO(todayISO(), 1);
    run("INSERT INTO clinic (id, name) VALUES (1, 'Booking fixture')");
    run("INSERT INTO doctors (id, name, slot_minutes) VALUES (1, 'Fixture doctor', 15)");
    for (let i = 0; i < 7; i++) run("INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (1, ?, '09:00', '12:00')", i);
    for (const [id, phone] of [[10, '9000000010'], [11, '9000000011']]) {
      run('INSERT INTO phones (phone, clinic_id) VALUES (?, 1)', phone);
      run("INSERT INTO patients (id, phone, name, created_at) VALUES (?, ?, 'Fixture patient', datetime('now'))", id, phone);
    }
    console.log(date);
  `);
  const date = initialize.stdout.trim();
  const book = `
    const { book } = await import('./src/schedule.js');
    try {
      const appointment = book({ doctorId: 1, patientId: Number(process.env.FIXTURE_PATIENT),
        date: process.env.FIXTURE_DATE, time: '09:00', source: 'desk' }, { name: 'Fixture', clinic_id: 1 });
      console.log(appointment.id);
    } catch (error) {
      if (error.code !== 'slot_taken') throw error;
      console.log(error.code);
    }
  `;
  const contenders = await Promise.all([10, 11].map((id) => run(book, { FIXTURE_PATIENT: String(id), FIXTURE_DATE: date })));
  const results = contenders.map(({ stdout }) => stdout.trim());
  assert.equal(results.filter((result) => result === 'slot_taken').length, 1);
  const winner = Number(results.find((result) => result !== 'slot_taken'));
  const restarted = await run(`
    const { all } = await import('./src/db.js');
    console.log(JSON.stringify(all('SELECT id, patient_id FROM appointments')));
  `);
  const appointments = JSON.parse(restarted.stdout);
  assert.equal(appointments.length, 1);
  assert.equal(appointments[0].id, winner);
  assert.ok([10, 11].includes(appointments[0].patient_id));
});
