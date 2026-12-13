// Shared, decorative voice identity. The surrounding controls own all interaction.
// Pulse animation follows the real state class; it never implies a live microphone on its own.
import { html, ic } from './core.js';
const bars = [14,22,11,29,42,66,37,16,52,82,59,27,10,32,58,79,41,20,11,31,48,25,13];
export const voiceWave = () => html`<span class="voice-wave" aria-hidden="true">${bars.map((h,i) => html`<i style="--h:${h}%;--d:${(i % 7) * -0.12}s"></i>`)}</span>`;
export const brandMark = () => html`<img class="bd-symbol" src="/icons/bharat-doctor-symbol.png" alt="" width="40" height="28">`;
export const brandLockup = () => html`<img class="bd-lockup" src="/icons/bharat-doctor-logo.png" alt="Bharat Doctor" width="220" height="57">`;

export function voiceOrb({className='assistant-orb',action,phase,label,disabled=false}) {
  const icon={listening:'stop',thinking:'sparkle',speaking:'volume',fallback:'keyboard'}[phase]||'mic';
  return html`<button type="button" class="${className}" data-act="${action}" aria-label="${label}"
    ${disabled?'disabled':''}>${ic(icon,'xl')}</button>`;
}
