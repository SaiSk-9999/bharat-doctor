import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

process.env.SARVAM_API_KEY = 'synthetic-patient-provider-key';
const { default: routes } = await import('../src/routes/patient.js');
const { seed } = await import('../src/seed.js');
const { one } = await import('../src/db.js');
seed();
const app = express();
app.use(express.json());
app.use('/api/patient', routes);
app.use((err, req, res, next) => res.status(err.status || 500).json({ code: err.code, error: err.message }));
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));

const fetchLocal = globalThis.fetch;
let transcript, language, unavailable = false;
const synthesis = [];
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith('sarvam.ai/speech-to-text')) {
    return unavailable ? new Response('unavailable', { status: 503 }) :
      Response.json({ transcript, language_code: language });
  }
  if (String(url).endsWith('sarvam.ai/text-to-speech')) {
    const input = JSON.parse(options.body);
    assert.ok(input.language_code);
    assert.equal(input.target_language_code, undefined);
    synthesis.push(input);
    return Response.json({ audios: ['UklGRgAAAAA='] });
  }
  return fetchLocal(url, options);
};
test.after(() => { globalThis.fetch = fetchLocal; server.close(); });
const base = `http://127.0.0.1:${server.address().port}/api/patient`;
async function device() {
  const auth = await fetchLocal(base + '/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.ok(auth.ok, await auth.clone().text());
  const cookie = auth.headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  return async (path, body, expected = 200) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetchLocal(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, 'Content-Type': raw ? 'audio/wav' : 'application/json' },
      body: raw || body === undefined ? body : JSON.stringify(body),
    });
    const out = await res.json();
    assert.equal(res.status, expected, JSON.stringify(out));
    return out;
  };
}
test('patient booking keeps the offer across languages, speaks each confirmed result, and recovers a duplicate', async () => {
  const request = await device();
  const other = await device();
  const audio = Buffer.from('audio fixture');
  async function say(path, text, lang) {
    transcript = text; language = lang;
    return request(path, audio);
  }
  const proposal = await say('/ask?audio=deferred', 'Book an appointment with Dr. Rao', 'en-IN');
  assert.ok(proposal.offerId && proposal.proposals.length > 1);
  assert.equal(synthesis.length, 0, 'result returns before TTS');
  const speechPath = '/voice/speech/' + proposal.speechTicket;
  assert.equal((await other(speechPath, {})).audio, null);
  assert.ok((await request(speechPath, {})).audio);
  const reply = (pick = '') => '/ask/reply?audio=deferred&offer=' + proposal.offerId + '&selected=' + pick;
  const first = await say(reply(), 'మొదటిది', 'te-IN');
  assert.deepEqual(first.choice, { kind: 'select', index: 0 });
  assert.ok((await request('/voice/speech/' + first.speechTicket, {})).audio);
  assert.equal(synthesis.at(-1).language_code, 'te-IN');
  const correction = await say(reply(0), 'दूसरा', 'hi-IN');
  assert.deepEqual(correction.choice, { kind: 'select', index: 1 });
  assert.ok((await request('/voice/speech/' + correction.speechTicket, {})).audio);
  assert.equal(synthesis.at(-1).language_code, 'hi-IN');
  const ambiguous = await say(reply(1), 'yes?', 'en-IN');
  assert.equal(ambiguous.choice.kind, 'unclear');
  assert.equal((await request('/today')).appointments.length, 0);
  unavailable = true;
  assert.equal((await say(reply(1), 'ಸರಿ', 'kn-IN')).providerDown, true);
  unavailable = false;
  assert.equal((await say(reply(1), 'ಹೌದು', 'kn-IN')).choice.kind, 'confirm');
  const { doctorId, date, time } = proposal.proposals[1];
  const input = { doctorId, date, time, via: 'voice', offerId: proposal.offerId };
  assert.equal((await request('/book', { ...input, time: '00:00' }, 409)).code, 'booking_offer_expired');
  const booked = await request('/book?audio=deferred&lang=kn-IN', input);
  assert.ok((await request('/voice/speech/' + booked.speechTicket, {})).audio);
  assert.equal(synthesis.at(-1).language_code, 'kn-IN');
  assert.equal((await request('/book', { ...input, recover: true })).appointment.id, booked.appointment.id);
  assert.equal(one('SELECT COUNT(*) AS n FROM appointments WHERE id=? AND time=?', booked.appointment.id, time).n, 1);
});
