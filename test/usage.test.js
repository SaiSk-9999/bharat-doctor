// Daily provider caps for a public demo link (src/usage.js).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DAILY_LLM_LIMIT = '2';
process.env.DAILY_STT_LIMIT = '';
const { allow, usageToday } = await import('../src/usage.js');

test('USAGE-001 a daily cap stops calls once used up; an unset cap is unlimited', () => {
  assert.equal(allow('llm'), true);
  assert.equal(allow('llm'), true);
  assert.equal(allow('llm'), false, 'third LLM call is refused, so callers fall back to rules');
  for (let i = 0; i < 50; i++) assert.equal(allow('stt'), true);
  const u = usageToday();
  assert.equal(u.used.llm, 2);
  assert.equal(u.limits.stt, 0);
});
