// Shared, decorative voice identity. The surrounding controls own all interaction.
// Pulse animation follows the real state class; it never implies a live microphone on its own.
import { html } from './core.js';
const bars = [14,22,11,29,42,66,37,16,52,82,59,27,10,32,58,79,41,20,11,31,48,25,13];
export const voiceWave = () => html`<span class="voice-wave" aria-hidden="true">${bars.map((h,i) => html`<i style="--h:${h}%;--d:${(i % 7) * -0.12}s"></i>`)}</span>`;
export const brandMark = () => html`<img class="bd-symbol" src="/icons/bharat-doctor-symbol.png" alt="" width="40" height="28">`;
export const brandLockup = () => html`<img class="bd-lockup" src="/icons/bharat-doctor-logo.png" alt="Bharat Doctor" width="220" height="57">`;
