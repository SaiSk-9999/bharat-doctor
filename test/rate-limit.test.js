// General /api request throttle, on top of the narrower per-feature limits (Part 0 follow-up: hosting hardening).
import test from 'node:test';
import assert from 'node:assert/strict';
import { requestAllowed, resetRateLimit, rateLimit } from '../src/rateLimit.js';

test('allows up to the per-minute budget, then refuses, per IP independently', () => {
  resetRateLimit();
  const now = Date.now();
  for (let i = 0; i < 120; i++) assert.equal(requestAllowed('1.1.1.1', now + i), true, `request ${i} should be allowed`);
  assert.equal(requestAllowed('1.1.1.1', now + 120), false, 'the 121st request in the window is refused');
  assert.equal(requestAllowed('2.2.2.2', now + 120), true, 'a different IP has its own budget');
});

test('the window resets after 60 seconds', () => {
  resetRateLimit();
  const now = Date.now();
  for (let i = 0; i < 120; i++) requestAllowed('3.3.3.3', now);
  assert.equal(requestAllowed('3.3.3.3', now), false);
  assert.equal(requestAllowed('3.3.3.3', now + 60_001), true);
});

test('middleware: refuses with 429 + Retry-After once over budget, never touches /api/status or an /events stream', () => {
  resetRateLimit();
  const resFor = () => { const h = {}; return { statusCode: 200, setHeader: (k, v) => { h[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, headers: h }; };
  let next;
  for (let i = 0; i < 120; i++) { next = false; rateLimit({ method: 'GET', path: '/api/patient/today', ip: '9.9.9.9' }, resFor(), () => { next = true; }); assert.equal(next, true); }
  const over = resFor();
  let calledNext = false;
  rateLimit({ method: 'GET', path: '/api/patient/today', ip: '9.9.9.9' }, over, () => { calledNext = true; });
  assert.equal(calledNext, false);
  assert.equal(over.statusCode, 429);
  assert.equal(over.body.code, 'rate_limited');
  assert.equal(over.headers['Retry-After'], '60');
  // The same IP, hammered, still reaches /api/status and the SSE route (exempt).
  let statusNext = false;
  rateLimit({ method: 'GET', path: '/api/status', ip: '9.9.9.9' }, resFor(), () => { statusNext = true; });
  assert.equal(statusNext, true);
  let eventsNext = false;
  rateLimit({ method: 'GET', path: '/api/patient/events', ip: '9.9.9.9' }, resFor(), () => { eventsNext = true; });
  assert.equal(eventsNext, true);
});
