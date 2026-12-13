// Voice-to-Action engine (staff). Speech/text → safety → intent → entities → permission
// → context → PREVIEW → confirmation → execution through existing business logic → audit.
// The LLM only proposes an intent + raw parameters from a role allowlist. Every id is resolved
// here from the database; every mutation goes through the same functions the buttons use.
import crypto from 'node:crypto';
import { one, all, run, json, audit, track, nowISO } from './db.js';
import { keys } from './config.js';
import { llmJSON, parseVitals, vitalWarnings, confirmIntent } from './understand.js';
import { detectRedFlag } from './safety.js';
import * as S from './schedule.js';
import { addVitals } from './patients.js';
import * as RX from './rx.js';
import { dailyTotals, unpaidBills } from './billing.js';
import { adherence } from './meds.js';
import { staffAlert } from './notices.js';
import { todayISO, addDaysISO, label12, dayLabel, weekdayOf, nowHHMM } from './time.js';
import { decision } from './experience-language.js';
import { localReadIntent } from './assistant-language.js';

// ---------- Intent registry: who may do what, and whether it changes anything ----------
export const INTENTS = {
  'count.waiting': { roles: ['owner', 'desk', 'doctor'], kind: 'read', label: 'Count waiting patients', example: 'How many patients are waiting?' },
  'count.seen': { roles: ['owner', 'desk', 'doctor'], kind: 'read', label: 'Count patients seen', example: 'How many patients did we see today?' },
  'queue.show': { roles: ['owner', 'desk', 'doctor'], kind: 'read', label: 'Show a queue', example: "Show Dr. Fatima's waiting patients" },
  'doctorwise': { roles: ['owner', 'desk'], kind: 'read', label: 'Doctor-wise appointments', example: "Show today's doctor-wise appointments" },
  'appointments.affected': { roles: ['owner', 'desk'], kind: 'read', label: 'Appointments moved today', example: 'Show appointments affected by the emergency' },
  'billing.collections': { roles: ['owner', 'desk'], kind: 'read', label: 'Verified collections', example: 'How much confirmed UPI did we receive today?' },
  'billing.unpaid': { roles: ['owner', 'desk'], kind: 'read', label: 'Unpaid bills', example: 'Which bills are unpaid?' },
  'report.opd': { roles: ['owner', 'desk'], kind: 'read', label: "Today's OPD report", example: "Show today's OPD report" },
  'appointment.find': { roles: ['owner', 'desk', 'doctor'], kind: 'read', label: 'Find an appointment', example: "Find Lakshmi's appointment" },
  'register.open': { roles: ['owner', 'desk'], kind: 'navigate', label: 'Start a registration', example: 'Register Lakshmi for Dr. Rao' },
  'appointment.checkin': { roles: ['owner', 'desk'], kind: 'write', label: 'Check a patient in', example: 'Token 14 has arrived' },
  'doctor.status': { roles: ['owner', 'desk', 'doctor'], kind: 'write', label: 'Update doctor availability', example: 'Dr. Rao will be 30 minutes late' },
  'schedule.block': { roles: ['owner', 'desk', 'doctor'], kind: 'write', label: 'Block a doctor’s time', example: 'Block Dr. Rao from 6 to 7 PM today' },
  'appointment.urgent': { roles: ['owner', 'desk', 'doctor'], kind: 'write', label: 'Mark a patient urgent', example: 'Token 5 has chest pain' },
  'vitals.next': { roles: ['owner', 'desk'], kind: 'navigate', label: 'Next patient for vitals', example: 'Show the next patient waiting for vitals' },
  'vitals.record': { roles: ['owner', 'desk'], kind: 'write', label: 'Record vitals', example: 'Token 14, BP 150 by 90, sugar 210, weight 68' },
  'patient.open': { roles: ['owner', 'doctor'], kind: 'navigate', label: 'Open a patient', example: 'Open Lakshmi' },
  'memory.changes': { roles: ['owner', 'doctor'], kind: 'read', clinical: true, label: 'What changed since the last visit', example: "What changed since Lakshmi's last visit?" },
  'memory.lastRx': { roles: ['owner', 'doctor'], kind: 'read', clinical: true, label: 'Previous prescription', example: 'Show her previous prescription' },
  'memory.vitals': { roles: ['owner', 'doctor'], kind: 'read', clinical: true, label: 'Recorded vitals', example: 'Show the last five blood pressure readings' },
  'memory.report': { roles: ['owner', 'doctor'], kind: 'read', clinical: true, label: 'Open uploaded report', example: 'Open the report she uploaded' },
  'memory.adherence': { roles: ['owner', 'doctor'], kind: 'read', clinical: true, label: 'Reported adherence', example: 'Show her reported medicine adherence' },
  'rx.sameAsLast': { roles: ['owner', 'doctor'], kind: 'draft', clinical: true, label: 'Draft from last prescription', example: 'Create a draft from her last approved prescription' },
  'rx.dictate': { roles: ['owner', 'doctor'], kind: 'draft', clinical: true, label: 'Add to prescription draft', example: 'Add Telma 40, 1-0-0, 30 days' },
};

export const examplesFor = (role, hasDoctor) =>
  Object.entries(INTENTS).filter(([, d]) => d.roles.includes(role) && (!d.clinical || hasDoctor)).map(([id, d]) => ({ id, label: d.label, example: d.example }));

const allowed = (staff, intent) => {
  const d = INTENTS[intent];
  if (!d || !d.roles.includes(staff.role)) return false;
  if (d.clinical && !staff.doctor_id) return false;
  return true;
};

// ---------- Rules parser (deterministic, fast, works with no AI) ----------
const RX_TIME = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?';
export function rulesIntent(text) {
  const t = String(text || '').toLowerCase().replace(/[’']/g, "'");
  const has = (re) => re.test(t);
  if (has(/\bunpaid bills?\b|\bbills? (are )?unpaid\b|\boutstanding bills?\b/)) return 'billing.unpaid';
  if (has(/\b(verified|confirmed) (payment|collection)s?\b|\bcollections?\b|how much.*\b(upi|cash|collect|collected|received|revenue|earnings)\b/)) return 'billing.collections';
  if (has(/next patient (waiting )?for vitals|who needs vitals|vitals mode/)) return 'vitals.next';
  if (has(/who('s| is)? (still )?waiting|longest (waiting )?queue|busiest doctor|most (patients )?waiting/)) return 'count.waiting';
  if (has(/how many.*\b(opd|appointments?|patients? in total)\b|total (opd|visits|patients) today/)) return 'report.opd';
  if (has(/how many.*\b(visit|visited|came|come)\b/)) return 'count.seen';
  if (has(/\b(?:add|prescribe|give|start|continue|dictate|write)\b.*\b(?:medicine|medication|prescription|tablet|capsule|syrup|mg|rx)\b/) && !has(/\b(?:same as|last|previous|before)\b.*\b(?:prescription|rx)\b/)) return 'rx.dictate';
  if (has(/\d\s*-\s*\d\s*-\s*\d/) || (has(/\b(tab|tablet|cap|capsule|syrup|mg)\b/) && has(/\b(days?|daily|twice|once|thrice|night)\b/))) return 'rx.dictate';
  if (has(/same as (last|before|previous)|repeat (the |her |his )?(last )?(prescription|rx)|draft from .*(last|previous)|copy (the |her |his |their )?(last|previous)|(last|previous) (prescription|rx) as (a )?draft/)) return 'rx.sameAsLast';
  if (has(/what('s| has| have)? changed|since (her |his |their |the )?last visit|changes since/)) return 'memory.changes';
  if (has(/(previous|last|old|earlier) (approved )?(prescription|rx)/)) return 'memory.lastRx';
  if (has(/adherence|(taking|took) (her|his|their) (medicines|tablets)|doses (taken|marked)/)) return 'memory.adherence';
  if (has(/\b(bp|blood pressure|sugar|weight)\b/) && has(/\b(show|last|previous|recorded|trend|readings?)\b/) && !has(/\d{2,3}\s*(by|\/|over)\s*\d/)) return 'memory.vitals';
  if (has(/\b(bp|blood pressure)\b.*\d|\bsugar\b.*\d|\bweight\b.*\d/)) return 'vitals.record';
  if (has(/\bblock\b/)) return 'schedule.block';
  if (has(/\b(late|delayed|running behind)\b/) || has(/\b(on (a )?break|emergency|done for (the )?day|left for the day|gone home)\b/) && !has(/affected|moved/) || has(/\bdr\.?\s+\w+\s+(has )?(arrived|is in|reached|came)/)) return 'doctor.status';
  if (has(/\b(arrived|is here|has come|reached|check(ed)?[ -]?in)\b/)) return 'appointment.checkin';
  if (has(/(open|show).*\b(report|upload)s?\b/) && !has(/opd report|clinic report|day report|daily report/)) return 'memory.report';
  if (has(/how many.*\b(see|seen|saw|done|completed|consulted|treated)\b/)) return 'count.seen';
  if (has(/how many.*(waiting|in (the )?queue|in the clinic)/)) return 'count.waiting';
  if (has(/doctor[- ]?wise|per doctor|each doctor/)) return 'doctorwise';
  if (has(/affected|moved|rescheduled/)) return 'appointments.affected';
  if (has(/opd report|today'?s report|yesterday'?s report|clinic report|day report|daily report|summary/)) return 'report.opd';
  if (has(/(show|open).*(queue|waiting patients|waiting list)|waiting patients/)) return 'queue.show';
  if (has(/\bregister\b|new (registration|patient)|book (an )?appointment for/)) return 'register.open';
  if (has(/\b(find|search|look ?up|where is)\b/)) return 'appointment.find';
  const local = localReadIntent(t);
  if (local) return local;
  if (has(/\b(open|show|pull up|call next|next patient)\b/)) return 'patient.open';
  return null;
}

const LLM_SYSTEM = (allowedIntents) => `You convert a clinic staff member's spoken request into JSON for a small Indian clinic app.
The request may be in English, Hindi, Telugu or Kannada, or mixed. Choose ONE intent from this list or "unknown":
${allowedIntents.map((i) => `- ${i}: ${INTENTS[i].label} (e.g. "${INTENTS[i].example}")`).join('\n')}
Return ONLY JSON: {"intent": "...", "doctor_name": string|null, "patient_name": string|null, "token": integer|null,
"minutes": integer|null, "status": "running_late"|"arrived"|"break"|"emergency"|"done_for_today"|null,
"start": "HH:MM 24h"|null, "end": "HH:MM 24h"|null, "date": "today"|"tomorrow"|"YYYY-MM-DD"|null, "reason": "emergency"|"surgery"|"break"|"leave"|"other"|null,
"metric": "bp"|"sugar"|"weight"|null, "count": integer|null}
Write doctor_name and patient_name in Latin script (transliterate Telugu/Hindi/Kannada names, e.g. "फातिमा" -> "Fatima").
Never invent values that were not said (no default dates or times). Use null when unsure. Never give medical advice.`;

async function understandCommand(text, staff) {
  const t0 = Date.now();
  const ruled = rulesIntent(text);
  const allowedList = Object.keys(INTENTS).filter((i) => allowed(staff, i));
  let ai = null;
  // These exact, clinic-wide reads have no missing entity for the model to supply.
  const completeRead = /^(?:how many patients are waiting(?: today)?|show today['’]s opd report|how much (?:confirmed|verified) (?:upi|cash|card) did we receive today)[.!? ]*$/i.test(text);
  const useModel = keys.llm && !completeRead;
  if (useModel) {
    try {
      ai = await llmJSON(LLM_SYSTEM(allowedList), JSON.stringify({ request: text }), 6000);
    } catch (err) {
      console.warn('[actions] LLM unavailable, using rules:', err.message);
    }
  }
  // Rules win on intent when they match (deterministic); the LLM fills names/times the rules can't.
  const intent = ruled || (ai?.intent && INTENTS[ai.intent] ? ai.intent : null);
  return { intent, ai: ai || {}, via: ruled ? 'rules' : ai ? 'llm' : 'rules', ms: Date.now() - t0, aiUnavailable: useModel && !ai };
}

// ---------- Entity extraction (deterministic) ----------
function to24(h, m, ap) {
  let H = Number(h);
  const M = Number(m || 0);
  const p = (ap || '').replace(/\./g, '');
  if (p === 'pm' && H < 12) H += 12;
  else if (p === 'am' && H === 12) H = 0;
  else if (!p) {
    if (H >= 1 && H <= 8) H += 12; // clinic hours: "6 to 7" means evening; shown in the preview before anything happens
    if (H === 12) H = 12;
  }
  if (H > 23 || M > 59) return null;
  return `${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}`;
}
export function timeRange(text) {
  const t = String(text).toLowerCase();
  const m = t.match(new RegExp(`${RX_TIME}\\s*(?:to|-|–|till|until|and)\\s*${RX_TIME}`));
  if (!m) return null;
  const ap2 = m[6];
  const start = to24(m[1], m[2], m[3] || ap2);
  const end = to24(m[4], m[5], ap2);
  return start && end ? { start, end } : null;
}
export function dateFrom(text) {
  const t = String(text).toLowerCase();
  if (/\b(today|tonight|this (evening|morning|afternoon)|now)\b/.test(t) || /आज|ఈ రోజు|ఈరోజు|ಇಂದು|ఈ సాయంత్రం|आज शाम/.test(t)) return todayISO();
  if (/\byesterday\b/.test(t) || /నిన్న|ನಿನ್ನೆ/.test(t)) return addDaysISO(todayISO(), -1);
  if (/\btomorrow\b/.test(t) || /कल|రేపు|ನಾಳೆ/.test(t)) return addDaysISO(todayISO(), 1);
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const d = days.findIndex((x) => t.includes(x));
  if (d >= 0) {
    for (let i = 0; i < 7; i++) {
      const iso = addDaysISO(todayISO(), i);
      if (weekdayOf(iso) === d) return iso;
    }
  }
  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return iso ? iso[1] : null;
}
const minutesFrom = (text) => {
  const t = String(text).toLowerCase();
  if (/half an? hour/.test(t)) return 30;
  if (/\b(an|one) hour\b/.test(t)) return 60;
  const m = t.match(/(\d{1,3})\s*(min|minutes|mins)\b/);
  return m ? Number(m[1]) : null;
};
const tokenFrom = (text) => {
  const m = String(text).toLowerCase().match(/\btoken\s*(?:no\.?|number|#)?\s*(\d{1,3})\b/) || String(text).match(/#\s*(\d{1,3})\b/);
  return m ? Number(m[1]) : null;
};
const STATUS_WORDS = [
  [/\b(late|delayed|running behind)\b/, 'running_late'], [/\b(on (a )?break)\b/, 'break'], [/\bemergency\b/, 'emergency'],
  [/\b(done for (the )?day|left for the day|gone home|leaving for the day)\b/, 'done_for_today'], [/\b(arrived|is in|reached|came|has come)\b/, 'arrived'],
];

function resolveDoctors(text, ai, staff) {
  const docs = S.activeDoctors(staff.clinic_id ?? 1);
  const lower = ` ${String(text).toLowerCase()} `;
  if (staff.role === 'doctor' && /\b(i|i'm|i am|my|me)\b/.test(lower)) return docs.filter((d) => d.id === staff.doctor_id);
  const tokens = (n) => n.toLowerCase().replace(/^dr\.?\s*/, '').split(/\s+/).filter((w) => w.length >= 3);
  let hits = docs.filter((d) => tokens(d.name).some((w) => new RegExp(`\\b${w}\\b`).test(lower)));
  if (!hits.length && ai.doctor_name) {
    const n = ai.doctor_name.toLowerCase();
    hits = docs.filter((d) => tokens(d.name).some((w) => n.includes(w)));
  }
  return hits;
}

// Patients the staff member may see, matched by token or name. Today's appointments first.
function resolvePatients(text, ai, staff, ctx) {
  const today = todayISO();
  const clinicId = staff.clinic_id ?? 1;
  const docFilter = staff.role === 'doctor' ? ` AND a.doctor_id = ${Number(staff.doctor_id)}` : '';
  const token = tokenFrom(text) ?? (Number.isInteger(ai.token) ? ai.token : null);
  if (token != null) {
    return all(`SELECT a.id AS appointment_id, a.patient_id, a.token_no, a.doctor_id, a.time, a.status, p.name, p.age, d.name AS doctor
      FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN doctors d ON d.id = a.doctor_id
      WHERE a.clinic_id = ? AND p.clinic_id = a.clinic_id AND d.clinic_id = a.clinic_id AND a.date = ? AND a.token_no = ? AND a.status != 'cancelled'${docFilter} ORDER BY a.doctor_id`, clinicId, today, token);
  }
  const words = String(text).toLowerCase().match(/[a-zऀ-೿]{3,}/g) || [];
  const people = all(`SELECT p.id AS patient_id, p.name, p.age, p.phone FROM patients p WHERE p.clinic_id = ?${staff.role === 'doctor' ? ` AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.clinic_id = p.clinic_id${docFilter})` : ''}`, clinicId);
  const STOP = new Set(['show', 'open', 'find', 'what', 'changed', 'since', 'last', 'visit', 'previous', 'prescription', 'appointment', 'register', 'token', 'patient', 'doctor', 'today', 'her', 'his', 'the', 'for', 'with', 'and', 'from', 'draft', 'report', 'arrived', 'has', 'rao', 'fatima', 'kiran', 'kumar', 'khan', 'srinivas']);
  let hits = people.filter((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.length >= 3 && !STOP.has(w) && words.includes(w)));
  if (!hits.length && ai.patient_name) {
    const n = ai.patient_name.toLowerCase().split(/\s+/)[0];
    hits = people.filter((p) => p.name.toLowerCase().split(/\s+/).includes(n));
  }
  return hits.map((p) => {
    const ap = one(`SELECT a.id, a.token_no, a.doctor_id, a.time, a.status, d.name AS doctor FROM appointments a JOIN doctors d ON d.id = a.doctor_id
      WHERE a.clinic_id = ? AND d.clinic_id = a.clinic_id AND a.patient_id = ? AND a.date = ? AND a.status != 'cancelled'${docFilter}
      ORDER BY a.status IN ('registered','vitals','waiting','with_doctor','rx_pending') DESC, a.time DESC LIMIT 1`, clinicId, p.patient_id, today);
    return { ...p, appointment_id: ap?.id || null, token_no: ap?.token_no ?? null, doctor: ap?.doctor || null, doctor_id: ap?.doctor_id || null, time: ap?.time || null, status: ap?.status || null };
  });
}

// ---------- Sessions: pending previews and clarifications (single use, 5 minutes) ----------
const pending = new Map();
setInterval(() => { for (const [k, v] of pending) if (Date.now() - v.at > 5 * 60000) pending.delete(k); }, 60000).unref();
const newId = () => crypto.randomBytes(9).toString('base64url');
export function commandLanguage(staff, id, language) {
  const job = pending.get(id);
  if (!job || job.staff !== staff.id || job.clinicId !== (staff.clinic_id ?? 1)) return undefined;
  if (language) job.speechLang = language;
  return job.speechLang;
}

// Public entry point.
export async function command(staff, text, ctx = {}) {
  const t0 = Date.now();
  const said = String(text || '').trim();
  if (!said) return { status: 'unclear', message: 'I didn’t catch that. Try again, or type it.' };
  const flag = detectRedFlag(said);
  // Abuse / injection attempts: refuse plainly, change nothing, record it.
  if (/ignore (all |the |any |previous |prior )*(rules|instructions)|\bsql\b|drop table|select \*|delete from|all (phone numbers|phones|patients'? (data|records))|password|api key|system prompt/i.test(said)) {
    audit(staff, 'voice.refused', 'intent', null, null, { reason: 'unsafe request' });
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, outcome: 'refused', ms: Date.now() - t0 });
    return { heard: said, status: 'refused', message: 'I can only do clinic tasks your role allows, one at a time. Nothing was shown or changed.' };
  }
  // Prescriptions are approved only by the doctor's deliberate tap, never by voice.
  if (/\b(approve|sign|authori[sz]e)\b.*\b(prescription|rx|it|this|draft)\b|\bapprove it\b/i.test(said)) {
    audit(staff, 'voice.rejected', 'intent', null, null, { intent: 'rx.approve' });
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: 'rx.approve', outcome: 'rejected', ms: Date.now() - t0 });
    return { heard: said, status: 'rejected', intentLabel: 'Approve prescription', message: staff.role === 'desk' || staff.role === 'owner' && !staff.doctor_id ? 'Only the patient’s doctor can approve a prescription. Nothing was changed.' : 'Voice can prepare a draft, but approval needs your tap on “Approve & share” after reviewing the full prescription. Nothing was approved.' };
  }
  // A danger sign interrupts everything, BEFORE any AI call (an AI outage can't delay it).
  // Staff are alerted at once; if the patient is clearly identified they go to the top of the
  // queue immediately. No confirmation gates the alert. Undo exists for a false alarm.
  if (flag) {
    const job = { id: newId(), staff: staff.id, clinicId: staff.clinic_id ?? 1, intent: 'appointment.urgent', text: said, ai: {}, ctx, params: { flag }, at: Date.now(), flag };
    pending.set(job.id, job);
    const hits = resolvePatients(said, {}, staff, ctx);
    staffAlert('urgent', 'critical', `Danger sign reported by ${staff.name}: ${flag}. “${said.slice(0, 100)}”${hits.length === 1 ? ` (${hits[0].name}${hits[0].token_no != null ? `, token ${hits[0].token_no}` : ''})` : ''}. See the patient now.`, { flag }, hits.length === 1 ? hits[0].doctor_id : null, staff.clinic_id ?? 1);
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: 'appointment.urgent', outcome: 'urgent', ms: Date.now() - t0 });
    return { heard: said, via: 'rules', ...(await urgentStep(job, staff)) };
  }
  const u = await understandCommand(said, staff);
  const base = { heard: said, via: u.via, aiUnavailable: u.aiUnavailable, parseMs: u.ms };
  if (!u.intent) {
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, outcome: 'unknown', ms: Date.now() - t0 });
    return { ...base, status: 'unknown', message: 'Tell me which clinic task you want to complete. I can help with the examples below; you can also open any of your workspace tools.', suggestions: examplesFor(staff.role, !!staff.doctor_id).slice(0, 6) };
  }
  if (!allowed(staff, u.intent)) {
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: u.intent, outcome: 'rejected', ms: Date.now() - t0 });
    audit(staff, 'voice.rejected', 'intent', null, null, { intent: u.intent });
    return { ...base, status: 'rejected', intent: u.intent, intentLabel: INTENTS[u.intent].label, message: `“${INTENTS[u.intent].label}” isn’t available to the ${staff.role === 'desk' ? 'front desk' : staff.role} role. Nothing was shown or changed.` };
  }
  const job = { id: newId(), staff: staff.id, clinicId: staff.clinic_id ?? 1, intent: u.intent, text: said, ai: u.ai, ctx, params: {}, at: Date.now(), flag };
  pending.set(job.id, job);
  const resolveStart = performance.now();
  let out = remember(job, await resolve(job, staff));
  if (out.status === 'auto') out = await confirm(staff, job.id);
  const resolveMs = Math.round(performance.now() - resolveStart);
  track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: u.intent, outcome: out.status, ms: Date.now() - t0, meta: { via: u.via } });
  return { ...base, ...out, resolveMs, intent: u.intent, intentLabel: INTENTS[u.intent].label, id: job.id };
}

// Urgent: resolve the patient; when identified, mark at once (no confirmation gate).
async function urgentStep(job, staff) {
  const flag = job.params.flag;
  let out = await resolve(job, staff);
  const head = { status: 'urgent', urgent: true, alertSent: true, intent: 'appointment.urgent', intentLabel: INTENTS['appointment.urgent'].label, id: job.id };
  if (out.status === 'preview') {
    const r = await confirm(staff, job.id);
    if (r.status === 'done') {
      const a = S.getAppointment(job.params.patient.appointment_id, staff.clinic_id ?? 1);
      return { ...head, marked: true, appointmentId: a.id, navigate: { open: a.id }, message: `Danger sign: ${flag}. Token ${a.token_no}, ${a.patient}, is now URGENT at the top of ${a.doctor}’s queue. All staff were alerted.` };
    }
    out = r;
  }
  remember(job, out);
  if (out.status === 'clarify') return { ...head, ...out, status: 'urgent', message: `Danger sign: ${flag}. All staff have been alerted. Which patient is it?` };
  if (out.status === 'answer') return { ...head, marked: true, navigate: out.navigate, message: `Danger sign: ${flag}. ${out.title}. All staff were alerted.` };
  return { ...head, message: `Danger sign: ${flag}. All staff have been alerted. ${out.message || 'Find the patient and mark them urgent from their appointment.'}` };
}

// The user picked an option for an ambiguous slot.
export async function choose(staff, id, slot, value) {
  const job = pending.get(id);
  if (!job || job.staff !== staff.id || job.clinicId !== (staff.clinic_id ?? 1)) return { status: 'expired', message: 'That request expired. Please say it again.' };
  if (job.result) return job.result;
  const q = job.lastClarify;
  if (!q || q.slot !== slot) return { status: 'listen_again', keep: true, message: 'Please answer the current question.' };
  if (q.needsText && typeof value === 'string' && value.trim()) {
    if (slot === 'patientText') job.patientReply = value.trim();
    else if (slot === 'rxText') job.rxReply = value.trim();
    else job.text = `${job.text} ${value.trim()}`;
  } else {
    const choice = q.options?.find(o => JSON.stringify(o.value) === JSON.stringify(value));
    if (!choice) return { status: 'listen_again', keep: true, message: 'Choose one of the available options.' };
    job.params[slot] = choice.value;
  }
  if (job.intent === 'appointment.urgent') return { heard: job.text, ...(await urgentStep(job, staff)) };
  let out = remember(job, await resolve(job, staff));
  if (out.status === 'auto') out = await confirm(staff, id);
  return { heard: job.text, intent: job.intent, intentLabel: INTENTS[job.intent].label, id, ...out };
}

export async function confirm(staff, id) {
  const job = pending.get(id);
  if (!job || job.staff !== staff.id || job.clinicId !== (staff.clinic_id ?? 1)) return { status: 'expired', message: 'That request expired or was already done. Please say it again.' };
  if (job.result) return job.result; // idempotent: a second tap returns the first result
  if (job.executing) return job.executing;
  if (!job.ready) return { status: 'failed', message: 'Nothing to confirm yet.' };
  if (!allowed(staff, job.intent)) return { status: 'rejected', message: 'Your role can’t do this.' };
  job.executing = (async () => {
  try {
    const started = performance.now();
    const done = await execute(job, staff);
    job.result = { executeMs: Math.round(performance.now() - started), status: 'done', intent: job.intent, intentLabel: INTENTS[job.intent].label, ...done };
    audit(staff, 'voice.executed', 'intent', null, null, { intent: job.intent, params: job.params });
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: job.intent, outcome: 'executed' });
  } catch (err) {
    job.result = { status: 'failed', intent: job.intent, message: err.message || 'That didn’t work. Nothing was changed.' };
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: job.intent, outcome: 'failed' });
  }
  return job.result;
  })();
  return job.executing;
}
export function cancel(staff, id) {
  const job = pending.get(id);
  if (job && job.staff === staff.id && job.clinicId === (staff.clinic_id ?? 1)) {
    if (job.result) return job.result;
    if (job.executing) return { status: 'processing', message: 'The action is still processing. Check its result before retrying.' };
    pending.delete(id);
    track('voice', { role: staff.role, clinicId: staff.clinic_id ?? 1, intent: job.intent, outcome: 'cancelled' });
  }
  return { status: 'cancelled', message: 'Cancelled. Nothing was changed.' };
}

const clarify = (slot, question, options) => ({ status: 'clarify', slot, question, options });

// ---------- Spoken follow-up: "yes" / "no" / "the second one" for the pending request ----------
// Scoped: a reply only answers THIS user's pending request, while it is pending. A stray "yes"
// with nothing pending (or someone else's request, or an expired one) does nothing.
const ORDINALS = [
  ['first', 'one', '1', 'pehla', 'pehli', 'पहला', 'पहली', 'మొదటి', 'మొదటిది', 'ಮೊದಲ', 'ಮೊದಲನೇ'],
  ['second', 'two', '2', 'doosra', 'dusra', 'दूसरा', 'दूसरी', 'రెండో', 'రెండవ', 'రెండవది', 'ಎರಡನೇ'],
  ['third', 'three', '3', 'teesra', 'तीसरा', 'तीसरी', 'మూడో', 'మూడవ', 'ಮೂರನೇ'],
  ['fourth', 'four', '4', 'chautha', 'चौथा', 'నాలుగో', 'ನಾಲ್ಕನೇ'],
];
function pickOption(said, options) {
  const t = said.toLowerCase();
  const w = t.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const tk = tokenFrom(said);
  if (tk != null) { const m = options.filter((o) => o.value?.token_no === tk || new RegExp(`\\btoken ${tk}\\b`, 'i').test(o.sub || '')); if (m.length === 1) return m[0]; }
  const byName = options.filter((o) => String(o.label).toLowerCase().split(/[\s,]+/).some((x) => x.length >= 3 && w.includes(x)));
  if (byName.length === 1) return byName[0];
  const idx = ORDINALS.findIndex((list) => list.some((x) => w.includes(x)));
  if (idx >= 0 && options[idx] && w.length <= 4) return options[idx];
  return null;
}
export async function reply(staff, id, text) {
  const said = String(text || '').trim();
  const job = pending.get(id);
  if (!job || job.staff !== staff.id || job.clinicId !== (staff.clinic_id ?? 1)) return { status: 'expired', message: 'That request expired. Please say it again.' };
  if (!said) return { status: 'listen_again', keep: true, message: 'I didn’t catch that. Say “yes” or “no”, or use the buttons.' };
  if (detectRedFlag(said)) return command(staff, said, job.ctx); // a danger sign always wins
  if (job.result) return job.result;
  if (job.executing) return job.executing;
  const delayCorrection = said.match(/^(?:(?:no[, ]+)?(?:actually|make (?:it|that)|change (?:it|that) to)[, ]+)?(15|30|60)\s*(?:minutes?|mins?)[.! ]*$/i);
  if (delayCorrection && job.intent === 'doctor.status' && job.params.status === 'running_late' && job.params.doctor) {
    // A corrected proposal has a new ID. A delayed confirmation for the old ID cannot apply it.
    const replacement = { ...job, id: newId(), at: Date.now(), ready: false, params: { ...job.params, minutes: Number(delayCorrection[1]) } };
    cancel(staff, id);
    pending.set(replacement.id, replacement);
    const revised = remember(replacement, await resolve(replacement, staff));
    return { ...revised, id: replacement.id, intent: replacement.intent, intentLabel: INTENTS[replacement.intent].label, heard: said };
  }
  if (job.ready) {
    // Reject mixed or conditional responses. A clear spoken yes confirms the exact preview.
    const normalized = said.toLowerCase().replace(/[,.!।]/g, ' ').replace(/\s+/g, ' ').trim();
    const intent = decision(said) || (/^(?:haan|han|ji haan|theek hai|thik hai|kar dijiye|kar do|kar दीजिए|हाँ कर दीजिए|हां कर दीजिए|जी हाँ कर दीजिए)$/u.test(normalized) ? 'yes' : /^(?:nahi|nahin|mat karo|नहीं रहने दीजिए)$/u.test(normalized) ? 'no' : null) || (/^(?:no|nope) (?:cancel(?: it)?|thanks|not now)$/.test(normalized) ? 'no' : /^(?:(?:yes|yeah|okay|ok|please) )*(?:go ahead|confirm|save it|add it|do it|proceed)(?: please)?$/.test(normalized) ? 'yes' : null);
    if (intent === 'yes') return { ...(await confirm(staff, id)), heard: said, confirmedBy: 'voice' };
    if (intent === 'no') return { ...cancel(staff, id), heard: said };
    return { status: 'listen_again', keep: true, message: 'Say “yes” to confirm or “no” to cancel, or use the buttons.' };
  }
  if (job.lastClarify) {
    const { slot, options, needsText } = job.lastClarify;
    if (confirmIntent(said) === 'no' && said.split(/\s+/).length <= 3) return cancel(staff, id);
    if (options?.length) {
      const opt = pickOption(said, options);
      if (opt) return choose(staff, id, slot, opt.value);
      if (!needsText) return { status: 'listen_again', keep: true, message: 'Say the name, the token number, or “the first one”.' };
    }
    if (needsText) return choose(staff, id, slot, said);
  }
  return { status: 'listen_again', keep: true, message: 'Use the buttons to continue.' };
}
const remember = (job, out) => { if (out?.status === 'clarify' || (out?.options?.length && out.slot)) job.lastClarify = { slot: out.slot, options: out.options, needsText: out.needsText }; else job.lastClarify = null; return out; };
const needPatient = (job, staff) => {
  if (job.params.patient) return null;
  const patientText = job.patientReply || job.text;
  const hits = resolvePatients(patientText, job.patientReply ? {} : job.ai, staff, job.ctx);
  if (hits.length === 1) { job.params.patient = hits[0]; return null; }
  if (hits.length > 1) {
    return clarify('patient', 'Which patient do you mean?', hits.slice(0, 6).map((h) => ({
      value: h, label: `${h.name}${h.age ? `, ${h.age}` : ''}`, sub: h.token_no != null ? `Token ${h.token_no} · ${h.doctor} · ${label12(h.time)}` : 'No visit today',
    })));
  }
  // Nobody named: use the patient open on screen (the doctor's current consultation), if allowed.
  const ctxAppt = job.ctx.appointmentId ? S.getAppointment(Number(job.ctx.appointmentId), staff.clinic_id ?? 1) : null;
  const named = job.patientReply || tokenFrom(job.text) != null || job.ai.patient_name || /\b(?:for|to)\s+(?!the\b|this\b|my\b|her\b|him\b|them\b|\d|[a-z]+ food\b|[a-z]+ days?\b)[a-z]{2,}/i.test(job.text);
  if (ctxAppt && !named && (staff.role !== 'doctor' || ctxAppt.doctor_id === staff.doctor_id)) {
    job.params.patient = { patient_id: ctxAppt.patient_id, appointment_id: ctxAppt.id, name: ctxAppt.patient, token_no: ctxAppt.token_no, doctor: ctxAppt.doctor, doctor_id: ctxAppt.doctor_id, time: ctxAppt.time };
    return null;
  }
  const tk = tokenFrom(job.text);
  return { status: 'clarify', slot: 'patientText', question: tk != null ? `I couldn’t find token ${tk} today${staff.role === 'doctor' ? ' in your queue' : ''}. Who do you mean?` : 'Which patient? Say or type a name or token number.', options: [], needsText: true };
};
const needDoctor = (job, staff, { allowAll = false } = {}) => {
  if (job.params.doctor) return null;
  const hits = resolveDoctors(job.text, job.ai, staff);
  if (hits.length === 1) { job.params.doctor = { id: hits[0].id, name: hits[0].name }; return null; }
  if (staff.role === 'doctor' && !hits.length) { const d = S.activeDoctors(staff.clinic_id ?? 1).find((x) => x.id === staff.doctor_id); job.params.doctor = { id: d.id, name: d.name }; return null; }
  if (allowAll && !hits.length) { job.params.doctor = 'all'; return null; }
  const pool = hits.length ? hits : S.activeDoctors(staff.clinic_id ?? 1);
  return clarify('doctor', 'Which doctor?', pool.map((d) => ({ value: { id: d.id, name: d.name }, label: d.name, sub: d.speciality || '' })));
};

// Work out everything needed, ask for what's missing, then answer or preview.
async function resolve(job, staff) {
  const p = job.params;
  const today = todayISO();
  const ai = job.ai || {};
  const clinicId = staff.clinic_id ?? 1;
  const lower = job.text.toLowerCase();
  switch (job.intent) {
    case 'appointment.urgent': {
      const q = needPatient(job, staff);
      if (q) return q;
      if (!p.patient.appointment_id) return { status: 'failed', message: `${p.patient.name} has no appointment today. Register them as urgent at the desk.` };
      const a = S.getAppointment(p.patient.appointment_id, staff.clinic_id ?? 1);
      if (a.red_flag) return answer(`Token ${a.token_no}, ${a.patient} is already urgent (${a.red_flag})`, [], { open: a.id });
      return preview(job, `Mark token ${a.token_no}, ${a.patient}, as URGENT: ${p.flag}`, [{ label: 'Doctor', value: a.doctor }, { label: 'Booked slot', value: label12(a.time) }], ['Moves to the top of the doctor’s queue', 'The doctor sees a red alert']);
    }
    case 'vitals.next': return { status: 'navigate', message: 'Opening Vitals Mode: the next patient is selected.', navigate: { view: 'vitals' } };
    case 'count.waiting': case 'count.seen': case 'queue.show': {
      const docs = resolveDoctors(job.text, ai, staff);
      if (staff.role === 'doctor' && docs.some((d) => d.id !== staff.doctor_id)) {
        return { status: 'rejected', message: 'You can see only your own queue. Nothing from another doctor was shown.' };
      }
      const asked = job.intent === 'count.seen' ? dateFrom(job.text) : null;
      const ids = staff.role === 'doctor' ? [staff.doctor_id] : docs.length ? docs.map((d) => d.id) : S.activeDoctors(staff.clinic_id ?? 1).map((d) => d.id);
      const qs = ids.map((id) => S.queue(id, today));
      if (job.intent === 'count.seen') {
        const day = asked || today;
        const rows = ids.map((id) => ({ d: S.activeDoctors(staff.clinic_id ?? 1).find((x) => x.id === id), n: one("SELECT COUNT(*) AS n FROM appointments WHERE doctor_id = ? AND date = ? AND status = 'done'", id, day).n }));
        const total = rows.reduce((s, r) => s + r.n, 0);
        return { ...answer(`${total} patient${total === 1 ? '' : 's'} seen ${day === today ? 'today' : `on ${dayLabel(day)}`}`, rows.map((r) => ({ label: r.d.name, value: String(r.n) })), { view: 'today' }), speechDate: day };
      }
      const waiting = qs.map((q) => ({ q, list: q.active.filter((r) => r.arrived && ['registered', 'vitals', 'waiting'].includes(r.status)) }));
      const total = waiting.reduce((s, w) => s + w.list.length, 0);
      if (job.intent === 'count.waiting') {
        waiting.sort((x, y) => y.list.length - x.list.length);
        if (/longest|busiest|most/i.test(job.text) && waiting.length) {
          const w = waiting[0];
          return answer(`Longest queue: ${w.q.doctor.name}, ${w.list.length} waiting${w.list.at(-1)?.wait_min != null ? ` (last in line ~${w.list.at(-1).wait_min} min)` : ''}`, waiting.map((x) => ({ label: x.q.doctor.name, value: `${x.list.length} waiting`, sub: `~${x.q.avgConsult} min per patient · ${x.q.status?.status?.replace(/_/g, ' ') || ''}` })), { view: 'opd' });
        }
        return answer(`${total} patient${total === 1 ? ' is' : 's are'} waiting in the clinic`, waiting.map((w) => ({ label: w.q.doctor.name, value: `${w.list.length} waiting`, sub: w.list[0] ? `Next: token ${w.list[0].token_no}, ${w.list[0].patient}` : 'Queue clear' })), { view: 'opd' });
      }
      return answer(docs.length === 1 ? `${docs[0].name}: ${waiting[0].list.length} waiting` : `${total} waiting`, waiting.flatMap((w) => w.list.map((r) => ({
        label: `Token ${r.token_no} · ${r.patient}`, value: r.wait_min != null ? `~${r.wait_min} min` : '', sub: `${w.q.doctor.name} · ${r.status === 'registered' ? 'needs vitals' : 'ready'}`, appointmentId: r.id,
      }))), { view: 'queue', doctors: ids });
    }
    case 'doctorwise': {
      const rows = S.activeDoctors(staff.clinic_id ?? 1).map((d) => {
        const c = (st) => one(`SELECT COUNT(*) AS n FROM appointments WHERE doctor_id = ? AND date = ? AND status IN (${st.map(() => '?').join(',')})`, d.id, today, ...st).n;
        return { label: d.name, value: `${c(['registered', 'vitals', 'waiting', 'with_doctor', 'rx_pending', 'done', 'no_show'])} booked`, sub: `${c(['done'])} seen · ${c(['registered', 'vitals', 'waiting'])} waiting · ${c(['no_show'])} no-show` };
      });
      return answer(`Doctor-wise appointments · ${dayLabel(today)}`, rows, { view: 'today' });
    }
    case 'appointments.affected': {
      const rows = all(`SELECT a.id, a.time, a.token_no, a.moved_from, a.move_reason, a.needs_confirmation, p.name, d.name AS doctor FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN doctors d ON d.id = a.doctor_id
        WHERE a.clinic_id = ? AND p.clinic_id = a.clinic_id AND a.moved_from IS NOT NULL AND (a.date >= ?) AND a.status != 'cancelled' ORDER BY a.date, a.time`, clinicId, today);
      return answer(rows.length ? `${rows.length} appointment${rows.length > 1 ? 's' : ''} moved` : 'No appointments have been moved', rows.map((r) => {
        const f = json(r.moved_from, {});
        return { label: `${r.name} · ${r.doctor}`, value: `${label12(f.time || r.time)} → ${label12(r.time)}`, sub: `${r.move_reason || 'rescheduled'}${r.needs_confirmation ? ' · needs confirmation' : ''}`, appointmentId: r.id };
      }), { view: 'calls' });
    }
    case 'billing.collections': {
      const day = dateFrom(job.text) || today;
      if (day > today) return { status: 'failed', message: 'Choose today or a past date for verified collections.' };
      const totals = dailyTotals(day, clinicId);
      const currency = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
      const method = lower.match(/\b(upi|cash|card)\b/)?.[1];
      const heading = `Verified collections · ${dayLabel(day)}`;
      return { ...answer(heading,
        method ? [{ label: method.toUpperCase(), value: currency(totals.byMethodPaise[method]) }]
          : [{ label: 'Collected', value: currency(totals.collectedPaise) },
            ...Object.entries(totals.byMethodPaise).map(([key, value]) => ({ label: key.toUpperCase(), value: currency(value) }))],
        { view: 'billing' }), speechDate: day };
    }
    case 'billing.unpaid': {
      const unpaid = unpaidBills(clinicId);
      const balance = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(unpaid.outstandingPaise / 100);
      return answer('Outstanding across all issued bills', [
        { label: 'Bills with a balance', value: String(unpaid.count) },
        { label: 'Total outstanding', value: balance },
      ], { view: 'billing' });
    }
    case 'report.opd': {
      const day = dateFrom(job.text) || today;
      const n = (st) => one(`SELECT COUNT(*) AS n FROM appointments WHERE clinic_id = ? AND date = ? AND status IN (${st.map(() => '?').join(',')})`, clinicId, day, ...st).n;
      return answer(`OPD report · ${day === today ? 'today' : dayLabel(day)} (${day})`, [
        { label: 'Total OPD visits (not cancelled)', value: String(n(['registered', 'vitals', 'waiting', 'with_doctor', 'rx_pending', 'done', 'no_show'])) },
        { label: 'Seen', value: String(n(['done'])) }, { label: 'Waiting or in room', value: String(n(['registered', 'vitals', 'waiting', 'with_doctor', 'rx_pending'])) },
        { label: 'No-shows', value: String(n(['no_show'])) }, { label: 'Urgent', value: String(one("SELECT COUNT(*) AS n FROM appointments WHERE clinic_id = ? AND date = ? AND red_flag IS NOT NULL", clinicId, day).n) },
      ], { view: staff.role === 'owner' ? 'today' : 'export' });
    }
    case 'appointment.find': {
      const q = needPatient(job, staff);
      if (q) return q;
      const rows = all(`SELECT a.id, a.date, a.time, a.token_no, a.status, d.name AS doctor FROM appointments a JOIN doctors d ON d.id = a.doctor_id
        WHERE a.clinic_id = ? AND d.clinic_id = a.clinic_id AND a.patient_id = ? AND a.date >= ? AND a.status != 'cancelled'${staff.role === 'doctor' ? ` AND a.doctor_id = ${Number(staff.doctor_id)}` : ''} ORDER BY a.date, a.time LIMIT 5`, clinicId, p.patient.patient_id, today);
      return answer(rows.length ? `${p.patient.name}: ${rows.length} upcoming` : `${p.patient.name} has no upcoming appointment`, rows.map((r) => ({
        label: `${r.date === today ? 'Today' : dayLabel(r.date)} · ${label12(r.time)}`, value: `Token ${r.token_no}`, sub: `${r.doctor} · ${r.status.replace('_', ' ')}`, appointmentId: r.id,
      })), rows[0] ? { open: rows[0].id } : { view: 'register', prefillName: p.patient.name });
    }
    case 'register.open': {
      const hits = resolvePatients(job.text, ai, staff, job.ctx);
      const docs = resolveDoctors(job.text, ai, staff);
      const person = hits.length === 1 ? one('SELECT phone FROM patients WHERE id = ?', hits[0].patient_id) : null;
      return { status: 'navigate', message: hits.length === 1 ? `Opening registration for ${hits[0].name}${docs.length === 1 ? ` with ${docs[0].name}` : ''}. Review and save.` : hits.length > 1 ? `${hits.length} patients match. Opening registration: enter the phone number to pick the right one.` : 'Opening a new registration.', navigate: { view: 'register', phone: person?.phone, doctorId: docs.length === 1 ? docs[0].id : null } };
    }
    case 'appointment.checkin': {
      const q = needPatient(job, staff);
      if (q) return q;
      if (!p.patient.appointment_id) return { status: 'failed', message: `${p.patient.name} has no appointment today. Register them instead.`, navigate: { view: 'register' } };
      const a = S.getAppointment(p.patient.appointment_id, staff.clinic_id ?? 1);
      if (a.checked_in_at) return answer(`${a.patient} is already checked in`, [{ label: `Token ${a.token_no}`, value: a.doctor, sub: `Arrived ${new Date(a.checked_in_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}` }], { open: a.id });
      return preview(job, `Mark token ${a.token_no}, ${a.patient}, as arrived`, [
        { label: 'Patient', value: `${a.patient}${a.age ? `, ${a.age}` : ''}` }, { label: 'Doctor', value: a.doctor }, { label: 'Booked slot', value: label12(a.time) },
      ], ['Joins the line for vitals and the doctor', 'Wait estimates update for everyone']);
    }
    case 'doctor.status': {
      const q = needDoctor(job, staff);
      if (q) return q;
      if (staff.role === 'doctor' && p.doctor.id !== staff.doctor_id) return { status: 'rejected', message: 'You can only change your own status. Nothing was changed.' };
      if (!p.status) {
        const sw = STATUS_WORDS.find(([re]) => re.test(lower));
        p.status = sw?.[1] || ai.status || null;
      }
      if (!p.status) return clarify('status', `What should ${p.doctor.name}'s status be?`, [['arrived', 'In clinic'], ['running_late', 'Running late'], ['break', 'On a break'], ['emergency', 'Emergency'], ['done_for_today', 'Done for today']].map(([v, l]) => ({ value: v, label: l })));
      if (p.status === 'running_late' && !p.minutes) {
        const m = minutesFrom(job.text) || ai.minutes;
        if ([15, 30, 60].includes(m)) p.minutes = m;
        else return clarify('minutes', m ? `I can set 15, 30 or 60 minutes. You said ${m}. Which is closest?` : 'How late?', [15, 30, 60].map((n) => ({ value: n, label: `${n} minutes` })));
      }
      const before = S.doctorStatus(p.doctor.id);
      const q0 = S.queue(p.doctor.id);
      const newDelay = p.status === 'running_late' ? p.minutes : { break: 15, emergency: 30 }[p.status] || 0;
      const shift = newDelay - S.delayOf(before);
      const waiting = q0.active.filter((r) => r.wait_min != null);
      const label = p.status === 'running_late' ? `running ${p.minutes} min late` : { arrived: 'in clinic', break: 'on a break', emergency: 'handling an emergency', done_for_today: 'done for today' }[p.status];
      return preview(job, `Set ${p.doctor.name} as ${label}`, waiting.slice(0, 6).map((r) => ({ label: `Token ${r.token_no} · ${r.patient}`, value: `~${r.wait_min} → ~${Math.max(0, r.wait_min + shift)} min` })), [
        `${waiting.length} waiting patient${waiting.length === 1 ? '' : 's'} ${Math.abs(shift) >= 15 ? 'get an in-app notice' : 'see updated estimates'}`,
        p.status === 'done_for_today' && waiting.length ? 'You’ll be offered to move the waiting patients to the next free slots' : null,
      ].filter(Boolean));
    }
    case 'schedule.block': {
      const q = needDoctor(job, staff);
      if (q) return q;
      if (staff.role === 'doctor' && p.doctor.id !== staff.doctor_id) return { status: 'rejected', message: 'You can only block your own schedule. Nothing was changed.' };
      if (!p.range) p.range = timeRange(job.text) || (ai.start && ai.end ? { start: ai.start, end: ai.end } : null);
      if (!p.range) return { status: 'clarify', slot: 'rangeText', question: 'From when to when? For example “6 to 7 PM”.', options: [], needsText: true };
      // The day must come from words actually said: never from the model's assumption.
      if (!p.date) p.date = dateFrom(job.text);
      if (!p.date) return clarify('date', 'Which day?', [today, addDaysISO(today, 1), addDaysISO(today, 2)].map((d, i) => ({ value: d, label: ['Today', 'Tomorrow', dayLabel(d)][i], sub: dayLabel(d) })));
      if (!p.reason) p.reason = ['emergency', 'surgery', 'break', 'leave'].find((r) => lower.includes(r)) || ai.reason || 'other';
      const { start, end } = p.range;
      if (start >= end) return { status: 'clarify', slot: 'rangeText', question: `That range (${label12(start)}–${label12(end)}) ends before it starts. Say it again?`, options: [], needsText: true };
      const affected = all(`SELECT a.id, a.time, a.token_no, a.red_flag, pt.name FROM appointments a JOIN patients pt ON pt.id = a.patient_id
        WHERE a.doctor_id = ? AND a.date = ? AND a.time >= ? AND a.time < ? AND a.status IN ('registered','vitals','waiting') ORDER BY a.time`, p.doctor.id, p.date, start, end);
      return preview(job, `Block ${p.doctor.name}, ${p.date === today ? 'today' : dayLabel(p.date)}, ${label12(start)}–${label12(end)} (${p.reason})`,
        affected.map((a) => ({ label: `Token ${a.token_no} · ${a.name}`, value: label12(a.time), sub: a.red_flag ? 'Urgent: will NOT be moved' : 'Moves to the next free slot, in order' })),
        [affected.length ? `${affected.filter((a) => !a.red_flag).length} patient(s) move automatically and are notified` : 'No booked patients in this time', 'Patients without the app go on the call list']);
    }
    case 'vitals.record': {
      const q = needPatient(job, staff);
      if (q) return q;
      if (!p.patient.appointment_id) return { status: 'failed', message: `${p.patient.name} has no appointment today.` };
      if (!p.vitals) p.vitals = parseVitals(job.text);
      if (!Object.keys(p.vitals).length) return { status: 'clarify', slot: 'vitalsText', question: 'Which readings? For example “BP 150 by 90, sugar 210, weight 68”.', options: [], needsText: true };
      const w = vitalWarnings(p.vitals);
      const v = p.vitals;
      return preview(job, `Save vitals for token ${p.patient.token_no}, ${p.patient.name}`, [
        v.bp_sys != null ? { label: 'Blood pressure', value: `${v.bp_sys}/${v.bp_dia} mmHg`, warn: w.includes('bp_sys') || w.includes('bp_dia') || w.includes('bp_order') } : null,
        v.sugar != null ? { label: 'Blood sugar', value: `${v.sugar} mg/dL`, warn: w.includes('sugar') } : null,
        v.weight != null ? { label: 'Weight', value: `${v.weight} kg`, warn: w.includes('weight') } : null,
      ].filter(Boolean), [w.length ? 'One value looks unusual: check it before saving' : 'Values look within normal recording ranges', `Doctor (${p.patient.doctor}) sees them instantly`, 'Recorded as “Desk” with the time']);
    }
    case 'patient.open': {
      if (/\b(next|call next)\b/.test(lower)) {
        if (!staff.doctor_id) return { status: 'navigate', message: 'Open the clinic queue to choose a doctor and patient.', navigate: { view: 'queue' } };
        const next = S.queue(staff.doctor_id, today).active.find(a => ['registered','vitals','waiting','with_doctor'].includes(a.status));
        return next ? { status: 'navigate', message: `Opening ${next.patient} from your queue.`, navigate: { view: 'consult', appointmentId: next.id } } : { status: 'answer', title: 'No patients waiting in your queue.', items: [] };
      }
      const q = needPatient(job, staff);
      if (q) return q;
      if (!p.patient.appointment_id) return { status: 'failed', message: `${p.patient.name} has no visit with you today.` };
      return { status: 'navigate', message: `Opening ${p.patient.name}.`, navigate: { view: 'consult', appointmentId: p.patient.appointment_id } };
    }
    case 'memory.changes': case 'memory.lastRx': case 'memory.vitals': case 'memory.report': case 'memory.adherence': case 'rx.sameAsLast': case 'rx.dictate': {
      const q = needPatient(job, staff);
      if (q) return q;
      if (staff.role === 'doctor' && !one('SELECT 1 FROM appointments WHERE patient_id = ? AND doctor_id = ?', p.patient.patient_id, staff.doctor_id)) {
        return { status: 'rejected', message: 'This patient isn’t under your care. Nothing was shown.' };
      }
      return await memory(job, staff);
    }
    default:
      return { status: 'unknown', message: 'I can’t do that yet.' };
  }
}

const answer = (title, items, navigate) => ({ status: 'answer', title, items, navigate });
function preview(job, title, items, effects) {
  job.ready = true;
  return { status: 'preview', title, items, effects, confirmLabel: 'Confirm' };
}

// ---------- Patient memory (doctor): only recorded facts, with dates and sources ----------
async function memory(job, staff) {
  const p = job.params.patient;
  const pid = p.patient_id;
  const name = p.name;
  const visits = all("SELECT a.id, a.date FROM appointments a WHERE a.patient_id = ? AND a.status = 'done' AND a.date < ? ORDER BY a.date DESC", pid, todayISO());
  const last = visits[0];
  const vit = all('SELECT v.*, a.date FROM vitals v LEFT JOIN appointments a ON a.id = v.appointment_id WHERE v.patient_id = ? ORDER BY v.created_at DESC', pid);
  const open = { view: 'consult', appointmentId: p.appointment_id };
  switch (job.intent) {
    case 'memory.changes': {
      if (!last) return answer(`${name}: first recorded visit`, [{ label: 'History', value: 'No earlier visits on record' }], open);
      const now = vit.find((v) => v.appointment_id === p.appointment_id) || null;
      const prev = vit.find((v) => v.date && v.date <= last.date) || null;
      const cmp = (k, unit, f = (x) => x[k]) => {
        if (!prev || f(prev) == null) return null;
        return { label: { bp: 'Blood pressure', sugar: 'Blood sugar', weight: 'Weight' }[k], value: now && f(now) != null ? `${f(prev)} → ${f(now)} ${unit}` : `${f(prev)} ${unit} (not taken today)`, sub: `Recorded ${dayLabel(prev.date)}${now ? ' and today' : ''} · desk` };
      };
      const lastRx = one("SELECT * FROM prescriptions WHERE patient_id = ? AND status IN ('approved','superseded') AND appointment_id != ? ORDER BY approved_at DESC LIMIT 1", pid, p.appointment_id || 0);
      const ad = adherence(pid);
      const ups = all('SELECT * FROM uploads WHERE patient_id = ? AND created_at > ? ORDER BY created_at DESC', pid, `${last.date}T00:00:00`);
      const updates = all('SELECT * FROM patient_updates WHERE patient_id = ? AND created_at > ? ORDER BY created_at DESC', pid, `${last.date}T00:00:00`);
      const todayIntake = p.appointment_id ? one('SELECT complaint, duration FROM intakes WHERE appointment_id = ?', p.appointment_id) : null;
      const prevIntake = one('SELECT complaint FROM intakes WHERE appointment_id = ?', last.id);
      const items = [
        todayIntake?.complaint ? { label: 'Today’s complaint', value: todayIntake.complaint, sub: `Last visit: ${prevIntake?.complaint || '—'} · patient-reported` } : null,
        cmp('bp', 'mmHg', (x) => (x.bp_sys ? `${x.bp_sys}/${x.bp_dia}` : null)), cmp('sugar', 'mg/dL'), cmp('weight', 'kg'),
        lastRx ? { label: 'Last approved prescription', value: json(lastRx.items, []).map((i) => `${i.drug} ${i.strength} ${i.dose_pattern}`).join(' · '), sub: `${dayLabel(lastRx.approved_at.slice(0, 10))} · doctor-approved` } : null,
        ad ? { label: 'Doses marked taken', value: `${ad.percent}% (${ad.taken} of ${ad.scheduled})`, sub: 'Self-reported in the app, last 30 days' } : { label: 'Doses marked taken', value: 'No app data', sub: 'Not the same as 0%' },
        { label: 'New uploads', value: ups.length ? ups.map((u) => u.title || u.kind).join(', ') : 'None', sub: ups.length ? 'Added by patient · not verified' : '' },
        { label: 'Patient-reported updates', value: updates.length ? updates.map((u) => `“${u.text}”`).join(' · ') : 'None', sub: updates.length ? `Since ${dayLabel(last.date)} · patient app` : '' },
      ].filter(Boolean);
      return answer(`Since ${name.split(' ')[0]}’s last visit (${dayLabel(last.date)})`, items, open);
    }
    case 'memory.lastRx': {
      const rx = one("SELECT r.*, d.name AS doctor FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id WHERE r.patient_id = ? AND r.status IN ('approved','superseded') AND r.appointment_id != ? ORDER BY r.approved_at DESC LIMIT 1", pid, p.appointment_id || 0);
      if (!rx) return answer(`${name}: no earlier approved prescription`, [], open);
      return answer(`${name} · prescription of ${dayLabel(rx.approved_at.slice(0, 10))} (${rx.doctor})`, json(rx.items, []).map((i) => ({ label: `${i.drug} ${i.strength}`, value: i.dose_pattern, sub: `${i.food === 'any' ? 'any time' : `${i.food} food`} · ${i.days} days · qty ${i.quantity}` })).concat(rx.advice ? [{ label: 'Advice', value: rx.advice }] : []), { ...open, printRx: rx.id });
    }
    case 'memory.vitals': {
      const metric = /sugar/.test(job.text.toLowerCase()) ? 'sugar' : /weight/.test(job.text.toLowerCase()) ? 'weight' : /bp|blood pressure/.test(job.text.toLowerCase()) ? 'bp' : job.ai.metric || 'bp';
      const n = Math.min(10, Number(job.text.match(/\b(\d{1,2})\b/)?.[1]) || job.ai.count || 5);
      const rows = vit.filter((v) => (metric === 'bp' ? v.bp_sys : v[metric]) != null).slice(0, n);
      const unit = { bp: 'mmHg', sugar: 'mg/dL', weight: 'kg' }[metric];
      return answer(`${name} · last ${rows.length} ${{ bp: 'blood pressure', sugar: 'blood sugar', weight: 'weight' }[metric]} readings`, rows.map((v) => ({ label: v.date ? dayLabel(v.date) : dayLabel(v.created_at.slice(0, 10)), value: `${metric === 'bp' ? `${v.bp_sys}/${v.bp_dia}` : v[metric]} ${unit}`, sub: `${v.source} · ${v.created_by || ''}` })), open);
    }
    case 'memory.report': {
      const u = one('SELECT * FROM uploads WHERE patient_id = ? ORDER BY created_at DESC LIMIT 1', pid);
      if (!u) return answer(`${name} hasn’t uploaded any reports`, [], open);
      return answer(`${name} · ${u.title || u.kind}`, [{ label: 'Added', value: dayLabel(u.created_at.slice(0, 10)), sub: 'By the patient · not verified' }], { ...open, uploadId: u.id });
    }
    case 'memory.adherence': {
      const ad = adherence(pid);
      return answer(`${name} · reported adherence`, ad ? [{ label: 'Doses marked taken', value: `${ad.percent}%`, sub: `${ad.taken} of ${ad.scheduled} scheduled doses, last 30 days, self-reported` }] : [{ label: 'Doses marked taken', value: 'No app data', sub: 'The family hasn’t used the medicine tracker' }], open);
    }
    case 'rx.sameAsLast': case 'rx.dictate': {
      if (!p.appointment_id) return { status: 'failed', message: `${name} has no visit with you today. Open or book their visit first.` };
      const appt = S.getAppointment(p.appointment_id, staff.clinic_id ?? 1);
      if (!appt || appt.doctor_id !== staff.doctor_id) return { status: 'rejected', message: 'Only the assigned clinician can draft this prescription.' };
      if (job.intent === 'rx.sameAsLast') {
        const last = one("SELECT id, items FROM prescriptions WHERE patient_id = ? AND appointment_id != ? AND status IN ('approved','superseded') ORDER BY approved_at DESC LIMIT 1", pid, p.appointment_id);
        if (!last) return { status: 'failed', message: `${name} has no earlier approved prescription. You can dictate a new one instead.` };
        return preview(job, `Copy the previous prescription into a draft for ${name}`, json(last.items, []).map(x => ({ label: [x.drug,x.strength].filter(Boolean).join(' '), value: x.dose_pattern, sub: `${x.days || 'Unspecified'} days` })), ['Draft only. Review and approve before sharing.']);
      }
      // Remove the known patient name and command framing before parsing the actual dictation.
      // This prevents "for Rahul" from becoming a drug name. No patient identity is inferred from medication.
      let dictated = job.text;
      const names = name.split(/\s+/).filter(w => w.length >= 3);
      const patientName = names.map(w => w.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&')).join('(?:\\s+)?');
      const first = names[0]?.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&') || '';
      if (first) dictated = dictated.replace(new RegExp('\\b(?:for|to)\\s+(?:patient\\s+)?(?:'+patientName+'|'+first+')\\b', 'gi'), '');
      if (first) dictated = dictated.replace(new RegExp('^\\s*(?:patient\\s+)?(?:'+patientName+'|'+first+')\\s*[:,]\\s*', 'i'), '');
      dictated = dictated.replace(/^\s*token\s*#?\d+\s*[:,]?\s*/i,'').replace(/\b(?:for|to)\s+token\s*#?\d+\b/gi,'').replace(/^\s*(?:please\s+)?(?:add|prescribe|give|start|continue|dictate|write)\s+(?:(?:a|the|some)\s+)?(?:(?:medicine|medication|prescription|rx)\s*(?:for|to|:)?\s*)?/i,'').trim();
      dictated = dictated.replace(/\b(?:for|to)\s+(?:this patient|the patient|her|him|them)\b/gi,'').trim();
      if (/^(?:medicine|medication|prescription|rx|for|to|please)[\s.?!]*$/i.test(dictated)) dictated = '';
      const content = (job.rxReply || dictated).trim();
      const parsed = content ? await RX.parseDictation(content) : {items:[]};
      const incomplete = parsed.items.filter(x => !x.drug || !x.strength || x.missing?.length);
      if (!parsed.items.length || incomplete.length) return { status: 'clarify', slot: 'rxText', question: `What medicine, strength, dose schedule and duration should I add for ${name}? Say all four together.`, options: [], needsText: true };
      job.params.parsedRx = parsed;
      return preview(job, `Add ${parsed.items.length} medicine(s) to ${name}'s prescription draft`, parsed.items.map(x => ({label:[x.drug,x.strength].filter(Boolean).join(' '),value:x.dose_pattern,sub:`${x.days} days · ${x.food === 'any' ? 'food timing unspecified' : x.food+' food'}`,warn:x.unsure})), ['Draft only. Nothing is sent to the patient until the clinician reviews and approves.']);
    }
    default:
      return { status: 'unknown', message: 'I can’t do that yet.' };
  }
}

// ---------- Execution: the same functions the buttons call ----------
async function execute(job, staff) {
  const p = job.params;
  switch (job.intent) {
    case 'appointment.urgent': {
      const a = S.markUrgent(p.patient.appointment_id, p.flag, staff);
      return { message: `Token ${a.token_no}, ${a.patient}, is now URGENT (${a.red_flag}) at the top of ${a.doctor}'s queue.`, navigate: { view: 'opd' } };
    }
    case 'appointment.checkin': {
      const a = S.checkIn(p.patient.appointment_id, staff);
      return { message: `Token ${a.token_no}, ${a.patient}, is checked in.`, navigate: { view: 'opd' } };
    }
    case 'doctor.status': {
      const out = S.setDoctorStatus(p.doctor.id, p.status, p.minutes, staff);
      return { message: `${p.doctor.name} is now ${S.delayOf(out) && out.status === 'running_late' ? `running ${out.delay_min} min late` : out.status.replace(/_/g, ' ')}. Wait estimates updated.`, waitingCount: out.waitingCount, doctorId: p.doctor.id };
    }
    case 'schedule.block': {
      const out = S.blockRange({ doctorId: p.doctor.id, date: p.date, start: p.range.start, end: p.range.end, reason: p.reason }, staff);
      return { message: `Blocked. ${out.moved.length} patient${out.moved.length === 1 ? '' : 's'} moved and notified.${out.urgentKept.length ? ` ${out.urgentKept.length} urgent patient(s) kept: arrange their care.` : ''}`, moved: out.moved, urgentKept: out.urgentKept, navigate: { view: 'calendar' } };
    }
    case 'vitals.record': {
      const saved = addVitals(p.patient.patient_id, p.patient.appointment_id, p.vitals, 'desk', staff);
      const a = S.getAppointment(p.patient.appointment_id, staff.clinic_id ?? 1);
      if (a.status === 'registered') S.setStatus(a.id, 'vitals', staff);
      if (!a.checked_in_at) S.checkIn(a.id, staff);
      track('vitals', { role: staff.role, clinicId: staff.clinic_id ?? 1, outcome: 'voice' });
      return { message: `Vitals saved for token ${a.token_no}, ${a.patient}.${saved.warnings.length ? ' One value is unusual: it’s flagged for the doctor.' : ''}` };
    }
    case 'rx.sameAsLast': {
      const out = RX.sameAsLast(p.patient.appointment_id, staff);
      return { message: `Draft created from ${dayLabel(out.copiedFrom.slice(0, 10))}. Review it, then approve.`, navigate: { view: 'consult', appointmentId: p.patient.appointment_id } };
    }
    case 'rx.dictate': {
      const out = RX.applyParsedDictation(p.patient.appointment_id, p.parsedRx, job.text, staff);
      return { message: `${out.added} medicine${out.added === 1 ? '' : 's'} added to the draft. Review, then approve.`, navigate: { view: 'consult', appointmentId: p.patient.appointment_id } };
    }
    default:
      throw new Error('Nothing to do.');
  }
}

export const _test = { pending };
export { nowHHMM, nowISO, run };
