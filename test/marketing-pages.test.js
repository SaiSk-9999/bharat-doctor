import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('the public experience ends with the receipt and links to a dedicated registration page', () => {
  const home=read('index.html');
  assert.doesNotMatch(home, /<video\b|\.mp4|id="reg-form"|id="register"|id="demo-section"/);
  assert.match(home, /id="story-complete"/);
  assert.match(home, /id="relay-replay"/);
  assert.equal([...home.matchAll(/href="\/register"/g)].length,3);
  assert.match(home, /href="\/explore#faq"/);
  assert.match(read('explore.html'), /id="demo-section"/);
  assert.match(read('explore.html'), /id="faq"/);
  assert.match(read('experience.html'), /href="\/register"/);
  assert.match(read('js/guided.js'), /href="\/register"/);
});

test('registration preserves the lead fields, consent, API and success state', () => {
  const page=read('register.html');
  assert.match(page,/id="reg-form"/);
  for (const field of ['clinic_name','contact_name','mobile','city','locality','doctors','daily_patients','contact_pref','email','specialty','current_software','languages','best_time','message','consent','website']) {
    assert.match(page,new RegExp('name="'+field+'"'),field);
  }
  assert.match(page,/src="\/js\/clinic-registration\.js"/);
  assert.match(read('js/clinic-registration.js'), /fetch\('\/api\/leads'/);
  assert.match(read('js/clinic-registration.js'), /started_at: startedAt/);
  assert.match(read('js/clinic-registration.js'), /data\.ref/);
  assert.match(read('js/landing.js'), /location\.hash === '#register'/);
});

test('portraits are separate from the story copy and load lazily', () => {
  const relay=read('js/relay.js');
  assert.match(relay,/class="relay-portrait-frame"/);
  assert.equal([...relay.matchAll(/loading="lazy" decoding="async"/g)].length,2);
  assert.match(read('css/relay.css'), /\.landing-home main > \.wrap \{ max-width:none; padding:0; \}/);
});

test('hero and story use shared realistic handset hardware without replacing the functional screen', () => {
  const home=read('index.html'), relay=read('js/relay.js'), css=read('css/phone-hardware.css');
  assert.match(home,/href="\/css\/phone-hardware\.css"/);
  assert.match(home,/relay-hero-phone bd-handset/);
  assert.match(home,/id="bd-handset-hardware"/);
  assert.match(home,/id="bd-handset-status"/);
  assert.match(relay,/relay-phone bd-handset/);
  assert.match(relay,/bd-handset-hardware/);
  assert.match(relay,/bd-handset-status/);
  assert.match(css,/aspect-ratio: 9 \/ 19\.5/);
  assert.match(css,/\.bd-display\s*\{/);
  assert.match(css,/\.relay-chapter:not\(\.is-live\) \.relay-screen\[data-watch-phase="0"\]/);
});
