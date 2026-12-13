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

test('endpointing ignores an isolated spike and keeps a short sustained reply', async () => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindow = globalThis.window;
  let processor;
  const audioNode = { connect() {}, disconnect() {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
  } });
  globalThis.window = { AudioContext: class {
    sampleRate = 16000;
    createMediaStreamSource() { return audioNode; }
    createScriptProcessor() { return processor = { ...audioNode }; }
    close() { return Promise.resolve(); }
  } };
  try {
    const recorder = createRecorder();
    const spike = recorder.listen();
    await new Promise(setImmediate);
    const frame = (samples) => processor.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
    const samples = new Float32Array(4096);
    samples.fill(0.5, 0, 320);
    frame(samples);
    recorder.stop();
    assert.equal((await spike).silent, true);
    const speech = recorder.listen();
    await new Promise(setImmediate);
    samples.fill(0.08, 0, 960);
    frame(samples);
    recorder.stop();
    assert.equal((await speech).wav.type, 'audio/wav');
    recorder.release();
  } finally {
    Object.defineProperty(globalThis, 'navigator', navigator);
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
