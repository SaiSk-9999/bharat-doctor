import {createSpeechPlayer} from './experience-speech.js';
import { createRecorder } from './voice.js';
import { icon } from './icons.js';
const root=document.querySelector('#experience');
const embedded=root.dataset.embedded==='true';
const BrowserSpeech=window.SpeechRecognition||window.webkitSpeechRecognition;
const canListen=()=>!!(S?.voice?.stt||BrowserSpeech);
let demoEnabled=false, ready=false, ownerViewed=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=p=>p==null?'—':'₹'+(p/100).toLocaleString('en-IN',{maximumFractionDigits:2});
const date=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}):'—';
const time=t=>t?new Date('2000-01-01T'+t+':00Z').toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'UTC'}):'—';
let handsFree=false,replyLang='en-IN';
let S=null, reply='', mode='', error='', qr=null, busy=false, listening=false, recorder=null, recognition=null;
const roles=['patient','desk','doctor','owner','aftercare'];
const labels=['Patient','Front desk','Doctor','Clinic owner','Back to patient'];
const scripts={
  patient:'Book a routine check-up for fictional patient Asha Demo.',
  desk:'Find Asha Demo’s appointment.',
  arrival:'Token has arrived. Save the demo vitals.',
  delay:'Doctor will be 30 minutes late. Please rearrange the affected appointments.',
  doctor:'Add Paracetamol 500 mg, 1-0-1, 3 days after food. Rest. Review in 7 days.',
  owner:'How many OPD visits did we complete today?',
  aftercare:'Read my doctor-approved prescription.',
  revisit:'Book my next appointment.'
};
const content={
  patient:{title:'Begin with one conversation.',problem:'You’ve arrived at a busy clinic. Repeating your details at the counter and waiting without a clear appointment can be frustrating.',persona:'You are Asha Demo · Patient',value:'You’re booked. The clinic already knows you’re coming.',benefits:['No duplicate registration form in this journey.','A real appointment, patient record and token are created together.','Your time and token are visible on your phone and at the clinic.'],next:'Meet the front desk'},
  desk:{title:'A calmer front desk.',problem:'One clinic assistant must answer calls, register patients, manage the queue and handle delays. Let Bharat Doctor coordinate the same visit.',persona:'You are Swathi · Front desk',value:'One command. A reorganized clinic schedule.',benefits:['The patient’s registration and arrival are already in the record.','Eligible appointments moved to available times after your confirmation.','The patient’s schedule changed with the calendar; the desk can contact affected patients.'],next:'Step into the doctor’s room'},
  doctor:{title:'More attention to the patient.',problem:'The doctor should be examining and listening, not rewriting the same notes. The assistant prepares a draft; only the doctor decides.',persona:'You are Dr. Meera · Clinician',value:'Your consultation is documented and shared.',benefits:['The same patient’s intake and vitals are available.','Dictation became an editable prescription draft, without staff retyping it.','The clinician reviewed and approved the prescription explicitly.'],next:'See the clinic owner’s day'},
  owner:{title:'Know how your clinic is doing.',problem:'No more manually combining a paper register and collection sheet to see the day. Ask about actual visits and verified payments.',persona:'You are the clinic owner',value:'The clinic’s performance is visible in one place.',benefits:['Completed consultations and waiting visits come from the same record system.','Only independently verified payments count toward collections.','Average collection uses distinct paying visits, not total bookings.'],next:'Return to the patient'},
  aftercare:{title:'Care doesn’t end at the clinic.',problem:'At home, patients may lose a paper prescription or need to return. Bring up the approved instructions and book the next appointment.',persona:'You are Asha Demo · Patient',value:'Your care continues, with your history intact.',benefits:['Doctor-approved instructions remain available on the patient’s phone.','A new appointment uses the same patient record.','The next consultation can begin with the previous visit already documented.'],next:'See what you accomplished'}
};
const currentScript=()=>S.stage==='desk'?(S.delay?(!S.appointment.checkedIn?scripts.arrival:scripts.desk):S.appointment.checkedIn?scripts.delay:scripts.arrival):S.stage==='aftercare'?(S.revisit||!reply?scripts.aftercare:scripts.revisit):scripts[S.stage];
const roleCommands=()=>S.stage==='patient'?[]:S.stage==='desk'?[scripts.desk,'How many patients are waiting?',scripts.arrival,scripts.delay,'Register another fictional patient.']:S.stage==='doctor'?['Show the intake and vitals.','Show my schedule.','Block my calendar tomorrow from 2 PM to 3 PM.',scripts.doctor]:S.stage==='owner'?[scripts.owner,'How many patients are waiting?','How much did we collect today?','Which bills are unpaid?','What is the average verified collection per paying visit?']:S.stage==='aftercare'?[scripts.aftercare,'When should I come back?',scripts.revisit]:[];
const mic='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8"/></svg>';
const button=(action,label,cls='')=>'<button class="guide-btn '+cls+'" type="button" data-action="'+esc(action)+'">'+esc(label)+'</button>';
async function api(path,body,raw=false){
  const r=await fetch('/api/experience'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':raw?'audio/wav':'application/json'},body:raw?body:JSON.stringify(body)});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Could not connect. Please try again.');
  return d;
}
const player=createSpeechPlayer();let replyAudio=null;
function speak(text,follow=false){
  player.play(text,{audio:text===reply?replyAudio:null,lang:replyLang,onEnd:follow?()=>{if(handsFree&&S?.stage!=='complete'&&!busy&&!listening&&!document.hidden)startMic();}:undefined});
}
function stopVoice(){handsFree=false;player.stop();recorder?.release();recorder=null;try{recognition?.abort()}catch{}recognition=null;listening=false;}
const achievements=()=>({patient:!!S?.appointment,desk:!!(S?.achievement?.coordinated&&S?.achievement?.delay),doctor:!!S?.achievement?.approved,owner:!!(S?.achievement?.owner||(S?.stage==='owner'&&(ownerViewed||S.bill?.paidPaise))),aftercare:!!S?.achievement?.aftercare});
function storySync(){
 if(!embedded)return;
 const stage=S?.stage||'patient', ix=roles.indexOf(stage), achieved=achievements();
 for(const section of document.querySelectorAll('.story-chapter')){
  const r=section.dataset.storyStage, completed=!!achieved[r], current=stage===r;
  section.classList.toggle('is-achieved',completed);
  section.classList.toggle('is-current',current);
  section.querySelector('.photo-state').textContent=completed?'AFTER · VALUE ACHIEVED':'BEFORE · THE EVERYDAY REALITY';
  const control=section.querySelector('[data-story-open]'), example=section.querySelector('[data-story-example]');
  control.disabled=example.disabled=!ready||!demoEnabled||busy;
  control.querySelector('b').textContent=current?'Speak to Bharat Doctor':completed?'See your journey':'Continue the current visit';
  control.querySelector('small').textContent=current?'Tap to speak · microphone permission required':completed?'Completed in your demo':'Complete earlier chapters to unlock this role';
  example.textContent=current?'Try an example command instead':'Go to current chapter';
  section.querySelector('[data-story-status]').textContent=!ready?'Preparing the interactive experience…':!demoEnabled?'Interactive demo is disabled on this deployment.':completed?'✓ '+content[r].value:current?(S?'Your live demo is ready.':'Start a private fictional clinic.'):'Part of the same fictional visit. '+(ix>=0?'Currently: '+labels[ix]+'.':'Journey complete.');
 }
 for(const a of document.querySelectorAll('.story-index a')){
  const r=a.hash.slice(7);a.dataset.done=String(!!achieved[r]);
  if(r===stage)a.setAttribute('aria-current','step');else a.removeAttribute('aria-current');
 }
 if(S){const mount=document.querySelector('[data-story-mount="'+stage+'"]');if(mount&&root.parentElement!==mount)mount.append(root);root.hidden=false;}
 else root.hidden=true;
}
function storyScroll(){
 if(!embedded)return;
 if(S&&!root.hidden)root.scrollIntoView({block:'start',behavior:'auto'});
 else document.querySelector('#story-patient')?.scrollIntoView({block:'start',behavior:'auto'});
}
if(embedded)document.addEventListener('click',async ev=>{
 const el=ev.target.closest('[data-story-open],[data-story-example]');if(!el||!demoEnabled||busy)return;
 const role=el.dataset.storyOpen||el.dataset.storyExample;
 if(S&&S.stage!==role){storyScroll();return;}
 if(!S){
   if(role!=='patient'){document.querySelector('#story-patient')?.scrollIntoView({block:'start'});return;}
   await work(()=>api('/start',{}));if(!S){document.querySelector('#story-patient [data-story-status]').textContent=error||'Unable to start. Try again.';return;}
 }
 storyScroll();
 if(el.hasAttribute('data-story-example'))await command(currentScript());else await startMic();
});
function intro(resumable=false,enabled=true){
  if(embedded){ready=true;demoEnabled=enabled;storySync();return;}
  root.innerHTML='<section class="intro"><div><p class="eyebrow">The connected clinic · interactive demo</p><h1>One visit.<br>Every perspective.</h1><p>Become a patient, a clinic assistant, a doctor and an owner. Follow one fictional appointment from the first conversation to the next visit.</p><p class="details-note">A private demo workspace with fictional records. No sign-up, payment or real medical details required. Voice is optional; you can try every task with text or example commands.</p>'+(enabled?button(resumable?'resume':'start',resumable?'Resume my experience →':'Start my experience →'):'<p class="guide-error">This demo is not enabled on this deployment.</p>')+' <a class="guide-btn secondary" href="/explore#demo-section">Explore roles independently</a></div><div class="intro-art"><div class="orb"><img src="/icons/bharat-doctor-symbol.png" alt=""></div><h2>Speak. Connect. Continue.</h2><div class="intro-roles"><span><b>01</b> Book a visit</span><span><b>02</b> Rearrange a delayed clinic</span><span><b>03</b> Approve a prescription</span><span><b>04</b> See verified collections</span><span><b>05</b> Return with your history</span></div></div></section>';
}
function stepper(){let idx=roles.indexOf(S.stage);if(idx<0)idx=roles.length;return '<nav class="guide-steps" aria-label="Journey progress">'+labels.map((l,i)=>'<div class="guide-step '+(i===idx?'active':i<idx?'done':'')+'" '+(i===idx?'aria-current="step"':'')+'><b>'+(i<idx?'✓':i+1)+'</b>'+l+'</div>').join('')+'</nav>';}
function ticket(a){
  if(!a)return '<div class="empty-panel">Your appointment will appear here after you confirm the booking.</div>';
  return '<div class="visit-ticket"><div class="ticket-top"><div><small class="eyebrow">Token</small><div class="token">'+esc(a.token)+'</div></div><span class="tag">'+esc(a.status.replaceAll('_',' '))+'</span></div><div class="ticket-info"><b>'+esc(a.patient)+' · '+esc(a.doctor)+'</b><span>'+date(a.date)+' · '+time(a.time)+' IST</span>'+(a.movedFrom?'<small>Originally '+date(a.movedFrom.date)+' · '+time(a.movedFrom.time)+'</small>':'')+(a.wait?.wait_min!=null?'<small>Estimated wait: '+esc(a.wait.wait_min)+' min · not guaranteed</small>':'<small>Live wait estimate available on the clinic day.</small>')+(a.needsConfirmation?'<small>New day needs patient confirmation</small>':'')+'</div></div>';
}
const confirmationControls=(label='Confirm')=>handsFree?'<p role="status">Say yes to confirm or no to cancel. No tap needed.</p>':button('confirm',label)+' '+button('cancel','Cancel','secondary');
function moves(plan,applied=false,minutes=plan.minutes??30){
  const data=applied?plan.moved:plan.moves;
  return '<div class="preview-box"><p class="eyebrow">'+(applied?'Calendar updated · actual records':'Review proposed changes')+'</p><h3>'+esc(data.length)+' appointments '+(applied?'rescheduled':'to move')+'</h3><p>'+esc(minutes)+'-minute delay · reviewed '+esc(plan.reviewed)+' eligible/urgent appointments.</p><div class="move-list">'+data.map(m=>'<div class="move-item"><b>'+esc(m.patient)+'</b><del>'+time(m.from.time)+'</del><strong>→ '+time(m.to.time)+(m.nextDay?' · '+date(m.to.date):'')+'</strong></div>').join('')+'</div><p>'+esc(data.filter(m=>m.call||m.nextDay).length)+' patients need staff contact or confirmation. '+esc(plan.urgentKept.length)+' urgent visits kept in place.</p>'+(data.some(m=>m.call||m.nextDay)?'<p><b>Manual contact list:</b> '+data.filter(m=>m.call||m.nextDay).map(m=>esc(m.patient)+(m.nextDay?' (confirm new day)':' (contact about new time)')).join(', ')+'</p>':'')+(applied?'':confirmationControls('Confirm changes'))+'</div>';
}
function proposal(){const p=S.proposed;if(!p)return '';
  if(p.kind==='rx-review')return '<div class="preview-box"><h3>Review and approve</h3><p>Listen to the readback and say yes only after reviewing every field, or say no to correct.</p></div>';
  if(['issue','record-payment','verify-payment'].includes(p.kind))return '<div class="preview-box"><h3>Confirm the fictional payment action</h3>'+confirmationControls()+'</div>';
  if(p.kind==='delay')return moves(p.plan,false,p.minutes);
  if(p.kind==='doctor-block')return '<div class="preview-box"><p class="eyebrow">Review calendar change</p><h3>'+date(p.range.date)+' · 2 PM – 3 PM IST</h3><p>'+esc(p.plan.moves.length)+' appointments would move; '+esc(p.plan.urgentKept.length)+' urgent visits stay. Nothing changes before confirmation.</p><div class="move-list">'+p.plan.moves.map(m=>'<div class="move-item"><b>'+esc(m.patient)+'</b><del>'+time(m.from.time)+'</del><strong>→ '+date(m.to.date)+' '+time(m.to.time)+'</strong></div>').join('')+'</div>'+confirmationControls('Confirm calendar block')+'</div>';
  return '<div class="preview-box"><p class="eyebrow">Awaiting your confirmation</p><h3>'+(p.kind==='arrival'?'Mark Asha’s arrival + demo vitals':p.kind==='desk-registration'?'Register Nikhil Demo · '+date(p.date)+' · '+time(p.time):'Dr. Meera · '+date(p.date)+' · '+time(p.time))+'</h3><p>'+ (p.kind==='arrival'?'No patient record changes until you confirm.':'Check the proposed date and time before booking.')+'</p><div class="guide-row">'+confirmationControls()+'</div></div>';
}
function patientAccess(){
  return (handsFree?'':'<div class="guide-row">'+button('patient-app','Open patient app →','secondary')+button('qr','Show QR','secondary')+'</div>')+(qr?'<div class="qr-card"><img alt="Single-use fictional patient app activation QR" src="'+esc(qr.qr)+'"><p>Scan from another phone on a reachable HTTPS host. Localhost only works on the computer running the demo. Code expires in 10 minutes; use once.</p><a href="'+esc(qr.url)+'">Open activation link</a></div>':'')+'<details class="details-note"><summary>Install on iPhone or Android (optional)</summary><p>iPhone: open in Safari, tap Share, then Add to Home Screen. Android: open in Chrome and use Install app or Add to Home screen if available. The browser works without installing.</p></details>';
}
function voicePanel(){
  const script=S.proposed?'Yes, confirm.':currentScript(), v=S.voice;
  return '<section class="voice-panel" aria-label="Bharat Doctor voice assistant"><div class="voice-kicker"><span>YOUR BHARAT DOCTOR ASSISTANT</span><span class="voice-state">'+(v.stt?'Provider ready':BrowserSpeech?'Browser speech available':'Manual commands available')+'</span></div><div class="voice-body">'+(canListen()||handsFree?'<button type="button" class="mic-orb '+(listening?'recording':'')+'" data-action="mic" aria-label="'+(listening?'Stop listening':'Start speaking')+'">'+(embedded?'<img src="/icons/bharat-doctor-symbol.png" alt="">':mic)+'</button>':'')+'<div><h2>'+(listening?'Listening…':handsFree?'Conversation active':canListen()?'Tap to speak':'Use a command')+'</h2><p>'+(listening?'Speak naturally, then pause.':handsFree?'The microphone resumes after the reply.':canListen()?'Speak naturally in your language. No exact script needed.':'Voice is unavailable. Type or use an example command instead.')+'</p></div></div>'+(handsFree?button('stop-conversation','Switch to manual commands','secondary'):'')+(handsFree?'':'<div class="prompt-box"><small>EXAMPLE ONLY · SPEAK IN YOUR OWN WORDS</small><blockquote>“'+esc(script)+'”</blockquote><button class="guide-btn small" data-command="'+esc(script)+'">Use this command →</button></div>')+(reply?'<div class="voice-response" role="status"><small>BHARAT DOCTOR · '+esc(mode==='speech'?'SPEECH CAPTURED':mode==='browser'?'BROWSER SPEECH':mode==='text'?'TEXT / EXAMPLE':'WORKFLOW UPDATE')+'</small><p>'+esc(reply)+'</p>'+(handsFree?'':'<button class="guide-btn secondary small" data-action="read-reply">Listen to response</button>')+'</div>':'')+(handsFree?'':'<details class="manual-toggle"><summary>Type instead / manual command</summary><form class="manual-form" id="manual-form"><textarea name="command" aria-label="Type a fictional command" placeholder="Ask Bharat Doctor…" maxlength="1000" rows="2" required></textarea><button class="guide-btn" type="submit">Send</button></form></details><div class="chips">'+roleCommands().filter(c=>c!==script).map(c=>'<button type="button" data-command="'+esc(c)+'">'+esc(c)+'</button>').join('')+'</div>')+'</section>';
}
function patientPanel(){return '<section class="work-panel"><div class="panel-label"><span>Patient app · appointment</span><span>Live records</span></div>'+ticket(S.appointment)+proposal()+(S.appointment?patientAccess():'')+'</section>';}
function deskPanel(){
  return '<section class="work-panel"><div class="panel-label"><span>Front-desk workspace · live OPD</span><span>'+esc(S.queue.length)+' visits</span></div>'+ticket(S.appointment)+'<h3>Today’s rehearsal queue</h3><div class="queue-list">'+S.queue.map(a=>'<div class="queue-item"><b>'+esc(a.patient)+'</b><small>'+time(a.time)+'</small><span>'+esc(a.status.replaceAll('_',' '))+'</span></div>').join('')+'</div>'+(S.vitals?'<p class="details-note">Vitals saved: BP '+esc(S.vitals.bp_sys)+'/'+esc(S.vitals.bp_dia)+' · '+esc(S.vitals.weight)+' kg (fictional).</p>':'')+proposal()+(S.delay?moves(S.delay,true)+'<div class="preview-box"><h3>Patient perspective</h3><p>Open Asha’s real patient app to see the updated appointment time.</p>'+button('patient-app','See updated appointment','secondary')+'</div>':'')+'</section>';
}
function rxForm(rx){
  if(!rx)return '<div class="empty-panel">Dictate a fictional prescription in your own words, including the dose, time of day and duration. No medicine will be shared yet.</div><div class="guide-row">'+(handsFree?'':button('manual-rx','Write manual prescription','secondary'))+'</div>';
  if(rx.status==='approved')return '<div class="preview-box"><h3>✓ Approved prescription</h3>'+rx.items.map(i=>'<p>'+esc(i.drug)+' '+esc(i.strength)+' · '+esc(i.dose_pattern)+' · '+esc(i.days)+' days</p>').join('')+'<p>Clinician-approved on '+esc(rx.approved_at?.slice(0,10))+'</p><p>'+esc(S.note)+'</p></div>';
  if(handsFree)return '<div class="preview-box"><h3>Review exact fictional draft</h3>'+rx.items.map(i=>'<p>'+esc(i.drug)+' '+esc(i.strength)+' · '+esc(i.dose_pattern || 'Dose and timing unspecified')+' · '+(i.days ? esc(i.days)+' days' : 'Duration unspecified')+' · '+esc(i.food || 'Food timing unspecified')+'</p>').join('')+'<p>Advice: '+esc(rx.advice||'—')+'</p><p>Tests: '+esc(rx.tests||'—')+'</p><p>Follow-up: '+esc(rx.follow_up_date||'—')+'</p><p>Say yes only after reviewing, or no to correct.</p></div>';
  return '<form class="rx-form" id="rx-form"><p class="eyebrow">Private draft · clinician review required</p>'+rx.items.map((it,i)=>'<div class="rx-fields"><label class="field">Medicine<input name="drug-'+i+'" value="'+esc(it.drug)+'" required></label><label class="field">Strength<input name="strength-'+i+'" value="'+esc(it.strength)+'" required></label><label class="field">Schedule<input name="dose-'+i+'" value="'+esc(it.dose_pattern)+'" required></label><label class="field">Days<input type="number" min="1" max="365" name="days-'+i+'" value="'+esc(it.days)+'" required></label><label class="field">Food timing<select name="food-'+i+'"><option value="">Unspecified</option><option value="any" '+(it.food==='any'?'selected':'')+'>Any</option><option value="after" '+(it.food==='after'?'selected':'')+'>After food</option><option value="before" '+(it.food==='before'?'selected':'')+'>Before food</option></select></label></div>').join('')+'<label class="field">Doctor’s advice<textarea name="advice">'+esc(rx.advice||'')+'</textarea></label><label class="field">Follow-up (optional)<input type="date" name="followUp" value="'+esc(rx.follow_up_date||'')+'"></label><label class="field">Review consultation note<textarea name="note" required>Fictional check-up. '+esc(S.intake?.complaint||'')+'; '+(S.vitals?'recorded BP '+esc(S.vitals.bp_sys)+'/'+esc(S.vitals.bp_dia)+' and weight '+esc(S.vitals.weight)+' kg.':'vitals not recorded.')+' '+(rx.dictation?'Dictated instructions: '+esc(rx.dictation):'Manual prescription reviewed by clinician.')+'</textarea></label><label class="review-check"><input type="checkbox" name="reviewed" required> I reviewed the fictional patient, every medicine and the instructions. I am acting as the assigned demo clinician.</label><button class="guide-btn" type="submit">Approve &amp; share prescription</button></form>';
}
function doctorPanel(){return '<section class="work-panel"><div class="panel-label"><span>Assigned clinician · same encounter</span><span>Private workspace</span></div>'+ticket(S.appointment)+'<div class="preview-box"><h3>Patient glance</h3><p>'+esc(S.intake?.complaint||'No complaint recorded')+'</p><p>'+(S.vitals?'BP '+esc(S.vitals.bp_sys)+'/'+esc(S.vitals.bp_dia)+' · Weight '+esc(S.vitals.weight)+' kg':'No vitals recorded')+'</p></div>'+'<div class="preview-box"><h3>Tomorrow’s schedule · '+date(S.schedule?.date)+'</h3><p>'+esc(S.schedule?.available)+' available · '+esc(S.schedule?.booked)+' booked</p>'+S.schedule?.blocks.map(b=>'<p>Blocked: '+time(b.start)+' – '+time(b.end)+'</p>').join('')+'</div>'+proposal()+rxForm(S.rx)+'</section>';}
function ownerPanel(){
 const m=S.metrics,b=S.bill;
 const metric=(v,l)=>'<div class="metric"><strong>'+esc(v)+'</strong><small>'+esc(l)+'</small></div>';
 return '<section class="work-panel"><div class="panel-label"><span>Owner workspace · fictional data</span><span>'+date(m.date)+'</span></div><div class="metrics">'+metric(m.completed,'Completed consultations')+metric(m.waiting,'Waiting (checked in)')+metric(m.open,'Open visits')+metric(m.doctorStatus.replaceAll('_',' '),'Doctor status')+metric(money(m.collectedPaise),'Verified collections')+metric(money(m.averagePaise),'Average per paying visit')+metric(m.unpaid.count,'Unpaid bills')+metric(m.returningVisits,'Returning visits')+'</div><p class="details-note">Visits: '+date(m.date)+'. Verified collections on '+date(m.collectionDate)+' IST; '+m.payingVisits+' distinct paying visit(s). No actual money.</p><div class="preview-box"><p class="eyebrow">Optional fictional checkout</p><h3>'+(!b?'No bill issued':esc(b.receiptNo||'Bill draft')+' · '+money(b.totalPaise))+'</h3>'+(handsFree?'<p>Say issue bill, record cash or verify payment when appropriate.</p>':!b?button('issue','Issue demo consultation bill (₹200)'):!b.payments.length?button('record-payment','Record fictional cash'):!b.paidPaise?'<p>Recorded, not verified. Report still excludes this cash.</p>'+button('verify-payment','Verify fictional cash received'):'<p>✓ Verified fictional payment · '+money(b.paidPaise)+'</p>')+'</div></section>';
}
function aftercarePanel(){
 const rx=S.rx;
 return '<section class="work-panel"><div class="panel-label"><span>Patient app · continued care</span><span>Approved records</span></div><div class="preview-box"><h3>Prescription from '+esc(S.appointment.doctor)+'</h3>'+rx.items.map(i=>'<p><b>'+esc(i.drug)+' '+esc(i.strength)+'</b> · '+esc(i.dose_pattern || 'Dose and timing unspecified')+' · '+(i.days ? esc(i.days)+' days' : 'Duration unspecified')+' · '+esc(i.food || 'Food timing unspecified')+'</p>').join('')+'<p>'+esc(rx.advice||'')+'</p><p>Follow-up: '+(rx.follow_up_date?date(rx.follow_up_date):'No date specified')+'</p>'+(handsFree?'':button('read-rx','Listen to approved instructions','secondary'))+'</div>'+patientAccess()+'<h3 style="margin-top:20px">Next appointment</h3>'+ticket(S.revisit)+proposal()+'</section>';
}
function value(){
 const done={patient:!!S.appointment,desk:!!(S.appointment?.checkedIn&&S.delay?.moved?.length),doctor:S.rx?.status==='approved',owner:!embedded||ownerViewed||!!S.bill?.paidPaise,aftercare:!!S.revisit}[S.stage];
 if(!done)return '';const c=content[S.stage];
 return '<section class="value-card" aria-label="Value achieved"><p class="eyebrow">✓ Value achieved · demonstrated result</p><h2>'+esc(c.value)+'</h2><ul>'+c.benefits.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><p>Next: '+esc(c.next)+'.</p>'+(handsFree?'<p>Say continue when ready.</p>':button('next',c.next+' →'))+'</section>';
}
function complete(){
 const titles={registered:'Patient registered',booked:'Appointment booked',coordinated:'Front desk coordinated arrival',delay:'Delayed calendar rescheduled',documented:'Consultation note saved',approved:'Prescription approved and shared',paid:'Fictional payment verified',owner:'Clinic report viewed',aftercare:'Return visit booked'};
 return stepper()+'<section class="complete-hero"><p class="eyebrow">The connected clinic · journey complete</p><h1>You just experienced one connected clinic visit.</h1><p>Voice-first, with text and manual alternatives. One fictional patient record connects registration, the calendar, the clinician, the clinic’s performance and care at home. These are the outcomes actually recorded in your workspace.</p><div class="guide-row"><a class="guide-btn" href="/register">Register your clinic →</a>'+button('restart','Restart experience','secondary')+'<a class="guide-btn secondary" href="/explore#demo-section">Explore another role</a></div></section><div class="achievements">'+Object.entries(titles).map(([k,v])=>'<article class="achievement '+(S.achievement[k]?'':'pending')+'"><span>'+ (S.achievement[k]?'✓ Verified in demo records':'Not completed')+'</span><b>'+esc(v)+'</b></article>').join('')+'</div><p class="details-note">These outcomes demonstrate workflows, not clinical effectiveness, guaranteed wait reduction, revenue growth or measured time saved.</p><a class="quiet-link" href="/">Return to homepage</a>';
}
function render(){
 if(embedded)storySync();
 if(!S)return;
 if(S.stage==='complete'){root.innerHTML=complete();return;}
 const c=content[S.stage], p={patient:patientPanel,desk:deskPanel,doctor:doctorPanel,owner:ownerPanel,aftercare:aftercarePanel}[S.stage];
 root.innerHTML=stepper()+(error?'<div role="alert" class="guide-error">'+esc(error)+'</div>':'')+'<header class="role-heading"><div><p class="eyebrow">'+esc(c.persona)+'</p><h1>'+esc(c.title)+'</h1><p>'+esc(c.problem)+'</p></div><span class="rehearsal">Fictional rehearsal · '+date(S.scenarioDate)+' IST</span></header><div class="guide-grid"><div class="guide-voice-column">'+voicePanel()+value()+'</div>'+p()+'</div><div class="guide-row"><button class="guide-btn secondary small" data-action="restart">Restart fictional journey</button></div>';
 if(busy)root.querySelectorAll('button').forEach(b=>{if(b.dataset.action!=='stop-conversation')b.disabled=true;});
}
async function work(fn,read=false){
 if(busy)return;busy=true;error='';render();
 const prior=S?.stage;
 try{const d=await fn();if(d?.state){S=d.state;reply=d.reply||'';replyAudio=d.audio||null;replyLang=d.lang||'en-IN';mode=d.mode||'';if(prior==='owner'&&S.stage==='owner'&&['speech','browser','text'].includes(mode)&&reply&&!S.proposed)ownerViewed=true;if(prior!==S.stage)qr=null;if(S.stage==='patient'&&S.appointment&&!qr){try{qr=await api('/qr',{});}catch{}}const wasVoiceActive=handsFree;if(wasVoiceActive&&!canListen()){handsFree=false;error='Voice unavailable now. Continue with manual commands.';}if(read&&reply&&(!['speech','browser'].includes(mode)||wasVoiceActive)){const follow=!!(handsFree&&['speech','browser'].includes(mode));queueMicrotask(()=>speak(reply,follow));}}else if(d?.stage){S=d;reply='';mode='';qr=null;}return d;}
 catch(e){stopVoice();error=e.message;try{S=await api('');}catch{}return null;}
 finally{busy=false;render();if(prior&&S&&prior!==S.stage){if(embedded)document.querySelector('#story-'+S.stage)?.scrollIntoView({block:'start',behavior:'auto'});else window.scrollTo({top:0,behavior:'instant'});}}
}
async function command(text,browser=false){
 if(!browser)stopVoice();
 await work(async()=>{const d=await api('/turn',{text,speak:browser,language:browser?S.lang:undefined});if(browser)d.mode='browser';return d;},true);
}
async function startMic(){
 if(listening){recorder?.stop();recognition?.stop();return;}
 if(busy)return;if(!canListen()){stopVoice();error='Voice is unavailable. Use a manual command or example.';render();return;}player.stop();handsFree=true;error='';listening=true;render();
 try{
   if(S.voice.stt){
     const rec=recorder=createRecorder({maxMs:18000,noSpeechMs:12000});
     const r=await rec.listen();rec.release();if(recorder!==rec)return;recorder=null;listening=false;
     if(r.cancelled){render();return;}
     if(!r.wav)throw Error('Nothing was heard. Try again or use the example command.');
     await work(()=>api('/turn',r.wav,true),true);
   }else{
     const speech=recognition=new BrowserSpeech();recognition.lang=S.lang||'en-IN';recognition.interimResults=false;recognition.continuous=false;
     recognition.onresult=async ev=>{if(recognition!==speech)return;const text=ev.results[0][0].transcript;recognition=null;listening=false;await command(text,true);};
     recognition.onerror=()=>{if(recognition!==speech)return;recognition=null;listening=false;handsFree=false;error='Browser speech was unavailable or permission was denied. Use the example command or type instead.';render();};
     recognition.onend=()=>{if(recognition!==speech)return;listening=false;recognition=null;handsFree=false;render();};recognition.start();
   }
 }catch(e){stopVoice();error=e.message;render();}
}
root.addEventListener('click',async ev=>{
 const btn=ev.target.closest('button');if(!btn)return;
 if(btn.dataset.command){await command(btn.dataset.command);return;}
 const a=btn.dataset.action;
 if(a==='start'||a==='resume'){await work(()=>api(a==='resume'?'':'/start',a==='start'?{}:undefined));if(!S&&error)root.insertAdjacentHTML('afterbegin','<p class="guide-error">'+esc(error)+'</p>');return;}
 if(a==='mic'){await startMic();return;}
 if(a==='stop-conversation'){stopVoice();render();return;}
 if(a==='read-reply'){if(!replyAudio&&!window.speechSynthesis){error='Audio is not supported in this browser. The response is available as text.';render();}else speak(reply);return;}
 if(a==='read-rx'){await command(scripts.aftercare);return;}
 if(a==='patient-app'){const d=await work(()=>api('/patient',{}));if(d?.url){try{sessionStorage.setItem('bd-guide-return',embedded?'landing':'standalone');}catch{}location.assign(d.url);}return;}
 if(a==='qr'){const d=await work(()=>api('/qr',{}));if(d){qr=d;render();}return;}
 if(a==='restart'){
   if(!window.confirm('Restart with a fresh fictional clinic? This ends your current demo access.'))return;
   stopVoice();const d=await work(()=>api('/restart',{}));if(d?.ok){S=null;reply='';qr=null;ownerViewed=false;intro(false);}return;
 }
 if(a){stopVoice();await work(()=>api('/action',{kind:a,speak:a!=='next',...(a==='verify-payment'?{verified:true}:{})}),a!=='next');}
});
root.addEventListener('submit',async ev=>{
 ev.preventDefault();const f=ev.target,fd=new FormData(f);
 if(f.id==='manual-form'){await command(fd.get('command'));return;}
 if(f.id==='rx-form'){
   const items=S.rx.items.map((it,i)=>({...it,drug:fd.get('drug-'+i),strength:fd.get('strength-'+i),dose_pattern:fd.get('dose-'+i),days:Number(fd.get('days-'+i)),food:fd.get('food-'+i),quantity_edited:false}));
   await work(()=>api('/action',{kind:'review-rx',speak:true,items,advice:fd.get('advice'),followUp:fd.get('followUp'),note:fd.get('note'),reviewed:fd.get('reviewed')==='on'}),true);
 }
});
window.addEventListener('pagehide',stopVoice);document.addEventListener('visibilitychange',()=>{if(document.hidden){stopVoice();if(S&&!busy)render();}});
(async()=>{try{const status=await api('/status');ready=true;demoEnabled=status.enabled;if(status.resumable){S=await api('');render();if(embedded&&location.hash==='#resume-story')storyScroll();}else intro(false,status.enabled);}catch(e){intro(false,false);if(embedded)document.querySelector('#story-patient [data-story-status]').textContent='Could not load the demo: '+e.message;else root.insertAdjacentHTML('afterbegin','<p class="guide-error">'+esc(e.message)+'</p>');}})();
