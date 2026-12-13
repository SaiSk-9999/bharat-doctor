import { voiceOrb } from './voice-visual.js';
// Waiting-room kiosk: a polite clinic assistant, one question at a time.
// Voice-led, but every step also works by touch or typing. Clears itself after each patient.
import { api, html, mount, ic, $, $$, delegate, esc, playB64, speakBrowser, stopSpeaking, initials, raw } from './core.js';
import { createRecorder } from './voice.js';

const root = $('#root');
const IDLE_MS = 60000;
const WARN_MS = 12000;

// Kiosk UI words (the questions themselves come from the server's reviewed lines).
const K = {
  lead: { 'te-IN': 'మీ సమస్య చెప్పండి, టోకెన్ పొందండి', 'hi-IN': 'अपनी तकलीफ़ बताइए, टोकन पाइए', 'kn-IN': 'ನಿಮ್ಮ ತೊಂದರೆ ಹೇಳಿ, ಟೋಕನ್ ಪಡೆಯಿರಿ', 'en-IN': 'Tell us your problem, get your token' },
  tap: { 'te-IN': 'నొక్కి మాట్లాడండి', 'hi-IN': 'दबाकर बोलिए', 'kn-IN': 'ಒತ್ತಿ ಮಾತನಾಡಿ', 'en-IN': 'Tap and speak' },
  tapStart: { 'te-IN': 'మొదలుపెట్టండి', 'hi-IN': 'शुरू कीजिए', 'kn-IN': 'ಪ್ರಾರಂಭಿಸಿ', 'en-IN': 'Tap to start' },
  anyLang: { 'te-IN': 'ఏ భాషలోనైనా', 'hi-IN': 'किसी भी भाषा में', 'kn-IN': 'ಯಾವುದೇ ಭಾಷೆಯಲ್ಲಿ', 'en-IN': 'in any language' },
  type: { 'te-IN': 'టైప్ చేస్తారా?', 'hi-IN': 'टाइप करना है?', 'kn-IN': 'ಟೈಪ್ ಮಾಡುವಿರಾ?', 'en-IN': 'Prefer to type?' },
  help: { 'te-IN': 'సహాయం కావాలా?', 'hi-IN': 'मदद चाहिए?', 'kn-IN': 'ಸಹಾಯ ಬೇಕೇ?', 'en-IN': 'Need help?' },
  helpSent: { 'te-IN': 'స్టాఫ్ వస్తున్నారు', 'hi-IN': 'स्टाफ आ रहा है', 'kn-IN': 'ಸಿಬ್ಬಂದಿ ಬರುತ್ತಿದ್ದಾರೆ', 'en-IN': 'Staff are coming to help' },
  startOver: { 'te-IN': 'మళ్ళీ మొదలు', 'hi-IN': 'फिर से शुरू', 'kn-IN': 'ಮತ್ತೆ ಪ್ರಾರಂಭ', 'en-IN': 'Start over' },
  yes: { 'te-IN': 'అవును', 'hi-IN': 'हाँ', 'kn-IN': 'ಹೌದು', 'en-IN': 'Yes' },
  no: { 'te-IN': 'కాదు', 'hi-IN': 'नहीं', 'kn-IN': 'ಇಲ್ಲ', 'en-IN': 'No' },
  listening: { 'te-IN': 'వింటున్నాను… మాట్లాడండి', 'hi-IN': 'सुन रही हूँ… बोलिए', 'kn-IN': 'ಕೇಳುತ್ತಿದ್ದೇನೆ… ಮಾತನಾಡಿ', 'en-IN': 'Listening… please speak' },
  thinking: { 'te-IN': 'ఒక్క క్షణం…', 'hi-IN': 'एक पल…', 'kn-IN': 'ಒಂದು ಕ್ಷಣ…', 'en-IN': 'One moment…' },
  speaking: { 'te-IN': 'మాట్లాడుతున్నాను', 'hi-IN': 'बोल रही हूँ', 'kn-IN': 'ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ', 'en-IN': 'Speaking' },
  paused: { 'te-IN': 'వినడం ఆపాను. మళ్ళీ మాట్లాడాలంటే మైక్ నొక్కండి', 'hi-IN': 'सुनना रोका है। फिर बोलने के लिए माइक दबाइए', 'kn-IN': 'ಕೇಳುವುದನ್ನು ನಿಲ್ಲಿಸಿದೆ. ಮತ್ತೆ ಮಾತನಾಡಲು ಮೈಕ್ ಒತ್ತಿ', 'en-IN': 'Listening paused. Tap the mic to speak again' },
  pause: { 'te-IN': 'వినడం ఆపు', 'hi-IN': 'सुनना रोकें', 'kn-IN': 'ಕೇಳುವುದನ್ನು ನಿಲ್ಲಿಸಿ', 'en-IN': 'Pause listening' },
  tapToAnswer: { 'te-IN': 'జవాబు చెప్పడానికి నొక్కండి', 'hi-IN': 'जवाब देने के लिए दबाइए', 'kn-IN': 'ಉತ್ತರಿಸಲು ಒತ್ತಿ', 'en-IN': 'Tap to answer' },
  walkInNoMobile: { 'te-IN': 'మొబైల్ లేదా? ముందు డెస్క్‌కు వెళ్లండి', 'hi-IN': 'मोबाइल नहीं है? फ्रंट डेस्क पर जाएँ', 'kn-IN': 'ಮೊಬೈಲ್ ಇಲ್ಲವೇ? ಮುಂಭಾಗದ ಡೆಸ್ಕ್‌ಗೆ ಹೋಗಿ', 'en-IN': 'No mobile number? Go to the front desk' },
  availableVisit: { 'te-IN': 'అందుబాటులో ఉన్న సమయం', 'hi-IN': 'उपलब्ध समय', 'kn-IN': 'ಲಭ್ಯ ಸಮಯ', 'en-IN': 'Available appointment' },
  heard: { 'te-IN': 'నేను విన్నది', 'hi-IN': 'मैंने सुना', 'kn-IN': 'ನಾನು ಕೇಳಿದ್ದು', 'en-IN': 'What I heard' },
  typeAnswer: { 'te-IN': 'ఇక్కడ టైప్ చేయండి', 'hi-IN': 'यहाँ टाइप कीजिए', 'kn-IN': 'ಇಲ್ಲಿ ಟೈಪ್ ಮಾಡಿ', 'en-IN': 'Type your answer here' },
  send: { 'te-IN': 'పంపండి', 'hi-IN': 'भेजिए', 'kn-IN': 'ಕಳುಹಿಸಿ', 'en-IN': 'Send' },
  hearAgain: { 'te-IN': 'మళ్ళీ వినండి', 'hi-IN': 'फिर से सुनिए', 'kn-IN': 'ಮತ್ತೆ ಕೇಳಿ', 'en-IN': 'Hear again' },
  confirm: { 'te-IN': 'సరైనదే', 'hi-IN': 'सही है', 'kn-IN': 'ಸರಿ ಇದೆ', 'en-IN': 'That’s right' },
  change: { 'te-IN': 'మార్చండి', 'hi-IN': 'बदलिए', 'kn-IN': 'ಬದಲಿಸಿ', 'en-IN': 'Change' },
  someoneElse: { 'te-IN': 'వేరే వ్యక్తి', 'hi-IN': 'कोई और', 'kn-IN': 'ಬೇರೆ ವ್ಯಕ್ತಿ', 'en-IN': 'Someone else' },
  anyDoctor: { 'te-IN': 'ఎవరైనా సరే', 'hi-IN': 'कोई भी डॉक्टर', 'kn-IN': 'ಯಾರಾದರೂ', 'en-IN': 'Anyone available' },
  correct: { 'te-IN': 'అవును, సరైనదే', 'hi-IN': 'हाँ, सही है', 'kn-IN': 'ಹೌದು, ಸರಿ', 'en-IN': 'Yes, correct' },
  notCorrect: { 'te-IN': 'కాదు, మార్చాలి', 'hi-IN': 'नहीं, बदलना है', 'kn-IN': 'ಇಲ್ಲ, ಬದಲಿಸಬೇಕು', 'en-IN': 'No, change it' },
  yourToken: { 'te-IN': 'మీ టోకెన్', 'hi-IN': 'आपका टोकन', 'kn-IN': 'ನಿಮ್ಮ ಟೋಕನ್', 'en-IN': 'Your token' },
  scanTitle: { 'te-IN': 'అప్‌డేట్స్ మీ ఫోన్‌లో', 'hi-IN': 'अपडेट आपके फ़ोन पर', 'kn-IN': 'ಅಪ್‌ಡೇಟ್‌ಗಳು ನಿಮ್ಮ ಫೋನ್‌ನಲ್ಲಿ', 'en-IN': 'Get updates on your phone' },
  s1: { 'te-IN': 'కెమెరాతో స్కాన్', 'hi-IN': 'कैमरे से स्कैन', 'kn-IN': 'ಕ್ಯಾಮೆರಾದಿಂದ ಸ್ಕ್ಯಾನ್', 'en-IN': 'Scan with camera' },
  s2: { 'te-IN': 'లింక్ తెరవండి', 'hi-IN': 'लिंक खोलिए', 'kn-IN': 'ಲಿಂಕ್ ತೆರೆಯಿರಿ', 'en-IN': 'Open the link' },
  s3: { 'te-IN': 'హోమ్ స్క్రీన్‌కి జోడించండి', 'hi-IN': 'होम स्क्रीन पर जोड़िए', 'kn-IN': 'ಹೋಮ್ ಸ್ಕ್ರೀನ್‌ಗೆ ಸೇರಿಸಿ', 'en-IN': 'Add to Home screen' },
  noPhone: { 'te-IN': 'స్మార్ట్‌ఫోన్ లేదా? టోకెన్ {t} ని డెస్క్ దగ్గర చూపించండి.', 'hi-IN': 'स्मार्टफ़ोन नहीं है? टोकन {t} डेस्क पर दिखाइए।', 'kn-IN': 'ಸ್ಮಾರ್ಟ್‌ಫೋನ್ ಇಲ್ಲವೇ? ಟೋಕನ್ {t} ಅನ್ನು ಡೆಸ್ಕ್‌ನಲ್ಲಿ ತೋರಿಸಿ.', 'en-IN': 'No smartphone? Show token {t} at the front desk.' },
  connected: { 'te-IN': 'ఫోన్ కనెక్ట్ అయింది', 'hi-IN': 'फ़ोन जुड़ गया', 'kn-IN': 'ಫೋನ್ ಸಂಪರ್ಕವಾಗಿದೆ', 'en-IN': 'Phone connected' },
  done: { 'te-IN': 'పూర్తయింది', 'hi-IN': 'हो गया', 'kn-IN': 'ಮುಗಿಯಿತು', 'en-IN': 'Done' },
  urgentTitle: { 'te-IN': 'దయచేసి ఇప్పుడే ముందు డెస్క్‌కి వెళ్ళండి', 'hi-IN': 'कृपया अभी फ्रंट डेस्क पर जाइए', 'kn-IN': 'ದಯವಿಟ್ಟು ಈಗಲೇ ಮುಂಭಾಗದ ಡೆಸ್ಕ್‌ಗೆ ಹೋಗಿ', 'en-IN': 'Please go to the front desk now' },
  staffAlerted: { 'te-IN': 'స్టాఫ్‌కి తెలియజేశాం', 'hi-IN': 'स्टाफ को बता दिया है', 'kn-IN': 'ಸಿಬ್ಬಂದಿಗೆ ತಿಳಿಸಲಾಗಿದೆ', 'en-IN': 'The staff have been alerted' },
  stillThere: { 'te-IN': 'మీరు ఇంకా ఉన్నారా?', 'hi-IN': 'क्या आप अभी भी हैं?', 'kn-IN': 'ನೀವು ಇನ್ನೂ ಇದ್ದೀರಾ?', 'en-IN': 'Are you still there?' },
  continue: { 'te-IN': 'కొనసాగించండి', 'hi-IN': 'जारी रखें', 'kn-IN': 'ಮುಂದುವರಿಸಿ', 'en-IN': 'Continue' },
  stepPhone: { 'te-IN': 'ఫోన్', 'hi-IN': 'फ़ोन', 'kn-IN': 'ಫೋನ್', 'en-IN': 'Phone' },
  stepYou: { 'te-IN': 'మీరు', 'hi-IN': 'आप', 'kn-IN': 'ನೀವು', 'en-IN': 'You' },
  stepProblem: { 'te-IN': 'సమస్య', 'hi-IN': 'तकलीफ़', 'kn-IN': 'ತೊಂದರೆ', 'en-IN': 'Problem' },
  stepMeds: { 'te-IN': 'మందులు', 'hi-IN': 'दवाएँ', 'kn-IN': 'ಔಷಧಿ', 'en-IN': 'Medicines' },
  stepDoctor: { 'te-IN': 'డాక్టర్', 'hi-IN': 'डॉक्टर', 'kn-IN': 'ಡಾಕ್ಟರ್', 'en-IN': 'Doctor' },
  stepCheck: { 'te-IN': 'సరిచూడండి', 'hi-IN': 'जाँच', 'kn-IN': 'ಪರಿಶೀಲನೆ', 'en-IN': 'Check' },
  lName: { 'te-IN': 'పేరు', 'hi-IN': 'नाम', 'kn-IN': 'ಹೆಸರು', 'en-IN': 'Name' },
  lProblem: { 'te-IN': 'సమస్య', 'hi-IN': 'तकलीफ़', 'kn-IN': 'ತೊಂದರೆ', 'en-IN': 'Problem' },
  lSince: { 'te-IN': 'ఎప్పటి నుంచి', 'hi-IN': 'कब से', 'kn-IN': 'ಯಾವಾಗಿನಿಂದ', 'en-IN': 'Since' },
  lMeds: { 'te-IN': 'మందులు', 'hi-IN': 'दवाएँ', 'kn-IN': 'ಔಷಧಿಗಳು', 'en-IN': 'Medicines' },
  lAllergy: { 'te-IN': 'అలర్జీ', 'hi-IN': 'एलर्जी', 'kn-IN': 'ಅಲರ್ಜಿ', 'en-IN': 'Allergies' },
  lDoctor: { 'te-IN': 'డాక్టర్', 'hi-IN': 'डॉक्टर', 'kn-IN': 'ಡಾಕ್ಟರ್', 'en-IN': 'Doctor' },
  lPhone: { 'te-IN': 'మొబైల్ నంబర్', 'hi-IN': 'मोबाइल नंबर', 'kn-IN': 'ಮೊಬೈಲ್ ನಂಬರ್', 'en-IN': 'Mobile number' },
  lAge: { 'te-IN': 'వయస్సు', 'hi-IN': 'उम्र', 'kn-IN': 'ವಯಸ್ಸು', 'en-IN': 'Age' },
  submit: { 'te-IN': 'టోకెన్ పొందండి', 'hi-IN': 'टोकन लीजिए', 'kn-IN': 'ಟೋಕನ್ ಪಡೆಯಿರಿ', 'en-IN': 'Get my token' },
  none: { 'te-IN': 'ఏమీ లేవు', 'hi-IN': 'कोई नहीं', 'kn-IN': 'ಯಾವುದೂ ಇಲ್ಲ', 'en-IN': 'None' },
  voiceOff: { 'te-IN': 'వాయిస్ ఆఫ్‌లో ఉంది: జవాబులు టైప్ చేయండి', 'hi-IN': 'आवाज़ बंद है: जवाब टाइप कीजिए', 'kn-IN': 'ಧ್ವನಿ ಆಫ್ ಆಗಿದೆ: ಉತ್ತರಗಳನ್ನು ಟೈಪ್ ಮಾಡಿ', 'en-IN': 'Voice is off on this kiosk: type your answers' },
  micDenied: { 'te-IN': 'మైక్ పని చేయడం లేదు. టైప్ చేయండి.', 'hi-IN': 'माइक काम नहीं कर रहा। टाइप कीजिए।', 'kn-IN': 'ಮೈಕ್ ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ. ಟೈಪ್ ಮಾಡಿ.', 'en-IN': 'The microphone isn’t working. Please type.' },
  expires: { 'te-IN': 'కోడ్ {m} నిమిషాల్లో ముగుస్తుంది', 'hi-IN': 'कोड {m} मिनट में ख़त्म होगा', 'kn-IN': 'ಕೋಡ್ {m} ನಿಮಿಷಗಳಲ್ಲಿ ಮುಗಿಯುತ್ತದೆ', 'en-IN': 'Code expires in {m} min' },
  expired: { 'te-IN': 'కోడ్ ముగిసింది. డెస్క్ దగ్గర స్లిప్ తీసుకోండి.', 'hi-IN': 'कोड ख़त्म हो गया। डेस्क से पर्ची लीजिए।', 'kn-IN': 'ಕೋಡ್ ಮುಗಿದಿದೆ. ಡೆಸ್ಕ್‌ನಲ್ಲಿ ಸ್ಲಿಪ್ ಪಡೆಯಿರಿ.', 'en-IN': 'Code expired. Ask the desk for a slip.' },
  demo: { 'te-IN': 'డెమో చూడండి', 'hi-IN': 'डेमो देखिए', 'kn-IN': 'ಡೆಮೊ ನೋಡಿ', 'en-IN': 'Watch a scripted demo' },
};
const LANGS = ['te-IN', 'hi-IN', 'kn-IN', 'en-IN'];
const NATIVE = { 'te-IN': 'తెలుగు', 'hi-IN': 'हिन्दी', 'kn-IN': 'ಕನ್ನಡ', 'en-IN': 'English' };

const S = {
  status: null, screen: 'boot', lang: null, startLang: null, session: null, out: null, heard: '', orb: 'idle', err: null,
  typeMode: false, help: false, phoneDraft: '', booking: null, connected: false, idleWarn: false, micBroken: false, demo: false, formErr: null,
};
const L = (k, vars = {}) => (K[k][S.lang || S.status?.clinic?.defaultLang || 'en-IN'] || K[k]['en-IN']).replace(/\{(\w+)\}/g, (_, v) => vars[v] ?? '');
const rec = createRecorder({ endSilenceMs: 1300, noSpeechMs: 8000, maxMs: 30000 });
const voiceOn = () => S.status?.voice.stt && !S.micBroken;

// ---------- Boot ----------
init();
async function init() {
  try { S.status = await api('/api/kiosk/status'); } catch (err) { mount(root, html`<div class="k-main"><h1>Can't reach the clinic server</h1><p>${err.message}</p></div>`); setTimeout(init, 5000); return; }
  S.lang = S.status.clinic.defaultLang;
  S.screen = S.status.unlocked ? 'welcome' : 'locked';
  document.title = `${S.status.clinic.name} · Bharat Doctor`;
  render();
  setInterval(() => { const c = $('#k-clock'); if (c) c.textContent = clockNow(); }, 15000);
}
const clockNow = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

// ---------- Render ----------
function render() {
  document.body.classList.toggle('urgent', S.screen === 'urgent');
  document.documentElement.lang = (S.lang || 'en-IN').slice(0, 2);
  const c = S.status.clinic;
  const top = html`<header class="k-top">${S.screen === 'urgent' ? '' : html`<div class="mark">${c.logo ? raw(`<img src="${esc(c.logo)}" alt="">`) : initials(c.name)}</div><div><b>${c.name}</b><span>${c.address || ''}</span></div>`}
    <span class="clock" id="k-clock" style="${S.screen === 'urgent' ? 'color:#fff' : ''}">${clockNow()}</span>
    ${S.screen !== 'locked' ? html`<button class="k-lock" data-act="lock" aria-label="Staff: lock Bharat Doctor" title="Staff only">${ic('lock')}</button>` : ''}</header>`;
  const screens = { locked, welcome, talk, typed: typedForm, booked, urgent, declined };
  mount(root, html`<div class="k-wrap">${top}${(screens[S.screen] || welcome)()}</div>${S.idleWarn ? idleBox() : ''}`);
  if (S.screen === 'talk') $('#k-text')?.focus({ preventScroll: true });
}

function locked() {
  return html`<main class="k-main"><div class="k-lockscreen">${ic('lock', 'xl')}<h1 style="font-size:28px">Check-in is locked</h1>
    <p class="muted">A staff member enters their PIN once to set up this device for the waiting room.</p>
    <div class="pin-dots" id="dots">${[0, 1, 2, 3].map((i) => html`<span class="${i < S.phoneDraft.length ? 'on' : ''}"></span>`)}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<button data-act="pin" data-d="${n}">${n}</button>`)}<button class="fn" data-act="pinClear">Clear</button><button data-act="pin" data-d="0">0</button><button class="fn" data-act="pinDel" aria-label="Delete">${ic('arrowL')}</button></div>
    ${S.status.demo ? html`<p class="k-demo-tip">Fictional demo · Unlock using front desk PIN 4444.</p>` : ''}<p class="k-error" role="alert">${S.err || ''}</p><a href="/staff" class="small">Back to the clinic workspace</a></div></main>`;
}

function welcome() {
  const others = LANGS.filter((l) => l !== S.lang);
  return html`<main class="k-main">
    <div class="k-invite"><div class="k-identity">${ic('mic', 's')} Bharat Doctor</div><div class="lead" lang="${S.lang.slice(0, 2)}">${K.lead[S.lang]}</div>
      ${others.map((l) => html`<div class="alt" lang="${l.slice(0, 2)}">${K.lead[l]}</div>`)}</div>
    ${S.status.bookingAvailable === false ? html`<div class="k-banner warn">${ic('alert')} ${{ 'te-IN': 'ఈ రోజు బుకింగ్ అందుబాటులో లేదు. దయచేసి ముందు డెస్క్‌ని కలవండి.', 'hi-IN': 'अभी बुकिंग उपलब्ध नहीं है। कृपया फ्रंट डेस्क पर जाइए।', 'kn-IN': 'ಈಗ ಬುಕಿಂಗ್ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಮುಂಭಾಗದ ಡೆಸ್ಕ್‌ಗೆ ಬನ್ನಿ.', 'en-IN': 'Booking isn’t available right now. Please see the front desk.' }[S.lang]}</div>` : ''}
    ${S.status.demo ? html`<div class="k-demo-tip"><b>Try the real check-in</b> Choose your language, tap to start, and answer using fictional details. Receive a digital token and QR when booked.</div>` : ''}
    <button class="orb-btn" data-act="start" aria-label="${L('tap')}" ${S.status.bookingAvailable === false ? 'disabled style="opacity:.4"' : ''}><span class="inner">${ic(voiceOn() ? 'mic' : 'arrowR')}<b>${voiceOn() ? L('tap') : L('tapStart')}</b><small>${voiceOn() ? L('anyLang') : ''}</small></span></button>
    <div class="k-langs" role="group" aria-label="Language">${LANGS.map((l) => html`<button data-act="lang" data-l="${l}" aria-pressed="${S.lang === l}" lang="${l.slice(0, 2)}">${NATIVE[l]}</button>`)}</div>
    ${!voiceOn() ? html`<div class="k-banner info">${ic('keyboard')} ${L('voiceOff')}</div>` : ''}
  </main>
  <footer class="k-bottom"><button class="k-btn quiet" data-act="typeForm">${ic('keyboard')} ${L('type')}</button><button class="k-btn quiet" data-act="help">${ic('help')} ${S.help ? L('helpSent') : L('help')}</button>
    ${!S.status.voice.stt ? html`<button class="k-btn quiet" data-act="demo">${ic('play')} ${L('demo')}</button>` : ''}</footer>
  <p class="k-powered"><b>Bharat Doctor</b> voice check-in · తెలుగు · हिन्दी · ಕನ್ನಡ · English</p>`;
}

const STEP_GROUP = { consent: 0, phone: 0, phone_confirm: 0, person: 1, name: 1, complaint: 2, duration: 2, medsConfirm: 3, medicines: 3, choice: 3, allergies: 3, sameDoctor: 4, doctor: 4, readback: 5, correct: 5 };
function talk() {
  const o = S.out || {};
  const step = o.step;
  const g = STEP_GROUP[step] ?? 0;
  const labels = ['stepPhone', 'stepYou', 'stepProblem', 'stepMeds', 'stepDoctor', 'stepCheck'];
  const orbLabel = { listening: L('listening'), thinking: L('thinking'), speaking: L('speaking'), idle: voiceOn() ? L('tapToAnswer') : '' }[S.orb];
  const showText = S.typeMode || !voiceOn() || ['name', 'complaint', 'duration', 'medicines', 'allergies', 'correct'].includes(step) && S.typeMode;
  return html`<main class="k-main ${['phone_confirm','doctor','readback'].includes(step) ? 'k-dense' : ''}">
    <div class="k-steps" aria-hidden="true">${labels.map((k, i) => html`<span class="${i < g ? 'done' : i === g ? 'on' : ''}">${i < g ? ic('check', 's') : ''}${L(k)}</span>`)}</div>
    <div class="k-prompt" lang="${(o.reply?.lang || S.lang).slice(0, 2)}" aria-live="polite">${o.reply?.text || ''}</div>
    ${o.reply?.text ? html`<button class="k-btn quiet k-hear" data-act="hearAgain" style="min-height:44px;font-size:16px">${ic('volume', 's')} ${L('hearAgain')}</button>` : ''}
    ${stepControls(step, o)}
    ${step === 'phone' ? html`<button class="k-btn quiet" data-act="noMobile">${L('walkInNoMobile')}</button>` : ''}
    ${voiceOn() && !S.typeMode ? html`${voiceOrb({className:'orb '+S.orb+(['phone_confirm','person','doctor','choice','readback','consent','medsConfirm','sameDoctor'].includes(step)?' small':''),
      action:'mic',phase:S.orb,label:orbLabel,disabled:S.orb==='thinking'})}
      <div class="k-state" role="status">${S.muted && S.orb === 'idle' ? L('paused') : orbLabel}</div>` : ''}
    ${S.heard ? html`<div class="k-heard"><small>${L('heard')}</small>${S.heard}</div>` : ''}
    ${showText && !['phone', 'phone_confirm', 'person', 'doctor', 'choice', 'readback', 'consent'].includes(step) ? html`<form class="k-type" data-onsubmit="sendText"><input id="k-text" autocomplete="off" placeholder="${L('typeAnswer')}" aria-label="${L('typeAnswer')}"><button class="k-btn primary" type="submit">${L('send')}</button></form>` : ''}
    ${S.err ? html`<div class="k-banner warn" role="alert">${ic('alert')} ${S.err}</div>` : ''}
  </main>
  <footer class="k-bottom"><button class="k-btn quiet" data-act="reset">${ic('refresh')} ${L('startOver')}</button>
    ${voiceOn() && !S.typeMode && !['phone', 'phone_confirm', 'consent', 'readback', 'doctor', 'person', 'choice'].includes(step) ? html`<button class="k-btn quiet" data-act="typeMode">${ic('keyboard')} ${L('type')}</button>` : ''}
    ${voiceOn() && S.typeMode ? html`<button class="k-btn quiet" data-act="voiceMode">${ic('mic')} ${L('tap')}</button>` : ''}
    ${voiceOn() && !S.typeMode && (S.orb === 'listening' || S.orb === 'speaking') ? html`<button class="k-btn quiet" data-act="mute">${ic('stop')} ${L('pause')}</button>` : ''}
    <button class="k-btn quiet" data-act="help">${ic('help')} ${S.help ? L('helpSent') : L('help')}</button></footer>`;
}

function stepControls(step, o) {
  if (step === 'medsConfirm' || step === 'sameDoctor') return html`<div class="k-row"><button class="k-btn yes" data-act="value" data-v="yes">${ic('check')} ${step === 'sameDoctor' && o.lastDoctor ? `${L('yes')} · ${o.lastDoctor.name}` : L('yes')}</button><button class="k-btn no" data-act="value" data-v="no">${step === 'sameDoctor' ? L('change') : L('change')}</button></div>`;
  if (step === 'consent') return html`<div class="k-row"><button class="k-btn yes" data-act="value" data-v="yes">${ic('check')} ${L('yes')}</button><button class="k-btn no" data-act="value" data-v="no">${L('no')}</button></div>`;
  if (step === 'phone' && (!voiceOn() || S.typeMode || S.padOpen)) return phonePad(false);
  if (step === 'phone') return html`<button class="k-btn quiet" data-act="padOpen">${ic('keyboard')} ${L('lPhone')}</button>`;
  if (step === 'phone_confirm') {
    if (!S.phoneDraft) S.phoneDraft = o.fields?.phone || '';
    return phonePad(true);
  }
  if (step === 'person') return html`<div class="k-cards">${(o.people || []).map((p) => html`<button class="k-card" data-act="value" data-v="${p.id}"><b>${p.name}</b></button>`)}
    <button class="k-card" data-act="value" data-v="new"><b>${L('someoneElse')}</b></button></div>`;
  if (step === 'doctor') return html`<div class="k-cards">${(o.doctors || []).map((d) => html`<button class="k-card" data-act="value" data-v="${d.id}"><b>${d.name}</b><span>${d.speciality || ''}</span></button>`)}
    <button class="k-card any" data-act="value" data-v="any"><b>${L('anyDoctor')}</b></button></div>`;
  if (step === 'choice') return html`<div class="k-row">${(o.options || []).map((x) => html`<button class="k-btn" style="min-width:200px;font-size:26px" data-act="value" data-v="${x}">${x}</button>`)}</div>`;
  if (step === 'readback') {
    const f = o.fields || {};
    const docName = f.doctorId === 'any' ? L('anyDoctor') : (S.status.doctors.find((d) => d.id === Number(f.doctorId))?.name || '');
    return html`<div class="k-summary">
      <div><span>${L('lName')}</span><b>${f.name || ''}${f.age ? `, ${f.age}` : ''}</b></div>
      <div><span>${L('lProblem')}</span><b>${f.complaint_said || f.complaint || ''}</b></div>
      ${f.duration ? html`<div><span>${L('lSince')}</span><b>${f.duration_said || f.duration}</b></div>` : ''}
      ${!o.returning ? html`<div><span>${L('lMeds')}</span><b>${f.medicines?.length ? f.medicines.map((m) => m.name).join(', ') : L('none')}</b></div>
      <div><span>${L('lAllergy')}</span><b>${f.allergies_status === 'listed' ? f.allergies : L('none')}</b></div>` : ''}
      ${docName ? html`<div><span>${L('lDoctor')}</span><b>${docName}</b></div>` : ''}
      ${o.slot ? html`<div><span>${L('availableVisit')}</span><b>${o.slot.doctor} · ${o.slot.when}</b></div>` : ''}</div>
      <div class="k-row"><button class="k-btn yes" data-act="value" data-v="yes" ${o.slot ? '' : 'disabled'}>${ic('check')} ${L('correct')}</button><button class="k-btn no" data-act="value" data-v="no">${L('notCorrect')}</button></div>`;
  }
  return '';
}

function phonePad(confirming) {
  const d = S.phoneDraft || '';
  const shown = d.length > 4 ? '●'.repeat(d.length - 4) + ' ' + d.slice(-4) : '●'.repeat(d.length);
  return html`<div class="stack" style="align-items:center;gap:16px">
    <div class="k-phone" aria-live="polite" aria-label="${L('lPhone')}">${shown || html`<span class="faint">·····</span>`}</div>
    <div class="k-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<button data-act="digit" data-d="${n}">${n}</button>`)}<button class="fn" data-act="digitClear">${L('change')}</button><button data-act="digit" data-d="0">0</button><button class="fn" data-act="digitDel" aria-label="Delete">${ic('arrowL')}</button></div>
    <button class="k-btn yes" data-act="phoneOk" ${/^[6-9]\d{9}$/.test(d) ? '' : 'disabled'}>${ic('check')} ${confirming ? L('confirm') : L('send')}</button></div>`;
}

function booked() {
  const b = S.booking;
  const mins = Math.max(0, Math.ceil((b.expiresAt - Date.now()) / 60000));
  return html`<main class="k-main"><div class="k-booked">
    <section class="k-panel"><span class="badge green" style="font-size:15px;padding:4px 12px">${ic('check', 's')} ${L('done')}</span>
      <div class="k-token-label">${L('yourToken')}</div><div class="k-token">${b.token}</div>
      <div class="k-when">${b.doctor}</div><div class="k-when num" style="color:var(--ink-2)">${b.today ? '' : `${new Date(`${b.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · `}${b.label}</div></section>
    <section class="k-panel">${S.connected ? html`<div class="k-connected">${ic('checkCircle')} ${L('connected')}</div>`
      : b.expired ? html`<div class="k-banner warn">${ic('clock')} ${L('expired')}</div>` : html`
      <b style="font-size:22px">${L('scanTitle')}</b><div class="k-qr" role="img" aria-label="QR code">${raw(b.qr)}</div>
      <div class="k-howto">${[['camera', 's1', 'smartphone'], ['link', 's2', 'arrowR'], ['home', 's3', 'download']].map(([, k, i], n) => html`<div><span class="ill"><span class="n">${n + 1}</span>${ic(i)}</span>${L(k)}</div>`)}</div>
      <span class="k-expire">${L('expires', { m: mins })}</span>`}
      <p style="font-size:17px;color:var(--ink-2)">${L('noPhone', { t: b.token })}</p></section>
  </div></main><footer class="k-bottom"><button class="k-btn primary" data-act="reset">${ic('check')} ${L('done')}</button></footer>`;
}

function urgent() {
  return html`<main class="k-main"><div class="k-urgent" role="alert">${ic('alert')}<h1>${L('urgentTitle')}</h1>
    <p>${S.out?.reply?.text || ''}</p><div class="staff">${ic('bell', 'l')} ${L('staffAlerted')}</div>
    <button class="k-btn" data-act="reset" style="margin-top:18px">${L('startOver')}</button></div></main>`;
}

function declined() {
  return html`<main class="k-main"><div class="k-prompt">${S.out?.reply?.text || ''}</div><button class="k-btn primary" data-act="reset">${L('done')}</button></main>`;
}

function typedForm() {
  const docs = S.status.doctors;
  return html`<main class="k-main"><form class="k-form" data-onsubmit="submitForm" autocomplete="off">
    <div><label for="f-phone">${L('lPhone')}</label><input id="f-phone" inputmode="numeric" maxlength="10" required></div>
    <div class="two"><div><label for="f-name">${L('lName')}</label><input id="f-name" required></div><div><label for="f-age">${L('lAge')}</label><input id="f-age" inputmode="numeric" maxlength="3"></div></div>
    <div><label for="f-complaint">${L('lProblem')}</label><textarea id="f-complaint" rows="2" required></textarea></div>
    <div class="two"><div><label for="f-duration">${L('lSince')}</label><input id="f-duration"></div><div><label for="f-doc">${L('lDoctor')}</label><select id="f-doc"><option value="any">${L('anyDoctor')}</option>${docs.map((d) => html`<option value="${d.id}">${d.name}</option>`)}</select></div></div>
    <div><label for="f-meds">${L('lMeds')}</label><input id="f-meds"></div>
    <div><label for="f-allergies">${L('lAllergy')}</label><input id="f-allergies" placeholder="${L('none')}"></div>
    ${S.formErr ? html`<p class="k-error" role="alert">${S.formErr}</p>` : ''}
    <div class="k-row"><button type="button" class="k-btn quiet" data-act="reset">${L('startOver')}</button>${voiceOn() ? html`<button type="button" class="k-btn quiet" data-act="speakInstead">${ic('mic')} ${L('tap')}</button>` : ''}<button class="k-btn primary" type="submit">${ic('check')} ${L('submit')}</button></div>
  </form></main>`;
}

function idleBox() {
  return html`<div class="k-idle" role="alertdialog" aria-label="${L('stillThere')}"><div class="box"><b>${L('stillThere')}</b><div class="count" id="idle-count">${Math.ceil(WARN_MS / 1000)}</div>
    <button class="k-btn primary" data-act="stay">${L('continue')}</button></div></div>`;
}

// ---------- Conversation engine ----------
async function startSession() {
  S.screen = 'talk';
  S.heard = '';
  S.err = null;
  S.typeMode = !voiceOn();
  S.orb = 'thinking';
  render();
  try {
    S.out = await api('/api/intake', { method: 'POST', body: { lang: S.lang, voice: true } });
    S.session = S.out.id;
    await speak(S.out.reply);
    afterReply();
  } catch (err) { S.err = err.message; S.orb = 'idle'; render(); }
}

async function speak(reply) {
  if (!reply?.text) return;
  S.orb = 'speaking';
  render();
  const played = reply.audio && await playB64(reply.audio);
  if (!played && S.orb === 'speaking' && !S.muted && S.out?.reply === reply) await speakBrowser(reply.text, reply.lang);
  if (S.orb === 'speaking') S.orb = 'idle';
}

// After the assistant speaks: listen hands-free on voice steps; otherwise wait for a tap.
function afterReply() {
  const o = S.out;
  if (!o) return;
  if (o.done) return finish(o);
  S.orb = 'idle';
  if (o.typeMode) S.typeMode = true;
  if (o.step === 'phone_confirm') S.phoneDraft = o.fields?.phone || '';
  if (o.step === 'phone') S.phoneDraft = '';
  render();
  // Once the patient started a voice session, every question is answered by speaking:
  // yes/no, the number check, the doctor and the read-back. Touch controls stay on screen as an alternative.
  const handsFree = voiceOn() && !S.typeMode && !S.muted && !(o.step === 'phone' && S.padOpen);
  if (handsFree) setTimeout(() => { if (S.out === o && S.orb === 'idle' && !rec.active) listen(); }, 250); // let the speaker fall silent first (no self-echo)
}

async function listen() {
  if (rec.active) return;
  stopSpeaking();
  S.orb = 'listening';
  S.err = null;
  render();
  try {
    const r = await rec.listen({
      onLevel: (lv) => { const orb = $('.orb'); if (orb) orb.style.setProperty('--lv', `${Math.min(26, lv * 260)}px`); },
      onSpeech: () => bump(),
    });
    if (r.cancelled || S.screen !== 'talk') return;
    if (r.silent) await send({ silent: true });
    else await send(r.wav);
  } catch (err) {
    S.micBroken = true;
    S.typeMode = true;
    S.err = L('micDenied');
    S.orb = 'idle';
    render();
  }
}

async function send(body) {
  if (!S.session || S.orb === 'thinking') return;
  const session = S.session;
  const phoneStep = ['phone', 'phone_confirm'].includes(S.out?.step);
  bump();
  S.orb = 'thinking';
  render();
  try {
    S.seq = (S.seq || 0) + 1;
    const opts = body instanceof Blob ? { method: 'POST', raw: body, headers: { 'Content-Type': 'audio/wav' } } : { method: 'POST', body };
    const out = await api(`/api/intake/${session}/turn?seq=${S.seq}`, opts);
    if (S.session !== session || S.screen !== 'talk') return;
    S.out = out;
    S.heard = phoneStep ? '' : out.heard || (body instanceof Blob ? '' : body.text ?? '');
    S.err = out.error || null;
    if (out.lang && out.lang !== S.lang) S.lang = out.lang;
    if (out.helpRequested || out.helpSuggested) S.help = true;
    if (out.done) return finish(out);
    await speak(out.reply);
    afterReply();
  } catch (err) {
    S.orb = 'idle';
    if (err.code === 'key_not_set' || err.code === 'voice_credits_exhausted') { // speech service paused (e.g. credits used up): switch to typing, same session
      S.status.voice.stt = false; S.micBroken = true; S.typeMode = true; S.err = err.code === 'voice_credits_exhausted' ? L('voiceOff') : L('micDenied'); render(); return;
    }
    S.err = err.code === 'gone' ? null : err.message;
    if (err.code === 'gone') return resetAll();
    render();
  }
}

function finish(o) {
  stopSpeaking();
  rec.cancel();
  if (o.outcome === 'booked') {
    S.booking = o.booking;
    S.screen = 'booked';
    S.connected = false;
    render();
    speak(o.reply).then(() => { if (S.screen === 'booked') render(); });
    watchHandoff();
  } else if (o.outcome === 'urgent') {
    S.screen = 'urgent';
    render();
    speak(o.reply);
    clearTimeout(S.urgentTimer);
    S.urgentTimer = setTimeout(resetAll, 90000);
  } else {
    S.screen = 'declined';
    render();
    speak(o.reply);
    setTimeout(resetAll, 8000);
  }
}

let handoffTimer;
function watchHandoff() {
  clearInterval(handoffTimer);
  handoffTimer = setInterval(async () => {
    if (S.screen !== 'booked' || !S.booking) return clearInterval(handoffTimer);
    if (Date.now() > S.booking.expiresAt) { S.booking.expired = true; clearInterval(handoffTimer); render(); return; }
    try {
      const { status } = await api(`/api/handoff/${S.booking.handoff}/status`);
      if (status === 'used') {
        clearInterval(handoffTimer);
        S.connected = true;
        render();
        setTimeout(resetAll, 7000);
      }
    } catch { /* keep trying */ }
    if (S.screen === 'booked' && !S.connected) { const e = $('.k-expire'); if (e) e.textContent = L('expires', { m: Math.max(0, Math.ceil((S.booking.expiresAt - Date.now()) / 60000)) }); }
  }, 2000);
}

// ---------- Privacy: clear everything ----------
function resetAll() {
  rec.cancel();
  stopSpeaking();
  clearInterval(handoffTimer);
  clearTimeout(S.urgentTimer);
  clearTimeout(S.demoTimer);
  if (S.session) api(`/api/intake/${S.session}`, { method: 'DELETE' }).catch(() => {});
  Object.assign(S, { screen: 'welcome', session: null, out: null, heard: '', orb: 'idle', err: null, typeMode: false, help: false, phoneDraft: '', booking: null, connected: false, idleWarn: false, padOpen: false, demo: false, formErr: null, muted: false, seq: 0 });
  S.lang = S.status.clinic.defaultLang;
  render();
  api('/api/kiosk/status').then(status => {
    if (S.screen !== 'welcome') return;
    S.status = status; S.micBroken = false; render();
  }).catch(() => {});
}

// Idle: 60 s without a touch or speech (12 s warning) → reset. Not while showing an urgent screen.
let idleAt = Date.now();
const bump = () => { idleAt = Date.now(); if (S.idleWarn) { S.idleWarn = false; render(); } };
setInterval(() => {
  if (['welcome', 'locked', 'urgent'].includes(S.screen) || rec.active || S.orb === 'speaking' || S.orb === 'thinking') { idleAt = Math.max(idleAt, Date.now() - 1000); return; }
  const idle = Date.now() - idleAt;
  if (idle > IDLE_MS) return resetAll();
  if (idle > IDLE_MS - WARN_MS) {
    if (!S.idleWarn) { S.idleWarn = true; render(); }
    const c = $('#idle-count');
    if (c) c.textContent = Math.ceil((IDLE_MS - idle) / 1000);
  }
}, 500);
['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, bump, { capture: true }));

// ---------- Actions ----------
delegate(root, {
  start: () => startSession(),
  lang: (b) => { S.lang = b.dataset.l; render(); },
  typeForm: () => { S.screen = 'typed'; S.formErr = null; render(); $('#f-phone')?.focus(); },
  speakInstead: () => { S.screen = 'welcome'; S.formErr = null; startSession(); },
  noMobile: () => {
    rec.cancel(); stopSpeaking();
    S.muted = true; S.orb = 'idle';
    S.err = L('walkInNoMobile');
    render();
  },
  help: async () => { if (S.help) return; S.help = true; render(); api('/api/kiosk/help', { method: 'POST' }).catch(() => {}); },
  stay: () => bump(),
  reset: () => resetAll(),
  mic: () => { S.muted = false; if (rec.active) rec.stop(); else if (S.orb === 'idle') listen(); else if (S.orb === 'speaking') { stopSpeaking(); listen(); } },
  mute: () => { rec.cancel(); stopSpeaking(); S.muted = true; S.orb = 'idle'; render(); },
  hearAgain: () => speak(S.out?.reply).then(() => { if (S.orb === 'idle') render(); }),
  typeMode: () => { rec.cancel(); S.typeMode = true; S.orb = 'idle'; render(); },
  voiceMode: () => { S.typeMode = false; render(); listen(); },
  padOpen: () => { rec.cancel(); S.padOpen = true; S.orb = 'idle'; render(); },
  value: (b) => { rec.cancel(); stopSpeaking(); send({ value: b.dataset.v }); },
  digit: (b) => { rec.cancel(); if (S.orb === 'listening') S.orb = 'idle'; if ((S.phoneDraft || '').length < 10) { S.phoneDraft = (S.phoneDraft || '') + b.dataset.d; render(); } },
  digitDel: () => { S.phoneDraft = (S.phoneDraft || '').slice(0, -1); render(); },
  digitClear: () => { S.phoneDraft = ''; render(); },
  phoneOk: () => { rec.cancel(); stopSpeaking(); S.padOpen = false; send({ value: S.phoneDraft }); },
  demo: () => runDemo(),
  lock: async () => {
    const pin = prompt('Staff PIN to lock or leave Bharat Doctor');
    if (!pin) return;
    try { await api('/api/kiosk/lock', { method: 'POST', body: { pin } }); location.href = '/staff'; } catch (err) { alert(err.message); }
  },
  pin: (b) => { S.phoneDraft += b.dataset.d; S.err = null; if (S.phoneDraft.length === 4) unlock(); else render(); },
  pinDel: () => { S.phoneDraft = S.phoneDraft.slice(0, -1); render(); },
  pinClear: () => { S.phoneDraft = ''; render(); },
});
root.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = e.target.dataset.onsubmit;
  if (name === 'sendText') {
    const v = $('#k-text')?.value.trim();
    if (v) send({ text: v });
  }
  if (name === 'submitForm') {
    const val = (id) => $(`#${id}`)?.value.trim();
    const body = { phone: val('f-phone'), name: val('f-name'), age: val('f-age'), complaint: val('f-complaint'), duration: val('f-duration'), medicines: val('f-meds'), allergies: val('f-allergies'), doctorId: val('f-doc'), lang: S.lang };
    try {
      if (!S.session) { const o = await api('/api/intake', { method: 'POST', body: { lang: S.lang, voice: false } }); S.session = o.id; }
      const out = await api(`/api/intake/${S.session}/form`, { method: 'POST', body });
      S.out = out;
      finish(out);
    } catch (err) { S.formErr = err.message; render(); }
  }
});
document.addEventListener('keydown', (e) => {
  if (S.screen === 'locked' && /^\d$/.test(e.key)) { S.phoneDraft += e.key; if (S.phoneDraft.length === 4) unlock(); else render(); }
  if (S.screen === 'talk' && ['phone', 'phone_confirm'].includes(S.out?.step) && /^\d$/.test(e.key) && (S.phoneDraft || '').length < 10) { S.phoneDraft = (S.phoneDraft || '') + e.key; render(); }
});

async function unlock() {
  try {
    await api('/api/kiosk/unlock', { method: 'POST', body: { pin: S.phoneDraft } });
    S.phoneDraft = '';
    S.status = await api('/api/kiosk/status');
    S.screen = 'welcome';
    render();
  } catch (err) {
    S.phoneDraft = '';
    S.err = err.message;
    render();
    $('#dots')?.classList.add('shake');
  }
}

// ---------- Scripted demo (only when voice keys are missing): real engine, scripted typed answers ----------
async function runDemo() {
  S.demo = true;
  S.lang = 'te-IN';
  S.screen = 'talk';
  S.typeMode = true;
  render();
  const script = [{ value: 'yes' }, { value: '9848012345' }, { value: 'yes' }, { text: 'షుగర్ ఎక్కువగా ఉంది, ఒక వారం నుంచి నీరసంగా ఉంది' }, { value: '1' }, { value: 'yes' }];
  try {
    S.out = await api('/api/intake', { method: 'POST', body: { lang: 'te-IN', voice: true } });
    S.session = S.out.id;
    render();
    await speak(S.out.reply);
    for (const step of script) {
      if (!S.demo || S.screen !== 'talk') return;
      await new Promise((r) => { S.demoTimer = setTimeout(r, 1400); });
      if (step.text) { S.heard = step.text; render(); }
      await send(step);
    }
  } catch (err) { S.err = err.message; render(); }
}
