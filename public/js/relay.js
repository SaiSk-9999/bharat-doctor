import {createSpeechPlayer} from './experience-speech.js';
import {chapters,phaseAt,clamp,achieved,canAdvance} from './relay-model.js';
import {createRecorder} from './voice.js';
import {icon} from './icons.js';

const $=id=>document.getElementById(id);
const root=$('relay-story'), finale=$('story-complete'), toggle=$('relay-live');
const scope='/api/experience';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=v=>v?new Date(v+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',weekday:'short',timeZone:'UTC'}):'';
const time=v=>v?new Date('2000-01-01T'+v+':00Z').toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'UTC'}):'—';
const money=v=>v==null?'—':'₹'+(v/100).toLocaleString('en-IN',{maximumFractionDigits:2});
const wave='<div class="relay-wave" aria-hidden="true">'+ '<i></i>'.repeat(11)+'</div>';
const mic=icon('mic');
const button=(action,label,primary=false)=>'<button type="button" class="relay-phone-btn '+(primary?'primary':'')+'" data-relay-action="'+esc(action)+'">'+esc(label)+'</button>';
const result=(title,body,detail='')=>'<div class="relay-result"><small>'+esc(title)+'</small><b>'+esc(body)+'</b>'+(detail?'<p>'+esc(detail)+'</p>':'')+'</div>';
const bubble=(who,txt)=>'<div class="relay-bubble '+who+'"><small>'+ (who==='user'?'You':'Bharat Doctor')+'</small>'+esc(txt)+'</div>';
const rows=items=>'<div class="relay-rows">'+items.map(([a,b])=>'<div><span>'+esc(a)+'</span><b>'+esc(b)+'</b></div>').join('')+'</div>';
const indexOf=stage=>stage==='complete'?chapters.length:chapters.findIndex(c=>c.id===stage);

let mode='watch', state=null, index=0, visibleMax=0, enabled=false, resumable=false;
let busy=false, listening=false, ownerViewed=false, readViewed=false, reply='', lastCommand='', error='', qr=null;
let recorder=null, recognition=null, pendingFrame=false, advanceTimer=null, allowAutoAdvance=true;
const player=createSpeechPlayer();let replyAudio=null, replyLang='en-IN', handsFree=false;
let phase=chapters.map(()=>-1), shownAt=chapters.map(()=>null);
let screenHTML=chapters.map(()=>null);
const handsetHardware=$('bd-handset-hardware').innerHTML, handsetStatus=$('bd-handset-status').innerHTML;
const sections=chapters.map((c,i)=>{
  const s=document.createElement('section');
  s.className='relay-chapter';s.id='story-'+c.id;s.hidden=i!==0;s.dataset.relayIndex=i;
  s.setAttribute('aria-labelledby','relay-title-'+c.id);
  s.innerHTML='<div class="relay-sticky"><div class="relay-person"><div class="relay-portrait-frame"><img class="relay-portrait before" src="/story/'+c.id+'-before.webp" alt="Illustrative '+esc(c.name)+' before receiving help" loading="lazy" decoding="async"><img class="relay-portrait after" src="/story/'+c.id+'-after.webp" alt="" aria-hidden="true" loading="lazy" decoding="async"></div><div class="relay-photo-top"><span class="relay-character">'+esc(c.name===c.role?c.role:c.name+' · '+c.role)+'</span><span class="relay-state">BEFORE · EVERYDAY REALITY</span></div><div class="relay-person-copy"><div class="relay-eyebrow">'+esc(c.moment)+'</div><h2 id="relay-title-'+c.id+'">'+esc(c.problem)+'</h2><p class="relay-pain">'+esc(c.pain)+'</p><p class="relay-benefit" hidden>'+esc(c.benefit)+'</p></div></div><div class="relay-device"><div class="relay-help">'+esc(c.help)+'</div><div class="relay-phone bd-handset">'+handsetHardware+'<div class="bd-display">'+handsetStatus+'<div class="relay-phone-head"><img src="/icons/bharat-doctor-symbol.png" alt=""> Bharat Doctor <small data-phone-mode>ILLUSTRATIVE</small></div><div class="relay-screen" aria-label="'+esc(c.role)+' phone experience"></div><div class="relay-phone-footer" aria-hidden="true"></div></div></div><div class="relay-device-note"></div></div><div class="relay-bottom"><span class="relay-step-count">'+c.number+' / 05</span><div class="relay-progress" role="progressbar" aria-label="Chapter progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div><span class="relay-handoff">Scroll to see the conversation unfold ↓</span><button type="button" class="relay-continue" data-relay-action="continue" hidden>Continue ↓</button></div></div>';
  root.append(s);return s;
});
const screen=i=>sections[i].querySelector('.relay-screen');
function setScreen(i,html){
  if(screenHTML[i]===html)return;
  screenHTML[i]=html;const el=screen(i);el.innerHTML=html;el.scrollTop=0;
}
function showOutcome(i,done){
  const el=sections[i],c=chapters[i];
  if(done&&!el.classList.contains('is-achieved')){
    el.classList.add('is-achieved');shownAt[i]=performance.now();
    el.querySelector('.relay-state').textContent='AFTER · VALUE ACHIEVED';
    el.querySelector('h2').textContent=c.value;
    el.querySelector('.relay-help').textContent=c.result;
    el.querySelector('.relay-benefit').hidden=false;
    const after=el.querySelector('.relay-portrait.after');after.alt='Illustrative '+c.name+' after the workflow succeeds';after.removeAttribute('aria-hidden');
    el.querySelector('.relay-portrait.before').setAttribute('aria-hidden','true');
    el.querySelector('.relay-handoff').textContent=c.handoff+' ↓';
    el.querySelector('.relay-continue').hidden=false;
    el.querySelector('.relay-continue').disabled=true;
  } else if(!done&&el.classList.contains('is-achieved')){
    el.classList.remove('is-achieved');shownAt[i]=null;
    el.querySelector('.relay-state').textContent='BEFORE · EVERYDAY REALITY';
    el.querySelector('h2').textContent=c.problem;
    el.querySelector('.relay-help').textContent=c.help;
    el.querySelector('.relay-benefit').hidden=true;
    el.querySelector('.relay-portrait.after').setAttribute('aria-hidden','true');
    el.querySelector('.relay-portrait.after').alt='';
    el.querySelector('.relay-portrait.before').removeAttribute('aria-hidden');
    el.querySelector('.relay-continue').hidden=true;
  }
}
const illustrativeDetail=(i)=>{
  const c=chapters[i];
  if(c.id==='patient')return '<div class="relay-result"><small>Illustrative · confirmed</small><div class="relay-token">Token 01</div><b>Dr. Meera</b><p>9:00 AM · Fictional appointment</p>'+rows([['Next','Open patient app'],['Access','QR / browser']])+'</div>';
  if(c.id==='desk')return result('Illustrative · approved','3 appointments moved','Same patient, revised calendar.')+rows([['Asha','9:00 → 9:30'],['Ravi','9:10 → 9:40'],['Leela','9:20 → 9:50']]);
  if(c.id==='doctor')return result('Illustrative · clinician reviewed','Prescription approved','Digital instructions shared with Asha. No actual treatment advice.');
  if(c.id==='owner')return result('Illustrative · fictional day','Clinic report ready')+rows([['Consultations completed','1'],['Booked visits','3'],['Checked-in waiting','0'],['Verified collections','₹0']]);
  return result('Illustrative · confirmed','Review visit booked','In 7 days · Same fictional patient record.');
};
function watchScreen(i){
  const c=chapters[i],step=phase[i];
  let html='';
  if(step<=0) html='<div class="bd-assistant-emblem" aria-hidden="true"><img src="/icons/bharat-doctor-symbol.png" alt=""></div><div class="relay-phone-title">How can I help?</div><p class="relay-phone-sub">'+esc(c.help)+'</p>'+wave+'<div class="relay-whisper">Keep scrolling to see a conversation.</div>';
  else if(step===1) html='<div class="relay-phone-title">One conversation.</div>'+bubble('user',c.prompt)+wave+'<p class="relay-whisper">Illustrative voice interaction</p>';
  else if(step===2) html='<div class="relay-phone-title">Understanding the request.</div>'+bubble('user',c.prompt)+bubble('agent',c.ask)+'<p class="relay-whisper">'+(c.id==='doctor'?'Clinician reviews the fictional draft':c.id==='owner'?'Read-only report':'Illustrative confirmation')+'</p>';
  else html=illustrativeDetail(i)+'<p class="relay-whisper">Illustrative outcome · not a live record</p>';
  screen(i).dataset.watchPhase=String(step);
  setScreen(i,html);
  showOutcome(i,step>=3);
}
function getProgress(el){
  const box=el.getBoundingClientRect(),sticky=el.querySelector('.relay-sticky'),top=parseFloat(getComputedStyle(sticky).top)||0;
  return {p:clamp((top-box.top)/Math.max(1,el.offsetHeight-sticky.offsetHeight)),visible:box.bottom>top+70&&box.top<innerHeight-30,box,top};
}
function updateProgress(i,p){
  const bar=sections[i].querySelector('.relay-progress');
  bar.querySelector('span').style.width=Math.round(p*100)+'%';
  bar.setAttribute('aria-valuenow',Math.round(p*100));
}
function markReceipt(){
  finale.hidden=false;
  $('relay-finale-summary').textContent=mode==='live'?'You completed the fictional clinic workflow. Each displayed achievement came from your isolated demo records.':'You have seen a fictional example of how one visit connects the entire clinic. No records were created by scrolling.';
  $('relay-receipt').innerHTML='<div class="relay-receipt">'+chapters.map(c=>'<span>✓ '+esc(c.result)+'</span>').join('')+'</div>';
  $('relay-replay').textContent=mode==='live'?'Watch the story again':'Watch again';
}
function setModeUI(){
  $('relay-mode-label').textContent=mode==='live'?'Live fictional session':'Scroll to watch';
  toggle.hidden=!enabled;
  toggle.textContent=mode==='live'?'Return to watch mode':resumable?'Resume live fictional demo':'Try it live with your voice';
  toggle.disabled=busy;
  $('relay-mode-note').textContent=mode==='live'?'Private fictional clinic · never enter real medical information · microphone only on request':'Illustrative journey · fictional people and records · AI-generated scenes';
  sections.forEach((s,i)=>{
    s.classList.toggle('is-live',mode==='live');
    s.querySelector('[data-phone-mode]').textContent=mode==='live'?'LIVE DEMO':'ILLUSTRATIVE';
    s.querySelector('.relay-device-note').innerHTML=mode==='watch'&&enabled?'<button data-relay-action="start-live">'+(i===0?(resumable?'Resume live demo':'Try it live with your voice'):'Start live from Asha')+'</button>':mode==='live'?'Speak or use example commands · fictional data only':'Scroll to experience the story';
  });
}
function resetWatch(scroll=false){
  stopVoice();mode='watch';state=null;index=0;visibleMax=0;reply='';lastCommand='';error='';qr=null;
  shownAt.fill(null);phase.fill(-1);screenHTML.fill(null);allowAutoAdvance=true;
  sections.forEach((s,i)=>{s.hidden=i!==0;showOutcome(i,false);updateProgress(i,0);phase[i]=0;watchScreen(i);});
  finale.hidden=true;setModeUI();
  if(scroll)$('story').scrollIntoView({behavior:'auto'});
  requestTick();
}
async function api(path,body,raw=false){
  const r=await fetch(scope+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'content-type':raw?'audio/wav':'application/json'},body:raw?body:JSON.stringify(body)});
  const out=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(out.error||'The fictional demo could not connect. Try again.'),{code:out.code});
  return out;
}
function syncLive(){
  if(mode!=='live'||!state)return;
  index=indexOf(state?.stage);
  if(index<0)throw Error('Unknown fictional role');
  visibleMax=Math.min(index,chapters.length-1);
  sections.forEach((s,i)=>{
    s.hidden=i>visibleMax;
    if(i<index){showOutcome(i,true);setScreen(i,actualOutcome(i));updateProgress(i,1);}
    else if(i===index){showOutcome(i,achieved(chapters[i].id,state,ownerViewed,readViewed));liveScreen();}
    else {showOutcome(i,false);updateProgress(i,0);screenHTML[i]=null;}
  });
  if(index===chapters.length)markReceipt();else finale.hidden=true;
}
async function startLive(autoMic=false){
  if(busy||!enabled||mode==='live')return;
  busy=true;setModeUI();error='';
  try{
    state=await api('/start',{});resumable=true;mode='live';ownerViewed=false;readViewed=false;
    phase.fill(-1);shownAt.fill(null);screenHTML.fill(null);allowAutoAdvance=true;
    sections.forEach((s,i)=>{showOutcome(i,false);updateProgress(i,0);});
    setModeUI();syncLive();
    sections[index]?.scrollIntoView({behavior:'auto',block:'start'});
    if(index===chapters.length)finale.scrollIntoView({behavior:'auto'});
  }catch(e){
    $('relay-mode-note').textContent=e.message+' Watch mode is still available.';
  }finally{busy=false;setModeUI();if(mode==='live'){syncLive();if(autoMic&&state.voice?.stt&&index<chapters.length)startMic();}requestTick();}
}
function appointmentCard(a){
  if(!a)return '';
  return '<div class="relay-result"><small>Confirmed · fictional record</small><div class="relay-token">Token '+esc(a.token)+'</div><b>'+esc(a.doctor)+'</b><p>'+esc(date(a.date))+' · '+esc(time(a.time))+' IST</p><p>'+ (a.wait?.wait_min!=null?'Estimated wait: '+esc(a.wait.wait_min)+' min · not guaranteed':'Queue estimate available on clinic day.')+'</p></div>';
}
function actualOutcome(i){
  if(!state)return '';
  const c=chapters[i];
  if(c.id==='patient')return appointmentCard(state.appointment);
  if(c.id==='desk')return result('Confirmed · fictional calendar',String(state.delay?.moved?.length||0)+' visits moved')+rows((state.delay?.moved||[]).map(m=>[m.patient,time(m.from.time)+' → '+time(m.to.time)]));
  if(c.id==='doctor')return result('Clinician reviewed','Prescription approved','The assigned clinician explicitly reviewed and shared the fictional prescription.');
  if(c.id==='owner'){const m=state.metrics;return result('Actual fictional records','Clinic report')+rows([['Completed',m.completed],['Booked',m.booked],['Waiting',m.waiting],['Verified collections',money(m.collectedPaise)],['Unpaid bills',m.unpaid?.count]]);}
  return appointmentCard(state.revisit)+result('Continuity of care','Same patient record','Approved instructions and a confirmed return visit.');
}
function sampleCommand(){
  switch(state.stage){
    case 'desk':return state.appointment?.checkedIn?chapters[1].prompt:'Token has arrived. Save the demo vitals.';
    case 'aftercare':return !readViewed?'Read my doctor-approved prescription.':'Book my next appointment.';
    default:return chapters[index]?.prompt||'';
  }
}
function proposalUI(){
  const p=state.proposed;if(!p)return '';
  const controls=handsFree?'<p class="relay-whisper" role="status">Say yes to confirm or no to cancel. No tap needed.</p>':button('confirm','Confirm',true)+button('cancel','Cancel');
  let detail='';
  if(p.kind==='rx-review')return result('Spoken review','Review the exact prescription','Say yes only after checking every field, or no to correct.');
  if(['issue','record-payment','verify-payment'].includes(p.kind))return result('Fictional payment preview','Confirm this change?')+controls;
  if(p.kind==='delay'||p.kind==='doctor-block')detail=rows((p.plan?.moves||[]).map(m=>[m.patient,time(m.from.time)+' → '+time(m.to.time)]));
  else if(p.kind==='arrival')detail='<p class="relay-phone-sub">Confirm fictional arrival and vitals.</p>';
  else detail='<p class="relay-phone-sub">'+esc(date(p.date))+' · '+esc(time(p.time))+' IST</p>';
  return '<div class="relay-result"><small>Preview · nothing saved yet</small><b>Confirm this change?</b>'+detail+'</div>'+controls;
}
function rxUI(){
  const r=state.rx;
  if(!r||r.status==='approved')return '';
  if(handsFree)return result('Fictional draft · clinician review','Review every field')+rows(r.items.map(it=>[it.drug+' '+it.strength,it.dose_pattern+' · '+it.days+' days · '+it.food]))+rows([['Advice',r.advice||'—'],['Tests',r.tests||'—'],['Follow-up',r.follow_up_date||'—']])+ '<p class="relay-whisper">Review the readback. Say yes to approve or no to correct.</p>';
  return '<form data-relay-form="rx"><div class="relay-result"><small>Fictional draft · clinician review</small><b>Review before sharing</b><p>Do not use these example instructions for actual care.</p></div>'+r.items.map((it,i)=>'<label>Medicine<input name="drug-'+i+'" value="'+esc(it.drug)+'" required></label><label>Strength<input name="strength-'+i+'" value="'+esc(it.strength)+'" required></label><label>Schedule<input name="dose-'+i+'" value="'+esc(it.dose_pattern)+'" required></label><label>Days<input type="number" min="1" max="365" name="days-'+i+'" value="'+esc(it.days)+'" required></label><label>Food timing<select name="food-'+i+'"><option value="any" '+(it.food==='any'?'selected':'')+'>Any</option><option value="after" '+(it.food==='after'?'selected':'')+'>After food</option><option value="before" '+(it.food==='before'?'selected':'')+'>Before food</option></select></label>').join('')+'<label>Doctor’s advice<textarea name="advice">'+esc(r.advice||'')+'</textarea></label><label>Follow-up (optional)<input type="date" name="followUp" value="'+esc(r.follow_up_date||'')+'"></label><label>Review consultation note<textarea required name="note">Fictional check-up. '+esc(state.intake?.complaint||'')+'; '+(state.vitals?'recorded BP '+esc(state.vitals.bp_sys)+'/'+esc(state.vitals.bp_dia)+'.':'Vitals not recorded.')+' '+esc(r.dictation||'Manual review.')+'</textarea></label><label class="relay-check"><input type="checkbox" name="reviewed" required> I reviewed every field and am acting as the assigned demo clinician.</label><button class="relay-phone-btn primary" type="submit">Approve &amp; share fictional prescription</button></form>';
}
function accessUI(){
  if(qr)return '<div class="relay-result relay-qr-card"><img src="'+esc(qr.qr)+'" alt="Single-use activation QR for this fictional visit" width="124" height="124"><div><small>Patient app</small><b>Scan to open</b><p>One-time access · 10 min</p><a class="relay-phone-link" href="'+esc(qr.url)+'">Open app</a></div></div>';
  return handsFree?'':'<div class="relay-access-actions">'+button('patient-app','Open patient app')+button('qr','Show QR')+'</div>';
}
function liveScreen(){
  if(mode!=='live'||index>=chapters.length)return;
  const c=chapters[index],done=achieved(c.id,state,ownerViewed,readViewed)&&!state.proposed;
  sections[index].querySelector('.relay-continue').hidden=!done||handsFree;
  const sample=sampleCommand();
  const status=busy?'Working…':listening?'Listening…':handsFree?'Conversation active':state.voice?.stt?'Voice ready':'Manual commands';
  const micButton=(state.voice?.stt||handsFree)?'<button type="button" class="relay-micro" data-relay-action="mic" aria-label="'+(listening?'Stop listening':'Start speaking')+'">'+mic+'</button>':'';
  const switchButton=handsFree?button('stop-conversation','Switch to manual commands'):'';
  let html='';
  if(done){
    // Keep the outcome above the fold, rather than stacking the conversation,
    // repeated actions, and a full-sized microphone ahead of the result.
    html+='<div class="relay-completed" aria-label="Value achieved">'+actualOutcome(index);
    if(c.id==='patient'||c.id==='aftercare')html+=accessUI();
    html+='<div class="relay-compact-voice">'+micButton+'<div><b>'+esc(status)+'</b><p>'+esc(handsFree?'Say “continue” to move on.':state.voice?.stt?'Tap to speak, or scroll to continue.':'Use commands or scroll to continue.')+'</p></div></div>';
    if(reply&&c.id!=='patient')html+=bubble('agent',reply);
    if(switchButton)html+=switchButton;
    html+='</div>';
  }else{
    html+='<div class="relay-live-pill">'+esc(status)+'</div>'+micButton;
    if(state.voice?.stt||handsFree)html+='<p class="relay-whisper">'+(listening?'Speak naturally, then pause.':handsFree?'Ready after the reply':'Tap once, then speak naturally in your language')+'</p>';
    if(switchButton)html+=switchButton;
    if(!state.voice?.stt&&!handsFree)html+='<p class="relay-whisper">Voice unavailable. Type or use an example command to continue.</p>';
    html+='<div class="relay-phone-title">'+esc(c.help)+'</div>';
    if(c.id==='desk')html+=result('Same encounter',state.appointment?.patient||'Asha Demo',state.appointment?.checkedIn?'Arrival and vitals recorded':'Token '+state.appointment?.token+' · '+time(state.appointment?.time));
    if(c.id==='doctor'&&!state.rx)html+=result('Patient glance',state.appointment?.patient||'Asha Demo',state.vitals?'Recorded BP '+state.vitals.bp_sys+'/'+state.vitals.bp_dia:'Fictional intake available');
    if(c.id==='aftercare'&&state.rx)html+=result('Doctor-approved record','Prescription available',readViewed?'Approved instructions retrieved. Now book the next visit.':'Listen to your clinician’s instructions first.');
    if(lastCommand)html+=bubble('user',lastCommand);
    if(reply)html+=bubble('agent',reply);
    if(error)html+='<p class="relay-err" role="alert">'+esc(error)+'</p>';
    if(state.proposed)html+=proposalUI();
    if(c.id==='doctor'&&state.rx?.status==='draft')html+=rxUI();

    if(!listening&&!handsFree)html+='<div class="relay-bubble user"><small>Example only · use your own words</small>'+esc(state.proposed?'Yes, confirm.':sample)+'</div>'+button('example',state.proposed?'Use example confirmation':'Use example command',true)+'<details><summary>Type instead</summary><form data-relay-form="command"><label><textarea maxlength="1000" required name="text" placeholder="Fictional command only"></textarea></label><button type="submit" class="relay-phone-btn">Send</button></form></details>';
    if(!handsFree&&c.id==='doctor'&&!state.rx&&!state.proposed)html+=button('schedule','Show my schedule')+button('doctor-block','Block tomorrow 2–3 PM');
    if(!handsFree&&c.id==='aftercare'&&!readViewed)html+=button('read-approved','Read approved instructions');
  }
  if(done&&!handsFree)html+='<details><summary>Ask another question / type a command</summary><form data-relay-form="command"><label><textarea maxlength="1000" required name="text" placeholder="Fictional command only"></textarea></label><button type="submit" class="relay-phone-btn">Send</button></form></details>';
  if(done&&error)html+='<p class="relay-err" role="alert">'+esc(error)+'</p>';
  if(!handsFree&&reply&&(replyAudio||window.speechSynthesis)&&!listening&&!(done&&c.id==='patient'))html+=button('repeat','Listen to response');
  screen(index).classList.toggle('relay-screen-completed',done);
  setScreen(index,html);
  if(busy)screen(index).querySelectorAll('button,input,textarea,select').forEach(el=>{if(el.dataset.relayAction!=='stop-conversation')el.disabled=true});
}
function stopVoice(){
  handsFree=false;player.stop();recorder?.release();recorder=null;const old=recognition;recognition=null;try{old?.abort()}catch{}listening=false;
}
function speak(txt,follow=false){
  player.play(txt,{audio:replyAudio,lang:replyLang,onEnd:follow?()=>{if(handsFree&&mode==='live'&&!busy&&document.visibilityState==='visible'&&sections[index])startMic();}:undefined});
}
async function transact(fn,{read=false,command='',isRead=false,voice=false}={}){
  if(busy||mode!=='live')return null;
  const previousStage=state.stage,hadAppointment=!!state.appointment;busy=true;toggle.disabled=true;error='';if(command)lastCommand=command;
  liveScreen();
  try{
    const d=await fn();
    if(d.state){state=d.state;reply=d.reply||'';replyAudio=d.audio||null;replyLang=d.lang||'en-IN';if(d.transcript)lastCommand=d.transcript;
      if(previousStage==='owner'&&state.stage==='owner'&&d.mode&&reply&&!state.proposed)ownerViewed=true;
      if(state.stage==='aftercare'&&state.rx?.status==='approved'&&reply&&(d.readApproved||isRead||reply===state.rx.voice_text||reply==='Your doctor-approved prescription is shown here.'))readViewed=true;
    }
    if(!hadAppointment&&state.appointment&&state.stage==='patient'){try{qr=await api('/qr',{});}catch{}}
    if(previousStage!==state.stage){syncLive();(sections[index]||finale).scrollIntoView({behavior:'auto',block:'start'});}
    const wasVoiceActive=voice&&handsFree;
    if(wasVoiceActive&&!state.voice?.stt){handsFree=false;error='Voice unavailable now. Continue with manual commands.';}
    if(read&&reply&&(!voice||wasVoiceActive)) {const follow=!!(voice&&handsFree);queueMicrotask(()=>speak(reply,follow));}
    return d;
  }catch(e){stopVoice();error=e.message;try{state=await api('');}catch{}return null;}
  finally{busy=false;toggle.disabled=false;syncLive();requestTick();}
}
async function turn(txt,{voice=false,read=false}={}){
  if(!voice)stopVoice();
  await transact(()=>api('/turn',{text:txt,speak:voice||read,language:voice?state.lang:undefined}),{command:txt,read:voice||read,voice,isRead:/read.*prescription|read.*instruction|what.*doctor.*prescrib|medicine/.test(txt.toLowerCase())});
}
async function startMic(){
  if(listening){recorder?.stop();recognition?.stop();return;}
  if(mode!=='live'||busy||index>=chapters.length)return;
  if(!state.voice?.stt){stopVoice();error='Voice is unavailable. Use a manual command or example.';liveScreen();return;}
  player.stop();handsFree=true;listening=true;error='';liveScreen();
  try{
    if(state.voice?.stt){
      const rec=recorder=createRecorder({maxMs:18000,noSpeechMs:12000});
      const capture=await rec.listen();rec.release();if(recorder!==rec)return;recorder=null;listening=false;
      if(capture.cancelled){liveScreen();return;}
      if(!capture.wav)throw Error('Nothing was heard. Try again or use the example.');
      await transact(()=>api('/turn',capture.wav,true),{command:'Spoken command',read:true,voice:true});
    }else{
      const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
      if(!Speech)throw Error('Voice is unavailable in this browser. Use the example or type instead.');
      const r=recognition=new Speech();r.lang=state.lang||'en-IN';r.continuous=false;r.interimResults=false;
      r.onresult=ev=>{if(recognition!==r)return;recognition=null;listening=false;turn(ev.results[0][0].transcript,{voice:true});};
      r.onerror=()=>{if(recognition!==r)return;recognition=null;listening=false;handsFree=false;error='Microphone or browser speech unavailable. Try an example or type.';liveScreen();};
      r.onend=()=>{if(recognition!==r)return;recognition=null;listening=false;handsFree=false;liveScreen();};r.start();
    }
  }catch(e){stopVoice();error=e.message;liveScreen();}
}
async function advance(i,explicit=false){
  if(i!==index||busy||!sections[i].classList.contains('is-achieved')||shownAt[i]==null||performance.now()-shownAt[i]<750)return;
  if(mode==='watch'){
    visibleMax=index+1;index++;
    if(index<chapters.length){sections[index].hidden=false;phase[index]=Math.max(0,phase[index]);watchScreen(index);}
    else markReceipt();
  }else{
    if(!achieved(chapters[i].id,state,ownerViewed,readViewed))return;
    stopVoice();allowAutoAdvance=false;
    const d=await transact(()=>api('/action',{kind:'next'}));
    if(!d)return;
    allowAutoAdvance=true;reply='';lastCommand='';error='';qr=null;syncLive();
  }
  if(explicit)(sections[index]||finale).scrollIntoView({behavior:'auto',block:'start'});
  requestTick();
}
function tick(){
  pendingFrame=false;
  if(index>=chapters.length)return;
  const el=sections[index],{p,visible}=getProgress(el);
  updateProgress(index,p);
  if(mode==='watch'&&visible){
    const next=phaseAt(p);
    if(next>phase[index]){phase[index]=next;watchScreen(index);}
  }

  const done=el.classList.contains('is-achieved'), now=performance.now();
  if(done){
    const elapsed=now-shownAt[index];el.querySelector('.relay-continue').hidden=mode==='live'&&(handsFree||!!state?.proposed);el.querySelector('.relay-continue').disabled=elapsed<750||busy;
    if(elapsed<750){clearTimeout(advanceTimer);advanceTimer=setTimeout(requestTick,760-elapsed);}
    else if(!handsFree&&!state?.proposed&&allowAutoAdvance&&canAdvance({done,shownAt:shownAt[index],now,progress:p,busy,visible}))advance(index);
  }
}
function requestTick(){if(!pendingFrame){pendingFrame=true;requestAnimationFrame(tick);}}
root.addEventListener('click',async ev=>{
  const btn=ev.target.closest('[data-relay-action]');if(!btn)return;
  const i=Number(btn.closest('.relay-chapter')?.dataset.relayIndex);
  const a=btn.dataset.relayAction;
  if(a==='start-live'){await startLive(true);return;}
  if(a==='continue'){
    if(i===index)await advance(i,true);
    else if(i<index)(sections[i+1]||finale).scrollIntoView({behavior:'auto'});
    return;
  }
  if(mode!=='live'||i!==index)return;
  if(a==='stop-conversation'){stopVoice();liveScreen();return;}
  if(busy)return;
  if(a==='mic'){await startMic();return;}
  if(a==='example'){await turn(state.proposed?'Yes':sampleCommand(),{read:true});return;}
  if(a==='schedule'){await turn('Show my schedule.');return;}
  if(a==='doctor-block'){await turn('Block my calendar tomorrow from 2 PM to 3 PM.');return;}
  if(a==='read-approved'){await turn('Read my doctor-approved prescription.',{read:true});return;}
  if(a==='repeat'){stopVoice();speak(reply);return;}
  if(a==='patient-app'){stopVoice();const d=await transact(()=>api('/patient',{}));if(d?.url){try{sessionStorage.setItem('bd-guide-return','landing')}catch{}location.assign(d.url);}return;}
  if(a==='qr'){stopVoice();const d=await transact(()=>api('/qr',{}));if(d?.qr){qr=d;liveScreen();}return;}
  if(a==='confirm'||a==='cancel'){stopVoice();await transact(()=>api('/action',{kind:a,speak:true}),{read:true});return;}
});
root.addEventListener('submit',async ev=>{
  const f=ev.target;if(!f.dataset.relayForm)return;ev.preventDefault();if(busy||mode!=='live')return;
  const fd=new FormData(f);
  if(f.dataset.relayForm==='command'){await turn(fd.get('text'));return;}
  const r=state.rx;
  if(f.dataset.relayForm==='rx'&&r?.status==='draft'){
    stopVoice();
    const items=r.items.map((it,i)=>({...it,drug:fd.get('drug-'+i),strength:fd.get('strength-'+i),dose_pattern:fd.get('dose-'+i),days:Number(fd.get('days-'+i)),food:fd.get('food-'+i),quantity_edited:false}));
    await transact(()=>api('/action',{kind:'review-rx',speak:true,items,advice:fd.get('advice'),followUp:fd.get('followUp'),note:fd.get('note'),reviewed:fd.get('reviewed')==='on'}),{read:true});
  }
});
toggle.addEventListener('click',()=>{if(!busy){if(mode==='live')resetWatch(true);else startLive(true);}});
$('relay-replay').addEventListener('click',()=>{if(!busy)resetWatch(true);});
addEventListener('scroll',requestTick,{passive:true});addEventListener('resize',requestTick);
addEventListener('pagehide',stopVoice);document.addEventListener('visibilitychange',()=>{if(document.hidden){stopVoice();if(mode==='live'&&!busy)liveScreen();}});
resetWatch();
(async()=>{try{const s=await api('/status');enabled=!!s.enabled;resumable=!!s.resumable;setModeUI();if(enabled&&resumable&&location.hash==='#resume-story')await startLive();}catch{/* watch mode is intentionally independent from the demo API */}})();
