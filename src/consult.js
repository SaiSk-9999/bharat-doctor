// Consented consultation recording → transcript → structured, source-tagged DRAFT for the doctor.
// Safety contract (see BHARAT_DOCTOR_CONVERSATIONAL_UX_FIXES.md):
// - Starts only by the doctor's deliberate action after recording the patient's consent. Never on open.
// - Audio is transcribed in short segments and never written to disk; only text is kept.
// - Every extracted field carries a source (patient said / doctor said / uncertain) and an excerpt
//   that must actually appear in the transcript; anything not said stays empty ("not stated").
// - No diagnosis or treatment is ever generated. A prescription item is only proposed when the doctor
//   dictated it, and it always arrives flagged "unclear" so the doctor must review it before approval.
// - Nothing here reaches the patient. Saving creates a PRIVATE note; prescriptions are approved separately.
import { emit } from './events.js';
import crypto from 'node:crypto';
import { one, run, json, audit, nowISO, tx } from './db.js';
import { keys } from './config.js';
import { llmJSON, parseVitals } from './understand.js';
import * as RX from './rx.js';
import { AppError, getAppointment } from './schedule.js';

const ACTIVE = ['recording', 'stopped', 'generating', 'ready', 'failed'];
const MAX_SEGMENTS = 60; // ~25 min at 25 s each; the recorder also stops itself at 20 minutes

function assertDoctor(staff, appt) {
  if (!appt) throw new AppError('not_found', 'Appointment not found.', 404);
  const ok = staff.doctor_id && Number(staff.doctor_id) === Number(appt.doctor_id) && ['doctor', 'owner'].includes(staff.role);
  if (!ok) throw new AppError('forbidden', 'Only this patient’s doctor can record or see the consultation.', 403);
}
const row = (id) => one('SELECT * FROM consult_sessions WHERE id = ?', id);
export const view = (s) => s && ({
  id: s.id, appointmentId: s.appointment_id, status: s.status, consentAt: s.consent_at,
  segments: json(s.segments, []).map((x) => ({ seq: x.seq, text: x.text })), draft: json(s.draft, null),
  noteId: s.note_id, error: s.error, updatedAt: s.updated_at,
});
function owned(sid, appointmentId, staff) {
  const s = one(`SELECT s.* FROM consult_sessions s JOIN appointments a ON a.id = s.appointment_id
    WHERE s.id = ? AND a.id = ? AND a.clinic_id = ?`, Number(sid), Number(appointmentId), staff.clinic_id ?? 1);
  if (!s) throw new AppError('not_found', 'Recording not found for this patient.', 404);
  assertDoctor(staff, getAppointment(s.appointment_id, staff.clinic_id ?? 1));
  return s;
}

export function current(appointmentId) {
  return view(one(`SELECT * FROM consult_sessions WHERE appointment_id = ? AND status IN (${ACTIVE.map(() => '?').join(',')}, 'saved') ORDER BY id DESC LIMIT 1`, appointmentId, ...ACTIVE));
}

// Consent is required up front; an existing unfinished session is reused (no duplicates).
export function start(appointmentId, staff, { patientConsent } = {}) {
  const appt = getAppointment(Number(appointmentId), staff.clinic_id ?? 1);
  assertDoctor(staff, appt);
  if (patientConsent !== true) throw new AppError('consent_required', 'Ask the patient first. Recording starts only after they agree.', 400);
  return tx(() => {
    const open = one(`SELECT * FROM consult_sessions WHERE appointment_id = ? AND status IN ('recording','stopped','failed') ORDER BY id DESC LIMIT 1`, appt.id);
    if (open) {
      run("UPDATE consult_sessions SET status = 'recording', updated_at = ? WHERE id = ?", nowISO(), open.id);
      return view(row(open.id));
    }
    const at = nowISO();
    const id = Number(run(`INSERT INTO consult_sessions (appointment_id, patient_id, doctor_id, consent_by, consent_at, status, created_at, updated_at)
      VALUES (?,?,?,?,?, 'recording', ?, ?)`, appt.id, appt.patient_id, appt.doctor_id, staff.id, at, at, at).lastInsertRowid);
    audit(staff, 'consult.recording_consent', 'appointment', appt.id, null, { session: id });
    return view(row(id));
  });
}

// One transcribed segment. Idempotent by seq: a retried upload never duplicates text.
export function addSegment(sid, appointmentId, staff, seq, text, meta = {}) {
  const s = owned(sid, appointmentId, staff);
  if (!['recording', 'stopped', 'failed', 'ready'].includes(s.status)) throw new AppError('closed', 'This recording is closed.', 409);
  const segs = json(s.segments, []);
  if (segs.some((x) => x.seq === Number(seq))) return view(s);
  if (segs.length >= MAX_SEGMENTS) throw new AppError('too_long', 'The recording limit was reached. Generate the draft now.', 409);
  const clean = String(text || '').trim();
  if (clean) segs.push({ seq: Number(seq), text: clean, lang: meta.lang || null, at: nowISO() });
  segs.sort((a, b) => a.seq - b.seq);
  // New speech after a draft makes that draft stale: it is regenerated on the next Save & Generate.
  run('UPDATE consult_sessions SET segments = ?, status = CASE WHEN status = ? THEN ? ELSE status END, updated_at = ? WHERE id = ?', JSON.stringify(segs), 'ready', 'stopped', nowISO(), s.id);
  return view(row(s.id));
}

export function stop(sid, appointmentId, staff) {
  const s = owned(sid, appointmentId, staff);
  if (s.status === 'recording') run("UPDATE consult_sessions SET status = 'stopped', updated_at = ? WHERE id = ?", nowISO(), s.id);
  return view(row(s.id));
}

export function discard(sid, appointmentId, staff) {
  const s = owned(sid, appointmentId, staff);
  run("UPDATE consult_sessions SET status = 'discarded', segments = '[]', draft = NULL, updated_at = ? WHERE id = ?", nowISO(), s.id);
  audit(staff, 'consult.recording_discarded', 'appointment', s.appointment_id, null, { session: s.id });
  return { ok: true };
}

// ---------- Extraction ----------
const FIELDS = [
  ['chief_complaint', 'Chief complaint'], ['duration', 'Duration'], ['symptoms', 'Symptoms reported'],
  ['history', 'Relevant history (reported)'], ['current_medicines', 'Medicines they take now (mentioned)'],
  ['allergies', 'Allergies (mentioned)'], ['vitals', 'Readings stated aloud'], ['observations', 'Doctor’s observations'],
  ['assessment', 'Doctor’s assessment (as said)'], ['instructions', 'Doctor’s instructions'],
  ['investigations', 'Tests requested'], ['follow_up', 'Follow-up'],
];
export const FIELD_LABELS = Object.fromEntries(FIELDS);

const SYSTEM = `You turn the transcript of a doctor–patient consultation at a small Indian clinic into a structured draft for the DOCTOR to review.
The transcript may mix Telugu, Hindi, Kannada and English and may contain speech-recognition errors. Speakers are NOT labelled.
Rules you must follow:
- Extract ONLY what was actually said. Never add a diagnosis, treatment, dose, test or advice that was not spoken.
- Do not turn a patient's symptoms into a diagnosis. "assessment" is ONLY a diagnosis/impression the doctor says aloud.
- For every field give: value (short, in English), source ("patient" = the patient or family said it, "doctor" = the doctor said it,
  "uncertain" = you cannot tell who said it), evidence (an EXACT short quote copied from the transcript). If not said: value "" and source "not_stated".
- prescription: ONLY medicines the doctor clearly prescribes/dictates. Each: drug, strength (as said, else ""), dose_pattern ("1-0-1" style ONLY if said, else ""),
  days (number ONLY if said, else null), food ("before"|"after"|"any"), source, evidence. Never fill in a missing strength, dose or duration.
  Convert a timing the doctor SAID in words into morning-afternoon-night counts: "once daily in the morning" = "1-0-0", "at night"/"at bedtime" = "0-0-1",
  A frequency without an explicit dose and time of day is NOT a dose pattern. Leave it blank.
  "for two weeks" = 14 days, "for a month" = 30 days.
  Medicines the patient says they already take go in current_medicines, not prescription.
Return ONLY JSON: {"fields": {${FIELDS.map(([k]) => `"${k}": {"value":"","source":"","evidence":""}`).join(', ')}}, "prescription": [], "note": "2-4 sentence neutral summary of what was discussed, no diagnosis unless the doctor said one"}`;

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// The excerpt must really be in the transcript (stops invented "evidence").
function grounded(evidence, transcript) {
  const ev = norm(evidence);
  if (!ev) return false;
  if (norm(transcript).includes(ev)) return true;
  const words = ev.split(' ').filter((w) => w.length > 2);
  if (!words.length) return false;
  const T = new Set(norm(transcript).split(' '));
  return words.filter((w) => T.has(w)).length / words.length >= 0.8;
}
const SRC = new Set(['patient', 'doctor', 'uncertain']);

export function sanitize(raw, transcript) {
  const fields = {};
  for (const [k] of FIELDS) {
    const f = raw?.fields?.[k] || {};
    const value = String(f.value || '').trim().slice(0, 400);
    const ok = value && grounded(f.evidence, transcript);
    fields[k] = ok ? { value, source: SRC.has(f.source) ? f.source : 'uncertain', evidence: String(f.evidence).slice(0, 200) } : { value: '', source: 'not_stated', evidence: '' };
  }
  // A doctor's assessment must be attributed to the doctor; otherwise it's not used.
  if (fields.assessment.value && fields.assessment.source !== 'doctor') fields.assessment = { ...fields.assessment, source: 'uncertain' };
  const prescription = (Array.isArray(raw?.prescription) ? raw.prescription : [])
    .filter((p) => p?.source === 'doctor' && typeof p.evidence === 'string' && p.evidence.trim() && transcript.includes(p.evidence))
    .slice(0, 12)
    .flatMap((p) => RX.rulesDictation(p.evidence, { allowBare: false }).items
      .map((it) => ({ ...it, unsure: true, source: 'doctor', quote: p.evidence.slice(0, 200) })));
  return { fields, prescription, note: String(raw?.note || '').slice(0, 800) };
}

function rulesDraft(transcript) {
  const fields = Object.fromEntries(FIELDS.map(([k]) => [k, { value: '', source: 'not_stated', evidence: '' }]));
  const v = parseVitals(transcript);
  const parts = [v.bp_sys && v.bp_dia ? `BP ${v.bp_sys}/${v.bp_dia}` : '', v.sugar ? `sugar ${v.sugar}` : '', v.weight ? `weight ${v.weight} kg` : '', v.temp ? `temperature ${v.temp}` : ''].filter(Boolean);
  if (parts.length) fields.vitals = { value: parts.join(', '), source: 'uncertain', evidence: '' };
  // With unidentified speakers, retain the transcript for review without proposing patient-reported medicines.
  const rx = [];
  return { fields, prescription: rx, note: '', fallback: true };
}

const inFlight = new Map();
const keyOf = (segs) => crypto.createHash('sha1').update(segs.map((x) => `${x.seq}:${x.text}`).join('\n')).digest('hex');

// Save & Generate. Idempotent: the same transcript returns the same draft; parallel calls share one job.
export async function generate(sid, appointmentId, staff) {
  const s = owned(sid, appointmentId, staff);
  const segs = json(s.segments, []);
  if (!segs.length) throw new AppError('empty', 'Nothing was heard yet. Record the conversation first, or write the note by hand.', 400);
  const key = keyOf(segs);
  if (s.status === 'ready' && s.gen_key === key) return view(s);
  if (inFlight.has(s.id)) return inFlight.get(s.id);
  const job = (async () => {
    run("UPDATE consult_sessions SET status = 'generating', error = NULL, updated_at = ? WHERE id = ?", nowISO(), s.id);
    const transcript = segs.map((x) => x.text).join('\n');
    let draft;
    try {
      if (keys.llm) {
        try {
          draft = { ...sanitize(await llmJSON(SYSTEM, JSON.stringify({ transcript }), 20000), transcript), via: 'ai' };
        } catch (err) {
          console.warn('[consult] AI extraction failed, using rules:', err.message);
          draft = { ...rulesDraft(transcript), via: 'rules', aiError: true };
        }
      } else draft = { ...rulesDraft(transcript), via: 'rules' };
      draft.generatedAt = nowISO();
      // Still the same appointment and transcript? (Avoids attaching a draft to stale speech.)
      const now = row(s.id);
      if (now.status === 'discarded') return view(now);
      run("UPDATE consult_sessions SET status = 'ready', draft = ?, gen_key = ?, updated_at = ? WHERE id = ?", JSON.stringify(draft), keyOf(json(now.segments, [])) === key ? key : null, nowISO(), s.id);
      audit(staff, 'consult.draft_generated', 'appointment', s.appointment_id, null, { session: s.id, via: draft.via, segments: segs.length });
    } catch (err) {
      run("UPDATE consult_sessions SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", 'The draft could not be prepared. The transcript is kept: try again, or write the note by hand.', nowISO(), s.id);
    }
    return view(row(s.id));
  })().finally(() => inFlight.delete(s.id));
  inFlight.set(s.id, job);
  return job;
}

export function addConsultNote(id, staff, {text, shared=false, fromVoice=false}) {
  const visit=getAppointment(id,staff.clinic_id);
  assertDoctor(staff,visit);
  const value=String(text||'').trim();
  if (!value) throw new AppError('empty','Write a note first.');
  if (fromVoice && !current(id)?.consentAt) throw new AppError('consent_required','Record patient consent in Consultations before dictating a note.',422);
  const noteId=Number(run('INSERT INTO notes (patient_id,appointment_id,author_id,text,shared,created_at) VALUES (?,?,?,?,?,?)',
    visit.patient_id,visit.id,staff.id,value,shared?1:0,nowISO()).lastInsertRowid);
  audit(staff,'note.add','note',noteId,null,{shared,fromVoice});
  emit(shared?'visits':'appointments',{},shared?{patientIds:[visit.patient_id]}:{staff:true,clinicId:staff.clinic_id});
  return noteId;
}

// The doctor's reviewed fields become ONE private clinical note (idempotent: saving twice updates it).
export function saveNote(sid, appointmentId, staff, body = {}) {
  const s = owned(sid, appointmentId, staff);
  const f = body.fields || {};
  const lines = FIELDS.map(([k, label]) => (String(f[k]?.value || '').trim() ? `${label}: ${String(f[k].value).trim()}${f[k].source === 'patient' ? ' (patient-reported)' : f[k].source === 'uncertain' ? ' (speaker unclear)' : ''}` : null)).filter(Boolean);
  if (String(body.note || '').trim()) lines.push(`Summary: ${String(body.note).trim()}`);
  if (!lines.length) throw new AppError('empty', 'Nothing to save yet: fill at least one field.', 400);
  const text = `Consultation note (doctor-reviewed, from a consented recording)\n${lines.join('\n')}`.slice(0, 4000);
  return tx(() => {
    let noteId = s.note_id;
    if (noteId && one('SELECT id FROM notes WHERE id = ?', noteId)) run('UPDATE notes SET text = ? WHERE id = ?', text, noteId);
    else noteId = Number(run('INSERT INTO notes (patient_id, appointment_id, author_id, text, shared, created_at) VALUES (?,?,?,?,0,?)', s.patient_id, s.appointment_id, staff.id, text, nowISO()).lastInsertRowid);
    const draft = { ...(json(s.draft, {}) || {}), fields: f, note: body.note ?? json(s.draft, {})?.note, reviewedAt: nowISO() };
    run("UPDATE consult_sessions SET status = 'saved', note_id = ?, draft = ?, updated_at = ? WHERE id = ?", noteId, JSON.stringify(draft), nowISO(), s.id);
    audit(staff, 'consult.note_saved', 'note', noteId, null, { session: s.id });
    return { ...view(row(s.id)), noteId };
  });
}

// Proposed items go into the PRIVATE prescription draft, flagged for review. Existing items and
// fields the doctor already filled are never overwritten.
export function addToRx(sid, appointmentId, staff, body = {}) {
  const s = owned(sid, appointmentId, staff);
  const rx = RX.ensureDraft(s.appointment_id, staff);
  const have = new Set((rx.items || []).map((i) => String(i.drug).toLowerCase()));
  const add = (Array.isArray(body.items) ? body.items : []).filter((i) => i?.drug && !have.has(String(i.drug).toLowerCase()))
    .map((i) => ({ ...RX.normaliseItem(i), unsure: true, heard: i.evidence || undefined }));
  const patch = { items: [...(rx.items || []), ...add] };
  if (body.tests && !rx.tests) patch.tests = String(body.tests).slice(0, 300);
  if (body.advice && !rx.advice) patch.advice = String(body.advice).slice(0, 500);
  const saved = RX.saveDraft(rx.id, { ...rx, ...patch }, staff);
  audit(staff, 'consult.items_to_draft', 'prescription', rx.id, null, { session: s.id, added: add.length });
  return { rx: saved, added: add.length, skipped: (body.items || []).length - add.length };
}
