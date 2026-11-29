import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = (file) => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');

test('Every entry page and install manifest uses the shared Bharat Doctor identity', () => {
  for (const page of ['index.html', 'register.html', 'explore.html', 'staff.html', 'app.html', 'kiosk.html', 'founder.html']) {
    assert.match(read(page), /href="\/icons\/icon-192\.png"/);
    assert.doesNotMatch(read(page), /href="\/icons\/icon\.svg"/);
  }
  for (const page of ['index.html', 'register.html', 'explore.html']) {
    assert.match(read(page), /class="brand"[^>]*><img src="\/icons\/bharat-doctor-symbol\.png"[^>]*><b>Bharat Doctor<\/b>/);
  }
  for (const manifest of ['app.webmanifest', 'kiosk.webmanifest']) {
    const m = JSON.parse(read(manifest));
    assert.match(m.name, /Bharat Doctor/);
    for (const icon of m.icons) {
      const file = new URL('../public' + icon.src, import.meta.url);
      const png = readFileSync(file);
      const [width, height] = icon.sizes.split('x').map(Number);
      assert.equal(png.readUInt32BE(16), width);
      assert.equal(png.readUInt32BE(20), height);
    }
  }
});
test('Shared brand artwork and voice module are included in the offline app shell', () => {
  for (const file of ['icons/bharat-doctor-logo.png', 'icons/bharat-doctor-symbol.png', 'js/voice-visual.js']) {
    assert.ok(existsSync(new URL('../public/' + file, import.meta.url)));
    assert.ok(read('sw.js').includes('/' + file));
  }
  assert.match(read('css/experience.css'), /kiosk \.k-identity::before[^}]*bharat-doctor-symbol\.png/);
  for (const module of ['staff', 'patient', 'command']) {
    assert.match(read('js/' + module + '.js'), /from '\.\/voice-visual\.js'/);
  }
});
