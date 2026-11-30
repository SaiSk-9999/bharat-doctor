import { api, html, mount, dateLabel, time12, statusBadge, ic, initials, overlay, LANG_LABEL, debounce, toastError } from './core.js';
import { openAppointment, openRegister } from './staff.js';

let active = null;
const personMeta = p => [p.age != null ? p.age + ' years' : '', ({F:'Female',M:'Male',O:'Other',female:'Female',male:'Male',other:'Other'})[p.gender], LANG_LABEL[p.lang]].filter(Boolean).join(' · ');
const mobile = p => p.demoGuest ? 'Demo visitor' : p.phoneLast4 ? 'Mobile ending ' + p.phoneLast4 : 'No mobile number';
function patientDrawer(id) {
  const { el, close } = overlay('drawer', html`<div class="drawer-h"><h2 class="grow">Patient profile</h2><button class="btn ghost icon" data-close aria-label="Close">${ic('x')}</button></div><div class="drawer-b" data-profile><p role="status">Loading patient…</p></div><div class="drawer-f" data-profile-footer></div>`, {label:'Patient profile',wide:true});
  const body = el.querySelector('[data-profile]');
  let person;
  async function load(page=1) {
    try {
      const result = await api('/api/patients/directory/'+id+'?page='+page);
      person = result.person;
      if (!el.isConnected) return;
      mount(body,html`<div class="patient-profile-heading"><span class="directory-avatar">${initials(person.name)}</span><div><h2>${person.name}</h2><p class="muted">${personMeta(person)}</p><p class="small">${person.phone || mobile(person)}</p></div></div>
        <div class="directory-metrics compact"><div><span>Recorded visits</span><b>${result.count}</b></div><div><span>Registered</span><b>${dateLabel(person.createdAt.slice(0,10))}</b></div></div>
        <h3 class="directory-section-title">Visit history</h3>
        ${result.visits.length ? result.visits.map(v=>html`<button class="directory-visit" data-visit="${v.id}"><span class="directory-icon">${ic('calendar')}</span><span class="grow"><b>${dateLabel(v.date)}</b><small>${time12(v.time)} · ${v.doctor}</small></span>${statusBadge(v.status)}${ic('arrowR','s')}</button>`) : html`<div class="directory-empty"><p>No visits yet. Start a new registration for this patient.</p></div>`}
        ${result.count > result.pageSize ? html`<div class="row wrap"><button class="btn" data-page="${result.page-1}" ${result.page===1?'disabled':''}>Previous</button><span class="muted small">Page ${result.page} of ${Math.ceil(result.count/result.pageSize)}</span><button class="btn" data-page="${result.page+1}" ${result.page>=Math.ceil(result.count/result.pageSize)?'disabled':''}>Next</button></div>`:''}`);
      mount(el.querySelector('[data-profile-footer]'),html`<button class="btn" data-close>Close</button><button class="btn primary" data-register>${ic('plus')} Register visit</button>`);
    } catch (err) { if(el.isConnected) mount(body,html`<p role="alert">${err.message}</p><button class="btn" data-page="1">Retry</button>`); }
  }
  el.addEventListener('click',e=>{
    const visit=e.target.closest('[data-visit]'); if(visit){close();openAppointment(Number(visit.dataset.visit));}
    const next=e.target.closest('[data-page]'); if(next && !next.disabled) load(Number(next.dataset.page));
    if(e.target.closest('[data-register]') && person){close();openRegister({patientId:person.id,patientName:person.name,patient:person});}
  });
  load();
}
export default {
  render(root) {
    this.destroy();
    const state = {root, filter:'all', q:'', sort:'recent', page:1, layout:'list', epoch:0, result:null};
    active = state;
    mount(root,html`<div class="directory-page">
      <div class="directory-intro"><div><p class="muted">Search patient records, review visit history, and register appointments.</p></div><button class="btn primary" data-new>${ic('plus')} New patient</button></div>
      <div class="directory-metrics" data-metrics aria-label="Patient overview"><div><span>Total patients</span><b>—</b></div><div><span>Visiting today</span><b>—</b></div><div><span>Returning patients</span><b>—</b></div></div>
      <section class="directory-panel" aria-label="Patient directory"><div class="directory-tools"><div class="directory-search"><span>${ic('search')}</span><input id="patient-search" class="input" placeholder="Search name or mobile number" aria-label="Search patient name or mobile number" autocomplete="off" maxlength="80"><button data-clear class="btn ghost icon" aria-label="Clear search" hidden>${ic('x')}</button></div>
        <div class="directory-tool-end"><label class="small muted">Sort <select class="input" data-sort aria-label="Sort patients"><option value="recent">Newest registered</option><option value="name">Name A–Z</option></select></label><div class="directory-layout" role="group" aria-label="View layout"><button class="btn" data-layout="cards" aria-pressed="false">Cards</button><button class="btn" data-layout="list" aria-pressed="true">List</button></div></div></div>
      <div class="directory-tabs" role="group" aria-label="Patient filters">${[['all','All patients'],['today','Visiting today'],['returning','Returning']].map(([v,l])=>html`<button data-filter="${v}" aria-pressed="${v==='all'}">${l}</button>`)}</div>
      <div class="directory-count"><span class="small muted" data-count aria-live="polite">Loading patients…</span></div><div class="directory-list-head" aria-hidden="true"><span>Patient</span><span>Contact &amp; visits</span><span>Status &amp; profile</span></div>
      <div data-results class="patient-directory-results is-list" aria-busy="true"><div class="skel" style="height:120px"></div></div>
      <div class="directory-pagination" data-pagination></div></section></div>`);
    const results=root.querySelector('[data-results]');
    function display(){
      const d=state.result;
      if(!d)return;
      root.querySelector('[data-metrics]').querySelectorAll('b').forEach((b,i)=>b.textContent=[d.totals.total,d.totals.today,d.totals.returning][i]);
      root.querySelector('[data-count]').textContent=d.count+' patient'+(d.count===1?'':'s')+(state.q?' matching your search':'');
      results.classList.toggle('is-list',state.layout==='list');
      root.querySelector('.directory-list-head').hidden=state.layout!=='list';
      mount(results,d.people.length?d.people.map(p=>html`<button class="directory-patient" data-person="${p.id}" aria-label="Open ${p.name}'s profile"><div class="directory-person"><span class="directory-avatar">${initials(p.name)}</span><span class="grow"><b>${p.name}</b><small>${personMeta(p)||'Profile registered'}</small></span>${ic('arrowR','s')}</div><div class="directory-patient-meta"><span>${ic('smartphone','s')} ${mobile(p)}</span><span>${p.visitCount} visit${p.visitCount===1?'':'s'}</span></div><div class="directory-patient-bottom"><span class="directory-state ${p.visitingToday?'present':''}">${p.visitingToday?'Visiting today':p.visitCount>1?'Returning patient':p.visitCount===0?'New profile':'Registered'}</span><span class="directory-open">View profile ${ic('arrowR','s')}</span></div></button>`):html`<div class="directory-empty">${ic('users','l')}<h3>${state.q||state.filter!=='all'?'No matching patients':'No patients registered yet'}</h3><p class="muted">${state.q||state.filter!=='all'?'Try another name or filter.':'Register the first patient to build the clinic directory.'}</p><button class="btn" ${state.q||state.filter!=='all'?'data-reset':'data-new'}>${state.q||state.filter!=='all'?'Show all patients':'Register a patient'}</button></div>`);
      const max=Math.max(1,Math.ceil(d.count/d.pageSize));
      mount(root.querySelector('[data-pagination]'),max>1?html`<button class="btn" data-page="${d.page-1}" ${d.page===1?'disabled':''}>Previous</button><span class="small muted">Page ${d.page} of ${max}</span><button class="btn" data-page="${d.page+1}" ${d.page===max?'disabled':''}>Next</button>`:'');
    }
    const load=async()=>{
      if(active!==state || root.dataset.view!=='patients')return;
      const epoch=++state.epoch;results.setAttribute('aria-busy','true');
      try {
        const data=await api('/api/patients/directory?'+new URLSearchParams({q:state.q,filter:state.filter,sort:state.sort,page:state.page}));
        if(active!==state || epoch!==state.epoch || root.dataset.view!=='patients')return;
        state.result=data;state.page=data.page;display();
      }catch(err){if(active===state&&epoch===state.epoch)mount(results,html`<div class="directory-empty"><p role="alert">${err.message}</p><button class="btn" data-retry>Retry</button></div>`);}
      finally{if(epoch===state.epoch)results.setAttribute('aria-busy','false');}
    };
    state.load=load;
    const search=root.querySelector('#patient-search'), clear=root.querySelector('[data-clear]');
    const searchLater=debounce(load,200);
    search.oninput=()=>{state.q=search.value.trim();state.page=1;state.epoch++;clear.hidden=!search.value;searchLater();};
    root.querySelector('[data-sort]').onchange=e=>{state.sort=e.target.value;state.page=1;load();};
    state.click=e=>{
      const b=e.target.closest('button'); if(!b)return;
      if(b.matches('[data-new]'))openRegister();
      if(b.matches('[data-person]'))patientDrawer(Number(b.dataset.person));
      if(b.matches('[data-layout]')){state.layout=b.dataset.layout;root.querySelectorAll('[data-layout]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));display();}
      if(b.matches('[data-filter]')){state.filter=b.dataset.filter;state.page=1;root.querySelectorAll('[data-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));load();}
      if(b.matches('[data-page]')){state.page=Number(b.dataset.page);load();}
      if(b.matches('[data-retry]'))load();
      if(b.matches('[data-clear],[data-reset]')){search.value='';clear.hidden=true;state.q='';state.page=1;if(b.matches('[data-reset]')){state.filter='all';root.querySelectorAll('[data-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.filter==='all')));}load();search.focus();}
    };
    root.addEventListener('click',state.click);
    load();
  },
  onChange(event){if(active && ['patient','appointments','resync'].includes(event.type))active.load();},
  destroy(){if(active)active.root.removeEventListener('click',active.click);active=null;}
};
