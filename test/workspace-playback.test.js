import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspacePlayback } from '../public/js/workspace-playback.js';

test('gesture-unlocked speech starts and stops reliably, including cancellation during decoding', async (t) => {
  let finishDecode;
  const source = {
    starts:0, stops:0,
    connect() {}, disconnect() {},
    start() { this.starts++; },
    stop() { this.stops++; }
  };
  class AudioContext {
    state = 'suspended';
    async resume() { this.state = 'running'; }
    decodeAudioData() { return new Promise(resolve => { finishDecode=resolve; }); }
    createBufferSource() { return source; }
  }
  t.mock.method(globalThis, 'atob', () => 'wave data');
  globalThis.window = { AudioContext };
  t.after(() => { delete globalThis.window; });
  const playback = createWorkspacePlayback();
  playback.unlock();

  let audible = 0;
  const stale = playback.play('old audio', () => audible++);
  playback.stop();
  finishDecode({});
  assert.equal(await stale, false);
  assert.equal(source.starts, 0);

  const current = playback.play('new audio', () => audible++);
  finishDecode({});
  await Promise.resolve();
  assert.equal(source.starts, 1);
  assert.equal(audible, 1);
  playback.stop();
  assert.equal(await current, false);
  assert.equal(source.stops, 1);

  const completed = playback.play('replay', () => audible++);
  finishDecode({});
  await Promise.resolve();
  source.onended();
  assert.equal(await completed, true);
  assert.equal(audible, 2);
});
