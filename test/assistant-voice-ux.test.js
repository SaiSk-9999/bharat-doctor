import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder } from '../public/js/voice.js';

test('closing a voice session while microphone permission is pending releases the late stream instead of recording', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let allow, stopped = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: () => new Promise(resolve => { allow = resolve; }) } } });
  try {
    const rec = createRecorder();
    const listen = rec.listen();
    rec.release();
    allow({ getTracks: () => [{ stop: () => stopped++ }] });
    assert.deepEqual(await listen, { wav: null, silent: true, cancelled: true });
    assert.equal(stopped, 1);
    assert.equal(rec.active, false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});
