import { html, mount } from './core.js';

const guides = {
  patient: ['Book a visit, check your turn and find your approved care records.', 'Try booking with a fictional patient.', 'patient'],
  desk: ['Find a patient, record an arrival and manage the queue.', 'Try looking up and checking in a fictional patient.', 'desk'],
  doctor: ['Review your assigned queue, record notes and prepare a prescription draft.', 'Try reviewing a fictional consultation. Final prescription approval is manual.', 'doctor'],
  owner: ['Review workloads, open balances and verified collections.', 'Try checking a fictional clinic’s verified collections.', 'owner'],
  kiosk: ['Register or check in and get a token to show reception.', 'Try registration in the fictional waiting room.', 'kiosk'],
  founder: ['Review registrations and provision an owner after agreeing to a pilot.', 'Practise setup in a fictional clinic. Actual provisioning stays in the protected Founder console.', 'onboarding'],
  onboarding: ['Configure your clinic, doctors, hours and staff.', 'Review the fictional clinic checklist before saving.', 'onboarding'],
};

const languages = [['en-IN', 'English'], ['te-IN', 'తెలుగు'], ['hi-IN', 'हिन्दी'], ['kn-IN', 'ಕನ್ನಡ']];
const key = role => 'bd-learn-' + role;
let dialog;

function preference(role) {
  try { return { step: 0, ...JSON.parse(localStorage.getItem(key(role)) || '{}') }; }
  catch { return { step: 0 }; }
}

function save(role, state) {
  try { localStorage.setItem(key(role), JSON.stringify(state)); } catch { /* usable on shared or restricted devices */ }
}

export function openLearn(role, opener) {
  const [purpose, practice, persona] = guides[role] || guides.onboarding;
  const state = preference(role);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'bd-learn';
    dialog.setAttribute('aria-labelledby', 'bd-learn-title');
    document.body.append(dialog);
  }
  let step = state.finished ? 3 : Math.min(3, Math.max(0, Number(state.step) || 0));
  const show = () => {
    const steps = [
      html`<p>${purpose}</p><p>You can speak or type. The product asks you to review proposed changes before saving.</p>`,
      html`<label>Practice reply language <select name="language">${languages.map(([code, label]) => html`<option value="${code}" ${code === state.language ? 'selected' : ''}>${label}</option>`)}</select></label>
        <label>How to practise <select name="mode"><option value="type" ${state.mode !== 'voice' ? 'selected' : ''}>Type</option><option value="voice" ${state.mode === 'voice' ? 'selected' : ''}>Use voice when I choose Speak</option></select></label>
        <p>Microphone access is optional. When recording, the clip is sent to the speech provider for transcription. Use fictional details during practice. You control microphone permission in your browser.</p>`,
      html`<p>${practice}</p><p>The practice opens in a separate fictional clinic. Speech practice reports a result only after transcription. Actions show a receipt when saved.</p>
        <a class="btn primary" target="_blank" rel="noopener" href="/play?role=${persona}&amp;practice=1&amp;lang=${state.language || 'en-IN'}&amp;mode=${state.mode || 'type'}">Open fictional practice</a>`,
      html`<p>${purpose}</p>
        <details><summary>Use voice or recover from a microphone problem</summary><p>Choose Speak, allow the microphone and pause after your request. If permission or speech is unavailable, type in the same assistant. Use Listen to replay a reply.</p></details>
        <details><summary>Install the patient app</summary><p>In Android Chrome choose Install app or Add to Home screen. In iPhone Safari choose Share, then Add to Home Screen. Installation is optional and secure patient sign-in is still required.</p></details>
        <details><summary>How do I know a task saved?</summary><p>Look for a saved result or receipt and check the linked screen. If an action requires review, read the details before confirming.</p></details>
        <button class="btn" data-learn-step="0">Replay setup</button>`,
    ];
    mount(dialog, html`<div class="bd-learn-head"><h2 id="bd-learn-title">${['Welcome to Bharat Doctor','Choose how to practise','Practise one task','Help & Learn'][step]}</h2>
      <button type="button" data-learn-close class="btn">Close</button></div>
      <div class="bd-learn-body">${steps[step]}</div>
      <footer>${step ? html`<button class="btn" data-learn-step="${step - 1}">Back</button>` : ''}
        <button class="btn" data-learn-close>${step === 3 ? 'Return to workspace' : 'Skip for now'}</button>
        ${step < 3 ? html`<button class="btn primary" data-learn-step="${step + 1}">${step === 2 ? 'Continue to the workspace' : 'Continue'}</button>` : ''}</footer>`);
  };
  dialog.onchange = event => {
    const { name, value } = event.target;
    if (name === 'language' && languages.some(([locale]) => locale === value)) state.language = value;
    if (name === 'mode' && ['type', 'voice'].includes(value)) state.mode = value;
    save(role, state);
  };
  dialog.onclick = event => {
    const control = event.target.closest('button');
    if (control?.hasAttribute('data-learn-close')) return dialog.close();
    const next = control?.getAttribute('data-learn-step');
    if (next == null) return;
    state.step = step = Number(next);
    state.finished = step === 3;
    save(role, state);
    show();
    dialog.querySelector('h2').setAttribute('tabindex', '-1');
    dialog.querySelector('h2').focus();
  };
  dialog.onclose = () => opener?.focus();
  show();
  if (!dialog.open) dialog.showModal();
}

document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-bd-learn]');
  if (trigger && Object.hasOwn(guides, trigger.dataset.bdLearn)) openLearn(trigger.dataset.bdLearn, trigger);
});
