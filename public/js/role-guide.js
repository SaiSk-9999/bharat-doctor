// Optional, role-local onboarding. No simulated success, no patient information stored.
import { html, ic } from './core.js';
const steps = {
  desk: [
    ['Find the patient, not the paperwork', 'Open the directory to see registered patients, or create a new registration.', 'Open patients', 'patients'],
    ['Know who is waiting', 'Ask Bharat Doctor for the current queue. The answer comes from the clinic records.', 'Ask Bharat Doctor', 'voice', 'How many patients are waiting?'],
    ['Manage an unexpected delay', 'Say the command below. Review the affected appointments and say yes to confirm; no to cancel.', 'Try a delay command', 'voice', 'Dr. Rao is 30 minutes late'],
    ['Complete the visit', 'Open the billing workspace to issue a bill and independently verify received payments.', 'Open billing', 'billing'],
  ],
  doctor: [
    ['Start with your next patient', 'Ask Bharat Doctor to open your next waiting patient. Only your assigned patients are available.', 'Find next patient', 'voice', 'Open the next patient'],
    ['Review the history', 'Open a consultation and ask what changed since the last visit. If needed, the assistant asks which patient.', 'Ask about the history', 'voice', 'What changed since the last visit?'],
    ['Dictate instead of typing', 'For a fictional demo consultation, say the medicine name, strength, frequency and duration. Review the draft and say yes to save it.', 'Dictate a demo prescription', 'voice', 'Add Dolo 650, 1-0-1, 3 days for this patient'],
    ['You make the final decision', 'Review the saved draft in Consultations. Only the assigned doctor can approve and share it with the patient.', 'Open consultations', 'consult'],
  ],
  owner: [
    ['Understand today at a glance', 'Ask for the OPD report. No register or spreadsheet needed.', 'Ask about today', 'voice', "How many OPD visits today?"],
    ['Know where the queue is building', 'Ask how many patients are waiting and see the live records.', 'Check the queue', 'voice', 'How many patients are waiting?'],
    ['Reconcile actual collections', 'Ask for verified cash and UPI collections, not unverified receipts.', 'Ask about collections', 'voice', 'How much did we collect today?'],
    ['Check the money behind the numbers', 'Open Billing to see bills, outstanding balances and recorded payments.', 'Open billing', 'billing'],
  ],
  patient: [
    ['Book a visit in your own words', 'Tap Bharat Doctor and ask for a visit. Choose an available slot and confirm by voice or text.', 'Book with Bharat Doctor', 'voice', 'I want to book an appointment'],
    ['Know your turn', 'After check-in, ask about the queue and estimated wait. No guarantee of an exact time.', 'Ask about waiting', 'voice', 'How long do I need to wait?'],
    ['Keep your care records together', 'Open your records for doctor-approved prescriptions and reports. You can listen when a prescription is available.', 'Open records', 'visits'],
    ['See upcoming visits', 'Check your appointments and show the check-in QR when you arrive.', 'Open appointments', 'appointments'],
  ],
};
export function guide(role) {
  const list = steps[role];
  let index = 0, hidden = false;
  const key = 'bd-demo-guide-' + role;
  try { hidden = sessionStorage.getItem(key) === 'closed'; } catch {}
  const paint = () => {
    if (hidden) return html`<div class="role-guide-mini"><button class="btn ghost sm" data-act="guideOpen">${ic('help','s')} Show ${role === 'desk' ? 'front desk' : role} walkthrough</button></div>`;
    const [title, desc, label, target, sample] = list[index];
    return html`<section class="role-guide" aria-label="Demo walkthrough">
      <div class="role-guide-heading"><span class="role-guide-tag">${ic('help','s')} GUIDED DEMO · ${index + 1} OF ${list.length}</span><button class="btn ghost icon sm" data-act="guideDismiss" aria-label="Close walkthrough">${ic('x','s')}</button></div>
      <div class="role-guide-progress" aria-hidden="true">${list.map((_,i) => html`<span class="${i <= index ? 'active' : ''}"></span>`)}</div>
      <div class="role-guide-body"><div class="grow"><h3>${title}</h3><p>${desc}</p>${sample ? html`<p class="role-guide-sample">Try saying: “${sample}”</p>` : ''}</div><button class="btn primary" data-act="guideAction" data-target="${target}" data-sample="${sample || ''}">${label} ${ic('arrowR','s')}</button></div>
      <div class="role-guide-footer"><small>Fictional data · Try each action in the actual workspace.</small><span class="grow"></span><button class="btn ghost sm" data-act="guideBack" ${index === 0 ? 'disabled' : ''}>Back</button><button class="btn ghost sm" data-act="guideNext">${index === list.length - 1 ? 'Finish guide' : 'Next tip →'}</button></div>
    </section>`;
  };
  const setHidden = v => { hidden = v; try { sessionStorage.setItem(key, v ? 'closed' : 'open'); } catch {} };
  return { paint, next: () => { if (index === list.length - 1) setHidden(true); else index++; }, back: () => { index = Math.max(0,index-1); }, dismiss: () => setHidden(true), open: () => { index = 0; setHidden(false); } };
}
