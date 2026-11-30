// Prescriptions: dictation -> structured DRAFT -> doctor approval -> patient.
// The AI only drafts. Nothing reaches a patient until the doctor approves.
// The voice note is built from FIXED dose templates (lang.js), never free AI text.
import fs from 'node:fs';
import path from 'node:path';
import { one, all, run, tx, nowISO, audit, json, DATA_DIR } from './db.js';
import { keys } from './config.js';
import { llmJSON } from './understand.js';
import { voiceNoteText, parsePattern, notice } from './lang.js';
import { textToSpeech } from './sarvam.js';
import { AppError, getAppointment, setStatus } from './schedule.js';
import { notify } from './notices.js';
import { emitBoth } from './events.js';
import { todayISO, addDaysISO } from './time.js';

// Common Indian brands/generics used for autocomplete and to highlight unfamiliar names.
export const FORMULARY = [
  'Dolo 650', 'Crocin 500', 'Paracetamol 500', 'Metformin 500', 'Metformin 1000', 'Glycomet GP 1', 'Glimepiride 1', 'Glimepiride 2',
  'Telma 40', 'Telmisartan 40', 'Amlodipine 5', 'Amlong 5', 'Losartan 50', 'Atorva 10', 'Rosuvas 10', 'Ecosprin 75',
  'Thyronorm 25', 'Thyronorm 50', 'Pan 40', 'Pantoprazole 40', 'Rantac 150', 'Ondem 4', 'Azithral 500', 'Augmentin 625',
  'Amoxicillin 500', 'Cetirizine 10', 'Montair LC', 'Levocetirizine 5', 'Shelcal 500', 'Vitamin D3 60000', 'Becosules',
  'ORS', 'Ibuprofen 400', 'Combiflam', 'Calpol 250 syrup', 'Ascoril syrup', 'Benadryl syrup', 'Zincovit', 'Limcee 500',
];

const FORMS = ['tab', 'cap', 'syrup', 'inj', 'drops', 'cream', 'other'];
const FOODS = ['after', 'before', 'any'];

const knownNames = () => {
  const seen = new Set(FORMULARY.map((n) => n.toLowerCase().split(' ')[0]));
  for (const r of all("SELECT items FROM prescriptions WHERE status != 'draft'")) {
    for (const it of json(r.items, [])) seen.add(String(it.drug || '').toLowerCase().split(' ')[0]);
  }
  return seen;
};

export function drugSuggestions(q) {
  const s = new Set(FORMULARY);
  for (const r of all("SELECT items FROM prescriptions WHERE status != 'draft' ORDER BY id DESC LIMIT 200")) {
    for (const it of json(r.items, [])) s.add([it.drug, it.strength].filter(Boolean).join(' '));
  }
  const needle = String(q || '').toLowerCase();
  return [...s].filter((n) => !needle || n.toLowerCase().includes(needle)).slice(0, 8);
}

export const perDay = (pattern) => (parsePattern(pattern) || [0, 0, 0]).reduce((a, b) => a + b, 0);

// Missing dose pattern or duration is never guessed: the field stays empty and is flagged.
export function normaliseItem(it) {
  const okPattern = parsePattern(it.dose_pattern) && perDay(it.dose_pattern) > 0;
  const pattern = okPattern ? String(it.dose_pattern).replace(/½/g, '0.5').replace(/\s/g, '') : '';
  const d = Number(it.days);
  const days = Number.isFinite(d) && d >= 1 && d <= 365 ? Math.round(d) : null;
  const auto = pattern && days ? Math.ceil(perDay(pattern) * days) : null;
  const missing = [!pattern && 'dose_pattern', !days && 'days'].filter(Boolean);
  const strength = String(it.strength || '').trim();
  let drug = String(it.drug || '').trim();
  // "Telma 40" + strength "40" would read "Telma 40 40": drop the repeated strength from the name.
  if (strength) {
    const esc = strength.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s*mg$/i, '');
    drug = drug.replace(new RegExp(`\\s+${esc}\\s*(mg)?$`, 'i'), '').trim() || drug;
  }
  return {
    missing,
    drug,
    strength,
    form: FORMS.includes(it.form) ? it.form : 'tab',
    dose_pattern: pattern,
    food: FOODS.includes(it.food) ? it.food : 'any',
    days,
    quantity: it.quantity_edited ? Math.max(0, Number(it.quantity) || 0) : auto,
    quantity_edited: !!it.quantity_edited,
    unsure: !!it.unsure,
    alternatives: Array.isArray(it.alternatives) ? it.alternatives.slice(0, 3) : [],
    heard: it.heard || null,
  };
}

// ---------- Drafts ----------
export function currentRx(appointmentId) {
  const rows = all('SELECT * FROM prescriptions WHERE appointment_id = ? ORDER BY version DESC, id DESC', appointmentId);
  const draft = rows.find((r) => r.status === 'draft');
  const approved = rows.find((r) => r.status === 'approved');
  return { draft: draft ? shape(draft) : null, approved: approved ? shape(approved) : null, versions: rows.map((r) => ({ id: r.id, version: r.version, status: r.status, approved_at: r.approved_at })) };
}

export const shape = (r) => r && ({ ...r, items: json(r.items, []), voice_url: r.voice_file ? `/media/rx/${r.id}.wav` : null });

function assertDoctorFor(staff, appt) {
  const isDoctor = staff.doctor_id && Number(staff.doctor_id) === Number(appt.doctor_id) && ['doctor', 'owner'].includes(staff.role);
  if (!isDoctor) throw new AppError('forbidden', 'Only this patient’s doctor can write or approve the prescription.', 403);
}

export function ensureDraft(appointmentId, staff) {
  const appt = getAppointment(appointmentId, staff.clinic_id ?? 1);
  if (!appt) throw new AppError('not_found', 'Appointment not found.', 404);
  assertDoctorFor(staff, appt);
  const cur = currentRx(appointmentId);
  if (cur.draft) return cur.draft;
  const version = cur.approved ? cur.approved.version + 1 : 1;
  const base = cur.approved || {};
  const r = run(`INSERT INTO prescriptions (appointment_id, patient_id, doctor_id, version, status, items, advice, tests, follow_up_date, created_at)
    VALUES (?,?,?,?, 'draft', ?,?,?,?,?)`,
    appointmentId, appt.patient_id, appt.doctor_id, version, JSON.stringify(base.items || []), base.advice || null, base.tests || null, base.follow_up_date || null, nowISO());
  return shape(one('SELECT * FROM prescriptions WHERE id = ?', Number(r.lastInsertRowid)));
}

export function staffPrescription(rxId, staff) {
  const rx = one(`SELECT r.* FROM prescriptions r JOIN appointments a ON a.id = r.appointment_id
    JOIN patients p ON p.id = r.patient_id AND p.id = a.patient_id AND p.clinic_id = a.clinic_id
    JOIN doctors d ON d.id = r.doctor_id AND d.id = a.doctor_id AND d.clinic_id = a.clinic_id
    WHERE r.id = ? AND a.clinic_id = ?`, rxId, staff.clinic_id ?? 1);
  if (!rx) throw new AppError('not_found', 'Prescription not found.', 404);
  if (staff.role === 'doctor') assertDoctorFor(staff, rx);
  return shape(rx);
}

export function saveDraft(rxId, body, staff) {
  const rx = staffPrescription(rxId, staff);
  assertDoctorFor(staff, rx);
  if (rx.status !== 'draft') throw new AppError('locked', 'This prescription is approved. Start an edit to create a new version.', 409);
  const items = (body.items || []).map(normaliseItem);
  run('UPDATE prescriptions SET items = ?, advice = ?, tests = ?, follow_up_date = ?, diagnosis_note = ? WHERE id = ?',
    JSON.stringify(items), body.advice || null, body.tests || null, body.follow_up_date || null, body.diagnosis_note ?? rx.diagnosis_note, rxId);
  return shape(one('SELECT * FROM prescriptions WHERE id = ?', rxId));
}

// "Same as last time": the patient's last APPROVED prescription, with fresh dates. Never auto-approved.
export function sameAsLast(appointmentId, staff) {
  const draft = ensureDraft(appointmentId, staff);
  const last = one(`SELECT * FROM prescriptions WHERE patient_id = ? AND status IN ('approved','superseded') AND appointment_id != ?
     ORDER BY approved_at DESC LIMIT 1`, draft.patient_id, appointmentId);
  if (!last) throw new AppError('none', 'No earlier prescription for this patient.', 404);
  const items = json(last.items, []).map((it) => normaliseItem({ ...it, unsure: false, quantity_edited: false }));
  const days = Math.max(...items.map((i) => i.days), 30);
  run('UPDATE prescriptions SET items = ?, advice = ?, tests = ?, follow_up_date = ? WHERE id = ?',
    JSON.stringify(items), last.advice, last.tests, addDaysISO(todayISO(), days), draft.id);
  return { rx: shape(one('SELECT * FROM prescriptions WHERE id = ?', draft.id)), copiedFrom: last.approved_at };
}

// ---------- Dictation -> draft items ----------
const DICTATION_SYSTEM = `You turn a doctor's spoken prescription (Indian clinic, may mix English with Telugu/Hindi/Kannada) into JSON.
Never add, remove or change anything the doctor did not say. Never suggest medicines or doses.
Return ONLY JSON: {"items":[{"drug": "brand or generic name in standard Latin spelling", "strength": "e.g. 500 or 40 mg or ''",
"form": "tab|cap|syrup|inj|drops|cream|other", "dose_pattern": "morning-afternoon-night counts like 1-0-1 (use 0.5 for half)",
"food": "after|before|any", "days": integer, "unsure": boolean, "alternatives": [up to 2 likely intended names if unsure]}],
"advice": "short plain advice the doctor gave, or null", "tests": "tests advised, or null", "follow_up_days": integer or null}
Rules: "once daily" or "morning" = 1-0-0; "night" or "at bedtime" = 0-0-1; "twice daily"/BD = 1-0-1; "thrice daily"/TDS = 1-1-1.
"review in 1 month" = 30 days, "1 week" = 7. Set unsure=true if the drug name looks misheard. If food timing not said, use "any".`;

export async function parseDictation(text) {
  const t0 = Date.now();
  if (keys.llm) {
    try {
      const r = await llmJSON(DICTATION_SYSTEM, String(text), 8000);
      return { ...fromParsed(r), via: 'llm', ms: Date.now() - t0 };
    } catch (err) {
      console.warn('[rx] LLM dictation failed, using rules:', err.message);
    }
  }
  return { ...rulesDictation(text), via: 'rules', ms: Date.now() - t0 };
}

function fromParsed(r) {
  const known = knownNames();
  const items = (r.items || []).filter((i) => i && i.drug).map((i) => normaliseItem({
    ...i, unsure: !!i.unsure || !known.has(String(i.drug).toLowerCase().split(' ')[0]), heard: i.drug,
  }));
  return { items, advice: r.advice || null, tests: r.tests || null, follow_up_date: r.follow_up_days ? addDaysISO(todayISO(), Number(r.follow_up_days)) : null };
}

const NUM = '(\\d+(?:\\.5)?|½)';
export function rulesDictation(text) {
  const known = knownNames();
  const items = [];
  const advice = [];
  const tests = [];
  let follow = null;
  const segs = String(text || '').replace(/\b(add|continue|start|also|then)\b/gi, '. $1').split(/[.;\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segs) {
    const low = seg.toLowerCase();
    const rev = low.match(/(?:review|follow[ -]?up|come back|revisit)\D{0,20}(\d+)\s*(day|week|month)/);
    if (rev) {
      follow = Number(rev[1]) * (rev[2] === 'week' ? 7 : rev[2] === 'month' ? 30 : 1);
      continue;
    }
    if (/\b(avoid|drink|walk|diet|rest|reduce|eat|exercise|no sugar)\b/.test(low)) { advice.push(seg); continue; }
    if (/\b(test|cbc|hba1c|lipid|x-?ray|scan|ecg|tsh|urine)\b/.test(low) && !/\d\s*-\s*\d/.test(low)) { tests.push(seg); continue; }
    let pattern = low.match(new RegExp(`${NUM}\\s*-\\s*${NUM}\\s*-\\s*${NUM}`));
    let dose = pattern ? `${pattern[1]}-${pattern[2]}-${pattern[3]}` : null;
    if (!dose) {
      if (/thrice|three times|\btds\b/.test(low)) dose = '1-1-1';
      else if (/twice|two times|\bbd\b/.test(low)) dose = '1-0-1';
      else if (/at night|bedtime|\bhs\b/.test(low)) dose = '0-0-1';
      else if (/once|morning|\bod\b/.test(low)) dose = '1-0-0';
    }
    if (!dose) continue;
    const dm = low.match(/(\d+)\s*(day|days|week|weeks|month|months)\b/);
    const days = dm ? Number(dm[1]) * (dm[2].startsWith('week') ? 7 : dm[2].startsWith('month') ? 30 : 1) : null; // not said → flagged, never guessed
    const food = /before (food|meal)|empty stomach/.test(low) ? 'before' : /after (food|meal)/.test(low) ? 'after' : 'any';
    const form = /syrup/.test(low) ? 'syrup' : /cap(sule)?\b/.test(low) ? 'cap' : 'tab';
    const head = seg.split(new RegExp(`${NUM}\\s*-|\\b(once|twice|thrice|morning|at night|bedtime|daily)\\b`, 'i'))[0]
      .replace(/\b(add|continue|start|also|then|tab(let)?|cap(sule)?|syrup)\b/gi, '').replace(/,/g, ' ').trim();
    const sm = head.match(/(\d+(?:\.\d+)?)\s*(mg|mcg|ml|g)?\s*$/i);
    const strength = sm ? sm[0].trim() : '';
    const drug = (sm ? head.slice(0, sm.index) : head).trim();
    if (!drug) continue;
    items.push(normaliseItem({ drug, strength, form, dose_pattern: dose, food, days, unsure: !known.has(drug.toLowerCase().split(' ')[0]), heard: seg }));
  }
  return { items, advice: advice.join('. ') || null, tests: tests.join('. ') || null, follow_up_date: follow ? addDaysISO(todayISO(), follow) : null };
}

// Merge a dictation into the draft (appends items, fills empty advice/tests/follow-up).
export async function dictate(appointmentId, text, staff) {
  const parsed = await parseDictation(text);
  return applyParsedDictation(appointmentId, parsed, text, staff);
}
// Apply the exact previewed draft contents, without a second model call.
export function applyParsedDictation(appointmentId, parsed, text, staff) {
  const draft = ensureDraft(appointmentId, staff);
  const items = [...draft.items, ...parsed.items];
  run('UPDATE prescriptions SET items = ?, advice = COALESCE(advice, ?), tests = COALESCE(tests, ?), follow_up_date = COALESCE(follow_up_date, ?), dictation = ? WHERE id = ?',
    JSON.stringify(items), parsed.advice, parsed.tests, parsed.follow_up_date, text, draft.id);
  return { rx: shape(one('SELECT * FROM prescriptions WHERE id = ?', draft.id)), via: parsed.via, ms: parsed.ms, added: parsed.items.length };
}

// ---------- Approval ----------
export function approvalIssues(rx) {
  const issues = [];
  if (!rx.items.length && !rx.advice) issues.push({ field: 'items', message: 'Add at least one medicine or some advice.' });
  rx.items.forEach((it, i) => {
    const n = `Line ${i + 1}${it.drug ? ` (${it.drug})` : ''}`;
    if (!it.drug) issues.push({ index: i, field: 'drug', message: `${n}: enter the medicine name.` });
    if (it.unsure) issues.push({ index: i, field: 'drug', message: `${n}: the name was unclear. Confirm or correct it.` });
    if (!parsePattern(it.dose_pattern) || perDay(it.dose_pattern) === 0) issues.push({ index: i, field: 'dose_pattern', message: `${n}: when to take it wasn’t said. Set it (e.g. 1-0-1).` });
    if (!(it.days > 0)) issues.push({ index: i, field: 'days', message: `${n}: duration wasn’t said. Set the number of days.` });
    if (!(it.quantity > 0)) issues.push({ index: i, field: 'quantity', message: `${n}: quantity must be more than 0.` });
  });
  if (rx.follow_up_date && rx.follow_up_date < todayISO()) issues.push({ field: 'follow_up_date', message: 'The follow-up date is in the past.' });
  return issues;
}

export function approve(rxId, staff) {
  const res = tx(() => {
    const rx = staffPrescription(rxId, staff);
    const appt = getAppointment(rx.appointment_id, staff.clinic_id ?? 1);
    assertDoctorFor(staff, appt);
    if (rx.status === 'approved') return { rx, already: true, appt }; // idempotent: a double tap does nothing twice
    if (rx.status !== 'draft') throw new AppError('locked', 'This version was replaced by a newer one.', 409);
    const issues = approvalIssues(rx);
    if (issues.length) throw new AppError('needs_review', 'Please fix these before approving.', 422, { issues });
    const prev = one("SELECT id FROM prescriptions WHERE appointment_id = ? AND status = 'approved'", rx.appointment_id);
    if (prev) run("UPDATE prescriptions SET status = 'superseded' WHERE id = ?", prev.id);
    const patient = one('SELECT * FROM patients WHERE id = ?', rx.patient_id);
    const voiceText = voiceNoteText({ patientName: patient.name.split(' ')[0], doctorName: appt.doctor, items: rx.items, advice: rx.advice, followUpDate: rx.follow_up_date }, patient.lang);
    run(`UPDATE prescriptions SET status = 'approved', approved_by = ?, approved_at = ?, start_date = ?, voice_lang = ?, voice_text = ?, voice_status = ?, voice_file = NULL WHERE id = ?`,
      staff.id, nowISO(), todayISO(), patient.lang, voiceText, keys.sarvam ? 'pending' : 'unavailable', rxId);
    // The patient's "current medicines" become the doctor-approved list.
    run('UPDATE patients SET medicines = ? WHERE id = ?', JSON.stringify(rx.items.map((i) => ({ name: [i.drug, i.strength].filter(Boolean).join(' '), unsure: false }))), rx.patient_id);
    if (appt.status !== 'done') setStatus(appt.id, 'done', staff);
    audit(staff, prev ? 'rx.approve_new_version' : 'rx.approve', 'prescription', rxId, prev ? { supersedes: prev.id } : null, { version: rx.version, items: rx.items.length });
    notify(rx.patient_id, 'rx', prev ? 'n_rxUpdated' : 'n_rxReady', { doctor: appt.doctor }, { data: { rxId, appointmentId: appt.id } });
    return { rx: shape(one('SELECT * FROM prescriptions WHERE id = ?', rxId)), appt, already: false };
  });
  if (!res.already) {
    emitBoth('rx', { appointmentId: res.appt.id }, [res.appt.patient_id], res.appt.clinic_id);
    prepareVoice(rxId);
  }
  return res.rx;
}

// ---------- Voice note (Sarvam TTS; browser speech if unavailable) ----------
function splitForTTS(text, max = 450) {
  const parts = [];
  let cur = '';
  for (const sentence of text.split(/(?<=[.।!?])\s+/)) {
    if ((cur + ' ' + sentence).length > max && cur) { parts.push(cur.trim()); cur = ''; }
    cur += ` ${sentence}`;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function dataChunk(buf) {
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') return { start: off + 8, size: Math.min(size, buf.length - off - 8), header: buf.subarray(0, off + 8) };
    off += 8 + size + (size % 2);
  }
  return null;
}

export function joinWavs(bufs) {
  const chunks = bufs.map(dataChunk).filter(Boolean);
  if (!chunks.length) return null;
  const pcm = Buffer.concat(chunks.map((c, i) => bufs[i].subarray(c.start, c.start + c.size)));
  const header = Buffer.from(chunks[0].header);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(pcm.length, header.length - 4);
  return Buffer.concat([header, pcm]);
}

// ---------- Talking prescription: one audio per (prescription version, language) ----------
// The text comes ONLY from the approved items through fixed, reviewed templates (lang.js);
// nothing is generated freely. Audio is made on approval and again on demand (retry), and is
// tied to the prescription id + version + language so an old voice note is never served as new.
const inFlight = new Map(); // rxId → Promise (one generation at a time per prescription)
const lastTry = new Map();  // rxId → ms, so a broken provider isn't hammered by retries

export function voiceTextFor(rx, lang) {
  const r = shape(rx);
  const appt = getAppointment(r.appointment_id);
  const patient = one('SELECT name FROM patients WHERE id = ?', r.patient_id);
  return voiceNoteText({ patientName: patient.name.split(' ')[0], doctorName: appt?.doctor || '', items: r.items, advice: r.advice, followUpDate: r.follow_up_date }, lang);
}

// Make sure an approved prescription has voice text in the patient's CURRENT language.
// Returns the fresh row. Draft prescriptions are never voiced.
export function ensureVoiceText(rxId) {
  const rx = one('SELECT * FROM prescriptions WHERE id = ?', rxId);
  if (!rx || !['approved', 'superseded'].includes(rx.status)) return rx;
  const lang = one('SELECT lang FROM patients WHERE id = ?', rx.patient_id)?.lang || 'en-IN';
  if (rx.voice_text && rx.voice_lang === lang) return rx;
  const text = voiceTextFor(rx, lang);
  // Language changed (or text never made, e.g. seeded data): the old audio no longer matches.
  run('UPDATE prescriptions SET voice_text = ?, voice_lang = ?, voice_status = ?, voice_file = NULL WHERE id = ?', text, lang, keys.sarvam ? 'pending' : 'unavailable', rxId);
  return one('SELECT * FROM prescriptions WHERE id = ?', rxId);
}

const audioPath = (rx) => path.join(DATA_DIR, 'audio', `rx-${rx.id}-v${rx.version}-${rx.voice_lang}.wav`);
export function voiceState(rxId) {
  const rx = ensureVoiceText(rxId);
  if (!rx) return null;
  const ready = rx.voice_status === 'ready' && rx.voice_file && fs.existsSync(rx.voice_file);
  const status = ready ? 'ready' : rx.voice_status === 'ready' ? 'pending' : (rx.voice_status || (keys.sarvam ? 'pending' : 'unavailable'));
  return { rxId: rx.id, version: rx.version, status: inFlight.has(rx.id) ? 'preparing' : status, text: rx.voice_text, lang: rx.voice_lang, key: `${rx.version}-${rx.voice_lang}`, providerConfigured: keys.sarvam };
}

// Start (or join) audio generation. Safe to call repeatedly: never duplicates work or rows.
export function prepareVoice(rxId, { force = false } = {}) {
  const st = voiceState(rxId);
  if (!st || st.status === 'ready' || !keys.sarvam) return st;
  if (process.env.EXPERIENCE_LIVE_VOICE !== '1' && one('SELECT 1 FROM prescriptions r JOIN patients p ON p.id=r.patient_id JOIN experience_sessions e ON e.clinic_id=p.clinic_id WHERE r.id=?',rxId)) {
    run("UPDATE prescriptions SET voice_status='unavailable' WHERE id=?",rxId);
    return {...st,status:'unavailable',providerConfigured:false};
  }
  if (inFlight.has(rxId)) return { ...st, status: 'preparing' };
  if (!force && st.status === 'failed' && Date.now() - (lastTry.get(rxId) || 0) < 15000) return st;
  lastTry.set(rxId, Date.now());
  const p = makeVoiceNote(rxId).finally(() => inFlight.delete(rxId));
  inFlight.set(rxId, p);
  return { ...st, status: 'preparing' };
}

export async function makeVoiceNote(rxId) {
  const rx = ensureVoiceText(rxId);
  if (!rx?.voice_text || !keys.sarvam) return;
  run("UPDATE prescriptions SET voice_status = 'preparing' WHERE id = ?", rxId);
  const want = `${rx.version}-${rx.voice_lang}`;
  try {
    const bufs = [];
    for (const part of splitForTTS(rx.voice_text)) {
      let b64 = await textToSpeech(part, rx.voice_lang);
      if (!b64) b64 = await textToSpeech(part, rx.voice_lang); // one retry per part (provider hiccups)
      if (!b64) throw new Error('speech service returned no audio');
      bufs.push(Buffer.from(b64, 'base64'));
    }
    const wav = joinWavs(bufs);
    if (!wav || wav.length < 1000) throw new Error('could not join audio');
    // The prescription may have changed language/version while we worked: don't attach stale audio.
    const now = one('SELECT version, voice_lang, status FROM prescriptions WHERE id = ?', rxId);
    if (`${now.version}-${now.voice_lang}` !== want || !['approved', 'superseded'].includes(now.status)) return;
    const file = audioPath(rx);
    fs.writeFileSync(`${file}.tmp`, wav);
    fs.renameSync(`${file}.tmp`, file); // never serve a half-written file
    run("UPDATE prescriptions SET voice_status = 'ready', voice_file = ? WHERE id = ?", file, rxId);
  } catch (err) {
    run("UPDATE prescriptions SET voice_status = 'failed' WHERE id = ?", rxId);
    console.warn('[rx] voice note failed:', err.message);
  }
  emitBoth('rx', { rxId }, [rx.patient_id], getAppointment(rx.appointment_id)?.clinic_id);
}

export function recordPlay(rxId, where) {
  run('INSERT INTO voice_plays (rx_id, at, where_) VALUES (?,?,?)', rxId, nowISO(), where);
}

export const rxNoticeText = notice;
