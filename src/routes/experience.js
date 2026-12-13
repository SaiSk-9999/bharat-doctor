import express from 'express';
import QRCode from 'qrcode';
import { assistantInput } from '../assistant.js';
import { config } from '../config.js';
import { textToSpeech } from '../sarvam.js';
import { clinicVoice } from '../voice-credits.js';
import * as E from '../experience.js';
import { voiceTextFor } from '../rx.js';
import { one,run } from '../db.js';
import { interpret,localize } from '../experience-language.js';
import { AppError } from '../schedule.js';
const r=express.Router();
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
// Only server-generated replies are synthesized, and only on explicit interaction.
async function replyAudio(e, reply, requested, lang='en-IN') {
  if (!requested || typeof reply !== 'string' || process.env.EXPERIENCE_LIVE_VOICE !== '1' || !clinicVoice(e.clinic_id).tts) return null;
  return textToSpeech(reply, lang);
}
const bookingPrompts={
  'te-IN': when => `డాక్టర్ మీరా. ${when}. ఈ సమయం బుక్ చేయాలా? అవును లేదా కాదు అని చెప్పండి.`,
  'hi-IN': when => `डॉक्टर मीरा। ${when}। क्या यह समय बुक करूँ? हाँ या नहीं कहिए।`,
  'kn-IN': when => `ಡಾಕ್ಟರ್ ಮೀರಾ. ${when}. ಈ ಸಮಯವನ್ನು ಕಾಯ್ದಿರಿಸಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.`,
};
function bookingReadback(slot, lang) {
  const phrase=bookingPrompts[lang];
  if(!phrase||!slot||!['booking','revisit'].includes(slot.kind))return null;
  const instant=new Date(slot.date+'T'+slot.time+':00+05:30');
  const when=new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(instant);
  return {reply:phrase(when),lang};
}
r.get('/experience/status',(req,res)=>res.json({enabled:config.demoMode,resumable:!!E.session(req)}));
r.post('/experience/start',wrap((req,res)=>res.json(E.begin(req,res))));
r.post('/experience/restart',wrap((req,res)=>res.json(E.restart(req,res))));
r.get('/experience',E.requireSession,wrap((req,res)=>res.json(E.state(req.experience))));
r.post('/experience/turn',E.requireSession,express.raw({type:'audio/*',limit:'2mb'}),wrap(async(req,res)=>{
  if(Buffer.isBuffer(req.body)&&process.env.EXPERIENCE_LIVE_VOICE!=='1')throw new AppError('voice_paused','Live provider voice is not enabled for this public demo. Use the typed or example-command fallback.',503);
  const input=await assistantInput(req.body,req.experience.clinic_id);
  if(input.providerDown||!input.text)throw new AppError('voice_unavailable','Speech was not captured. Try again or use the manual input.',400);
  const e=E.session(req);
  if(!e||e.stage!==req.experience.stage||e.pending!==req.experience.pending||e.turns!==req.experience.turns)throw new AppError('stale','The experience step changed. Please try again.',409);
  const previous=one('SELECT default_lang FROM clinic WHERE id=?',e.clinic_id)?.default_lang;
  const interpretStarted=performance.now();
  const interpreted=await interpret(input.text,{sttLang:input.sttLang||req.body?.language,previous,stage:e.stage,pending:e.pending,speech:Buffer.isBuffer(req.body)});
  const parseMs=Math.round(performance.now()-interpretStarted);
  const fresh=E.session(req);
  if(!fresh||fresh.stage!==e.stage||fresh.pending!==e.pending||fresh.turns!==e.turns)throw new AppError('stale','The experience changed. Please try again.',409);
  run('UPDATE clinic SET default_lang=? WHERE id=?',interpreted.lang,e.clinic_id);
  const executeStarted=performance.now();
  let original=E.turn(fresh,interpreted.english,{transcript:input.text});
  const executeMs=Math.round(performance.now()-executeStarted);
  const updated=E.state(e);
  if(e.stage==='owner'&&updated.stage==='owner'&&!updated.proposed)original+=' Ask another question, or say continue to return to Asha.';
  const localizationStarted=performance.now();
  const newPreview=updated.proposed&&JSON.stringify(updated.proposed)!==fresh.pending
    ? bookingReadback(updated.proposed,interpreted.lang) : null;
  const readApproved=e.stage==='aftercare'&&updated.rx?.status==='approved'&&/prescription|medicine|instructions|what did|follow.up|read/.test(interpreted.english.toLowerCase())&&!/book|appointment|next visit|available|revisit/.test(interpreted.english.toLowerCase());
  const prescriptionLang=['en-IN','te-IN','hi-IN','kn-IN'].includes(interpreted.lang)?interpreted.lang:'en-IN';
  const clinicalReply=readApproved?{reply:voiceTextFor(updated.rx,prescriptionLang),lang:prescriptionLang}:null;
  const {reply,lang}=clinicalReply||newPreview||await localize(original,interpreted.lang);
  const localizationMs=Math.round(performance.now()-localizationStarted);
  const ttsStarted=performance.now();
  const audio=await replyAudio(e,reply,Buffer.isBuffer(req.body)||req.body?.speak===true,lang);
  res.json({reply,audio,lang,timings:{sttMs:input.sttMs,parseMs,executeMs,localizationMs,ttsMs:Math.round(performance.now()-ttsStarted)},transcript:input.text,sttLang:input.sttLang,readApproved,mode:Buffer.isBuffer(req.body)?'speech':'text',state:E.state(e)});
}));
r.post('/experience/action',E.requireSession,wrap(async(req,res)=>{
  const reply=E.action(req.experience,req.body.kind,req.body);
  const localized=await localize(reply,E.state(req.experience).lang);
  const audio=await replyAudio(req.experience,localized.reply,req.body.speak===true && req.body.kind!=='next',localized.lang);
  res.json({...localized,audio,state:E.state(req.experience)});
}));
r.post('/experience/patient',E.requireSession,wrap((req,res)=>res.json(E.handoff(req.experience,req,res))));
r.post('/experience/qr',E.requireSession,wrap(async(req,res)=>{
  const h=E.handoff(req.experience,req,res,true);
  // Use the incoming site origin; QR only conveys a single-use patient activation, never evaluator access.
  const host=req.get('host');
  const url=(req.secure?'https:':'http:')+'//'+host+'/app#/h/'+h.token;
  res.json({url,qr:await QRCode.toDataURL(url,{width:240,margin:2}),expiresAt:h.expiresAt});
}));
export default r;
