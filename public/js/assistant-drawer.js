import { createWorkspacePlayback } from './workspace-playback.js';

const demoRoles = new Set(['patient','desk','doctor','owner','kiosk','onboarding']);
let dialog;
let frame;
let opener;
let changed = false;
let playback;

function ensureDrawer() {
  if (dialog) return;
  dialog = document.createElement('dialog');
  dialog.className = 'bd-assistant-drawer';
  dialog.setAttribute('aria-labelledby','bd-assistant-title');
  dialog.innerHTML = `<header class="bd-drawer-head assistant-dialog-head">
    <div><img src="/icons/bharat-doctor-symbol.png" alt="" width="28" height="28"><h2 id="bd-assistant-title">Bharat Doctor</h2></div>
    <button class="bd-drawer-close" type="button" aria-label="Close assistant">Close</button>
  </header><div class="bd-drawer-body"></div>`;
  dialog.querySelector('button').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    frame?.remove();
    playback?.close();
    playback=null;
    frame=null;
    opener?.focus();
    if (changed) document.dispatchEvent(new Event('bd:assistant-record-saved'));
    changed=false;
  });
  document.body.append(dialog);
}

export function openBharatDoctor(role,{trigger=document.activeElement,evaluation=false,help=false,task='',start=false,run=false,requestHeaders}={}) {
  if (evaluation?!demoRoles.has(role):!['patient','staff','founder'].includes(role)) return;
  ensureDrawer();
  if (dialog.open) return;
  opener=trigger;
  changed=false;
  playback=createWorkspacePlayback();
  if (start) playback.unlock();
  const activeFrame=document.createElement('iframe');
  frame=activeFrame;
  activeFrame.title='Conversation with Bharat Doctor';
  activeFrame.allow='microphone; autoplay';
  activeFrame.bharatDoctorPlayback=playback;
  if (role==='founder'&&typeof requestHeaders==='function') activeFrame.bharatDoctorHeaders=requestHeaders;
  const params=new URLSearchParams({panel:'1',[evaluation?'experience':'role']:role});
  if (help) params.set('help','1');
  if (evaluation) {
    const preferences=new URLSearchParams(location.search);
    const locale=preferences.get('lang');
    if (['en-IN','te-IN','hi-IN','kn-IN'].includes(locale)) params.set('lang',locale);
  }
  activeFrame.addEventListener('load',()=>{
    if (frame!==activeFrame) return;
    activeFrame.contentWindow?.postMessage({type:'bd-assistant-start',text:task,start,run},location.origin);
  });
  activeFrame.src='/workspace?'+params;
  dialog.querySelector('.bd-drawer-body').replaceChildren(activeFrame);
  dialog.showModal();
}

document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-bd-assistant]');
  if (!trigger) return;
  event.preventDefault();
  const task=trigger.dataset.bdTask||'';
  const help=trigger.hasAttribute('data-bd-help');
  openBharatDoctor(trigger.dataset.bdAssistant,{
    trigger,task,help,evaluation:trigger.hasAttribute('data-bd-evaluator'),start:!help&&!task
  });
});

window.addEventListener('message',event=>{
  if (event.origin!==location.origin || event.source!==frame?.contentWindow) return;
  if (event.data?.type==='bd-assistant-saved') changed=true;
  if (event.data?.type==='bd-assistant-close' && dialog?.open) dialog.close();
});
