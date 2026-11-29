import express from 'express';
import QRCode from 'qrcode';
import { assistantInput } from '../assistant.js';
import { config } from '../config.js';
import { textToSpeech } from '../sarvam.js';
import { clinicVoice } from '../voice-credits.js';
import * as E from '../experience.js';
import { AppError } from '../schedule.js';
const r=express.Router();
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
// Only server-generated replies are synthesized, and only on explicit interaction.
async function replyAudio(e, reply, requested) {
  if (!requested || typeof reply !== 'string' || process.env.EXPERIENCE_LIVE_VOICE !== '1' || !clinicVoice(e.clinic_id).tts) return null;
  return textToSpeech(reply, 'en-IN');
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
  if(!e||e.stage!==req.experience.stage)throw new AppError('stale','The experience step changed. Please try again.',409);
  const reply=E.turn(e,input.text);
  const audio=await replyAudio(e,reply,Buffer.isBuffer(req.body)||req.body?.speak===true);
  res.json({reply,audio,mode:Buffer.isBuffer(req.body)?'speech':'text',state:E.state(e)});
}));
r.post('/experience/action',E.requireSession,wrap(async(req,res)=>{
  const reply=E.action(req.experience,req.body.kind,req.body);
  const audio=await replyAudio(req.experience,reply,req.body.speak===true && req.body.kind!=='next');
  res.json({reply,audio,state:E.state(req.experience)});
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
