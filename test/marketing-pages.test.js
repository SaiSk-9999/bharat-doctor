import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('the landing page links to real workspaces and does not embed the illustrated agent', () => {
  const home = read('index.html');
  assert.doesNotMatch(home, /<video\b|\.mp4|id="reg-form"|id="story-complete"|relay-hero-phone|relay-replay|js\/relay\.js|href="\/experience"/);
  for (const href of ['/register','/explore#demo-section','/explore#faq','/staff','/app#/demo','/kiosk']) assert.ok(home.includes('href="'+href+'"'), href);
  assert.match(read('explore.html'), /id="demo-section"/);
  assert.doesNotMatch(read('explore.html'), /href="\/experience"/);
  assert.match(read('explore.html'), /id="faq"/);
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

test('the private story still uses shared handset assets without appearing on the landing page', () => {
  const home=read('index.html'), relay=read('js/relay.js'), css=read('css/phone-hardware.css');
  assert.doesNotMatch(home,/relay-hero-phone|bd-handset-hardware|phone-hardware\.css/);
  assert.match(relay,/relay-phone bd-handset/);
  assert.match(relay,/bd-handset-hardware/);
  assert.match(css,/aspect-ratio: 9 \/ 19\.5/);
});
