// Patient "Ask": answers come only from the signed-in patient's approved records, in their
// language, via fixed templates. Between-visit updates are recorded for the doctor, never acted on.
import { one, all, run, json, nowISO, track } from './db.js';
import { keys } from './config.js';
import { llmJSON } from './understand.js';
import { detectRedFlag, asksAdvice } from './safety.js';
import { t, whenSpoken, dateSpoken, LANG_EN, LANGS } from './lang.js';
import { waitFor, getAppointment, flagTodayUrgent } from './schedule.js';
import { activeItems } from './meds.js';
import { parsePattern } from './lang.js';
import { staffAlert } from './notices.js';
import { emit } from './events.js';
import { todayISO, addDaysISO, nowMinutes } from './time.js';
import { proposeSlots } from './booking.js';

export const PATIENT_INTENTS = ['appointment', 'wait', 'rx.play', 'meds.slot', 'followup', 'reports', 'update.missed', 'update.ranOut', 'update.unwell', 'update.report', 'book'];

// Keywords in 4 languages (deterministic first).
const K = {
  // Booking first: "book me with Dr. Rao, I have fever" is a booking request (red flags are checked before this).
  book: [/book|follow[- ]?up appointment|next appointment|new appointment|(want|need|get|make|fix)\b.{0,25}appointment|appointment.{0,25}\b(with|on|for)\b/, /బుక్|అపాయింట్.*కావాలి/, /बुक|अपॉइंटमेंट.*चाहिए/, /ಬುಕ್|ಅಪಾಯಿಂಟ್.*ಬೇಕು/],
  'update.missed': [/missed|forgot|skipped|didn'?t take|did not take/, /మర్చిపో|వేసుకోలేదు/, /भूल|नहीं ली|छूट/, /ಮರೆತ|ತೆಗೆದುಕೊಳ್ಳಲಿಲ್ಲ/],
  'update.ranOut': [/ran out|run out|finished|over|no more (tablets|medicine)/, /అయిపోయ/, /ख़त्म|खत्म/, /ಮುಗಿದ/],
  'update.unwell': [/not feeling well|unwell|feel(ing)? (bad|worse|sick)|pain|fever|vomit/, /బాగోలేదు|నొప్పి|జ్వరం/, /तबीयत|दर्द|बुखार|ठीक नहीं/, /ಆರೋಗ್ಯ ಸರಿಯಿಲ್ಲ|ನೋವು|ಜ್ವರ/],
  'update.report': [/new report|have a report|upload|lab report/, /రిపోర్ట్ ఉంది/, /नई रिपोर्ट/, /ಹೊಸ ವರದಿ/],
  'rx.play': [/read|play|listen|prescription/, /ప్రిస్క్రిప్షన్|చదువ|వినిపించ/, /पर्चा|सुनाओ|पढ़/, /ಪ್ರಿಸ್ಕ್ರಿಪ್ಷನ್|ಓದಿ|ಕೇಳಿಸಿ/],
  'meds.slot': [/tonight|night|morning|afternoon|now|which (medicine|tablet)|what (medicine|tablet)/, /రాత్రి|ఉదయం|మధ్యాహ్నం|ఏ మందు/, /रात|सुबह|दोपहर|कौन सी दवा/, /ರಾತ್ರಿ|ಬೆಳಿಗ್ಗೆ|ಮಧ್ಯಾಹ್ನ|ಯಾವ ಔಷಧ/],
  wait: [/wait|how long|my turn|ahead/, /ఎంతసేపు|వంతు/, /कितना इंतज़ार|कितनी देर|बारी/, /ಎಷ್ಟು ಹೊತ್ತು|ಸರದಿ/],
  followup: [/visit again|come back|follow[- ]?up|next visit|when should i (come|visit)/, /మళ్ళీ ఎప్పుడు/, /फिर कब|दोबारा कब/, /ಮತ್ತೆ ಯಾವಾಗ/],
  reports: [/report/, /రిపోర్ట్/, /रिपोर्ट/, /ವರದಿ/],
  appointment: [/appointment|token|when is my|what time/, /అపాయింట్|టోకెన్/, /अपॉइंटमेंट|टोकन/, /ಅಪಾಯಿಂಟ್|ಟೋಕನ್/],
};
export function patientIntent(text) {
  const s = String(text || '').toLowerCase();
  for (const [intent, res] of Object.entries(K)) if (res.some((re) => re.test(s))) return intent;
  return null;
}

async function understandPatient(text) {
  const ruled = patientIntent(text);
  if (ruled || !keys.llm) return ruled;
  try {
    const r = await llmJSON(`Classify a patient's request to their clinic app into ONE of: ${PATIENT_INTENTS.join(', ')}, or "unknown".
appointment=when/where is my appointment; wait=how long to wait; rx.play=read/play the prescription; meds.slot=which medicines at a time of day;
followup=when to come back; reports=see my reports; update.missed=missed a dose; update.ranOut=medicine finished; update.unwell=not feeling well;
update.report=has a new report; book=book a visit. Return JSON {"intent": "..."}`, JSON.stringify({ request: text }), 5000);
    return PATIENT_INTENTS.includes(r.intent) ? r.intent : null;
  } catch {
    return null;
  }
}

const SLOT_OF = (s) => (/night|tonight|రాత్రి|रात|ರಾತ್ರಿ/.test(s) ? 'n' : /afternoon|మధ్యాహ్నం|दोपहर|ಮಧ್ಯಾಹ್ನ/.test(s) ? 'a' : /morning|ఉదయం|सुबह|ಬೆಳಿಗ್ಗೆ/.test(s) ? 'm' : null);

export async function ask(patientId, text, replyLang) {
  const t0 = Date.now();
  const p = one('SELECT * FROM patients WHERE id = ?', patientId);
  const L = LANGS.includes(replyLang) ? replyLang : p.lang;
  const say = (key, vars) => t(key, L, vars);
  const said = String(text || '').trim();
  if (!said) return { status: 'unclear', text: say('noisy') };

  // Safety first: danger signs get the fixed emergency line and alert staff.
  const flag = detectRedFlag(said);
  if (flag) {
    record(patientId, 'unwell', said, L, flag);
    const todays = flagTodayUrgent(patientId, flag, `${p.name} (patient app)`);
    staffAlert('urgent_update', 'critical', `Patient ${p.name} reported a danger sign in the app (${flag}): “${said.slice(0, 120)}”.${todays ? ` Today's token ${todays.token_no} with ${todays.doctor} is now marked URGENT.` : ''} Please call them.`, { patientId, appointmentId: todays?.id || null }, todays?.doctor_id || null, p.clinic_id);
    track('ask', { role: 'patient', clinicId: p.clinic_id, intent: 'update.unwell', outcome: 'urgent', ms: Date.now() - t0 });
    return { status: 'urgent', intent: 'update.unwell', text: say('urgent').replace(/front desk|फ्रंट डेस्क|ముందు డెస్క్|ಮುಂಭಾಗದ ಡೆಸ್ಕ್/, (m) => m), urgent: true };
  }
  // Questions about their own approved schedule ("which medicine tonight?") are answered from records;
  // anything else that asks what to take or what's wrong gets the fixed "the doctor will help" line.
  const ruled = patientIntent(said);
  const records = ['meds.slot', 'rx.play', 'followup', 'appointment', 'wait'];
  const slotWord = SLOT_OF(said.toLowerCase());
  if (asksAdvice(said) && !(ruled === 'meds.slot' && slotWord) && !records.slice(1).includes(ruled)) {
    return { status: 'answer', intent: 'advice', text: say('advice') };
  }

  const intent = ruled || await understandPatient(said);
  const today = todayISO();
  let out;
  switch (intent) {
    case 'appointment': {
      const a = one("SELECT id FROM appointments WHERE patient_id = ? AND date >= ? AND status NOT IN ('done','no_show','cancelled') ORDER BY date, time LIMIT 1", patientId, today);
      if (!a) { out = { status: 'answer', text: say('a_apptNone'), action: { type: 'book' } }; break; }
      const ap = getAppointment(a.id);
      out = { status: 'answer', text: say('a_appt', { token: ap.token_no, doctor: ap.doctor, when: whenSpoken(ap.date, ap.time, L, today, addDaysISO(today, 1)) }), action: { type: 'view', view: 'today' } };
      break;
    }
    case 'wait': {
      const a = one("SELECT id, checked_in_at FROM appointments WHERE patient_id = ? AND date = ? AND status IN ('registered','vitals','waiting') ORDER BY time LIMIT 1", patientId, today);
      if (!a) { out = { status: 'answer', text: say('a_apptNone') }; break; }
      const w = waitFor(a.id);
      out = { status: 'answer', text: w?.position == null ? say('a_waitArrive') : w.ahead === 0 ? say('a_waitNext') : say('a_wait', { n: w.ahead, m: w.wait_min }), action: { type: 'view', view: 'today' } };
      break;
    }
    case 'rx.play': {
      const rx = one("SELECT id FROM prescriptions WHERE patient_id = ? AND status = 'approved' ORDER BY approved_at DESC LIMIT 1", patientId);
      out = rx ? { status: 'answer', text: say('a_open'), action: { type: 'play', rxId: rx.id, view: 'visits' } } : { status: 'answer', text: say('a_rxNone') };
      break;
    }
    case 'meds.slot': {
      const slot = SLOT_OF(said.toLowerCase()) || (nowMinutes() >= 16 * 60 ? 'n' : nowMinutes() >= 12 * 60 ? 'a' : 'm');
      const si = ['m', 'a', 'n'].indexOf(slot);
      const meds = activeItems(patientId, today).filter((i) => i.active && (parsePattern(i.dose_pattern) || [])[si] > 0);
      const slotName = t(`slot_${slot}`, L);
      if (!meds.length) out = { status: 'answer', text: say('a_slotNone', { slot: slotName }), action: { type: 'view', view: 'meds' } };
      else {
        const foodWord = (f) => (f === 'after' ? t('slot_m', L) && { 'te-IN': 'భోజనం తర్వాత', 'hi-IN': 'खाने के बाद', 'kn-IN': 'ಊಟದ ನಂತರ', 'en-IN': 'after food' }[L] : f === 'before' ? { 'te-IN': 'భోజనానికి ముందు', 'hi-IN': 'खाने से पहले', 'kn-IN': 'ಊಟದ ಮೊದಲು', 'en-IN': 'before food' }[L] : '');
        const list = meds.map((m) => [m.drug, m.strength, (parsePattern(m.dose_pattern)[si] !== 1 ? `× ${parsePattern(m.dose_pattern)[si]}` : ''), foodWord(m.food)].filter(Boolean).join(' ')).join(', ');
        out = { status: 'answer', text: say('a_slotMeds', { slot: slotName, list }), action: { type: 'view', view: 'meds' }, note: 'From your doctor-approved prescription' };
      }
      break;
    }
    case 'followup': {
      const rx = one("SELECT follow_up_date FROM prescriptions WHERE patient_id = ? AND status = 'approved' AND follow_up_date IS NOT NULL ORDER BY approved_at DESC LIMIT 1", patientId);
      out = { status: 'answer', text: rx ? say('a_followup', { date: dateSpoken(rx.follow_up_date, L) }) : say('a_followupNone'), action: rx ? { type: 'book' } : null };
      break;
    }
    case 'reports': out = { status: 'answer', text: say('a_open'), action: { type: 'view', view: 'visits', anchor: 'reports' } }; break;
    case 'update.report': out = { status: 'answer', text: say('a_open'), action: { type: 'upload' } }; break;
    case 'book': {
      // Sahayak voice booking: propose real free slots; the patient must tap one and confirm.
      const prop = proposeSlots(patientId, said);
      if (!prop.doctor) { out = { status: 'answer', text: say('a_open'), action: { type: 'book' } }; break; }
      if (!prop.proposals.length) { out = { status: 'answer', text: say('b_none', { doctor: prop.doctor.name }), action: { type: 'book' } }; break; }
      const d0 = prop.proposals[0].date;
      const dayWord = d0 === today ? t('today', L) : d0 === addDaysISO(today, 1) ? t('tomorrow', L) : dateSpoken(d0, L);
      const asked = prop.date || prop.part;
      out = { status: 'answer', text: say(asked && !prop.exact ? 'b_nearest' : 'b_offer', { doctor: prop.doctor.name, day: dayWord }), proposals: prop.proposals, action: { type: 'book' } };
      break;
    }
    case 'update.missed': record(patientId, 'missed_dose', said, L); out = { status: 'recorded', text: say('a_doseAdvice') }; break;
    case 'update.ranOut': record(patientId, 'ran_out', said, L); out = { status: 'recorded', text: say('a_ranOut'), action: { type: 'view', view: 'meds' } }; break;
    case 'update.unwell': record(patientId, 'unwell', said, L); out = { status: 'recorded', text: say('a_noted') }; break;
    default: out = { status: 'unknown', text: say('a_help') };
  }
  track('ask', { role: 'patient', clinicId: p.clinic_id, intent: intent || 'unknown', outcome: out.status, ms: Date.now() - t0 });
  return { intent, ...out };
}

// A patient-reported update: original words, source and time, for the doctor at the next visit.
function record(patientId, kind, text, lang, flag = null) {
  const p = one('SELECT name, clinic_id FROM patients WHERE id = ?', patientId);
  run('INSERT INTO patient_updates (patient_id, kind, text, lang, red_flag, created_by, created_at) VALUES (?,?,?,?,?,?,?)', patientId, kind, text, lang, flag, `${p.name} (patient app)`, nowISO());
  emit('updates', { patientId }, { staff: true, clinicId: p.clinic_id });
}

export const patientUpdates = (patientId, since = null) =>
  all(`SELECT * FROM patient_updates WHERE patient_id = ?${since ? ' AND created_at > ?' : ''} ORDER BY created_at DESC LIMIT 20`, ...(since ? [patientId, since] : [patientId]));
export { LANG_EN };
