import { VITAL_FIELDS } from './vital-fields.js';
import { api as sendApi, html, mount } from './core.js';
import { createRecorder } from './voice.js';
import { voiceOrb, voiceWave } from './voice-visual.js';
import { createWorkspacePlayback } from './workspace-playback.js';

const root=document.querySelector('#ai-root');
const params=new URLSearchParams(location.search);
const kind=['patient','founder'].includes(params.get('role'))?params.get('role'):'staff';
const persona=params.get('experience');
const evaluator=['patient','desk','doctor','owner','kiosk','onboarding'].includes(persona);
const panel=params.get('panel')==='1' && window.parent!==window;
if (panel) document.body.classList.add('ai-panel');
const base='/api/workspace/'+(evaluator?'evaluator/'+persona:kind);
const back=evaluator?'/play?role='+persona:kind==='patient'?'/app#/today':kind==='founder'?'/founder':'/staff';
const recorder=createRecorder({endSilenceMs:1400,noSpeechMs:7500,maxMs:20000});
const playback=(panel&&window.frameElement?.bharatDoctorPlayback)||createWorkspacePlayback();
const api=(path,options={})=>sendApi(path,{
  ...options,
  headers:{...options.headers,...(kind==='founder'&&panel?window.frameElement?.bharatDoctorHeaders?.():{})}
});
const SPEECH_REQUEST_TIMEOUT_MS=22000;
const state={profile:null, threads:[], detail:null,busy:false,listening:false,speaking:false,
  audioPlaying:false,error:'', draft:'',mobileList:false, settings:false, entries:[], rename:false, archived:false, removing:false,
  mode:'voice',activeCall:false,muted:false,captions:false};
let audioEpoch=0;
let captureEpoch=0;
let lastPlayed=null;
let speechRequest;
let lastClip;
let training=false;
let practiceResult='';
let guideOpen=params.get('help')==='1';
let prepOpen=false;
let guideLanguage=['en-IN','te-IN','hi-IN','kn-IN'].find(locale=>locale===params.get('lang'))||'en-IN';
let parentLaunch;
const preferenceKey='bd-practice-language-'+persona;
try { if(evaluator && !params.has('lang')) guideLanguage=sessionStorage.getItem(preferenceKey)||guideLanguage; } catch { /* preferences stay in memory */ }

const prompts={
  founder:['Show registration counts','What is needed to provision a clinic?'],
  patient:['Where is the clinic?','Can I come tomorrow evening?','What is my token?','Read my approved prescription'],
  desk:["Show today's waiting patients",'What is the doctor availability?','Show unpaid bills','Find a patient by name'],
  doctor:['Who is my next patient?','Show their previous visit','What were the last recorded vitals?','Show their previous prescription'],
  owner:['How is my clinic doing today?','What about verified collections?','Break it down by payment method','Which doctor has the highest workload?']
};
const roles={founder:'Founder console',patient:'Patient workspace',desk:'Front desk workspace',doctor:'Clinician workspace',owner:'Clinic owner workspace'};
const guides={
  patient:{name:'Patient',value:'Find a time and book a visit',description:'Check real availability in the fictional clinic, choose a time and confirm to get your token.',first:['Find a morning appointment tomorrow','What is my token?'],next:['desk','See the receptionist’s view']},
  desk:{name:'Receptionist',value:'Check in a patient',description:'Find a booked visit and record the patient’s arrival. The clinic queue updates when you confirm.',first:['Show me the queue','Find Ravi Demo','Check in Ravi Demo'],next:['doctor','See the doctor’s view']},
  doctor:{name:'Doctor',value:'Review an assigned patient',description:'Open the next patient, check their vitals or dictate a private fictional draft. Only the reviewing doctor can approve it.',first:['Who is my next patient?','Show me the vitals'],next:['owner','See the owner’s view']},
  owner:{name:'Clinic Owner',value:'See how the clinic is doing',description:'Ask about visits or collections. Totals come from this clinic’s fictional ledger.',first:['How many visits did we complete today?','How much did we collect today?'],next:['onboarding','Try clinic setup']},
  kiosk:{name:'Sahayak',value:'Check in and get your token',description:'Use your fictional visit to check in. You can show the saved token to reception.',first:['Find my token','I am here to check in'],next:['desk','See the clinic queue']},
  onboarding:{name:'Clinic Onboarding',value:'Complete a fictional clinic profile',description:'Review the clinic’s preconfigured doctor, hours and staff. Save the setup when you’re ready.',first:['What is left to set up?','Complete clinic setup'],next:['owner','Try the owner’s view']}
};
const guide=guides[persona];
const sections=['contact','hours','fees','services','facilities','faq','policies','assistance'];
const labels={contact:'Contact information',hours:'Operating hours',fees:'Consultation fees',services:'Services',facilities:'Facilities',faq:'Frequently asked questions',policies:'Clinic policies',assistance:'Human assistance'};
const langs=[['en-IN','English'],['te-IN','తెలుగు'],['hi-IN','हिन्दी'],['kn-IN','ಕನ್ನಡ']];
const knownLink = path => typeof path==='string' && /^(?:\/app#\/(?:appointments|visits)|\/founder#lead-\d+|\/staff#\/(?:billing|today|opd|patients|vitals|consult(?:\/\d+)?))$/.test(path);
const button=(label,action,cls='ai-button',disabled=false)=>html`<button type="button" data-act="${action}" class="${cls}" ${disabled?'disabled':''}>${label}</button>`;

function items(rows) {
  return rows?.length ? html`<dl class="ai-rows">${rows.map(r=>html`<div><dt>${r.label}</dt><dd>${r.value}</dd></div>`)}</dl>` : '';
}
const starter=text=>html`<button class="ai-button" type="button" data-act="starter" data-value="${text}">${text}</button>`;
function notifyParent(result) {
  if (panel && result.receipt) window.parent.postMessage({type:'bd-assistant-saved'},location.origin);
}
function applyParentLaunch() {
  if (!parentLaunch||!state.profile) return;
  const {text,start,run}=parentLaunch;
  parentLaunch=null;
  state.draft=text;
  if (text&&run) { void submit(text); return; }
  if (start&&state.profile.voice.stt) {
    state.activeCall=true;
    void listen();
  } else render();
}
if (panel) window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='bd-assistant-start'||typeof event.data.text!=='string') return;
  parentLaunch={text:event.data.text.slice(0,2000),start:event.data.start===true,run:event.data.run===true};
  if (frameInitialized) applyParentLaunch();
});
let frameInitialized=false;

function demoHelp() {
  if(!guideOpen && !prepOpen) return '';
  return html`<section class="ai-demo-help" aria-labelledby="ai-help-heading">
    <div class="ai-inline-head"><h2 id="ai-help-heading">${prepOpen?'Set your preferences':'Help & Learn'}</h2>
      ${button('Close','close-help','ai-button ai-light')}</div>
    <p>Use fictional details. Choose Speak, allow the mic and pause when you finish. The same message box accepts typed requests.</p>
    ${evaluator?html`<label>Preferred language <select id="ai-preferred-language">${langs.map(([k,l])=>html`<option value="${k}" ${k===guideLanguage?'selected':''}>${l}</option>`)}</select></label>`:''}
    <p>Speak in any supported language. You can switch languages mid-conversation.</p>
    <div class="ai-inline-head">${!evaluator?'':training?button('Stop practice','stop-practice','ai-button')
      :button('Practice microphone','practice','ai-button ai-primary',!state.profile.voice.stt||state.busy||state.listening)}
      ${button('Continue to task','close-help','ai-button')}${prepOpen?button('Skip setup','close-help','ai-button ai-light'):''}</div>
    ${practiceResult?html`<p role="status">${practiceResult}</p>`:''}
    ${!state.profile.voice.stt?html`<p>Voice is unavailable. Continue with the message box or a suggested task.</p>`:html`<p>If permission is blocked, allow the microphone in site settings or type instead.</p>`}
    ${guideOpen?html`<p><strong>Try in this role</strong> ${evaluator?guide.description:''}</p><div class="ai-options">${(evaluator?guide.first:prompts[state.profile.role]||[]).map(starter)}</div>`:''}
  </section>`;
}

function demoNext(last) {
  if (!evaluator || !last || last.speaker!=='assistant' || state.detail.proposal) return '';
  const {receipt,rows}=last.content;
  if (persona==='doctor' && receipt?.status==='draft') {
    return html`<div class="ai-demo-next"><strong>Next</strong> ${starter('Review the prescription draft')}</div>`;
  }
  if (persona==='doctor' && last.content.text.startsWith('Token ')) {
    return html`<div class="ai-demo-next"><strong>Next</strong> ${starter('Show me the vitals')}
      ${starter('Create a prescription draft: Demo tablet 500 mg, 1-0-1 for 3 days, quantity 6')}
      </div>`;
  }
  if (receipt || persona==='owner' && rows?.length) {
    return html`<div class="ai-demo-next"><strong>Next</strong>
      ${persona==='patient'?starter('What is my token?'):''}
      <a href="/play?role=${guide.next[0]}" target="_top" class="ai-button">${guide.next[1]}</a>
    </div>`;
  }
  return '';
}
function messages() {
  const d=state.detail;
  const last=d?.messages.at(-1);
  return html`<div class="ai-feed" id="ai-feed" aria-label="Conversation" tabindex="0">
    ${!last?html`<div class="ai-welcome"><img src="/icons/bharat-doctor-symbol.png" alt=""><h1>${evaluator?guide.value:'How can I help?'}</h1>
      <p>${evaluator?guide.description:'Ask about your clinic, appointments or the records available to you.'}</p>
      ${evaluator?html`<p class="ai-demo-tip">Use Speak or type in your own words. You can also pick a task below.</p>`:''}
      <div class="ai-starters">${(evaluator?guide.first:prompts[state.profile.role]||[]).map(starter)}</div>
      ${evaluator?button('Personalize or practice','preferences','ai-button ai-light'):''}</div>`:''}
    ${d?.messages.map(m=>html`<article class="ai-message ${m.speaker==='user'?'ai-user':'ai-assistant'}">
      <div class="ai-message-label">${m.speaker==='user'?'You':'Bharat Doctor AI'}</div><p>${m.content.text}</p>
      ${items(m.content.rows)}
      ${m.content.receipt?html`<div class="ai-receipt"><strong>Saved to clinic records</strong><span>Reference ${m.content.receipt.recordId ?? 'available in the record'}</span></div>`:''}
      ${!evaluator&&knownLink(m.content.link)?html`<a class="ai-link" href="${m.content.link}" target="_top">Open existing record ↗</a>`:''}
      ${m.id===last?.id&&!d.proposal&&m.content.options?.length?html`<div class="ai-options">${m.content.options.map(o=>html`<button type="button" data-act="choose" data-value="${o.index}" class="ai-button" ${state.busy?'disabled':''}>${o.label}</button>`)}</div>`:''}
      ${m.speaker==='assistant'&&state.profile.voice.tts?html`<button class="ai-replay" type="button" data-act="replay" data-value="${m.id}" ${state.busy?'disabled':''}>${state.speaking&&lastPlayed===m.id?'Stop audio':'Listen'}</button>`:''}
    </article>`)}
    ${d?.proposal?html`<article class="ai-proposal"><div class="ai-message-label">Awaiting confirmation</div><h2>${d.proposal.title}</h2>
      ${items(d.proposal.rows)}<div class="ai-proposal-actions">${d.proposal.title==='Review fictional prescription'
        ?button('Approve reviewed draft','approve-draft','ai-button ai-primary',state.busy)
        :button('Confirm','confirm','ai-button ai-primary',state.busy)}${button('Cancel','cancel','ai-button',state.busy)}</div></article>`:''}
    ${demoNext(last)}
  </div>`;
}

function voicePanel() {
  const detail=state.detail;
  const last=detail?.messages.findLast(message=>message.speaker==='assistant');
  const heard=detail?.messages.findLast(message=>message.speaker==='user');
  const message=last?.content;
  const proposal=detail?.proposal;
  const enabled=state.profile.voice;
  const locked=detail?.thread.archived;
  const phase=state.listening?'listening':state.audioPlaying?'speaking':state.busy||state.speaking?'thinking':'ready';
  const label={ready:'Ready',listening:'Listening',thinking:'Thinking',speaking:'Speaking'}[phase];
  const hint=locked?'Open or restore a conversation to continue.':
    !enabled.stt?'Voice is unavailable. Use Type to continue.':
    state.listening?'Speak naturally, then pause.':
    state.audioPlaying?'You can stop playback or wait for your turn.':
    state.busy||state.speaking?'Preparing your reply.':
    state.activeCall?'Tap the orb to continue speaking.':'Tap the orb to start a voice conversation.';
  const orbAction=state.listening?'finish':state.speaking?'stop':'mic';
  const orbLabel=state.listening?'Finish recording':state.speaking?'Stop playback':'Start speaking';
  const optionList=!proposal&&message?.options?.length?html`<ol class="va-options">${message.options.map(option=>html`
    <li><button type="button" class="ai-button" data-act="choose" data-value="${option.index}" ${state.busy?'disabled':''}>
      <span class="va-option-number">${option.index+1}</span><span>${option.label}</span>
    </button></li>`)}</ol>`:'';
  const hasResult=Boolean(message||proposal);
  return html`<div class="va-surface" id="ai-feed">
    <section class="assistant-stage va-agent ${hasResult?'compact':''}" aria-label="Voice conversation" data-phase="${phase}" data-state="${phase}">
      ${voiceOrb({
        className:'assistant-orb '+({listening:'is-listening',thinking:'is-working',speaking:'is-speaking'}[phase]||(!enabled.stt?'is-fallback':'')),
        action:orbAction,phase:enabled.stt?phase:'fallback',label:orbLabel,disabled:(state.busy&&!state.speaking)||locked||!enabled.stt
      })}
      ${voiceWave()}<div class="va-state" role="status"><strong class="assistant-status">${label}</strong><p class="assistant-hint">${hint}</p></div>
      <div class="va-controls" aria-label="Voice controls">
        ${button('Type','mode','ai-button va-control')}
        <button type="button" class="ai-button va-control" data-act="captions" aria-pressed="${state.captions}">Captions</button>
        <button type="button" class="ai-button va-control" data-act="mute" aria-pressed="${state.muted}">${state.muted?'Unmute replies':'Mute replies'}</button>
        ${button(state.speaking?'Stop':'Replay',state.speaking?'stop':'replay-latest','ai-button va-control',state.busy||!enabled.tts||!last)}
        ${button('End','end-call','ai-button va-end')}
      </div>
      ${state.captions&&heard?html`<p class="va-caption"><b>You said</b> ${heard.content.text}</p>`:''}
      ${state.captions&&message?html`<p class="va-caption"><b>Assistant</b> ${message.text}</p>`:''}
    </section>
    <section class="va-workspace" aria-label="Contextual workspace">
      <h2>Workspace</h2>
      ${proposal?html`<article class="va-card va-action"><h3>${proposal.title}</h3>
        ${items(proposal.rows)}
        ${proposal.vitals?html`<details><summary>Edit measured values</summary><form id="ai-vitals-edit" class="ai-vitals-edit">
          ${VITAL_FIELDS.map(([key,label,unit])=>html`<label>${label} (${unit})
            <input name="${key}" inputmode="decimal" type="number" step="any" min="0" value="${proposal.vitals[key]??''}"></label>`)}
          <button class="ai-button" type="submit" ${state.busy?'disabled':''}>Update preview</button>
        </form></details>`:''}
        <div class="ai-proposal-actions">
          ${button(proposal.title==='Review fictional prescription'?'Approve reviewed draft':'Confirm',
            proposal.title==='Review fictional prescription'?'approve-draft':'confirm','ai-button ai-primary',state.busy)}
          ${button('Cancel','cancel','ai-button',state.busy)}
        </div>
        <p class="va-help">${proposal.title==='Review fictional prescription'||proposal.manual?'Review the fields and confirm explicitly on screen.':'You can ask for a change or respond by speaking.'}</p>
      </article>`:hasResult?html`<article class="va-card">
        <h3>${optionList?'Available appointments':message.receipt?'Saved to clinic records':message.heading||'Result'}</h3>
        <p>${message.text}</p>${items(message.rows)}${optionList}
        ${message.receipt?html`<div class="ai-receipt">Reference ${message.receipt.recordId ?? 'available in the record'}</div>`:''}
        ${!evaluator&&knownLink(message.link)?html`<a class="ai-link" href="${message.link}" target="_top">Open in dashboard ↗</a>`:''}
      </article>`:html`<p class="va-empty">${evaluator?guide.description:'Appointments, records and action previews will appear here as you speak.'}</p>
        <div class="ai-options" aria-label="Suggested requests">${(state.draft?[state.draft]:evaluator?guide.first:prompts[state.profile.role]||[]).map(starter)}</div>`}
      ${demoNext(last)}
    </section>
  </div>`;
}

function knowledgeEditor() {
  return html`<section class="ai-settings">
    <h1>Clinic knowledge</h1><p>Publish verified information that patients can ask for.</p>
    <form id="ai-knowledge">
      <label>Topic<select name="kind">${sections.map(k=>html`<option value="${k}">${labels[k]}</option>`)}</select></label>
      <label>Language<select name="locale">${langs.map(([k,l])=>html`<option value="${k}">${l}</option>`)}</select></label>
      <label>Approved wording<textarea name="value" maxlength="1200" rows="5" placeholder="Enter a verified clinic fact. Leave blank to remove the selected entry."></textarea></label>
      <button class="ai-button ai-primary" type="submit" ${state.busy?'disabled':''}>Save approved information</button>
    </form>
    <h2>Published facts</h2>
    ${state.entries.length?items(state.entries.map(e=>({label:`${labels[e.kind]} · ${e.locale}`,value:e.value}))):html`<p>No facts have been published yet.</p>`}
  </section>`;
}

function render({tail=false,restoreDraft=false}={}) {
  if(!state.profile) return;
  const feed=root.querySelector('#ai-feed');
  const position=feed?.scrollTop||0;
  const selection=root.querySelector('#ai-input')?.selectionStart;
  mount(root,html`<div class="ai-layout ${state.mobileList?'ai-list-open':''}">
    <aside class="ai-sidebar" aria-label="Conversations">
      <a class="ai-brand" href="${back}" target="_top"><img src="/icons/bharat-doctor-symbol.png" alt=""><span>Bharat Doctor AI</span></a>
      ${button('New chat','new','ai-button ai-primary ai-new',state.busy)}
      ${state.profile.role==='owner'&&!evaluator?button('Clinic knowledge','settings'):''}
      <div class="ai-section-label">${state.archived?'Archived conversations':'Recent conversations'}</div>
      <div class="ai-conversations">${state.threads.filter(t=>!!t.archived===state.archived).map(t=>html`
        <button type="button" data-act="open" data-value="${t.id}" aria-current="${state.detail?.thread.id===t.id?'page':'false'}" ${state.busy?'disabled':''}>${t.title}</button>`)}</div>
      ${button(state.archived?'Show recent':'Show archived','archived','ai-button ai-light')}
      ${state.detail?button('Read transcript','transcript','ai-button ai-light'):''}
      ${button('Return to conversation','list','ai-button ai-light')}
      <a class="ai-back" href="${back}" target="_top">← Return to dashboard</a>
    </aside>
    <main class="ai-main ${state.mode==='voice'?'va-main':''}">
      <header class="ai-header"><button class="ai-button ai-mobile" type="button" data-act="list">History</button>
        <div><strong>${evaluator?guide.name:state.settings?'Clinic knowledge':state.detail?.thread.title||'Bharat Doctor AI'}</strong>
          <p>${evaluator?'Fictional evaluator':roles[state.profile.role]}</p></div>
        ${(evaluator||panel||state.mode==='text')?html`<div class="ai-header-actions">${state.mode==='text'?button('Voice mode','mode','ai-button ai-light'):''}${button('Help & Learn','help','ai-button ai-light')}</div>`:''}
        ${state.detail&&!state.settings&&!evaluator&&!panel?html`<div class="ai-header-actions">${button('Rename','rename','ai-button ai-light',state.busy)}
          ${button(state.detail.thread.archived?'Restore':'Archive','archive','ai-button ai-light',state.busy)}
          ${button('Delete','remove','ai-button ai-light',state.busy)}</div>`:''}
      </header>
      ${state.rename?html`<form id="ai-rename" class="ai-inline"><input name="title" aria-label="Conversation title" maxlength="64" value="${state.detail.thread.title}" required>
        <button class="ai-button ai-primary">Save</button>${button('Cancel','closeRename')}</form>`:''}
      ${state.removing?html`<div class="ai-inline"><span>Delete this conversation and its messages?</span>${button('Delete conversation','delete','ai-button ai-danger')}${button('Keep it','keep')}</div>`:''}
      ${state.error?html`<div class="ai-error" role="alert">${state.error}</div>`:''}
      ${demoHelp()}
      ${state.settings?knowledgeEditor():state.mode==='voice'?voicePanel():messages()}
      ${!state.settings&&state.mode==='text'?html`<footer class="ai-compose">
        <div class="ai-status" role="status">${state.listening?'Listening… pause to send.':state.busy?'Working on your request…':state.audioPlaying?'Speaking…':state.speaking?'Preparing voice reply…':state.detail?.thread.archived?'Restore this conversation to continue.':''}</div>
        <form id="ai-compose"><textarea id="ai-input" aria-label="Message" maxlength="2000" rows="2" placeholder="Ask Bharat Doctor AI…"
          ${state.detail?.thread.archived?'disabled':''}>${state.draft}</textarea>
          ${state.listening?button('Finish recording','finish','ai-button'):state.speaking?button('Stop audio','stop','ai-button'):
            button(evaluator&&!state.profile.voice.stt?'Voice unavailable':'Speak','mic','ai-button',state.busy || state.detail?.thread.archived || !state.profile.voice.stt)}
          <button type="submit" class="ai-button ai-primary" ${state.busy||state.listening||state.detail?.thread.archived?'disabled':''}>Send</button>
        </form>
      </footer>`:''}
    </main>
  </div>`);
  const next=root.querySelector('#ai-feed');
  if(next) next.scrollTop=state.mode==='text'&&tail?next.scrollHeight:position;
  if(restoreDraft) {
    const field=root.querySelector('#ai-input');
    field?.focus();
    if(selection!=null) field?.setSelectionRange(selection,selection);
  }
}

function stop() {
  audioEpoch++;
  speechRequest?.abort();
  speechRequest=null;
  playback.stop();
  state.speaking=false;
  state.audioPlaying=false;
}

function pauseCall() {
  state.activeCall=false;
  captureEpoch++;
  recorder.release();
  state.listening=false;
  training=false;
  stop();
}

async function threads() {
  state.profile=await api(base);
  state.threads=state.profile.threads;
}
async function open(id,detail) {
  if(state.busy) return;
  pauseCall();
  state.error='';
  lastClip=null;
  state.detail=detail || await api(base+'/threads/'+id);
  state.draft='';
  state.settings=false;
  state.mobileList=false;
  const url=new URL(location.href);
  url.searchParams.set('thread',id);
  history.replaceState(null,'',url);
  render({tail:true});
}
async function newThread() {
  const thread=await api(base+'/threads',{method:'POST'});
  state.threads=[thread,...state.threads];
  state.detail={thread,messages:[],proposal:null};
  state.settings=false;
  state.archived=false;
  return thread.id;
}

async function speak(messageId, auto=false) {
  if(!state.profile.voice.tts||!state.detail||state.muted) return;
  stop();
  const epoch=audioEpoch;
  const id=state.detail.thread.id;
  const reply=state.detail.messages.findLast(message=>message.speaker==='assistant');
  const targetId=messageId ?? reply?.id;
  const proposal=targetId===reply?.id && state.detail.proposal;
  const key=`${id}/${targetId}/${proposal?.id || ''}`;
  if(!targetId) return;
  lastPlayed=targetId;
  state.error='';
  state.speaking=true;
  render({tail:true});
  const controller=new AbortController();
  speechRequest=controller;
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(SPEECH_REQUEST_TIMEOUT_MS)]);
  let audio=lastClip?.key===key?lastClip.audio:null;
  let played=false;
  try {
    if(!audio) {
      const ticket=await api(base+'/threads/'+id+'/speech',{ method:'POST',body:{messageId},signal });
      if(ticket.speechTicket && epoch===audioEpoch) {
        const response=await api(base+'/speech/'+ticket.speechTicket,{method:'POST',signal});
        audio=response.audio;
      }
    }
    if(audio && epoch===audioEpoch) {
      lastClip={key,audio};
      played=await playback.play(audio,()=>{
        if(epoch!==audioEpoch) return;
        state.audioPlaying=true;
        render({tail:true});
      });
    }
  } catch { /* typed result stays available */ }
  finally { if(speechRequest===controller) speechRequest=null; }
  if(epoch!==audioEpoch) return;
  state.speaking=false;
  state.audioPlaying=false;
  if(!played) state.error=audio?'Audio could not start. Tap Listen to play the reply.':'The voice reply could not be generated. Tap Listen to retry or read the response.';
  render({tail:true});
  const followUp=proposal || reply?.content.options?.length || reply?.content.rows?.length ||
    /[?？]$/.test(reply?.content.text?.trim()||'');
  if(played && auto && state.activeCall && followUp && !reply?.content.receipt &&
    proposal?.title!=='Review fictional prescription' && state.detail.thread.id===id && !document.hidden) void listen();
}

async function submit(input) {
  if(state.busy||!input) return;
  stop();
  state.busy=true;
  state.error='';
  const raw=input instanceof Blob;
  render();
  let succeeded=false;
  try {
    const id=state.detail?.thread.id || await newThread();
    const {revision}=state.detail.thread;
    const proposalId=state.detail.proposal?.id;
    const requestId=crypto.randomUUID();
    const language=evaluator?{'X-Demo-Language':guideLanguage}:{};
    const headers=raw?{...language,'Content-Type':'audio/wav','X-Turn-Id':requestId,'X-Thread-Revision':String(revision),
      ...(proposalId?{'X-Proposal-Id':proposalId}:{})}:language;
    state.detail=await api(base+'/threads/'+id+'/turns',raw?{method:'POST',raw:input,headers}:{
      method:'POST',headers,body:{text:input,requestId,revision,proposalId}
    });
    notifyParent(state.detail);
    state.draft='';
    const url=new URL(location.href);url.searchParams.set('thread',id);
    history.replaceState(null,'',url);
    succeeded=true;
    await threads();
  } catch(error) {
    state.error=error.message;
    if(error.status===409 && state.detail) state.detail=await api(base+'/threads/'+state.detail.thread.id).catch(()=>state.detail);
  } finally {
    state.busy=false;
    render({tail:true,restoreDraft:!raw});
  }
  if(succeeded && raw && state.activeCall) void speak(null,true);
}

async function listen() {
  if(state.busy||state.listening||!state.profile.voice.stt) return;
  stop();
  const capture=++captureEpoch;
  state.listening=true;
  state.error='';
  render();
  try {
    const captured=await recorder.listen();
    if(capture!==captureEpoch||captured.cancelled) return;
    state.listening=false;
    if(captured.silent) { state.error='No speech was detected. Try again or type your message.'; render(); return; }
    await submit(captured.wav);
  } catch(error) {
    if(capture!==captureEpoch) return;
    state.listening=false;
    state.error=error.message || 'Microphone unavailable. Type your message instead.';
    render();
  }
}

async function practice() {
  if (state.busy||state.listening||!state.profile.voice.stt) return;
  playback.unlock();
  stop();
  training=true;
  state.listening=true;
  state.error='';
  practiceResult='Say a fictional clinic request, then pause.';
  render();
  try {
    const captured=await recorder.listen();
    if (!training || captured.cancelled) return;
    state.listening=false;
    if (captured.silent) { practiceResult='No speech was detected. Try again or continue with text.';return; }
    state.busy=true;
    render();
    const signal=AbortSignal.timeout(SPEECH_REQUEST_TIMEOUT_MS);
    const result=await api(base+'/practice',{method:'POST',raw:captured.wav,headers:{'Content-Type':'audio/wav'},signal});
    practiceResult='Microphone heard: '+result.heard;
    if (training && result.speechTicket) {
      const output=await api(base+'/speech/'+result.speechTicket,{method:'POST',signal});
      if (training && output.audio) {
        const played=await playback.play(output.audio,()=>{practiceResult='Microphone heard: '+result.heard+' · Test audio is playing.';render();});
        practiceResult='Microphone heard: '+result.heard+(played?' · Test playback completed.':' · Playback needs another try.');
      }
    }
  } catch (error) {
    if (training) practiceResult=error.message+' You can continue with text.';
  } finally {
    training=false;
    state.busy=false;
    state.listening=false;
    recorder.release();
    render();
  }
}

async function mutate(path,method,body) {
  state.busy=true;
  state.error='';
  if(state.listening) pauseCall(); else stop();
  render();
  try {
    const result=await api(path,{method,body});
    if(result.thread) state.detail=result;
    notifyParent(result);
    await threads();
    return result;
  } catch(error) {
    state.error=error.message;
    if(error.status===409 && state.detail) state.detail=await api(base+'/threads/'+state.detail.thread.id).catch(()=>state.detail);
    return null;
  } finally {
    state.busy=false;
    render({tail:true});
  }
}

root.addEventListener('input',event=>{
  if(event.target.id==='ai-input') state.draft=event.target.value;
});
root.addEventListener('change',event=>{
  if(event.target.id!=='ai-preferred-language') return;
  guideLanguage=event.target.value;
  try { sessionStorage.setItem(preferenceKey,guideLanguage); } catch { /* browser storage is optional */ }
});
root.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['ai-compose','ai-rename','ai-knowledge','ai-vitals-edit'].includes(form.id)) return;
  event.preventDefault();
  if(form.id==='ai-compose') return submit(form.querySelector('#ai-input').value.trim());
  const fields=Object.fromEntries(new FormData(form));
  if(form.id==='ai-vitals-edit') {
    const bp=fields.bp_sys&&fields.bp_dia?`BP ${fields.bp_sys}/${fields.bp_dia}`:'';
    if (Boolean(fields.bp_sys)!==Boolean(fields.bp_dia)) {
      state.error='Enter both blood pressure numbers to update the preview.';
      render();
      return;
    }
    const terms=VITAL_FIELDS.filter(([key])=>!key.startsWith('bp_')&&fields[key]!=='')
      .map(([key,label,unit])=>`${label} ${fields[key]} ${unit}`);
    return submit([bp,...terms].filter(Boolean).join(', '));
  }
  if(form.id==='ai-rename') {
    state.rename=false;
    const thread=await mutate(base+'/threads/'+state.detail.thread.id,'PATCH',fields);
    if(thread?.id) await open(thread.id);
  } else {
    const result=await mutate(base+'/knowledge','PUT',fields);
    if(result) { state.entries=result.entries; render(); }
  }
});
root.addEventListener('click',async event=>{
  if (panel&&event.target.closest('a[target="_top"]')) {
    pauseCall();
    window.parent.postMessage({type:'bd-assistant-close'},location.origin);
  }
  const button=event.target.closest('[data-act]');
  if(!button) return;
  const action=button.dataset.act;
  const value=button.dataset.value;
  const detail=state.detail;
  const route=detail&&base+'/threads/'+detail.thread.id;
  try {
    if(action==='new') {
      if(state.busy) return;
      state.busy=true;
      pauseCall();
      render();
      let id;
      try { id=await newThread(); }
      finally { state.busy=false; }
      await open(id,state.detail);
      return;
    }
    if(action==='open') { await open(value); return; }
    if(action==='starter') {
      guideOpen=prepOpen=false;
      await submit(value);
      return;
    }
    if(action==='preferences'||action==='help') {
      prepOpen=action==='preferences';
      guideOpen=action==='help';
      render();
      root.querySelector('#ai-preferred-language')?.focus();
      return;
    }
    if(action==='close-help') {
      if(training) { training=false;recorder.cancel();stop(); }
      prepOpen=guideOpen=false;
      render({restoreDraft:true});
      return;
    }
    if(action==='practice') { await practice();return; }
    if(action==='stop-practice') {
      training=false;
      recorder.cancel();
      stop();
      state.listening=false;
      practiceResult='Practice stopped. You can retry or continue with text.';
      render();
      return;
    }
    if(action==='transcript') {
      pauseCall();
      state.mode='text';
      state.mobileList=false;
      render({tail:true});
      return;
    }
    if(action==='mode') {
      pauseCall();
      state.mode=state.mode==='voice'?'text':'voice';
      render({restoreDraft:state.mode==='text'});
      return;
    }
    if(action==='captions') { state.captions=!state.captions; render(); return; }
    if(action==='mute') { state.muted=!state.muted; if(state.muted) stop(); render(); return; }
    if(action==='end-call') {
      pauseCall();
      if(panel) window.parent.postMessage({type:'bd-assistant-close'},location.origin);
      else render();
      return;
    }
    if(action==='replay-latest') {
      playback.unlock();
      if(state.listening) pauseCall();
      await speak();
      return;
    }
    if(action==='mic') { playback.unlock(); state.activeCall=true; await listen(); return; }
    if(action==='finish') { recorder.stop(); return; }
    if(action==='stop'||action==='replay'&&state.speaking&&lastPlayed===Number(value)) { stop(); render(); return; }
    if(action==='replay') {
      playback.unlock();
      recorder.cancel();
      state.listening=false;
      await speak(Number(value));
      return;
    }
    if(action==='choose') { await mutate(route+'/options','POST',{index:Number(value),revision:detail.thread.revision,requestId:crypto.randomUUID()}); return; }
    if(action==='confirm'||action==='cancel') {
      await mutate(route+'/proposals/'+detail.proposal.id+'/decision','POST',{decision:action,revision:detail.thread.revision});
      return;
    }
    if(action==='approve-draft') {
      await mutate(route+'/proposals/'+detail.proposal.id+'/decision','POST',{decision:'confirm',reviewed:true,revision:detail.thread.revision});
      return;
    }
    if(action==='archive') {
      const updated=await mutate(route,'PATCH',{archived:!detail.thread.archived});
      if(updated) await open(updated.id);
      return;
    }
    if(action==='delete') {
      const result=await mutate(route,'DELETE');
      if(result) { state.detail=null;state.removing=false; const url=new URL(location.href);url.searchParams.delete('thread');history.replaceState(null,'',url);render(); }
      return;
    }
    if(action==='settings') {
      stop(); recorder.cancel();state.listening=false;
      state.entries=(await api(base+'/knowledge')).entries;
      state.settings=true;state.mobileList=false;
    }
    if(action==='list') {
      pauseCall();
      state.mobileList=!state.mobileList;
    }
    if(action==='archived') state.archived=!state.archived;
    if(action==='rename'||action==='closeRename') state.rename=action==='rename';
    if(action==='remove'||action==='keep') state.removing=action==='remove';
    render();
  } catch(error) {
    state.error=error.message;
    render();
  }
});
window.addEventListener('pagehide',pauseCall);

if (!panel) location.replace(back);
else try {
  try { await threads(); }
  catch(error) {
    if(!evaluator||error.status!==401) throw error;
    await api(base+'/start',{method:'POST',body:{}});
    await threads();
  }
  const id=new URLSearchParams(location.search).get('thread');
  if(id && (!evaluator||state.threads.some(thread=>thread.id===id))) await open(id);
  else render();
  frameInitialized=true;
  applyParentLaunch();
} catch(error) {
  mount(root,html`<main class="ai-loading"><h1>Bharat Doctor AI</h1><p>${error.message}</p><a href="${back}" target="_top">Back to workspace</a></main>`);
}
