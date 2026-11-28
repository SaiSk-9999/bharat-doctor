// "Call these patients": people affected by a change who don't use the app yet.
import { api, html, mount, ic, delegate, toast, toastError, busy, ago, fmtPhone, LANG_LABEL } from './core.js';

let el;
export default {
  async render(root) {
    el = root;
    delegate(root, {
      done: (b) => busy(b, async () => {
        try { await api(`/api/calls/${b.dataset.id}/done`, { method: 'POST' }); toast('Marked as called.', 'success'); draw(); } catch (err) { toastError(err); }
      }),
    });
    await draw();
  },
  onChange: (e) => (['calls', 'appointments', 'resync'].includes(e.type) ? draw() : null),
  destroy() { el = null; },
};
async function draw() {
  let calls = [];
  try { ({ calls } = await api('/api/calls')); } catch (err) { if (el) mount(el, html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`); return; }
  if (!el) return;
  mount(el, html`<p class="muted" style="margin-bottom:14px">These patients had a booking change but haven't opened the patient app, so they can't see the notice. Phone them, then tick them off.</p>
    ${calls.length ? html`<div class="card">${calls.map((c) => html`<div class="q-row"><span class="avatar sm" style="background:var(--caution)">${ic('phone', 's')}</span>
      <div style="min-width:0"><div class="who-line"><b>${c.patient}</b><span class="small muted">${LANG_LABEL[c.lang]} speaker · ${ago(c.created_at)}</span></div>
        <div class="small" style="margin-top:4px">${c.message}</div></div>
      <div class="act"><a class="btn sm" href="tel:${c.phone}">${ic('phone', 's')} ${fmtPhone(c.phone)}</a><button class="btn sm primary" data-act="done" data-id="${c.id}">${ic('check', 's')} Called</button></div></div>`)}</div>`
    : html`<div class="card"><div class="empty">${ic('checkCircle')}<h3>No calls to make</h3><p>Everyone affected has the update in their app.</p></div></div>`}`);
}
