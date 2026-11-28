// Fictional demo data for "Rao Family Clinic". Dates are relative to today, so the
// demo always looks live. No real people, no real patient data.
import fs from 'node:fs';
import path from 'node:path';
import { db, one, run, tx, wipe, DATA_DIR } from './db.js';
import { hashPin } from './auth.js';
import { todayISO, addDaysISO, weekdayOf } from './time.js';

export const DEMO_STAFF = [
  { name: 'Dr. Srinivas Rao', role: 'owner', doctor: 1, pin: '1111' },
  { name: 'Dr. Fatima Khan', role: 'doctor', doctor: 2, pin: '2222' },
  { name: 'Dr. Kiran Kumar', role: 'doctor', doctor: 3, pin: '3333' },
  { name: 'Swathi (Front desk)', role: 'desk', doctor: null, pin: '4444' },
];

const DOCTORS = [
  { name: 'Dr. Srinivas Rao', speciality: 'General Physician', reg: 'TSMC 48213', slot: 15, color: '#076B66',
    sessions: [0, 1, 2, 3, 4, 5, 6].flatMap((d) => (d === 0 ? [[d, '17:00', '21:00']] : [[d, '10:00', '13:00'], [d, '17:00', '21:00']])) },
  { name: 'Dr. Fatima Khan', speciality: 'Paediatrician', reg: 'TSMC 51877', slot: 10, color: '#6A4FB3',
    sessions: [1, 2, 3, 4, 5, 6].map((d) => [d, '10:00', '14:00']) },
  { name: 'Dr. Kiran Kumar', speciality: 'Diabetologist', reg: 'KMC 77120', slot: 20, color: '#B4570F',
    sessions: [2, 4, 6].map((d) => [d, '17:00', '20:00']) },
];

// phone, name, age, gender, lang, conditions, allergies, loggedInBefore
const PATIENTS = [
  ['9848012345', 'Lakshmi Devi', 64, 'F', 'te-IN', 'Type 2 diabetes, hypertension', null, false],
  ['9849023456', 'Venkatesh Reddy', 45, 'M', 'te-IN', 'Hypertension', 'Sulfa drugs', false],
  ['9701034567', 'Ayesha Begum', 38, 'F', 'hi-IN', null, null, false],
  ['9701034567', 'Ayaan Khan', 6, 'M', 'hi-IN', 'Asthma (mild)', null, false],
  ['9886045678', 'Arjun Gowda', 29, 'M', 'kn-IN', null, null, false],
  ['9900156789', 'Priya Sharma', 33, 'F', 'en-IN', null, 'Penicillin', true],
  ['9900156789', 'Anika Sharma', 7, 'F', 'en-IN', null, null, true],
  ['9440167890', 'Suresh Naidu', 70, 'M', 'te-IN', 'Type 2 diabetes', null, false],
  ['9845178901', 'Meena Kumari', 58, 'F', 'kn-IN', 'Type 2 diabetes, thyroid', null, false],
  ['9819189012', 'Imran Shaikh', 27, 'M', 'hi-IN', null, null, false],
  ['9958190123', 'Rahul Verma', 41, 'M', 'hi-IN', null, null, false],
  ['9866201234', 'Kavitha Rao', 50, 'F', 'te-IN', 'Hypothyroidism', null, false],
  ['9123412345', 'Sneha Patil', 24, 'F', 'en-IN', null, null, true],
  ['9700212345', 'Mohammed Ali', 62, 'M', 'hi-IN', 'COPD', null, false],
  ['9393223456', 'Lalitha Kumari', 67, 'F', 'te-IN', 'Osteoarthritis', null, false],
];
const pid = (name) => PATIENTS.findIndex((p) => p[1] === name) + 1;

const iso = (dateISO, hhmm) => new Date(`${dateISO}T${hhmm}:00+05:30`).toISOString();
const addMin = (hhmm, m) => {
  const t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + m;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

function appt(doctor, patient, date, time, token, status, source, extra = {}) {
  const started = ['with_doctor', 'rx_pending', 'done'].includes(status) ? iso(date, time) : null;
  const ended = status === 'done' ? iso(date, addMin(time, extra.consult || 8)) : null;
  const r = run(`INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, red_flag, created_at, checked_in_at, started_at, ended_at, glance_opened_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, doctor, patient, date, time, token, status, source, extra.red || null,
  iso(date, addMin(time, -20)), status === 'registered' && source !== 'kiosk' && !extra.arrived ? null : iso(date, addMin(time, -15)), started, ended, status === 'done' ? started : null);
  const id = Number(r.lastInsertRowid);
  if (extra.complaint) {
    run(`INSERT INTO intakes (appointment_id, complaint, duration, medicines, allergies, allergies_status, transcript, lang, unsure, source, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, id, extra.complaint, extra.duration || null, JSON.stringify(extra.meds || []), extra.allergies || null,
    extra.allergies ? 'listed' : extra.allergiesStatus || 'unknown', JSON.stringify(extra.transcript || []), extra.lang || null,
    JSON.stringify(extra.unsure || []), source, iso(date, addMin(time, -20)));
  }
  if (extra.vitals) {
    const v = extra.vitals;
    run('INSERT INTO vitals (patient_id, appointment_id, bp_sys, bp_dia, sugar, weight, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      patient, id, v[0], v[1], v[2], v[3], 'desk', 'Swathi (Front desk)', iso(date, addMin(time, -10)));
  }
  return id;
}

function rx(apptId, patient, doctor, date, items, { advice = null, follow = null, note = null } = {}) {
  const full = items.map(([drug, strength, pattern, days, qty, food = 'after']) => {
    const per = pattern.split('-').map(Number).reduce((a, b) => a + b, 0);
    return { drug, strength, form: 'tab', dose_pattern: pattern, food, days, quantity: qty ?? per * days, quantity_edited: qty != null, unsure: false, alternatives: [] };
  });
  return Number(run(`INSERT INTO prescriptions (appointment_id, patient_id, doctor_id, version, status, items, advice, follow_up_date, diagnosis_note, approved_by, approved_at, start_date, voice_lang, voice_status, created_at)
    VALUES (?,?,?,1,'approved',?,?,?,?,?,?,?,?, 'browser', ?)`, apptId, patient, doctor, JSON.stringify(full), advice, follow, note, doctor === 1 ? 1 : doctor === 2 ? 2 : 3,
  iso(date, '19:30'), date, one('SELECT lang FROM patients WHERE id = ?', patient).lang, iso(date, '19:20')).lastInsertRowid);
}

// ~80% of doses marked taken, deterministically.
function doseLogs(rxId, items, start, days) {
  let k = 0;
  items.forEach(([, , pattern], idx) => {
    const counts = pattern.split('-').map(Number);
    for (let d = 0; d < days; d++) {
      const date = addDaysISO(start, d);
      ['m', 'a', 'n'].forEach((slot, si) => {
        if (!counts[si]) return;
        k++;
        if (k % 5 === 0) return;
        const hh = { m: '08:10', a: '14:05', n: '21:15' }[slot];
        run('INSERT OR IGNORE INTO dose_logs (rx_id, item, date, slot, taken_at) VALUES (?,?,?,?,?)', rxId, idx, date, slot, new Date(iso(date, hh)).getTime());
      });
    }
  });
}

const nextWorking = (doctorIdx, from) => {
  for (let i = 1; i <= 7; i++) {
    const d = addDaysISO(from, i);
    if (DOCTORS[doctorIdx].sessions.some((s) => s[0] === weekdayOf(d))) return d;
  }
  return addDaysISO(from, 1);
};

export function seed() {
  tx(() => {
    wipe();
    const today = todayISO();
    run(`INSERT INTO clinic (id, name, address, languages, default_lang, setup_done) VALUES (1, 'Rao Family Clinic',
      'Plot 14, KPHB Colony, Kukatpally, Hyderabad', '["te-IN","hi-IN","kn-IN","en-IN"]', 'te-IN', 1)`);
    for (const d of DOCTORS) {
      const id = Number(run('INSERT INTO doctors (name, speciality, reg_no, slot_minutes, active, color) VALUES (?,?,?,?,1,?)', d.name, d.speciality, d.reg, d.slot, d.color).lastInsertRowid);
      for (const [w, s, e] of d.sessions) run('INSERT INTO sessions (doctor_id, weekday, start, end) VALUES (?,?,?,?)', id, w, s, e);
    }
    for (const s of DEMO_STAFF) run('INSERT INTO staff (name, role, doctor_id, pin_hash) VALUES (?,?,?,?)', s.name, s.role, s.doctor, hashPin(s.pin));

    const phonesSeen = new Set();
    for (const [phone, name, age, gender, lang, cond, allergy, loggedIn] of PATIENTS) {
      if (!phonesSeen.has(phone)) {
        phonesSeen.add(phone);
        // Demo PIN for every seeded family: last 4 digits of the phone (documented in the README).
        run('INSERT INTO phones (phone, pin_hash, pin_plain_once, first_login_at) VALUES (?,?,?,?)', phone, hashPin(phone.slice(-4)),
          loggedIn ? null : phone.slice(-4), loggedIn ? iso(addDaysISO(today, -40), '20:00') : null);
      }
      run(`INSERT INTO patients (phone, name, age, gender, lang, conditions, allergies, allergies_status, medicines, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        phone, name, age, gender, lang, cond, allergy, allergy ? 'listed' : 'unknown', '[]', iso(addDaysISO(today, -120), '10:00'));
    }

    // ---- Lakshmi: monthly diabetes + BP follow-ups with Dr. Rao ----
    const L = pid('Lakshmi Devi');
    const lakMeds = [['Metformin', '500', '1-0-1', 30, 60], ['Glimepiride', '1', '1-0-0', 30, 30], ['Amlodipine', '5', '1-0-0', 30, 24]];
    const lakVisits = [[-86, [168, 98, 262, 71.5], 'Tiredness, high sugar on home check', '2 weeks'], [-56, [164, 96, 251, 70.8], 'Routine diabetes review', '1 month'], [-26, [160, 95, 240, 70.2], 'Routine review, mild leg cramps', '1 week']];
    lakVisits.forEach(([off, v, complaint, duration], i) => {
      const d = addDaysISO(today, off);
      const a = appt(1, L, d, '18:15', 6 + i, 'done', i === 0 ? 'desk' : 'kiosk', { complaint, duration, vitals: v, lang: 'te-IN', meds: i ? lakMeds.map((m) => ({ name: `${m[0]} ${m[1]}` })) : [], allergiesStatus: 'none', consult: 9 });
      const r = rx(a, L, 1, d, lakMeds, { advice: 'Walk 30 minutes daily. Avoid sweets and rice at night.', follow: addDaysISO(d, 30), note: 'Type 2 diabetes with hypertension' });
      if (i < 2) run("UPDATE prescriptions SET status = 'approved' WHERE id = ?", r);
      if (i === 2) doseLogs(r, lakMeds, d, 26);
    });
    run('UPDATE patients SET medicines = ?, allergies_status = ? WHERE id = ?', JSON.stringify(lakMeds.map((m) => ({ name: `${m[0]} ${m[1]}` }))), 'none', L);
    run('INSERT INTO notes (patient_id, appointment_id, author_id, text, shared, created_at) VALUES (?,?,?,?,0,?)', L, null, 1,
      'Sugar improving slowly. Counselled on diet; son helps with medicines. Consider adding ARB if BP stays above 150.', iso(addDaysISO(today, -26), '18:40'));
    const report = path.join(DATA_DIR, 'uploads', 'demo-lakshmi-report.svg');
    fs.writeFileSync(report, demoReportSVG());
    run(`INSERT INTO uploads (patient_id, kind, title, file, mime, size, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      L, 'image', 'Lab report: HbA1c (fictional demo)', report, 'image/svg+xml', fs.statSync(report).size, 'patient', 'Lakshmi Devi (app)', iso(addDaysISO(today, -2), '11:20'));

    // ---- Other histories ----
    const V = pid('Venkatesh Reddy');
    [[-60, [152, 94, null, 82]], [-30, [146, 90, null, 81]]].forEach(([off, v], i) => {
      const d = addDaysISO(today, off);
      const a = appt(1, V, d, '10:30', 3 + i, 'done', 'desk', { complaint: 'BP review', duration: 'ongoing', vitals: v, lang: 'te-IN', allergies: 'Sulfa drugs' });
      rx(a, V, 1, d, [['Telma', '40', '1-0-0', 30]], { advice: 'Reduce salt.', follow: addDaysISO(d, 30), note: 'Essential hypertension' });
    });
    const A = pid('Arjun Gowda');
    { const d = addDaysISO(today, -12); const a = appt(1, A, d, '17:45', 4, 'done', 'kiosk', { complaint: 'Fever and body pain', duration: '2 days', vitals: [122, 80, null, 68], lang: 'kn-IN', allergiesStatus: 'none' });
      rx(a, A, 1, d, [['Dolo', '650', '1-1-1', 3]], { advice: 'Drink plenty of fluids. Rest.', note: 'Viral fever' }); }
    const SU = pid('Suresh Naidu');
    [-63, -33].forEach((off, i) => {
      const d = addDaysISO(today, off);
      const a = appt(3, SU, d, '17:20', 2, 'done', 'desk', { complaint: 'Sugar review', duration: 'ongoing', vitals: [138, 84, 198 - i * 14, 66], lang: 'te-IN' });
      rx(a, SU, 3, d, [['Glycomet GP', '1', '1-0-1', 30]], { advice: 'Check feet daily.', follow: addDaysISO(d, 30), note: 'Type 2 diabetes' });
    });
    const ME = pid('Meena Kumari');
    { const d = addDaysISO(today, -28); const a = appt(3, ME, d, '17:40', 3, 'done', 'kiosk', { complaint: 'Thyroid and sugar review', duration: 'ongoing', vitals: [130, 82, 176, 72], lang: 'kn-IN' });
      rx(a, ME, 3, d, [['Thyronorm', '50', '1-0-0', 30, 30, 'before'], ['Metformin', '500', '0-0-1', 30]], { follow: addDaysISO(d, 30), note: 'Hypothyroidism, T2DM' }); }
    const AY = pid('Ayaan Khan');
    { const d = addDaysISO(today, -20); const a = appt(2, AY, d, '10:20', 3, 'done', 'desk', { complaint: 'Cough at night', duration: '5 days', vitals: [null, null, null, 21], lang: 'hi-IN' });
      rx(a, AY, 2, d, [['Montair LC', 'kid', '0-0-1', 5]], { advice: 'Steam inhalation at night.', note: 'Mild asthma flare' }); }
    const PR = pid('Priya Sharma');
    { const d = addDaysISO(today, -45); const a = appt(1, PR, d, '11:00', 5, 'done', 'desk', { complaint: 'Acidity', duration: '1 week', vitals: [112, 74, null, 58], lang: 'en-IN', allergies: 'Penicillin' });
      rx(a, PR, 1, d, [['Pan', '40', '1-0-0', 14, 14, 'before']], { advice: 'Avoid late dinners.', note: 'Gastritis' }); }

    // ---- Today ----
    const T = today;
    appt(1, V, T, '10:00', 1, 'done', 'desk', { complaint: 'BP review, occasional headache', duration: '1 week', vitals: [142, 88, null, 81], lang: 'te-IN', consult: 7 });
    appt(1, pid('Kavitha Rao'), T, '10:15', 2, 'done', 'kiosk', { complaint: 'Thyroid review', duration: 'ongoing', vitals: [124, 80, null, 64], lang: 'te-IN', consult: 9 });
    appt(1, pid('Mohammed Ali'), T, '10:30', 3, 'no_show', 'desk', { complaint: 'Breathing review', duration: 'ongoing', lang: 'hi-IN' });
    appt(1, pid('Rahul Verma'), T, '17:00', 4, 'waiting', 'desk', { complaint: 'Back pain after lifting', duration: '3 days', vitals: [128, 82, null, 77], lang: 'hi-IN' });
    appt(1, A, T, '17:15', 5, 'vitals', 'kiosk', { complaint: 'Cough and mild fever', duration: '4 days', lang: 'kn-IN', meds: [{ name: 'Dolo 650' }], allergiesStatus: 'none',
      transcript: [{ who: 'patient', text: 'ನಾಲ್ಕು ದಿನದಿಂದ ಕೆಮ್ಮು ಮತ್ತು ಸ್ವಲ್ಪ ಜ್ವರ ಇದೆ', lang: 'kn-IN' }] });
    appt(1, pid('Lalitha Kumari'), T, '17:30', 6, 'registered', 'kiosk', { complaint: 'Knee pain while climbing stairs', duration: '1 month', lang: 'te-IN',
      meds: [{ name: 'Telma or Thyronorm (unclear)', unsure: true, options: ['Telma', 'Thyronorm'] }], unsure: ['medicines'],
      transcript: [{ who: 'patient', text: 'మెట్లు ఎక్కేటప్పుడు మోకాలి నొప్పి, నెల రోజుల నుంచి', lang: 'te-IN' }] });
    appt(1, pid('Imran Shaikh'), T, '17:45', 7, 'registered', 'desk', { complaint: 'Skin rash on arms', duration: '5 days', lang: 'hi-IN', arrived: true });
    // Three evening bookings for the "doctor emergency" demo (block 6–7 PM).
    appt(1, pid('Sneha Patil'), T, '18:00', 8, 'registered', 'desk', { complaint: 'Migraine', duration: '2 days', lang: 'en-IN' });
    appt(1, PR, T, '18:15', 9, 'registered', 'desk', { complaint: 'Acidity again', duration: '1 week', lang: 'en-IN', allergies: 'Penicillin' });
    appt(1, pid('Ayesha Begum'), T, '18:30', 10, 'registered', 'desk', { complaint: 'Headache and tiredness', duration: '10 days', lang: 'hi-IN' });
    if (DOCTORS[1].sessions.some((s) => s[0] === weekdayOf(T))) {
      appt(2, AY, T, '10:00', 1, 'done', 'desk', { complaint: 'Cough follow-up', duration: '3 weeks', vitals: [null, null, null, 21], lang: 'hi-IN', consult: 6 });
      appt(2, pid('Anika Sharma'), T, '10:10', 2, 'done', 'desk', { complaint: 'Ear pain', duration: '2 days', lang: 'en-IN', consult: 5 });
      appt(2, pid('Anika Sharma'), T, '12:30', 3, 'registered', 'desk', { complaint: 'Ear pain review', duration: '4 days', lang: 'en-IN' });
    }
    if (DOCTORS[2].sessions.some((s) => s[0] === weekdayOf(T))) {
      appt(3, SU, T, '17:00', 1, 'registered', 'desk', { complaint: 'Sugar review', duration: 'ongoing', lang: 'te-IN' });
      appt(3, ME, T, '17:20', 2, 'waiting', 'kiosk', { complaint: 'Tingling in feet', duration: '2 weeks', vitals: [134, 84, 182, 72], lang: 'kn-IN' });
    }
    for (const [d, s] of [[1, 'arrived'], [2, 'arrived'], [3, 'not_arrived']]) {
      run('INSERT INTO doctor_status (doctor_id, date, status, delay_min, updated_at) VALUES (?,?,?,?,?)', d, T, s, 0, new Date().toISOString());
    }

    // ---- Upcoming: a full next working day for each doctor ----
    const pool = [V, pid('Kavitha Rao'), pid('Rahul Verma'), pid('Imran Shaikh'), pid('Sneha Patil'), PR, pid('Mohammed Ali'), pid('Lalitha Kumari'), A, pid('Ayesha Begum'), SU, ME];
    const r1 = nextWorking(0, T);
    ['10:00', '10:15', '10:30', '10:45', '11:15', '11:30', '12:00', '17:00', '17:30', '18:00', '18:45', '19:30'].forEach((time, i) => {
      if (DOCTORS[0].sessions.some((s) => s[0] === weekdayOf(r1) && time >= s[1] && time < s[2])) {
        appt(1, pool[i % pool.length], r1, time, i + 1, 'registered', i % 3 ? 'desk' : 'app', { complaint: 'Booked follow-up', duration: 'ongoing' });
      }
    });
    const r2 = nextWorking(1, T);
    ['10:00', '10:20', '10:40', '11:00', '11:30', '12:10', '13:00'].forEach((time, i) => {
      appt(2, [AY, pid('Anika Sharma')][i % 2], r2, time, i + 1, 'registered', 'desk', { complaint: 'Child review', duration: 'ongoing' });
    });
    const r3 = nextWorking(2, T);
    ['17:00', '17:40', '18:20', '19:00'].forEach((time, i) => appt(3, [SU, ME][i % 2], r3, time, i + 1, 'registered', 'desk', { complaint: 'Sugar review', duration: 'ongoing' }));
  });
  db.exec('PRAGMA optimize');
}

export const isEmpty = () => !one('SELECT 1 FROM clinic WHERE id = 1');

function demoReportSVG() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="760" viewBox="0 0 600 760">
<rect width="600" height="760" fill="#fff"/><rect x="0" y="0" width="600" height="90" fill="#eef4f3"/>
<text x="32" y="52" font-family="Arial" font-size="24" font-weight="bold" fill="#172b2a">City Diagnostics (fictional)</text>
<text x="32" y="76" font-family="Arial" font-size="13" fill="#53646a">DEMO DOCUMENT · NOT A REAL REPORT</text>
<text x="32" y="140" font-family="Arial" font-size="15" fill="#172b2a">Patient: Lakshmi Devi · 64 F</text>
<text x="32" y="166" font-family="Arial" font-size="15" fill="#172b2a">Test: Glycated haemoglobin (HbA1c)</text>
<line x1="32" y1="190" x2="568" y2="190" stroke="#d9e3e1"/>
<text x="32" y="226" font-family="Arial" font-size="15" fill="#53646a">Result</text><text x="300" y="226" font-family="Arial" font-size="15" fill="#172b2a">8.1 %</text>
<text x="32" y="256" font-family="Arial" font-size="15" fill="#53646a">Reference</text><text x="300" y="256" font-family="Arial" font-size="15" fill="#172b2a">4.0 – 5.6 %</text>
<text x="32" y="700" font-family="Arial" font-size="12" fill="#8a9a99">Fictional sample generated for the Bharat Doctor demo.</text></svg>`;
}
