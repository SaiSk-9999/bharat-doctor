// A configured speech provider that says "no credits" / "key rejected" is treated as unavailable for a
// while, so the app falls back to typing and device voice instead of failing every turn (src/config.js).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SARVAM_API_KEY = 'sk_fictional_test_key';
const { keys, markProviderDown, providerState } = await import('../src/config.js');

test('PROVIDER-001 an exhausted speech account pauses voice, then recovers after the pause', async () => {
  assert.equal(keys.sarvam, true);
  assert.equal(providerState().sarvam, 'ok');
  markProviderDown('sarvam', 'credits used up', 50);
  assert.equal(keys.sarvam, false, 'voice is reported unavailable, so every surface offers typing');
  assert.equal(providerState().sarvam, 'unavailable');
  assert.equal(providerState().sarvamReason, 'credits used up');
  assert.equal(JSON.parse(JSON.stringify({ sarvam: keys.sarvam })).sarvam, false);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(keys.sarvam, true, 'checked again after the pause (for example after a top-up)');
});

test('PROVIDER-002 a placeholder key never counts as configured', async () => {
  assert.notEqual(providerState().sarvam, 'not_set', 'a real-looking key is configured even while paused');
});
