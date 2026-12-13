import { t } from './lang.js';
import { localizedStaffSpeech } from './assistant-language.js';
import { staffAlert } from './notices.js';
import { flagTodayUrgent } from './schedule.js';

const LANGS = new Set(['en-IN','te-IN','hi-IN','kn-IN']);
export const supportedLocale = locale => LANGS.has(locale);

const help = {
  'en-IN':'I’m sorry you’re dealing with this. I can help you find an available clinician or contact the clinic.',
  'te-IN':'మీకు ఇలా అనిపిస్తున్నందుకు చింతిస్తున్నాను. అందుబాటులో ఉన్న వైద్యుడిని కనుగొనడానికి లేదా క్లినిక్‌ను సంప్రదించడానికి సహాయం చేస్తాను.',
  'hi-IN':'मुझे दुख है कि आप अस्वस्थ महसूस कर रहे हैं। मैं उपलब्ध डॉक्टर खोजने या क्लिनिक से संपर्क करने में मदद कर सकता हूँ।',
  'kn-IN':'ನಿಮಗೆ ತೊಂದರೆಯಾಗುತ್ತಿರುವುದಕ್ಕೆ ವಿಷಾದಿಸುತ್ತೇನೆ. ಲಭ್ಯವಿರುವ ವೈದ್ಯರನ್ನು ಹುಡುಕಲು ಅಥವಾ ಕ್ಲಿನಿಕ್ ಅನ್ನು ಸಂಪರ್ಕಿಸಲು ಸಹಾಯ ಮಾಡಬಹುದು.'
};

export function openHandoff(scope,locale,context,channel,flag) {
  let text = flag ? t('urgent',locale) : help[locale] || help['en-IN'];
  if (flag && scope.role==='patient') {
    const visit=flagTodayUrgent(scope.subject,flag,'Patient workspace');
    staffAlert('urgent_update','critical','A patient reported a possible danger sign in the patient workspace. Review promptly.',
      {patientId:scope.subject,appointmentId:visit?.id||null},visit?.doctor_id||null,scope.clinicId);
  }
  if(channel) text += ' '+channel;
  return { text,context,localized:true, link:scope.role==='patient'?'/app#/appointments':'/staff#/opd' };
}

const slotReply = {
  'en-IN': [who => `Available with ${who}.`, 'Which time works for you?'],
  'te-IN': [who => `${who} దగ్గర అందుబాటులో ఉన్న సమయాలు.`, 'మీకు ఏ సమయం సరిపోతుంది?'],
  'hi-IN': [who => `${who} के पास ये समय उपलब्ध हैं।`, 'आपके लिए कौन सा समय ठीक है?'],
  'kn-IN': [who => `${who} ಅವರ ಬಳಿ ಈ ಸಮಯಗಳು ಲಭ್ಯವಿವೆ.`, 'ನಿಮಗೆ ಯಾವ ಸಮಯ ಸರಿಹೊಂದುತ್ತದೆ?'],
};

function speakSlots(slots, locale) {
  const [intro, question]=slotReply[locale]||slotReply['en-IN'];
  const date=new Intl.DateTimeFormat(locale,{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Kolkata'});
  const time=new Intl.DateTimeFormat(locale,{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'});
  const choices=slots.map((slot,index)=>{
    const moment=new Date(slot.date+'T'+slot.time+':00+05:30');
    const day=index===0||slot.date!==slots[index-1].date?date.format(moment)+'. ':'';
    return day+time.format(moment)+'.';
  });
  return [intro(slots[0].doctor),...choices,question].join(' ');
}

export async function spokenAnswer(message,locale,proposal) {
  if (!proposal && message.spokenSlots?.length) return speakSlots(message.spokenSlots,locale);
  const values = proposal?.rows || message.rows || [];
  const listing = values.slice(0,5).map(v=>v.spokenValue??v.value).join('. ');
  if (locale==='en-IN'||message.localized) return [message.speakText||message.text, message.speakText?'':listing].filter(Boolean).join('. ');
  // Localize the conversational framing. Keep approved and database-derived fields verbatim.
  const baseline = message.receipt ? 'The requested action was recorded. Review the saved result.' : proposal
    ? 'Review the exact details before confirming.' : message.rows?.length ? 'Here are the clinic details from the records.' : message.text;
  const localized = await localizedStaffSpeech({status:proposal?'preview':message.receipt?'done':'answer'},baseline,locale);
  return [localized.text,listing|| (message.receipt ? message.text : ''), !proposal && message.options?.map(x=>x.label).join('. ')].filter(Boolean).join('. ');
}
