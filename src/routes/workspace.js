import express from 'express';
import QRCode from 'qrcode';
import { visitCodeFor } from '../visits.js';
import { one, json } from '../db.js';
import * as auth from '../auth.js';
import { assistantInput, issueSpeech, takeSpeech } from '../assistant.js';
import { speechLocale } from '../assistant-language.js';
import { clinicVoice } from '../voice-credits.js';
import { interpret, pendingDecision } from '../experience-language.js';
import { AppError } from '../schedule.js';
import { keys } from '../config.js';
import { founderKeyOk, listLeads } from '../leads.js';
import * as store from '../workspace-store.js';
import { understand, respond, option, perform, knowledge, publishKnowledge } from '../workspace-engine.js';
import { spokenAnswer } from '../workspace-language.js';
import { clearEvaluator, evaluatorHome, evaluatorScope, evaluatorTurn, performEvaluator, startEvaluator } from '../evaluator.js';

const root=express.Router();
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);

function scope(req,kind) {
  if (kind==='evaluator') return evaluatorScope(req,req.params.persona);
  if (kind==='founder') {
    const credential=req.get('x-founder-key');
    if (!founderKeyOk(credential)) return null;
    const fingerprint=store.digest(credential);
    return {role:'founder',clinicId:0,subject:0,actor:'founder:'+fingerprint,sessionToken:fingerprint,locale:'en-IN'};
  }
  if(kind==='staff') {
    const staff=auth.staffFromReq(req);
    if(!staff||staff.must_change_pin||!['desk','doctor','owner'].includes(staff.role)) return null;
    return {staff,role:staff.role,clinicId:staff.clinic_id, subject:0,actor:'staff:'+staff.id, sessionToken:auth.readCookie(req,'bd_staff'),locale:'en-IN'};
  }
  const session=auth.patientSession(req);
  if(!session||!session.patientIds.includes(session.patient_id)) return null;
  const p=one('SELECT lang FROM patients WHERE id=? AND clinic_id=?',session.patient_id,session.clinic_id);
  if(!p) return null;
  return {role:'patient',clinicId:session.clinic_id,subject:session.patient_id,actor:'patient:'+store.digest(session.phone),sessionToken:session.token,locale:p.lang};
}

function verified(req,kind) {
  const current=scope(req,kind);
  if(!current) throw new AppError('signin','Sign in and select your profile to open this workspace.',401);
  if(['patient','staff'].includes(kind) && auth.isExperienceClinic(current.clinicId)) throw new AppError('experience_only','Continue in the Guided Evaluator for this fictional workspace.',403);
  for(const key of ['actor','role','clinicId','subject','sessionToken']) {
    if(req.scope && req.scope[key]!==current[key]) throw new AppError('scope_changed','Your active profile changed. Reopen the workspace.',409);
  }
  return current;
}

const keyValid = value => typeof value==='string' && /^[a-z0-9-]{12,80}$/i.test(value);
const latestAnswer = result => [...result.messages].reverse().find(m=>m.speaker==='assistant')?.content;
const audioBody = express.raw({type:'audio/wav',limit:'4mb'});
const evaluatorOnly = new Set(['evaluatorArrival','evaluatorWalkIn','evaluatorSetup','evaluatorRxApproval']);
function execute(s,tool,args,fingerprint) {
  if (!evaluatorOnly.has(tool)) return perform(s,tool,args,fingerprint);
  if (!s.evaluator) throw new AppError('forbidden','This action is reserved for the fictional evaluator.',403);
  return performEvaluator(s,tool,args,fingerprint);
}
const localeHeader = req => ['en-IN','te-IN','hi-IN','kn-IN'].find(l=>l===req.get('X-Demo-Language'));

root.post('/evaluator/:persona/start',wrap((req,res)=>{
  startEvaluator(req,res,req.params.persona);
  res.json({ready:true});
}));
root.post('/evaluator/reset',wrap((req,res)=>{
  clearEvaluator(res);
  res.redirect(303,'/try');
}));

function founderReply(text,context) {
  const ref=/\bBD\s*(?:[-–—]|dash)?\s*([A-Z0-9]{6})\b/i.exec(text)?.[1]?.toUpperCase() ||
    (/\b(?:that clinic|this registration|same lead|provision|activate)\b/i.test(text)?context.leadRef:null);
  if (ref) {
    const lead=one('SELECT id,ref,clinic_name,stage FROM leads WHERE ref=?','BD-'+ref);
    if (!lead) return {text:'No registration matches that reference. Check the letters and digits and try again.',context};
    const clinic=one('SELECT id FROM clinic WHERE lead_ref=?',lead.ref);
    const next=clinic?'Use the clinic’s staff sign-in link to guide the verified owner through activation.':
      lead.stage==='agreed'?'Open this lead to provision the verified owner using the secure form.':
      'Review the lead and set it to Agreed before opening the secure provisioning form.';
    return {heading:'Registration review',text:next,context:{...context,leadRef:ref},link:'/founder#lead-'+lead.id,
      rows:[{label:'Reference',value:lead.ref},{label:'Clinic',value:lead.clinic_name},{label:'Stage',value:lead.stage}]};
  }
  if (/\b(?:counts?|summary|how many|new leads?)\b/i.test(text)) {
    const {counts}=listLeads({});
    return {heading:'Clinic registrations',text:'These are the registration counts by stage.',context,
      rows:Object.entries(counts).filter(([,n])=>n>0).map(([label,value])=>({label,value}))};
  }
  return {text:'Say or type a registration reference from the lead list. I can review its stage and show the next provisioning step.',context};
}

for(const kind of ['staff','patient','evaluator','founder']) {
  const r=express.Router({mergeParams:true});
  r.use((req,res,next)=>{
    try { req.scope=verified(req,kind); next(); } catch(error) { next(error); }
  });
  r.get('/',wrap((req,res)=>{
    const s=req.scope;
    const voice=kind==='founder'?{stt:keys.sarvam,tts:keys.sarvam,llm:false,status:keys.sarvam?'ready':'not_configured'}:s.evaluator&&!s.live?{stt:false,tts:false,llm:false,status:'not_configured'}:clinicVoice(s.clinicId);
    res.json({role:s.role,locale:s.locale,voice,threads:store.list(s)});
  }));
  r.post('/threads',wrap((req,res)=>res.status(201).json(store.create(req.scope))));
  r.get('/threads/:id',wrap((req,res)=>res.json(store.read(req.scope,req.params.id))));
  r.patch('/threads/:id',wrap((req,res)=>res.json(store.update(req.scope,req.params.id,req.body||{}))));
  r.delete('/threads/:id',wrap((req,res)=>{store.remove(req.scope,req.params.id);res.json({ok:true});}));
  if (['staff','patient'].includes(kind)) {
    r.get('/knowledge',wrap((req,res)=>res.json({entries:knowledge(req.scope)})));
    r.put('/knowledge',wrap((req,res)=>res.json({entries:publishKnowledge(req.scope,req.body)})));
  } else if (kind==='evaluator') {
    r.get('/home',wrap((req,res)=>res.json(evaluatorHome(req.scope))));
    r.get('/visits/:id/qr',wrap(async (req,res)=>{
      const actor=req.scope;
      if (actor.role!=='patient') throw new AppError('forbidden','Open the patient role to see this arrival code.',403);
      const id=Number(req.params.id);
      if (!one('SELECT 1 FROM appointments WHERE id=? AND clinic_id=? AND patient_id=?',id,actor.clinicId,actor.subject)) {
        throw new AppError('not_found','Visit not found.',404);
      }
      const {payload,expiresAt}=visitCodeFor(id,actor.subject);
      res.json({expiresAt,image:await QRCode.toDataURL(payload,{margin:1,errorCorrectionLevel:'M'})});
    }));
    r.post('/practice',audioBody,wrap(async(req,res)=>{
      const s=req.scope;
      if (!s.live || !Buffer.isBuffer(req.body)) throw new AppError('voice_unavailable','Use the text option when microphone practice is unavailable.',400);
      const input=await assistantInput(req.body,s.clinicId);
      if (!input.text || input.providerDown) throw new AppError('voice_unavailable','No speech was recognized. Try again or continue by typing.',400);
      res.json({heard:input.text.slice(0,300),...issueSpeech('Your microphone is working. You can try a fictional clinic task now.','en-IN',verified(req,kind))});
    }));
  }
  r.post('/threads/:id/turns',audioBody,wrap(async(req,res)=>{
    const s=req.scope, id=req.params.id;
    const raw=Buffer.isBuffer(req.body);
    if (s.evaluator && raw && !s.live) throw new AppError('voice_unavailable','Voice is unavailable in this demo. Type your request instead.',503);
    const requestId=raw?req.get('x-turn-id'):req.body?.requestId;
    const revision=raw?Number(req.get('x-thread-revision')):req.body?.revision;
    if(!keyValid(requestId)) throw new AppError('bad_request','The turn needs a valid request ID.',400);
    const thread=store.owned(s,id);
    if(one('SELECT 1 FROM ai_messages WHERE thread_id=? AND request_id=?',id,requestId)) return res.json(store.read(s,id));
    if(thread.archived || thread.revision!==revision) throw new AppError('stale','Refresh the conversation and review its latest state.',409);
    const context=store.contextOf(id);
    const currentProposal=store.pending(id);
    const input=await assistantInput(req.body,kind==='founder'?null:s.clinicId);
    if(input.providerDown) throw new AppError('voice_unavailable','Speech transcription failed. Try again or type your message.',503);
    const text=typeof input.text==='string'?input.text.trim():'';
    if(!text || text.length>2000) throw new AppError('bad_input','Enter a message of 1 to 2,000 characters, or record again.',400);
    const locale=speechLocale(text,input.sttLang,context.locale || (s.evaluator?localeHeader(req):null) || s.locale);
    const proposalId=raw?req.get('x-proposal-id'):req.body?.proposalId;
    const decision=currentProposal && currentProposal.id===proposalId &&
      (/^(?:actually[,]?\s+)?(?:please\s+)?cancel that[.!]*$/i.test(text) ? 'no' :
        pendingDecision(text,{kind:currentProposal.tool},{speech:raw}));
    if(decision) {
      if (decision==='yes' && ['evaluatorRxApproval','payment'].includes(currentProposal.tool)) {
        throw new AppError('review_required','Review the exact fields and confirm on screen.',422);
      }
      const result=store.decide(verified(req,kind),id,proposalId,revision,decision==='yes'?'confirm':'cancel',
        (tool,args,fingerprint)=>execute(s,tool,args,fingerprint), { requestId,text,locale });
      return res.json(result);
    }
    if (kind==='founder') {
      return res.json(store.finishTurn(verified(req,kind),id,{requestId,text,locale,revision},
        ()=>founderReply(text,context)));
    }
    const previous=currentProposal && {tool:currentProposal.tool,args:json(currentProposal.args,{})};
    const special=s.evaluator&&['kiosk','onboarding'].includes(s.role);
    const normalized=s.evaluator && s.live && locale!=='en-IN' && s.role!=='doctor'
      ? (await interpret(text,{sttLang:locale,previous:context.locale,stage:s.role})).english : text;
    const understood={text:normalized,originalText:text,locale};
    const plan=special?null:await understand(s,understood,context,previous);
    const result=store.finishTurn(verified(req,kind),id,{requestId,text,locale,revision},()=>{
      const guide=s.evaluator && evaluatorTurn(s,{locale,preferred:localeHeader(req)},context,normalized);
      return guide || respond(s,understood,context,plan,previous);
    });
    res.json({...result,timings:{sttMs:input.sttMs}});
  }));
  r.post('/threads/:id/options',wrap((req,res)=>{
    const { id } = req.params, { index,revision,requestId } = req.body || {};
    const thread=store.owned(req.scope,id);
    const c=store.contextOf(thread.id);
    if(!keyValid(requestId)) throw new AppError('bad_request','The selection needs a valid request ID.',400);
    res.json(store.finishTurn(req.scope,id,{revision,requestId,text:'Selected option '+(Number(index)+1),locale:c.locale||req.scope.locale},()=>option(req.scope,c,index)));
  }));
  r.post('/threads/:id/proposals/:proposal/decision',wrap((req,res)=>{
    const { decision,revision,reviewed }=req.body||{};
    if(!['confirm','cancel'].includes(decision)) throw new AppError('bad_request','Choose confirm or cancel.',400);
    const s=req.scope;
    res.json(store.decide(s,req.params.id,req.params.proposal,revision,decision,(tool,args,fingerprint)=>{
      if (tool==='evaluatorRxApproval' && reviewed!==true) throw new AppError('review_required','Review the draft before approving.',422);
      return execute(s,tool,args,fingerprint);
    }));
  }));
  r.post('/threads/:id/speech',wrap(async(req,res)=>{
    const id=req.params.id, result=store.read(req.scope,id);
    if (req.scope.evaluator&&!req.scope.live) return res.json({});
    const m=req.body?.messageId==null ? latestAnswer(result) : result.messages.find(x=>x.speaker==='assistant' && x.id===req.body.messageId)?.content;
    if(!m) return res.json({});
    const language=m.locale||req.scope.locale;
    const text=await spokenAnswer(m,language,req.body?.messageId==null?result.proposal:null);
    res.json(issueSpeech(text,language,verified(req,kind)));
  }));
  r.post('/speech/:ticket',wrap(async(req,res)=>res.json(await takeSpeech(req.params.ticket,req.scope))));
  root.use(kind==='evaluator'?'/evaluator/:persona':'/'+kind,r);
}

export default root;
