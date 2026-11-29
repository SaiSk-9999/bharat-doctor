// Printable pages: A4 prescription, token slip, OPD export. Save as PDF from the print dialog.
import fs from 'node:fs';
import express from 'express';
import QRCode from 'qrcode';
import { one, json, audit } from '../db.js';
import { staffFromReq, patientSession, canSeePatient, defaultPinIsLast4 } from '../auth.js';
import { clinicQrKey } from '../visits.js';
import { clinicPublic } from '../clinic.js';
import { getAppointment } from '../schedule.js';
import { exportRows } from './staff.js';
import { sendSafe } from './patient.js';
import { label12, dayLabel, todayISO } from '../time.js';

const r = express.Router();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DOSE = { m: 'Morning', a: 'Afternoon', n: 'Night' };
const FOOD = { after: 'After food', before: 'Before food', any: '—' };
const FORM = { tab: 'Tab', cap: 'Cap', syrup: 'Syrup', inj: 'Inj', drops: 'Drops', cream: 'Cream', other: '' };

const page = (title, body, extraCss = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="stylesheet" href="/css/print.css">${extraCss ? `<style>${extraCss}</style>` : ''}</head>
<body><div class="toolbar no-print"><button onclick="window.print()">Print / Save as PDF</button><button onclick="history.length > 1 ? history.back() : window.close()">Close</button></div>${body}</body></html>`;

function header(clinic, right = '') {
  return `<header class="hdr">${clinic.logo ? `<img class="logo" src="${esc(clinic.logo)}" alt="">` : `<div class="mono">${esc(clinic.name.slice(0, 1))}</div>`}
  <div><h1>${esc(clinic.name)}</h1><p>${esc(clinic.address || '')}</p></div><div class="right">${right}</div></header>`;
}

// Prescription: staff of the clinic, or the patient (family) who owns it.
r.get('/print/rx/:id', (req, res) => {
  const rx = one("SELECT * FROM prescriptions WHERE id = ? AND status IN ('approved','superseded')", Number(req.params.id));
  if (!rx) return res.status(404).send(page('Not found', '<p class="pad">This prescription is not approved yet, or does not exist.</p>'));
  const staff = staffFromReq(req);
  const ps = patientSession(req);
  const allowed = (staff && canSeePatient(staff, rx.patient_id)) || (ps && ps.patientIds.includes(rx.patient_id));
  if (!allowed) return res.status(403).send(page('Sign in', '<p class="pad">Please sign in to view this prescription.</p>'));
  const p = one('SELECT * FROM patients WHERE id = ?', rx.patient_id);
  const d = one('SELECT * FROM doctors WHERE id = ?', rx.doctor_id);
  const a = getAppointment(rx.appointment_id);
  const intake = one('SELECT complaint FROM intakes WHERE appointment_id = ?', rx.appointment_id);
  const approver = one('SELECT name FROM staff WHERE id = ?', rx.approved_by);
  const items = json(rx.items, []);
  const rows = items.map((it, i) => {
    const counts = String(it.dose_pattern).split('-');
    const when = ['m', 'a', 'n'].map((k, j) => (Number(counts[j]) ? `${DOSE[k]} ${counts[j]}` : null)).filter(Boolean).join(' · ');
    return `<tr><td class="n">${i + 1}</td><td><b>${esc(FORM[it.form] || '')} ${esc(it.drug)} ${esc(it.strength)}</b></td><td><span class="pat">${esc(it.dose_pattern)}</span><br><small>${esc(when)}</small></td><td>${esc(FOOD[it.food] || '—')}</td><td>${esc(it.days)} days</td><td>${esc(it.quantity)}</td></tr>`;
  }).join('');
  const body = `<main class="sheet">${header(clinicPublic(p.clinic_id), `<b>${esc(d.name)}</b><br>${esc(d.speciality || '')}<br>Reg. no: ${esc(d.reg_no || '__________')}`)}
  <section class="pt"><div><span>Patient</span><b>${esc(p.name)}</b> ${p.age ? `· ${esc(p.age)} y` : ''} ${p.gender ? `· ${esc(p.gender)}` : ''}</div>
  <div><span>Date</span><b>${esc(dayLabel(a.date))}</b></div><div><span>Token</span><b>${esc(a.token_no)}</b></div></section>
  ${intake?.complaint ? `<p class="cc"><span>Complaint</span> ${esc(intake.complaint)}</p>` : ''}
  <h2>℞</h2>
  ${items.length ? `<table class="rx"><thead><tr><th>#</th><th>Medicine</th><th>When</th><th>Food</th><th>Duration</th><th>Qty</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No medicines.</p>'}
  ${rx.advice ? `<p class="blk"><span>Advice</span>${esc(rx.advice)}</p>` : ''}
  ${rx.tests ? `<p class="blk"><span>Tests</span>${esc(rx.tests)}</p>` : ''}
  ${rx.follow_up_date ? `<p class="blk"><span>Follow-up</span>${esc(dayLabel(rx.follow_up_date))}</p>` : ''}
  <footer class="approved">Approved digitally by ${esc(approver?.name || d.name)} on ${esc(new Date(rx.approved_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }))} · Version ${esc(rx.version)}${rx.status === 'superseded' ? ' · <b>Replaced by a newer version</b>' : ''}
  <br><small>Dose pattern = morning-afternoon-night. This record of approval is not a certified digital signature.</small></footer></main>`;
  res.send(page(`Prescription · ${p.name}`, body));
});

// Token slip with QR (phone pre-filled; the PIN is printed, never put in the link).
r.get('/print/slip/:id', async (req, res) => {
  const staff = staffFromReq(req);
  if (!staff || staff.role === 'doctor') return res.status(403).send(page('Sign in', '<p class="pad">Front desk sign-in needed.</p>'));
  const a = getAppointment(Number(req.params.id));
  if (!a || a.clinic_id !== staff.clinic_id) return res.status(404).send(page('Not found', '<p class="pad">Appointment not found.</p>'));
  const ph = one('SELECT pin_plain_once FROM phones WHERE phone = ? AND clinic_id = ?', a.phone, staff.clinic_id);
  const c = clinicPublic(staff.clinic_id);
  const slug = one('SELECT slug FROM clinic WHERE id = ?', staff.clinic_id)?.slug;
  const url = `${req.protocol}://${req.get('host')}/clinic/${slug}/app/#/login?phone=${a.phone}`;
  const qr = a.phone ? await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
  audit(staff, 'slip.print', 'appointment', a.id);
  const body = `<main class="slip">${header(c)}
  <div class="tok"><span>Token</span><b>${esc(a.token_no)}</b></div>
  <p class="who">${esc(a.patient)}</p>
  <p class="when">${esc(a.doctor)}<br>${esc(dayLabel(a.date))} · ${esc(label12(a.time))}</p>
  ${qr ? `<div class="qr">${qr}</div>
  <p class="steps">Scan with your phone camera → open → <b>Add to Home screen</b></p>
  <p class="pin">${ph?.pin_plain_once ? `Your app PIN: <b>${esc(ph.pin_plain_once)}</b>` : (defaultPinIsLast4(staff.clinic_id) ? 'Your app PIN: the last 4 digits of your mobile number. You can change it in the app.' : 'Use your app PIN. Forgot it? Ask the desk.')}</p>` : '<p class="steps">Keep this slip and show it at the clinic.</p>'}</main>`;
  res.send(page(`Token ${a.token_no}`, body));
});

// A4 poster with the clinic QR (optional; the desk screen shows the same QR digitally).
r.get('/print/clinic-qr', async (req, res) => {
  const staff = staffFromReq(req);
  if (!staff || staff.role === 'doctor') return res.status(403).send(page('Sign in', '<p class="pad">Front desk sign-in needed.</p>'));
  const url = `${req.protocol}://${req.get('host')}/c/${clinicQrKey(staff.clinic_id)}`;
  const qr = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const c = clinicPublic(staff.clinic_id);
  const body = `<main class="poster" style="text-align:center;padding:40px 24px;font-family:system-ui,sans-serif">${header(c)}
  <h1 style="font-size:40px;margin:28px 0 8px">Scan to check in or book</h1>
  <p style="font-size:22px;margin:0 0 4px">చెక్ ఇన్ లేదా బుక్ చేయడానికి స్కాన్ చేయండి</p>
  <p style="font-size:22px;margin:0 0 4px">चेक-इन या बुकिंग के लिए स्कैन करें</p>
  <p style="font-size:22px;margin:0 0 24px">ಚೆಕ್ ಇನ್ ಅಥವಾ ಬುಕ್ ಮಾಡಲು ಸ್ಕ್ಯಾನ್ ಮಾಡಿ</p>
  <div style="width:110mm;margin:0 auto">${qr}</div>
  <p style="font-size:18px;margin-top:20px">Open your phone camera and point it at the code. No app store needed.</p></main>`;
  audit(staff, 'clinic_qr.print', 'clinic', staff.clinic_id);
  res.send(page('Clinic QR poster', body));
});

r.get('/print/export', (req, res) => {
  const staff = staffFromReq(req);
  if (!staff || staff.role === 'doctor') return res.status(403).send(page('Sign in', '<p class="pad">Owner or desk sign-in needed.</p>'));
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : todayISO();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : from;
  const rows = exportRows(from, to, staff.clinic_id);
  audit(staff, 'export.pdf', 'export', null, null, { from, to, rows: rows.length });
  const body = `<main class="sheet wide">${header(clinicPublic(staff.clinic_id), `<b>OPD register</b><br>${esc(dayLabel(from))}${to !== from ? ` – ${esc(dayLabel(to))}` : ''}<br>${rows.length} visits`)}
  <table class="rx ex"><thead><tr><th>Date</th><th>Token</th><th>Doctor</th><th>Patient</th><th>Age</th><th>Phone</th><th>Complaint</th><th>Vitals</th><th>Prescription</th><th>Status</th></tr></thead>
  <tbody>${rows.map((x) => `<tr><td>${esc(x.date)}<br><small>${esc(x.time)}</small></td><td>${esc(x.token)}</td><td>${esc(x.doctor)}</td><td>${esc(x.patient)}</td><td>${esc(x.age)}</td><td>${esc(x.phone)}</td><td>${esc(x.complaint)}</td><td>${esc(x.vitals)}</td><td>${esc(x.rx)}</td><td>${esc(x.status)}</td></tr>`).join('') || '<tr><td colspan="10">No visits in this range.</td></tr>'}</tbody></table>
  <footer class="approved">Exported by ${esc(staff.name)} on ${esc(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}. Contains personal health data: store securely.</footer></main>`;
  res.send(page('OPD export', body, '@page { size: A4 landscape; }'));
});

// Staff media: voice notes and uploads (role-checked).
r.get('/media/rx/:id.wav', (req, res) => {
  const staff = staffFromReq(req);
  const rx = one('SELECT * FROM prescriptions WHERE id = ?', Number(req.params.id));
  if (!staff || !rx || !['approved', 'superseded'].includes(rx.status) || !canSeePatient(staff, rx.patient_id) || !rx.voice_file || !fs.existsSync(rx.voice_file)) return res.status(404).end();
  res.sendFile(rx.voice_file, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' }, acceptRanges: true });
});
r.get('/media/upload/:id', async (req, res, next) => {
  const staff = staffFromReq(req);
  const u = one('SELECT * FROM uploads WHERE id = ?', Number(req.params.id));
  if (!staff || staff.role === 'desk' || !u?.file || !canSeePatient(staff, u.patient_id)) return res.status(404).end();
  try {
    if (!(await sendSafe(res, u, staff.clinic_id))) res.status(404).end();
  } catch (error) {
    next(error);
  }
});

export default r;
