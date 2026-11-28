// Live end-to-end check of the three owner-reported gaps against a RUNNING server that has real
// Sarvam + LLM keys, on a freshly seeded fictional database. Usage:
//   PORT=3055 DATA_DIR=/tmp/bd DB_FILE=/tmp/bd/bharat.db npm start   (in another terminal)
//   node uat/live-e2e.mjs /tmp/bd/bharat.db
// Results: uat/results-live-e2e.json. Uses fictional seed patients only; nothing is sent anywhere else.
import { DatabaseSync } from 'node:sqlite';
const BASE = process.env.BASE || 'http://localhost:3055';
const DB = new DatabaseSync(process.argv[2]);
const q = (s, ...p) => DB.prepare(s).get(...p);
function client() {
  const jar = {};
  const call = async (m, u, b, h = {}) => {
    const headers = { ...h, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    let body; if (b !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(b); }
    const r = await fetch(BASE + u, { method: m, headers, body });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i).trim()] = kv.slice(i + 1); }
    const t = r.headers.get('content-type') || '';
    return { s: r.status, d: t.includes('json') ? await r.json() : null, len: Number(r.headers.get('content-length') || 0), type: t };
  };
  return { get: (u, h) => call('GET', u, undefined, h), post: (u, b) => call('POST', u, b ?? {}), put: (u, b) => call('PUT', u, b) };
}
const out = [];
const check = (id, ok, note) => { out.push({ id, ok: !!ok, note }); console.log(ok ? 'PASS' : 'FAIL', id, note); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Audio authorization ---
const ven = client();
await ven.post('/api/patient/login', { phone: '9849023456', pin: '3456' });
const venMe = await ven.get('/api/patient/me');
const venPid = venMe.d?.people?.[0]?.id ?? venMe.d?.patients?.[0]?.id;
if (venPid) await ven.post('/api/patient/select', { patientId: venPid });
const x1 = await ven.get('/api/patient/rx/3/audio?k=1-te-IN');
const x2 = await ven.get('/api/patient/rx/3/voice');
check('AUDIO-AUTH', x1.s === 404 && x2.s === 404, `other family → audio ${x1.s}, voice ${x2.s}`);
const anon = await client().get('/api/patient/rx/3/audio');
check('AUDIO-ANON', anon.s === 401, `no session → ${anon.s}`);

// --- New version: same-as-last + dictate + approve → version-bound audio ---
const doc = client();
await doc.post('/api/staff/login', { staffId: 1, pin: '1111' });
const ap = q("SELECT a.id FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE p.name='Arjun Gowda' ORDER BY a.date DESC LIMIT 1");
const same = await doc.post(`/api/consult/${ap.id}/rx/same`);
const draftId = same.d?.rx?.id ?? same.d?.id;
const dAudio = await client().get(`/media/rx/${draftId}.wav`);
const lak = client(); await lak.post('/api/patient/login', { phone: '9886045678', pin: '5678' });
const lakMe = await lak.get('/api/patient/me'); const lakPid = lakMe.d?.people?.[0]?.id ?? lakMe.d?.patients?.[0]?.id; if (lakPid) await lak.post('/api/patient/select', { patientId: lakPid });
const dv = await lak.get(`/api/patient/rx/${draftId}/voice`);
check('DRAFT-PRIVATE', dv.s === 404 && dAudio.s === 404, `draft voice for patient → ${dv.s}; draft media anon → ${dAudio.s}`);
const dict = await doc.post(`/api/consult/${ap.id}/rx/dictate`, { text: 'Add Telma 40, 1-0-0, 30 days' });
check('DICTATE', dict.s === 200, `dictate → ${dict.s} items=${(dict.d?.rx?.items || []).map((i) => i.drug).join(',')}`);
const appr = await doc.post(`/api/rx/${draftId}/approve`);
const appr2 = await doc.post(`/api/rx/${draftId}/approve`);
const cnt = q('SELECT COUNT(*) n FROM prescriptions WHERE appointment_id=? AND status=?', ap.id, 'approved').n;
check('APPROVE-IDEMPOTENT', appr.s === 200 && appr2.s === 200 && cnt === 1, `approve ${appr.s}/${appr2.s}, approved rows for visit=${cnt}`);
let st; const t0 = Date.now();
for (let i = 0; i < 40; i++) { st = await lak.get(`/api/patient/rx/${draftId}/voice`); if (['ready', 'failed', 'unavailable'].includes(st.d?.status)) break; await sleep(1500); }
const secs = ((Date.now() - t0) / 1000).toFixed(1);
const a = st.d?.url ? await lak.get(st.d.url, { Range: 'bytes=0-1023' }) : { s: 0 };
check('AUDIO-READY', st.d?.status === 'ready' && a.s === 206 && a.type.includes('audio/wav'), `status=${st.d?.status} in ${secs}s, range GET → ${a.s} ${a.type}`);
check('AUDIO-TEXT-FIDELITY', /Telma 40/.test(st.d?.text || '') && st.d?.lang === 'kn-IN', `caption has Telma 40 in kn-IN: ${(st.d?.text || '').slice(0, 120)}`);

// --- Consultation recording → draft ---
const noC = await doc.post(`/api/consult/${ap.id}/recording`, { patientConsent: false });
check('CONSENT-REQUIRED', noC.s === 400, `start without consent → ${noC.s}`);
const desk = client(); await desk.post('/api/staff/login', { staffId: 4, pin: '4444' });
const dk = await desk.post(`/api/consult/${ap.id}/recording`, { patientConsent: true });
check('CONSULT-ROLE', dk.s === 403, `desk start → ${dk.s}`);
const fat = client(); await fat.post('/api/staff/login', { staffId: 2, pin: '2222' });
const fs1 = await fat.post(`/api/consult/${ap.id}/recording`, { patientConsent: true });
check('CONSULT-OTHER-DOCTOR', fs1.s === 403, `another doctor start → ${fs1.s}`);
const s = await doc.post(`/api/consult/${ap.id}/recording`, { patientConsent: true });
const sid = s.d.id;
const lines = [
  'Doctor: Good evening Lakshmi garu, how are you feeling since last month?',
  'Patient: My legs are cramping at night for about one week, and I feel tired.',
  'Patient: I am taking Metformin 500 and Glimepiride 1 every day.',
  'Doctor: Your BP is 150 by 90 today. Sugar is 210.',
  'Doctor: Start Telma 40, one tablet in the morning, for 30 days. Get an HbA1c test done. Come back after two weeks.',
];
for (let i = 0; i < lines.length; i++) await doc.post(`/api/consult/${ap.id}/recording/${sid}/segment?seq=${i}`, { text: lines[i] });
await doc.post(`/api/consult/${ap.id}/recording/${sid}/segment?seq=1`, { text: lines[1] }); // retried upload
await doc.post(`/api/consult/${ap.id}/recording/${sid}/stop`);
const [g1, g2] = await Promise.all([doc.post(`/api/consult/${ap.id}/recording/${sid}/generate`), doc.post(`/api/consult/${ap.id}/recording/${sid}/generate`)]);
const segs = q('SELECT segments FROM consult_sessions WHERE id=?', sid);
check('SEGMENT-IDEMPOTENT', JSON.parse(segs.segments).length === 5, `segments stored=${JSON.parse(segs.segments).length}`);
const dr = g1.d?.draft;
check('GENERATE', g1.s === 200 && g1.d?.status === 'ready' && dr, `status=${g1.d?.status} via=${dr?.via}; parallel second → ${g2.d?.status}`);
const F = dr?.fields || {};
console.log('draft fields:', JSON.stringify(F)); console.log('draft rx:', JSON.stringify(dr?.prescription));
check('NO-FABRICATED-DIAGNOSIS', !F.assessment?.value, `assessment="${F.assessment?.value || ''}" (doctor never stated one)`);
check('PATIENT-SOURCE', ['patient', 'uncertain'].includes(F.symptoms?.source), `symptoms source=${F.symptoms?.source}`);
check('RX-FLAGGED', (dr?.prescription || []).every((p) => p.unsure), `rx items flagged unsure: ${(dr?.prescription || []).map((p) => `${p.drug} ${p.strength} ${p.dose_pattern} ${p.days}`).join('; ')}`);
const sv1 = await doc.post(`/api/consult/${ap.id}/recording/${sid}/save`, { fields: F, note: dr?.note });
const sv2 = await doc.post(`/api/consult/${ap.id}/recording/${sid}/save`, { fields: F, note: dr?.note });
const nNotes = q('SELECT COUNT(*) n FROM notes WHERE appointment_id=? AND text LIKE ?', ap.id, 'Consultation note%').n;
check('SAVE-IDEMPOTENT', sv1.s === 200 && sv2.s === 200 && nNotes === 1, `save ${sv1.s}/${sv2.s}, notes=${nNotes}`);
const shared = q('SELECT shared FROM notes WHERE id=?', sv1.d?.noteId);
const visits = await lak.get('/api/patient/visits');
check('NOTE-PRIVATE', shared?.shared === 0 && !JSON.stringify(visits.d).includes('Consultation note'), `note shared=${shared?.shared}; patient visits contain note: ${JSON.stringify(visits.d).includes('Consultation note')}`);
const ds = await desk.get(`/api/consult/${ap.id}`);
check('TRANSCRIPT-ROLE', ds.s === 403, `desk read consult → ${ds.s}`);

// --- Urgent from home: a signed-in patient reports a danger sign in Ask ---
const imr = client(); await imr.post('/api/patient/login', { phone: '9819189012', pin: '9012' });
const im = await imr.get('/api/patient/me'); const imPid = im.d?.people?.[0]?.id; if (imPid) await imr.post('/api/patient/select', { patientId: imPid });
const ia = q("SELECT a.id FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE p.name='Imran Shaikh' AND a.status NOT IN ('done','cancelled','no_show') ORDER BY a.date DESC LIMIT 1");
const before = q('SELECT checked_in_at FROM appointments WHERE id = ?', ia.id).checked_in_at;
const askR = await imr.post('/api/patient/ask', { text: 'सीने में बहुत दर्द हो रहा है' });
const ir = q('SELECT red_flag, checked_in_at FROM appointments WHERE id = ?', ia.id);
check('URGENT-FROM-HOME', askR.d?.status === 'urgent' && ir.red_flag && ir.checked_in_at === before, `ask → ${askR.d?.status}; visit red_flag=${ir.red_flag}; arrival unchanged (${before ? 'already arrived' : 'not arrived'})`);
console.log('\nSUMMARY', out.filter((o) => o.ok).length, '/', out.length);
import('node:fs').then((fs) => fs.writeFileSync(new URL('./results-live-e2e.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), out }, null, 1)));
