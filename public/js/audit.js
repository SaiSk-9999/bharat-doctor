// Owner-only audit log: who changed what, when, with before/after.
import { api, html, mount, ic, debounce } from './core.js';

let el;
let q = '';
export default {
  async render(root) {
    el = root;
    root.addEventListener('input', debounce((e) => { if (e.target.id === 'au-q') { q = e.target.value; draw(); } }, 250));
    mount(el, html`<div class="stack" style="gap:14px"><div class="row"><div class="field grow" style="max-width:420px"><label class="sr-only" for="au-q">Filter</label>
      <input id="au-q" class="input" placeholder="Filter by person or action, e.g. block, Swathi, rx" value="${q}"></div></div><div id="au-t"></div></div>`);
    await draw();
  },
  onChange: () => draw(),
  destroy() { el = null; },
};
async function draw() {
  let rows = [];
  try { ({ rows } = await api(`/api/audit?q=${encodeURIComponent(q)}`)); } catch (err) { return mount(el.querySelector('#au-t'), html`<div class="banner critical">${ic('alert')}<div>${err.message}</div></div>`); }
  if (!el) return;
  const show = (o) => (o == null ? '' : JSON.stringify(o).replace(/[{}"]/g, '').replace(/,/g, ', ').slice(0, 220));
  mount(el.querySelector('#au-t'), html`<div class="card" style="overflow:auto"><table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Before</th><th>After</th></tr></thead><tbody>
    ${rows.length ? rows.map((r) => html`<tr><td class="num small" style="white-space:nowrap">${new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</td>
      <td><b>${r.actor}</b><br><span class="xs faint">${r.role || ''}</span></td><td><code style="font-size:12.5px">${r.action}</code>${r.entity_id ? html` <span class="xs faint">#${r.entity_id}</span>` : ''}</td>
      <td class="xs muted" style="max-width:260px">${show(r.before)}</td><td class="xs" style="max-width:320px">${show(r.after)}</td></tr>`) : html`<tr><td colspan="5"><div class="empty">Nothing matches.</div></td></tr>`}
  </tbody></table></div>`);
}
