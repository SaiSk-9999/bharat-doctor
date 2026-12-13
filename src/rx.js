// Prescriptions: dictation -> structured DRAFT -> doctor approval -> patient.
// The AI only drafts. Nothing reaches a patient until the doctor approves.
// The voice note is built from FIXED dose templates (lang.js), never free AI text.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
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

const knownNames = new Set(FORMULARY.map((n) => n.toLowerCase().split(' ')[0]));

export function drugSuggestions(q, clinicId) {
  const s = new Set(FORMULARY);
  for (const r of all("SELECT r.items FROM prescriptions r JOIN appointments a ON a.id = r.appointment_id WHERE a.clinic_id = ? AND r.status != 'draft' ORDER BY r.id DESC LIMIT 200", clinicId)) {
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
  const days = Number.isInteger(d) && d >= 1 && d <= 365 ? d : null;
  const auto = pattern && days ? Math.ceil(perDay(pattern) * days) : null;
  const missing = [!pattern && 'dose_pattern', !days && 'days'].filter(Boolean);
  const strength = String(it.strength || '').trim();
  let drug = String(it.drug || '').trim();
  // Legacy/manual inputs sometimes repeat a separately entered strength. Dictation evidence preserves the verbatim name.
  if (strength && !it.evidence?.drug) {
    const suffix = strength.replace(/\s*mg$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (suffix) drug = drug.replace(new RegExp(`\\s+${suffix}\\s*(?:mg)?$`, 'i'), '').trim() || drug;
  }
  return {
    missing,
    drug,
    strength,
    form: FORMS.includes(it.form) ? it.form : null,
    dose_pattern: pattern,
    food: FOODS.includes(it.food) ? it.food : null,
    days,
    quantity: it.quantity_edited ? Math.max(0, Number(it.quantity) || 0) : auto,
    quantity_edited: !!it.quantity_edited,
    unsure: !!it.unsure,
    alternatives: Array.isArray(it.alternatives) ? it.alternatives.slice(0, 3) : [],
    heard: it.heard || null,
    evidence: Object.fromEntries(['drug', 'strength', 'form', 'dose_pattern', 'frequency', 'food', 'days']
      .filter((key) => typeof it.evidence?.[key] === 'string' && it.evidence[key])
      .map((key) => [key, it.evidence[key].slice(0, 500)])),
  };
}

// ---------- Drafts ----------
export function currentRx(appointmentId) {
  const rows = all('SELECT * FROM prescriptions WHERE appointment_id = ? ORDER BY version DESC, id DESC', appointmentId);
  const draft = rows.find((r) => r.status === 'draft');
  const approved = rows.find((r) => r.status === 'approved');
  return { draft: draft ? shape(draft) : null, approved: approved ? shape(approved) : null, versions: rows.map((r) => ({ id: r.id, version: r.version, status: r.status, approved_at: r.approved_at })) };
}

export const shape = (r) => r && ({
  ...r, items: json(r.items, []),
  revision: r.status === 'draft' ? createHash('sha256').update(JSON.stringify([r.items, r.advice, r.tests, r.follow_up_date, r.diagnosis_note, r.dictation])).digest('hex') : null,
  voice_url: r.voice_file ? `/media/rx/${r.id}.wav` : null,
});

function assertDoctorFor(staff, appt) {
  const isDoctor = staff.doctor_id && Number(staff.doctor_id) === Number(appt.doctor_id) && ['doctor', 'owner'].includes(staff.role);
  if (!isDoctor) throw new AppError('forbidden', 'Only this patient’s doctor can write or approve the prescription.', 403);
}

export function prescribingVisit(appointmentId, staff) {
  const appt = getAppointment(appointmentId, staff.clinic_id ?? 1);
  if (!appt) throw new AppError('not_found', 'Appointment not found.', 404);
  assertDoctorFor(staff, appt);
  return appt;
}

export function ensureDraft(appointmentId, staff) {
  const appt = prescribingVisit(appointmentId, staff);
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
  if (staff.role === 'doctor' || rx.status === 'draft') assertDoctorFor(staff, rx);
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
const DICTATION_SYSTEM = `Identify prescription excerpts for a clinician to review. Return JSON {"items":[{"drug":"exact medicine name copied from the transcript, including words such as tablet if attached to the name","heard":"exact uninterrupted quote for that medicine"}]}. Never translate, autocorrect, choose between alternatives, infer instructions, or suggest treatment. Include incomplete medicine statements. Do not include a medicine that was negated or superseded by a correction.`;

export async function parseDictation(text) {
  const t0 = Date.now();
  const source = String(text);
  const parsed = rulesDictation(source);
  // English instructions and numeric schedules are handled directly from the transcript.
  if (keys.llm && /[\u0900-\u097f\u0c00-\u0c7f\u0c80-\u0cff]/u.test(source) && !parsed.replace && !ambiguous(source)) {
    try {
      const r = await llmJSON(DICTATION_SYSTEM, source, 8000);
      const grounded = (Array.isArray(r?.items) ? r.items : []).slice(0, 20).flatMap((item) => {
        if (typeof item?.heard !== 'string' || typeof item.drug !== 'string' || !source.includes(item.heard)) return [];
        const drug = item.drug.trim();
        if (!drug || !item.heard.startsWith(drug)) return [];
        // Validate the model's name boundary independently. A shorter prefix is not the same medicine name.
        const extracted = extractLine(item.heard, { allowBare: false });
        if (extracted?.drug === drug) return [extracted];
        // A non-English name boundary that cannot be checked stays as one quoted source line for review.
        return [normaliseItem({ drug: item.heard.trim(), heard: item.heard, unsure: true, evidence: { drug: item.heard } })];
      });
      if (grounded.length && !parsed.items.some((item) => item.dose_pattern)) {
        return { ...parsed, items: grounded, via: 'llm', ms: Date.now() - t0 };
      }
    } catch (err) {
      console.warn('[rx] LLM dictation failed, using rules:', err.message);
    }
  }
  return { ...parsed, via: 'rules', ms: Date.now() - t0 };
}

const DIGIT = '(?:\\d+(?:\\.\\d+)?|½)';
const NUMBER_WORDS = { half: 0.5, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = `(?:${DIGIT}|${Object.keys(NUMBER_WORDS).join('|')})`;
const countOf = (value) => NUMBER_WORDS[value?.toLowerCase()] ?? Number(value?.replace('½', '0.5'));
const PATTERN = new RegExp(`(?<![\\w-])(${DIGIT})\\s*[-–]\\s*(${DIGIT})\\s*[-–]\\s*(${DIGIT})(?![\\w-])`, 'i');
const UNIT = '(?:tablets?|capsules?|doses?|drops?|puffs?|m[lL]|units?)';
const QUANTITY = new RegExp(`\\b${COUNT}\\s+${UNIT}\\b`, 'i');
const DURATION = new RegExp(`\\b(${COUNT})\\s*(days?|weeks?)\\b`, 'i');
const DURATION_RANGE = new RegExp(`\\b${COUNT}\\s*(?:to|[-/])\\s*${COUNT}\\s*(?:days?|weeks?)\\b`, 'i');
const TIMING = /\b(?:morning|noon|afternoon|evening|night|bedtime)\b/i;
const FREQUENCY = /\b(?:once(?: a day| daily)?|twice(?: a day| daily)?|thrice(?: a day| daily)?|daily|[oObBtT][dD][sS]?)\b/i;
const CORRECTION = /\b(?:correction|actually|instead|make that|change that|rather than)\b/i;
const ambiguous = (line) => /\b(?:not|no|or|maybe|either|unless|if|when needed|as needed|as required|except|depending|until|prn|every other|every second|alternate|weekdays?|weekends?|then (?:increase|decrease|reduce|change|switch|skip|take|stop))\b/i.test(line) || CORRECTION.test(line);

function extractLine(segment, { allowBare = true } = {}) {
  const line = segment.replace(/^\s*(?:please\s+)?(?:(?:add|continue|start|prescribe|give|take|also|then)\s+)+/i, '').trim();
  const pattern = PATTERN.exec(line);
  const duration = DURATION.exec(line);
  const quantity = QUANTITY.exec(line);
  const timing = TIMING.exec(line);
  const frequency = FREQUENCY.exec(line);
  const foodTiming = /\b(?:before\s+(?:food|meals?)|after\s+(?:food|meals?))\b/i.exec(line);
  const marker = [pattern, duration, quantity, timing, frequency, foodTiming].reduce((min, match) => Math.min(min, match?.index ?? line.length), line.length);
  if (marker === line.length && !allowBare) return null;
  const head = line.slice(0, marker).replace(/[,\s]+$/, '').replace(/\s+(?:take|for|at|in the|in|every|with)$/i, '').replace(/[,\s]+$/, '').trim();
  if (!head || !/\p{L}/u.test(head)) return null;
  const strengthMatch = /\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|ml|g)?)$/i.exec(head);
  const drug = strengthMatch ? head.slice(0, strengthMatch.index) : head;
  const strength = strengthMatch?.[1] || '';
  const form = /\b(?:tablet|tab)\b/i.test(head) ? 'tab' : /\bcapsules?\b/i.test(head) ? 'cap' : /\bsyrup\b/i.test(head) ? 'syrup' : null;
  const slot = timing && ({ morning: 0, noon: 1, afternoon: 1, night: 2, bedtime: 2 })[timing[0].toLowerCase()];
  const conflicts = ambiguous(line) || DURATION_RANGE.test(line);
  let dose = '';
  if (!conflicts && pattern) dose = pattern.slice(1).map(countOf).join('-');
  if (!conflicts && !pattern && quantity && /\b(?:tablets?|capsules?)$/i.test(quantity[0]) && Number.isInteger(slot) && !/twice|thrice|\b(?:bd|tds)\b/i.test(line) &&
    [...line.matchAll(new RegExp(TIMING.source, 'gi'))].length === 1 &&
    [...line.matchAll(new RegExp(QUANTITY.source, 'gi'))].length === 1) {
    const doses = [0, 0, 0];
    doses[slot] = countOf(quantity[0].split(/\s/)[0]);
    dose = doses.join('-');
  }
  const days = !conflicts && duration ? countOf(duration[1]) * (/week/i.test(duration[2]) ? 7 : 1) : null;
  const food = !conflicts && foodTiming ? /^after/i.test(foodTiming[0]) ? 'after' : 'before' : null;
  return normaliseItem({
    drug, strength, form, dose_pattern: dose, food, days, heard: segment,
    unsure: conflicts || !knownNames.has(drug.toLowerCase().split(' ')[0]),
    evidence: { drug, strength, form: form ? head : '', dose_pattern: dose ? (pattern?.[0] || line.slice(quantity.index, timing.index + timing[0].length)) : '', frequency: frequency?.[0], food: foodTiming?.[0], days: days ? duration[0] : '' },
  });
}

export function rulesDictation(text, { allowBare = true } = {}) {
  let items = [];
  const advice = [];
  const tests = [];
  let follow = null;
  let replace = false;
  const source = String(text || '');
  const segments = source.split(/(?<!\d)\.|\.(?!\d)|[;\n]+|,\s*(?=(?:add|prescribe|avoid|drink|rest|advice\s*:|demo use only|review in|correction)\b)/i)
    .map((s) => s.trim()).filter(Boolean);
  for (const segment of segments) {
    const correction = /^(?:(?:correction|actually)\b\s*[:,]?|no\s*[,;:])\s*/i.exec(segment);
    if (correction) replace = true;
    const seg = correction ? segment.slice(correction[0].length) : segment;
    const rev = seg.match(/^(?:review|follow[ -]?up|come back|revisit)\s+(?:in\s+)?(\d+)\s*(days?|weeks?)\b/i);
    if (rev) { follow = Number(rev[1]) * (/week/i.test(rev[2]) ? 7 : 1); continue; }
    // Keep unparsed follow-up wording for review, rather than rounding calendar months to a fixed day count.
    if (/^(?:review|follow[ -]?up|come back|revisit)\b/i.test(seg)) {
      const months = seg.match(/^(?:review|follow[ -]?up|come back|revisit)\s+(?:in\s+)?(\d+)\s*months?\b/i);
      if (months) {
        const today = todayISO();
        const [year, month, day] = today.split('-').map(Number);
        const end = new Date(Date.UTC(year, month - 1 + Number(months[1]) + 1, 0)).getUTCDate();
        follow = new Date(Date.UTC(year, month - 1 + Number(months[1]), Math.min(day, end))).toISOString().slice(0, 10);
      } else advice.push(seg);
      continue;
    }
    if (/^(?:avoid|drink|walk|diet|rest|reduce|eat|exercise|no sugar|advice[: ]|demo use only)\b/i.test(seg)) { advice.push(seg); continue; }
    if (/^(?:tests?|cbc|hba1c|lipid|x-?ray|scan|ecg|tsh|urine)\b/i.test(seg) && !PATTERN.test(seg)) { tests.push(seg); continue; }
    const item = extractLine(seg, { allowBare: allowBare && (segments.length === 1 || Boolean(correction)) });
    if (!item) {
      if (correction || CORRECTION.test(seg)) items = items.map((previous) => ({ ...previous, unsure: true }));
      continue;
    }
    if (correction) {
      const name = item.drug.toLowerCase();
      const prior = items.filter((previous) => previous.drug.toLowerCase() === name);
      if (prior.length === 1) items = items.filter((previous) => previous !== prior[0]);
      else items = items.map((previous) => ({ ...previous, unsure: true }));
      item.unsure = true;
    }
    // These quotes refer to exactly what the recognizer returned, including corrections.
    item.heard = segment;
    items.push(item);
  }
  return { items, advice: advice.join('. ') || null, tests: tests.join('. ') || null,
    follow_up_date: typeof follow === 'string' ? follow : follow ? addDaysISO(todayISO(), follow) : null, replace };
}

// Merge a dictation into the draft (appends items, fills empty advice/tests/follow-up).
export async function dictate(appointmentId, text, staff) {
  prescribingVisit(appointmentId, staff);
  const parsed = await parseDictation(text);
  return applyParsedDictation(appointmentId, parsed, text, staff);
}
// Apply the exact previewed draft contents, without a second model call.
export function applyParsedDictation(appointmentId, parsed, text, staff) {
  const draft = ensureDraft(appointmentId, staff);
  const names = new Set(parsed.items.map((it) => it.drug.toLowerCase()));
  const matching = draft.items.filter((it) => names.has(it.drug.toLowerCase()));
  const previous = !parsed.replace ? draft.items : matching.length === 1 && parsed.items.length === 1
    ? draft.items.filter((it) => it !== matching[0]) : draft.items.map((it) => ({ ...it, unsure: true }));
  const items = [...previous, ...parsed.items];
  const transcript = [draft.dictation, text].filter(Boolean).join('\n\n');
  run('UPDATE prescriptions SET items = ?, advice = COALESCE(advice, ?), tests = COALESCE(tests, ?), follow_up_date = COALESCE(follow_up_date, ?), dictation = ? WHERE id = ?',
    JSON.stringify(items), parsed.advice, parsed.tests, parsed.follow_up_date, transcript, draft.id);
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

export function approve(rxId, staff, { revision } = {}) {
  const res = tx(() => {
    const rx = staffPrescription(rxId, staff);
    const appt = getAppointment(rx.appointment_id, staff.clinic_id ?? 1);
    assertDoctorFor(staff, appt);
    if (rx.status === 'approved') return { rx, already: true, appt }; // idempotent: a double tap does nothing twice
    if (rx.status !== 'draft') throw new AppError('locked', 'This version was replaced by a newer one.', 409);
    if (revision !== undefined && revision !== rx.revision) throw new AppError('draft_changed', 'This draft changed after review. Reload and review the latest version.', 409);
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
  const r = Array.isArray(rx.items) ? rx : shape(rx);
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
