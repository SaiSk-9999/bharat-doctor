import { speechLocale } from './assistant-language.js';
// The intake conversation: used by the waiting-room kiosk (books automatically)
// and by the desk's voice backup (fills the desk form). Short, one question at a time,
// skips anything already known, and safety rules run on every utterance first.
import crypto from 'node:crypto';
import { one, all, track } from './db.js';
import { t, en, whenSpoken, phoneEndingSpoken, detectLang, LANGS } from './lang.js';
import { detectRedFlag, wantsHuman, asksAdvice } from './safety.js';
import { understand, digitsFrom, isBareYesNo } from './understand.js';
import { peopleOnPhone, patientCard, medList, registerVisit, validPhone } from './patients.js';
import { activeDoctors, isWorkingDay, earliestAny, nextFree, AppError } from './schedule.js';
import { createHandoff } from './auth.js';
import { staffAlert } from './notices.js';
import { todayISO, addDaysISO, nowHHMM } from './time.js';
import { clinicRow } from './clinic.js';

const sessions = new Map();
const MAX_AGE_MS = 15 * 60 * 1000;
setInterval(() => {
  for (const [id, s] of sessions) if (Date.now() - s.createdAt > MAX_AGE_MS) sessions.delete(id);
}, 60000).unref();

export const getSession = (id) => sessions.get(id);
export const endSession = (id) => sessions.delete(id);

const doctorsToday = (clinicId = 1) => {
  const today = todayISO();
  const docs = activeDoctors(clinicId);
  const working = docs.filter((d) => isWorkingDay(d.id, today));
  return (working.length ? working : docs).map((d) => ({ id: d.id, name: d.name, speciality: d.speciality }));
};

export function startSession(mode, lang, clinicId = 1) {
  const clinic = clinicRow(clinicId);
  const s = {
    id: crypto.randomUUID(),
    mode, // 'kiosk' | 'desk'
    clinicId, // carried through to the registerVisit() actor at the end of the conversation
    lang: LANGS.includes(lang) ? lang : clinic.default_lang,
    langChosen: LANGS.includes(lang),
    step: 'consent',
    fields: { medicines: [], allergies_status: 'unknown' },
    returning: false,
    transcript: [],
    fails: {},
    unsure: [],
    createdAt: Date.now(),
    done: false,
  };
  sessions.set(s.id, s);
  return { session: s, reply: say(s, 'consent', { clinic: clinic.name }) };
}

function say(s, key, vars = {}, extra = {}) {
  const text = t(key, s.lang, vars);
  s.transcript.push({ who: 'assistant', text, lang: s.lang });
  s.lastPrompt = { key, vars };
  return { key, text, en: en(key, vars), lang: s.lang, step: s.step, ...extra };
}

// What the screen needs to render, with no other patient's data.
export function view(s, reply, extra = {}) {
  return {
    id: s.id,
    step: s.step,
    lang: s.lang,
    done: s.done,
    outcome: s.outcome || null,
    reply,
    fields: s.fields,
    returning: s.returning,
    unsure: s.unsure,
    typeMode: !!s.typeMode,
    slot: s.step === 'readback' ? s.slot : undefined,
    people: s.step === 'person' ? (s.people || []).map((p) => ({ id: p.id, name: p.name })) : undefined,
    doctors: s.step === 'doctor' ? doctorsToday(s.clinicId) : undefined,
    lastDoctor: s.step === 'sameDoctor' ? s.lastDoctor : undefined,
    options: s.pending?.options,
    ...extra,
  };
}

const FAIL_TO_TYPE = 2;

// One turn. input: { text?, sttLang?, silent?, value? } (value = a tap from the screen).
export async function turn(s, input) {
  if (s.done) return view(s, null);
  const text = (input.text || '').trim();

  if (input.silent && !text && input.value == null) {
    s.fails[s.step] = (s.fails[s.step] || 0) + 1;
    if (s.fails[s.step] >= FAIL_TO_TYPE) {
      s.typeMode = true;
      return view(s, say(s, 'typeInstead'));
    }
    return view(s, say(s, 'silence'));
  }

  if (text) {
    // Language follows the patient: provider label, else the script they used.
    const spoken = speechLocale(text, input.sttLang, s.lang);
    if (spoken !== s.lang && (text.split(/\s+/).length >= 2 || (spoken !== 'en-IN' && /[\u0900-\u097f\u0c00-\u0cff]/u.test(text))) && !(spoken === 'en-IN' && s.lang !== 'en-IN' && text.length < 12)) {
      s.lang = spoken;
    }
    s.transcript.push({ who: 'patient', text, lang: spoken });

    // 1. Safety rules first, before any AI, on every utterance.
    const flag = detectRedFlag(text);
    if (flag) return urgent(s, flag);
    if (wantsHuman(text)) {
      s.helped = true;
      staffAlert('kiosk_help', 'warning', `${s.mode === 'kiosk' ? 'Waiting-room kiosk' : 'Desk voice'}: patient asked for help.`, { session: s.id }, null, s.clinicId);
      return view(s, say(s, 'help'), { helpRequested: true });
    }
    if (asksAdvice(text)) return view(s, say(s, 'advice', {}, { repeat: true }));
  }

  try {
    return await handle(s, text, input.value);
  } catch (err) {
    if (err instanceof AppError) {
      // Hand the patient (and what they told us) to a person instead of leaving them stuck.
      if (s.mode === 'kiosk') staffAlert('kiosk_help', 'warning', `Waiting-room kiosk: ${err.code === 'no_slot' || err.code === 'no_doctor' ? 'no free slot' : 'could not book'} for ${s.fields.name || 'a patient'}${s.fields.complaint ? ` (${s.fields.complaint})` : ''}. Please help them at the desk.`, { session: s.id, code: err.code }, null, s.clinicId);
      return view(s, say(s, 'goToDesk'), { error: err.message, code: err.code });
    }
    throw err;
  }
}

async function ask(s, step) {
  s.step = step;
  s.typeMode = false;
  switch (step) {
    case 'phone': return view(s, say(s, 'phone'));
    case 'phone_confirm': return view(s, say(s, 'phoneConfirm', { last4: phoneEndingSpoken(s.fields.phone, s.lang) }));
    case 'person': return view(s, say(s, 'whoIsPatient'));
    case 'name': return view(s, say(s, 'name'));
    case 'complaint':
      return view(s, s.returning ? say(s, 'welcomeBack', { name: firstName(s.fields.name) }) : say(s, 'complaint'));
    case 'duration': return view(s, say(s, 'duration'));
    case 'medicines': return view(s, say(s, 'medicines'));
    case 'allergies': return view(s, say(s, 'allergies'));
    case 'medsConfirm': return view(s, say(s, 'medsConfirm', { meds: (s.fields.medicines || []).map((m) => m.name).join(', ') }));
    case 'sameDoctor': return view(s, say(s, 'sameDoctor', { doctor: s.lastDoctor.name }));
    case 'doctor': {
      const docs = doctorsToday(s.clinicId);
      return view(s, say(s, 'doctor', { doctors: docs.map((d) => d.name).join(', ') }));
    }
    case 'readback': {
      if (s.mode === 'kiosk') {
        s.slot = kioskSlot(s);
        if (!s.slot) throw new AppError('no_slot', 'No appointment is available. Please ask the front desk.', 409);
      }
      // If they said the duration inside their complaint, their own words already contain it.
      const v = readbackVars(s);
      const short = s.mode !== 'kiosk' && s.lang !== 'en-IN' && s.fields.complaint_said && s.fields.durationInComplaint;
      if (s.returning && !s.returningMedsChanged) {
        return readback(s, 'readbackVisit', { name: v.name, complaint: short || !s.fields.duration ? v.complaint : `${v.complaint}, ${v.duration}` });
      }
      return readback(s, short ? 'readbackShort' : 'readback', v);
    }
    case 'correct': return view(s, say(s, 'correct'));
    default: throw new Error(`no step ${step}`);
  }
}

function kioskSlot(s) {
  const today = todayISO();
  const chosen = Number(s.fields.doctorId);
  const next = chosen ? { ...nextFree(chosen, today, nowHHMM()), doctorId: chosen } : earliestAny(today, s.clinicId);
  if (!next?.date) return null;
  const doctor = activeDoctors(s.clinicId).find(d => d.id === next.doctorId);
  if (!doctor) return null;
  return { ...next, doctor: doctor.name, when: whenSpoken(next.date, next.time, s.lang, today, addDaysISO(today, 1)) };
}

function readback(s, key, vars) {
  const reply = say(s, key, vars);
  if (s.slot) reply.text = t('kioskSlot', s.lang, s.slot) + ' ' + reply.text;
  return view(s, reply);
}

// The read-back template already adds "since" (నుంచి / से / ಇಂದ); avoid saying it twice.
const bareDuration = (d) => (d ? String(d).replace(/\s*(నుంచి|నుండి|से|ಇಂದ|ರಿಂದ|since)\s*[.।]?$/u, '').trim() : d);
const firstName = (n) => String(n || '').split(' ')[0];

function readbackVars(s) {
  const f = s.fields;
  const none = t('none', s.lang);
  return {
    name: f.name || '',
    complaint: (s.lang !== 'en-IN' && f.complaint_said) || f.complaint || '',
    duration: (s.lang !== 'en-IN' && bareDuration(f.duration_said)) || f.duration || '—',
    medicines: f.medicines?.length ? f.medicines.map((m) => m.name).join(', ') : none,
    allergies: f.allergies_status === 'listed' ? f.allergies : none,
  };
}

// The next unanswered step, skipping anything already known.
function nextStep(s) {
  const f = s.fields;
  if (!f.phone) return 'phone';
  if (!f.name) return 'name';
  if (!f.complaint) return 'complaint';
  if (!f.duration) return 'duration';
  if (s.returning && !s.medsConfirmed && !s.medsAsked) {
    if ((f.medicines || []).length) return 'medsConfirm';
    s.medsConfirmed = true;
  }
  if (!s.medsAsked && !s.medsConfirmed) return 'medicines';
  if (!s.allergiesAsked && !s.medsConfirmed) return 'allergies';
  if (!f.doctorId) {
    const docs = doctorsToday(s.clinicId);
    if (docs.length === 1) f.doctorId = docs[0].id;
    else if (s.lastDoctor && !s.sameDoctorAsked && docs.some((d) => d.id === s.lastDoctor.id)) return 'sameDoctor';
    else return 'doctor';
  }
  return 'readback';
}

function unclear(s) {
  s.fails[s.step] = (s.fails[s.step] || 0) + 1;
  if (s.fails[s.step] >= FAIL_TO_TYPE) {
    s.typeMode = true;
    if (s.mode === 'kiosk') staffAlert('kiosk_help', 'warning', 'Bharat Doctor (waiting room): a patient is having trouble answering. They may need help.', { session: s.id, step: s.step }, null, s.clinicId);
    return view(s, say(s, 'typeInstead'), { helpSuggested: true });
  }
  return view(s, say(s, 'noisy'));
}

async function handle(s, text, value) {
  const ctx = { lang: s.lang, doctors: doctorsToday(s.clinicId), people: s.people, options: s.pending?.options };
  const f = s.fields;

  switch (s.step) {
    case 'consent': {
      const said = text ? (await understand('consent', text, ctx)).intent : null;
      const yes = value === 'yes' || said === 'yes';
      const no = value === 'no' || said === 'no';
      if (yes) {
        s.consented = true;
        return ask(s, s.mode === 'desk' && f.phone ? nextStep(s) : 'phone');
      }
      if (no) {
        s.done = true;
        s.outcome = 'declined';
        s.transcript = []; // nothing is stored without consent
        s.fields = { medicines: [] };
        return view(s, say(s, 'noConsent'));
      }
      return unclear(s);
    }
    case 'phone': {
      const digits = value != null ? String(value).replace(/\D/g, '') : (await understand('phone', text, ctx)).value;
      if (!validPhone(digits)) {
        s.fails.phone = (s.fails.phone || 0) + 1;
        if (s.fails.phone >= FAIL_TO_TYPE) s.typeMode = true;
        return view(s, say(s, 'phoneRetry'));
      }
      f.phone = digits;
      // Spoken digits are error-prone: confirm them. Digits tapped on the keypad were already seen.
      if (value == null) return ask(s, 'phone_confirm');
      return afterPhone(s);
    }
    case 'phone_confirm': {
      if (value != null && String(value).replace(/\D/g, '').length === 10) f.phone = String(value).replace(/\D/g, '');
      if (text) {
        // A spoken correction updates the number in place; registration does not restart.
        const full = digitsFrom(text);
        if (full && full !== f.phone) { f.phone = full; return ask(s, 'phone_confirm'); }
        const four = String(text).replace(/[^\d]/g, '');
        if (/last|ఆఖరి|చివరి|आखिरी|अंतिम|ಕೊನೆಯ/i.test(text) && four.length === 4 && f.phone) { f.phone = f.phone.slice(0, 6) + four; return ask(s, 'phone_confirm'); }
      }
      const said = text ? (await understand('readback', text, ctx)).intent : null;
      const ok = value === 'yes' || (value != null && validPhone(String(value).replace(/\D/g, ''))) || said === 'yes';
      const notOk = value === 'no' || said === 'no';
      if (notOk) { f.phone = null; return ask(s, 'phone'); }
      if (!ok) return unclear(s);
      if (!validPhone(f.phone)) return ask(s, 'phone');
      return afterPhone(s);
    }
    case 'person': {
      let pick = value;
      if (pick == null && text) pick = (await understand('person', text, ctx)).value;
      if (pick === 'new') { s.people = []; return ask(s, 'name'); }
      const hit = (s.people || []).find((p) => String(p.id) === String(pick));
      if (!hit) return unclear(s);
      return chooseExisting(s, hit.id);
    }
    case 'name': {
      const r = value != null ? { value: String(value), age: null } : await understand('name', text, ctx);
      if (!r.value) return unclear(s);
      f.name = r.value;
      if (r.age) f.age = r.age;
      return ask(s, nextStep(s));
    }
    case 'complaint': {
      if (isBareYesNo(value ?? text)) return unclear(s);
      const r = value != null ? { value: String(value), updates: {} } : await understand('complaint', text, ctx);
      if (r.intent === 'red_flag') return urgent(s, r.redFlag || 'danger sign');
      if (!r.value) return unclear(s);
      f.complaint = r.value;
      // What we read back to the patient: their own language (LLM restatement), else their exact words.
      f.complaint_said = r.updates?.complaint_native || (r.via === 'rules' && text ? text : null);
      if (r.updates?.duration) {
        f.duration = String(r.updates.duration);
        f.duration_said = r.updates.duration_native || null;
        f.durationInComplaint = true;
      }
      if (r.updates?.medicines && !s.returning) {
        f.medicines = medList(r.updates.medicines);
        s.medsAsked = true;
      }
      return ask(s, nextStep(s));
    }
    case 'duration': {
      if (isBareYesNo(value ?? text)) return unclear(s);
      const r = value != null ? { value: String(value) } : await understand('duration', text, ctx);
      if (!r.value) return unclear(s);
      f.duration = r.value;
      f.duration_said = r.updates?.duration_native || (r.via === 'rules' && text ? text : null);
      return ask(s, nextStep(s));
    }
    case 'medicines': {
      const r = value != null ? { value: String(value), options: [] } : await understand('medicines', text, ctx);
      if (r.options?.length >= 2 && !r.value) {
        s.pending = { options: r.options, raw: text };
        s.step = 'choice';
        return view(s, say(s, 'choice', { a: r.options[0], b: r.options[1] }));
      }
      if (!r.value) return unclear(s);
      s.medsAsked = true;
      f.medicines = r.value === 'none' ? [] : medList(r.value).map((m) => (r.unsure ? { ...m, unsure: true } : m));
      if (r.unsure) s.unsure.push('medicines');
      return ask(s, nextStep(s));
    }
    case 'choice': {
      let pick = value;
      if (pick == null && text) pick = (await understand('choice', text, ctx)).value;
      const opts = s.pending?.options || [];
      s.medsAsked = true;
      if (pick && opts.includes(pick)) {
        f.medicines = [...(f.medicines || []), { name: pick, unsure: false }];
      } else {
        // Never guess silently: keep it, highlighted for the doctor.
        f.medicines = [...(f.medicines || []), { name: s.pending?.raw || opts.join(' / '), unsure: true, options: opts }];
        s.unsure.push('medicines');
      }
      s.pending = null;
      return ask(s, nextStep(s));
    }
    case 'allergies': {
      const r = value != null ? { value: String(value) } : await understand('allergies', text, ctx);
      if (!r.value) return unclear(s);
      s.allergiesAsked = true;
      if (r.value === 'none') { f.allergies = null; f.allergies_status = 'none'; } else { f.allergies = r.value; f.allergies_status = 'listed'; }
      return ask(s, nextStep(s));
    }
    case 'medsConfirm': {
      const said = value != null ? { intent: value } : await understand('readback', text, ctx);
      if (said.intent === 'yes') { s.medsConfirmed = true; return ask(s, nextStep(s)); }
      if (said.intent === 'no') { s.medsConfirmed = false; s.returningMedsChanged = true; s.medsAsked = false; s.allergiesAsked = false; return ask(s, 'medicines'); }
      return unclear(s);
    }
    case 'sameDoctor': {
      const said = value != null ? { intent: value } : await understand('readback', text, ctx);
      s.sameDoctorAsked = true;
      if (said.intent === 'yes') { f.doctorId = s.lastDoctor.id; return ask(s, nextStep(s)); }
      if (said.intent === 'no') return ask(s, 'doctor');
      s.sameDoctorAsked = false;
      return unclear(s);
    }
    case 'doctor': {
      let pick = value;
      if (pick == null && text) pick = (await understand('doctor', text, ctx)).value;
      const docs = doctorsToday(s.clinicId);
      if (pick === 'any') f.doctorId = 'any';
      else if (docs.some((d) => String(d.id) === String(pick))) f.doctorId = Number(pick);
      else return unclear(s);
      return ask(s, nextStep(s));
    }
    case 'readback': {
      const r = value != null ? { intent: value } : await understand('readback', text, ctx);
      if (r.intent === 'yes') {
        if (s.mode === 'kiosk') {
          const latest = kioskSlot(s);
          if (!latest || !s.slot || latest.doctorId !== s.slot.doctorId ||
              latest.date !== s.slot.date || latest.time !== s.slot.time) return ask(s, 'readback');
        }
        return finalize(s, { useReviewedSlot: s.mode === 'kiosk' });
      }
      if (r.intent === 'no') {
        if (r.updates && Object.keys(r.updates).length) { applyUpdates(s, r.updates); return ask(s, 'readback'); }
        return ask(s, 'correct');
      }
      return unclear(s);
    }
    case 'correct': {
      const r = value && typeof value === 'object' ? { updates: value } : await understand('correct', text, ctx);
      applyUpdates(s, r.updates || {});
      return ask(s, 'readback');
    }
    default:
      return view(s, null);
  }
}

function afterPhone(s) {
  s.people = peopleOnPhone(s.fields.phone);
  if (s.people.length === 1) return chooseExisting(s, s.people[0].id);
  if (s.people.length > 1) return ask(s, 'person');
  return ask(s, nextStep(s));
}

function applyUpdates(s, u) {
  const f = s.fields;
  for (const k of ['name', 'complaint', 'duration']) if (u[k]) f[k] = String(u[k]);
  if (u.age) f.age = Number(u.age) || f.age;
  if (u.medicines) f.medicines = medList(u.medicines);
  if (u.allergies) {
    if (/^(none|no)$/i.test(String(u.allergies))) { f.allergies = null; f.allergies_status = 'none'; } else { f.allergies = String(u.allergies); f.allergies_status = 'listed'; }
  }
}

function chooseExisting(s, patientId) {
  const p = patientCard(patientId);
  s.returning = true;
  Object.assign(s.fields, {
    patientId: p.id, name: p.name, age: p.age, medicines: p.medicines,
    allergies: p.allergies, allergies_status: p.allergies_status,
  });
  if (!s.langChosen && p.lang && !s.transcript.some((x) => x.who === 'patient' && detectLang(x.text) !== 'en-IN')) s.lang = p.lang;
  const ld = one("SELECT d.id, d.name FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.patient_id = ? AND a.status = 'done' AND d.active = 1 ORDER BY a.date DESC LIMIT 1", p.id);
  if (ld) s.lastDoctor = ld;
  return ask(s, nextStep(s));
}

// A danger sign stops everything: no waiting for the rest of the questions or for AI.
function urgent(s, flag) {
  s.done = true;
  s.outcome = 'urgent';
  s.step = 'urgent';
  s.redFlag = flag;
  const f = s.fields;
  // Keep what they actually said as the complaint (patient-reported), so the doctor sees it.
  const said = [...s.transcript].reverse().find((x) => x.who === 'patient')?.text;
  if (!f.complaint && said) { f.complaint = said; f.complaint_said = said; }
  let appointment = null;
  if (s.mode === 'kiosk') {
    try {
      if (validPhone(f.phone) && (f.name || f.patientId)) {
        appointment = registerVisit({ ...visitInput(s), redFlag: flag, doctorId: f.doctorId || null }, { name: 'Bharat Doctor (voice check-in)', role: 'kiosk', clinic_id: s.clinicId }).appointment;
      }
    } catch (err) {
      console.warn('[intake] urgent booking failed:', err.message);
    }
  }
  const who = f.name ? f.name : 'name not known yet';
  staffAlert('urgent', 'critical',
    `URGENT ${s.mode === 'kiosk' ? 'at the waiting-room kiosk' : 'at the desk'}: ${flag}. Patient: ${who}${f.phone ? `, phone ending ${f.phone.slice(-4)}` : ''}. Go to them now.`,
    { session: s.id, appointmentId: appointment?.id || null, flag }, appointment?.doctor_id || null, s.clinicId);
  return view(s, say(s, 'urgent'), { redFlag: flag, appointmentId: appointment?.id || null });
}

const visitInput = (s) => {
  const f = s.fields;
  return {
    patientId: f.patientId || null, phone: f.phone, name: f.name, age: f.age, lang: s.lang,
    complaint: f.complaint, duration: f.duration, medicines: f.medicines,
    allergies: f.allergies_status === 'listed' ? f.allergies : f.allergies_status === 'none' ? 'none' : null,
    allergies_status: f.allergies_status,
    doctorId: f.doctorId || 'any',
    transcript: s.transcript, unsure: s.unsure, source: s.mode === 'kiosk' ? 'kiosk' : 'desk',
  };
};

function finalize(s, { useReviewedSlot = false } = {}) {
  if (s.mode === 'desk') {
    s.done = true;
    s.outcome = 'filled';
    return view(s, null, { form: visitInput(s) });
  }
  const reviewed = useReviewedSlot ? { doctorId: s.slot.doctorId, date: s.slot.date, time: s.slot.time } : {};
  const { appointment } = registerVisit({ ...visitInput(s), ...reviewed }, { name: 'Bharat Doctor (voice check-in)', role: 'kiosk', clinic_id: s.clinicId });
  track('intake', { role: 'kiosk', clinicId: s.clinicId, outcome: 'booked', ms: Date.now() - s.createdAt, meta: { returning: s.returning, helped: !!s.helped, typed: !!s.typeMode, lang: s.lang } });
  const handoff = createHandoff(appointment.patient_id, appointment.id);
  s.done = true;
  s.outcome = 'booked';
  s.step = 'booked';
  const today = todayISO();
  const reply = say(s, 'booked', {
    token: appointment.token_no, doctor: appointment.doctor,
    when: whenSpoken(appointment.date, appointment.time, s.lang, today, addDaysISO(today, 1)),
  });
  // The kiosk screen gets only what it must show: token, doctor, time, and the one-time QR.
  return (s.lastView = view(s, reply, {
    booking: {
      token: appointment.token_no, doctor: appointment.doctor, date: appointment.date, time: appointment.time,
      label: appointment.label, today: appointment.date === today, handoff: handoff.token, expiresAt: handoff.expiresAt,
    },
  }));
}

// "Prefer to type?" on the kiosk: the same rules, one form.
export function submitForm(s, form) {
  if (s.done && s.outcome === 'booked') return s.lastView; // a double tap returns the same token
  const all = [form.complaint, form.duration, form.medicines, form.allergies].join(' ');
  const flag = detectRedFlag(all);
  s.fields = {
    ...s.fields,
    phone: String(form.phone || '').replace(/\D/g, ''),
    name: form.name || s.fields.name,
    age: form.age ? Number(form.age) : s.fields.age,
    complaint: form.complaint, duration: form.duration,
    medicines: form.medicines != null ? medList(form.medicines) : s.fields.medicines,
    allergies: form.allergies && !/^(none|no)$/i.test(form.allergies) ? form.allergies : null,
    allergies_status: !form.allergies ? s.fields.allergies_status || 'unknown' : /^(none|no)$/i.test(form.allergies) ? 'none' : 'listed',
    doctorId: form.doctorId || 'any',
  };
  if (!s.fields.patientId) {
    const people = peopleOnPhone(s.fields.phone);
    const same = people.find((p) => p.name.trim().toLowerCase() === String(form.name || '').trim().toLowerCase());
    if (same) s.fields.patientId = same.id;
  }
  if (form.lang && LANGS.includes(form.lang)) s.lang = form.lang;
  s.transcript.push({ who: 'patient', text: `[typed] ${form.complaint || ''}`, lang: s.lang });
  if (flag) return urgent(s, flag);
  if (!validPhone(s.fields.phone)) throw new AppError('bad_phone', 'Please enter a 10-digit mobile number.');
  if (!s.fields.name) throw new AppError('name_required', 'Please enter the patient’s name.');
  if (!s.fields.complaint) throw new AppError('complaint_required', 'Please tell us the problem.');
  return finalize(s);
}

export const returningLookup = (phone) => (validPhone(phone) ? peopleOnPhone(phone) : []);
export const doctorChoices = doctorsToday;
export { one, all };
