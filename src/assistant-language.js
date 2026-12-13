// Select the spoken reply's language from the utterance, not the staff role or account.
// Keep a conversation's language for language-neutral follow-ups (numbers, short yes/no).
import { LANGS } from './lang.js';
import { keys } from './config.js';
import { llmJSON } from './understand.js';

const ROMAN_HI = /\b(?:aaj|kitn[aei]|kitne|batao|bataye|bataiye|hamare|humare|mujhe|kripya|rupaye|paise|intezaar|intazaar|hua|hue|hui|hain|hai|rahe|karo|kijiye|karna|haan|nahi|theek)\b/i;
const ROMAN_TE = /\b(?:ivala|ivvala|ee roju|eroju|entha|enthamandi|entamandi|mandi|unnaru|cheppu|cheppandi|kavali|avunu|kaadu)\b/i;
const ROMAN_KN = /\b(?:ivattu|eshtu|estu|heli|beku|haudu|illa|iddare|maadi)\b/i;
const SCRIPTS = [['hi-IN', /[\u0900-\u097f]/u], ['te-IN', /[\u0c00-\u0c7f]/u], ['kn-IN', /[\u0c80-\u0cff]/u]];
export function speechLocale(text, providerLanguage, previous = 'en-IN') {
  const s = String(text || '').trim();
  const fallback = LANGS.includes(previous) ? previous : 'en-IN';
  if (/^[\p{N}\s:./+-]+$/u.test(s)) return fallback;
  const scriptLocales = SCRIPTS.filter(([, re]) => re.test(s)).map(([locale]) => locale);
  if (scriptLocales.length === 1) return scriptLocales[0];
  if (scriptLocales.length > 1) {
    if (scriptLocales.includes(providerLanguage)) return providerLanguage;
    return fallback;
  }
  // A name or a bare numeric value gives little evidence of a language switch.
  if (/^(?:Dr\.?\s+)?\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2}$/u.test(s)) return fallback;
  if (LANGS.includes(providerLanguage) && providerLanguage !== 'en-IN') return providerLanguage;
  // English-label code mixing is common. Prefer explicit Indian-language words.
  if (ROMAN_HI.test(s)) return 'hi-IN';
  if (ROMAN_TE.test(s)) return 'te-IN';
  if (ROMAN_KN.test(s)) return 'kn-IN';
  if (!s || /^(?:[\d\s.]+|yes(?: please| go ahead| confirm| do it)?|no(?: thanks)?|ok(?:ay)?|sure|confirm|go ahead|first|second|third|the (?:first|second|third) one)[.!?,\s]*$/i.test(s)) return fallback;
  return /[a-z]/i.test(s) || providerLanguage === 'en-IN' ? 'en-IN' : fallback;
}

// Read-only owner/desk questions can work even with no language-model key.
// These are narrowly matched questions, never commands that change patient data.
export function localReadIntent(text) {
  const s = String(text || '').normalize('NFC').toLowerCase();
  const many = /कितन[ेीा]|कितनी|\bkitn[aei]\b|ఎంత|ఎన్ని|\b(?:entha|enthamandi|entamandi)\b|ಎಷ್ಟು|\b(?:eshtu|estu)\b|how (?:many|much)/iu.test(s);
  if (!many) return null;
  if (/पैस[ेा]|रुप[येए]|कमाई|कलेक्शन|आमदनी|रेवेन्यू|\b(?:collection|collections|revenue|income|cash|upi|paise|rupaye)\b|డబ్బు|కలెక్షన్|ಹಣ|ಕಲೆಕ್ಷನ್/iu.test(s)) return 'billing.collections';
  if (/इंत(?:ज़|ज)ार|प्रतीक्षा|वेटिंग|\b(?:waiting|queue|intezaar|intazaar)\b|వేచి|వెయిటింగ్|ಕಾಯುತ್ತ|ವೇಟಿಂಗ್/iu.test(s)) return 'count.waiting';
  if (/देख[ेीा]|परामर्श|इलाज|पूरे|पूरी|कम्प्लीट|कंप्लीट|\b(?:seen|completed|consulted|dekhe|dekha|dekh)\b|చూశ|పూర్తి|ನೋಡ|ಮುಗಿದ/iu.test(s)) return 'count.seen';
  if (/ओपीडी|मरी(?:ज़|ज)|मरीज|लोग|अपॉइंटमेंट|\b(?:opd|patient|patients|appointments?|mariz|mareez)\b|ఓపీడీ|పేషెంట్|రోగు|ಒಪಿಡಿ|ರೋಗಿ/iu.test(s)) return 'report.opd';
  return null;
}
const FALLBACK = {
  'hi-IN': {
    money: 'सत्यापित भुगतान', total: 'कुल प्राप्त राशि', cash: 'नकद', card: 'कार्ड',
    opd: 'ओपीडी रिपोर्ट', visits: 'कुल ओपीडी विज़िट', seen: 'डॉक्टर ने देखे', waiting: 'इंतज़ार कर रहे हैं', inRoom: 'इंतज़ार या परामर्श में', noShow:'नहीं आए', urgent:'अति आवश्यक',
    preview: 'कृपया स्क्रीन पर बदलाव की पूरी जानकारी जाँच लें। पुष्टि के लिए हाँ कहें, या रद्द करने के लिए नहीं कहें।',
    clarify: 'कृपया स्क्रीन पर दिए गए विकल्पों में से सही विकल्प बताइए।',
    listen_again: 'कृपया फिर से स्पष्ट बताइए। पुष्टि करने के लिए हाँ, रद्द करने के लिए नहीं कहें।',
    done: 'आपका अनुरोध पूरा हो गया है। परिणाम स्क्रीन पर देख सकते हैं।',
    answer: 'आपके अनुरोध की जानकारी स्क्रीन पर है।',
    unknown: 'माफ़ कीजिए, आपका अनुरोध समझ नहीं आया। कृपया स्क्रीन पर दिए गए उदाहरणों में से कोई पूछें।',
    rejected: 'आपकी भूमिका को यह काम करने की अनुमति नहीं है। कोई बदलाव नहीं किया गया।',
    cancelled: 'अनुरोध रद्द कर दिया गया।', failed: 'अनुरोध पूरा नहीं हुआ। कृपया स्क्रीन पर जानकारी देखें।',
    expired: 'अनुरोध की समय सीमा समाप्त हो गई। कृपया फिर से पूछें।',
    refused: 'मैं केवल आपकी भूमिका के लिए अनुमत क्लिनिक के काम कर सकती हूँ।', unclear: 'कृपया फिर से बोलें, या टाइप करें।',
  },
  'te-IN': {
    money:'ధృవీకరించిన చెల్లింపులు', total:'మొత్తం వసూళ్లు', cash:'నగదు', card:'కార్డు',
    opd:'ఓపీడీ నివేదిక', visits:'మొత్తం ఓపీడీ సందర్శనలు', seen:'డాక్టర్ చూసిన రోగులు', waiting:'వేచి ఉన్న రోగులు', inRoom:'వేచి ఉన్న లేదా పరీక్షలో ఉన్న రోగులు', noShow:'రాని రోగులు', urgent:'అత్యవసరం',
    preview:'దయచేసి స్క్రీన్‌పై మార్పు వివరాలు పరిశీలించండి. నిర్ధారించడానికి అవును, రద్దు చేయడానికి కాదు అని చెప్పండి.',
    clarify:'స్క్రీన్‌పై చూపిన సరైన ఎంపికను చెప్పండి.', listen_again:'దయచేసి మళ్లీ స్పష్టంగా చెప్పండి.',
    done:'మీ అభ్యర్థన పూర్తయింది. ఫలితం స్క్రీన్‌పై ఉంది.', answer:'మీరు అడిగిన సమాచారం స్క్రీన్‌పై ఉంది.',
    unknown:'మీ అభ్యర్థన అర్థం కాలేదు. స్క్రీన్‌పై ఉన్న ఉదాహరణలలో ఒకటి అడగండి.',
    rejected:'మీ పాత్రకు ఈ పని చేయడానికి అనుమతి లేదు. ఏ మార్పు చేయలేదు.', cancelled:'అభ్యర్థన రద్దు అయింది.',
    failed:'అభ్యర్థన పూర్తి కాలేదు. స్క్రీన్‌పై వివరాలు చూడండి.', expired:'అభ్యర్థన గడువు ముగిసింది. మళ్లీ అడగండి.',
    refused:'మీ పాత్రకు అనుమతించిన క్లినిక్ పనులే చేయగలను.', unclear:'మళ్లీ మాట్లాడండి లేదా టైప్ చేయండి.',
  },
  'kn-IN': {
    money:'ದೃಢೀಕರಿಸಿದ ಪಾವತಿಗಳು', total:'ಒಟ್ಟು ಸಂಗ್ರಹ', cash:'ನಗದು', card:'ಕಾರ್ಡ್',
    opd:'ಒಪಿಡಿ ವರದಿ', visits:'ಒಟ್ಟು ಒಪಿಡಿ ಭೇಟಿಗಳು', seen:'ವೈದ್ಯರು ನೋಡಿದ ರೋಗಿಗಳು', waiting:'ಕಾಯುತ್ತಿರುವ ರೋಗಿಗಳು', inRoom:'ಕಾಯುತ್ತಿರುವ ಅಥವಾ ತಪಾಸಣೆಯಲ್ಲಿರುವ ರೋಗಿಗಳು', noShow:'ಬಾರದ ರೋಗಿಗಳು', urgent:'ತುರ್ತು',
    preview:'ಪರದೆಯ ಮೇಲಿನ ಬದಲಾವಣೆಯ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ. ದೃಢೀಕರಿಸಲು ಹೌದು, ರದ್ದು ಮಾಡಲು ಇಲ್ಲ ಎಂದು ಹೇಳಿ.',
    clarify:'ಪರದೆಯ ಮೇಲಿನ ಸರಿಯಾದ ಆಯ್ಕೆಯನ್ನು ಹೇಳಿ.', listen_again:'ದಯವಿಟ್ಟು ಮತ್ತೆ ಸ್ಪಷ್ಟವಾಗಿ ಹೇಳಿ.',
    done:'ನಿಮ್ಮ ವಿನಂತಿ ಪೂರ್ಣಗೊಂಡಿದೆ. ಫಲಿತಾಂಶವನ್ನು ಪರದೆಯಲ್ಲಿ ನೋಡಿ.', answer:'ನೀವು ಕೇಳಿದ ಮಾಹಿತಿ ಪರದೆಯಲ್ಲಿದೆ.',
    unknown:'ನಿಮ್ಮ ವಿನಂತಿ ಅರ್ಥವಾಗಲಿಲ್ಲ. ಪರದೆಯಲ್ಲಿರುವ ಉದಾಹರಣೆಗಳಲ್ಲಿ ಒಂದನ್ನು ಕೇಳಿ.',
    rejected:'ನಿಮ್ಮ ಪಾತ್ರಕ್ಕೆ ಈ ಕಾರ್ಯಕ್ಕೆ ಅನುಮತಿ ಇಲ್ಲ. ಏನನ್ನೂ ಬದಲಾಯಿಸಿಲ್ಲ.', cancelled:'ವಿನಂತಿ ರದ್ದಾಗಿದೆ.',
    failed:'ವಿನಂತಿ ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ. ಪರದೆಯಲ್ಲಿನ ವಿವರಗಳನ್ನು ನೋಡಿ.', expired:'ವಿನಂತಿಯ ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಕೇಳಿ.',
    refused:'ನಿಮ್ಮ ಪಾತ್ರಕ್ಕೆ ಅನುಮತಿಸಲಾದ ಕ್ಲಿನಿಕ್ ಕಾರ್ಯಗಳನ್ನು ಮಾತ್ರ ಮಾಡಬಲ್ಲೆ.', unclear:'ಮತ್ತೆ ಮಾತನಾಡಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
  },
};
function localizedMetrics(out, locale) {
  const d = FALLBACK[locale];
  if (!d || out.status !== 'answer') return null;
  const value = label => out.items?.find(x => x.label === label)?.value;
  const pairs = list => list.filter(([,v]) => v != null && v !== '').map(([k,v]) => `${k}: ${v}`).join('. ');
  // Preserve exact values and date from the validated response; never estimate a financial figure.
  if (out.intent === 'billing.collections') {
    const labels = { Collected:d.total, CASH:d.cash, CARD:d.card, UPI:'UPI' };
    return `${d.money} (${out.speechDate || ''}). ${pairs((out.items||[]).map(x=>[labels[x.label]||x.label,x.value]))}.`;
  }
  if (out.intent === 'report.opd') return `${d.opd} (${out.title.match(/\(([^)]+)\)$/)?.[1] || ''}). ${pairs([[d.visits,value('Total OPD visits (not cancelled)')],[d.seen,value('Seen')],[d.inRoom,value('Waiting or in room')],[d.noShow,value('No-shows')],[d.urgent,value('Urgent')]])}.`;
  if (out.intent === 'count.waiting' && /^\d+ patient/.test(out.title)) return `${d.waiting}: ${out.title.match(/^\d+/)[0]}.`;
  if (out.intent === 'count.seen' && /^\d+ patient/.test(out.title)) return `${d.seen}${out.speechDate ? ' ('+out.speechDate+')' : ''}: ${out.title.match(/^\d+/)[0]}.`;
  return null;
}
export async function localizedStaffSpeech(out, english, locale) {
  if (locale === 'en-IN') return { text: english, lang: locale };
  const d = FALLBACK[locale];
  if (!d) return { text: english, lang: 'en-IN' };
  const metrics = localizedMetrics(out, locale);
  if (metrics) return { text: metrics, lang: locale };
  if (keys.llm) {
    try {
      const result = await llmJSON(
        'Translate a server-validated clinic assistant response faithfully into the requested spoken language. Preserve every name, number, time, amount, medicine name, dose and whether an action is proposed or completed. Never add medical advice or approvals. Return only JSON {"text":"translation in native script"}.',
        JSON.stringify({ language:locale, response:english }), 4500);
      if (typeof result.text==='string' && result.text.trim() && result.text.length<=3500 &&
          SCRIPTS.find(([l])=>l===locale)?.[1].test(result.text) &&
          (english.match(/\d+/g)||[]).every(n=>result.text.includes(n))) return { text:result.text.trim(), lang:locale };
    } catch { /* Use a truthful localized fallback, never invent a result. */ }
  }
  // The full, authoritative result stays visible. With no translator, don't claim
  // to have read out untranslated prescriptions, financial details or previews.
  return { text: d[out.status] || d.answer, lang:locale };
}
