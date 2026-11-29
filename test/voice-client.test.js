// VOICE-TEXT-001: a recorded Blob has a .text() method, so voice clients must never show `body.text`
// for audio turns (the command bar used to display "function text() { [native code] }").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const files = ['command', 'kiosk', 'register', 'patient'].map((f) => `public/js/${f}.js`);

test('VOICE-TEXT-001: voice clients only read body.text for typed input', () => {
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const line of src.split('\n')) {
      if (!/body\.text/.test(line) || /text:\s*body\.text/.test(line)) continue; // passing typed text to the API is fine
      assert.match(line, /instanceof Blob|typeof body\.text === 'string'/, `${f}: unguarded body.text -> ${line.trim()}`);
    }
  }
});
