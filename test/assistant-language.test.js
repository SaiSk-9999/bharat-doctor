import test from 'node:test';
import assert from 'node:assert/strict';
import { speechLocale, localReadIntent } from '../src/assistant-language.js';
import { ask } from '../src/ask.js';
import { seed } from '../src/seed.js';
import { one } from '../src/db.js';
test('conversation follows native script, provider language, code mixing and explicit language switches', ()=>{
  assert.equal(speechLocale('Aaj kitne patients hain?', 'en-IN'),'hi-IN');
  assert.equal(speechLocale('आज कितने मरीज हैं?', 'en-IN'),'hi-IN');
  assert.equal(speechLocale('ఎంత మంది?', 'en-IN'),'te-IN');
  assert.equal(speechLocale('ಎಷ್ಟು ರೋಗಿಗಳು?', 'en-IN'),'kn-IN');
  assert.equal(speechLocale('How many patients are waiting?', 'en-IN','hi-IN'),'en-IN');
  assert.equal(speechLocale('yes', 'en-IN','hi-IN'),'hi-IN');
  assert.equal(speechLocale('Dr. Srinivas Rao', 'en-IN','te-IN'),'te-IN');
  assert.equal(speechLocale('೧೨:೩೦', 'en-IN','te-IN'),'te-IN');
  assert.equal(localReadIntent('आज कितने मरीज इंतजार कर रहे हैं'),'count.waiting');
  assert.equal(localReadIntent('आज कितना कलेक्शन हुआ'),'billing.collections');
  assert.equal(localReadIntent('aaj kitne opd hue'),'report.opd');
});
test('patient answer uses the requested reply language without changing the saved profile', async()=>{
  seed();
  const p=one("SELECT id,lang FROM patients WHERE lang='te-IN' LIMIT 1");
  const result=await ask(p.id,'मेरा अपॉइंटमेंट कब है?', 'hi-IN');
  assert.match(result.text,/[\u0900-\u097f]/u);
  assert.equal(one('SELECT lang FROM patients WHERE id=?',p.id).lang,'te-IN');
  const english=await ask(p.id,'When is my appointment?', 'en-IN');
  assert.match(english.text,/[a-z]/i);
});

test('the four supported locales reach the same scoped read for desk, doctor and owner', async () => {
  seed();
  const { command } = await import('../src/actions.js');
  const { staffVoiceResponse } = await import('../src/assistant.js');
  const prompts = [
    ['How many patients are waiting?', 'en-IN'],
    ['ఎంత మంది వెయిటింగ్ లో ఉన్నారు?', 'te-IN'],
    ['आज कितने मरीज इंतजार कर रहे हैं?', 'hi-IN'],
    ['ಎಷ್ಟು patients ಕಾಯುತ್ತಿದ್ದಾರೆ?', 'kn-IN'],
  ];
  for (const id of [4, 2, 1]) {
    const staff = one('SELECT * FROM staff WHERE id=?', id);
    let previousLang = 'en-IN';
    for (const [text, expected] of prompts) {
      const out = await command(staff, text);
      assert.equal(out.intent, 'count.waiting', staff.role + ' ' + text);
      assert.equal(out.status, 'answer');
      const voice = await staffVoiceResponse(out, staff, false, { text, previousLang });
      assert.equal(voice.speechLang, expected);
      previousLang = expected;
    }
    assert.equal(speechLocale('yes', 'en-IN', previousLang), 'kn-IN');
  }
});

test('kiosk language switching keeps the same intake state and neutral digits keep the locale', async () => {
  seed();
  const { startSession, turn } = await import('../src/intake.js');
  const { session } = startSession('kiosk', 'en-IN');
  const first = await turn(session, { text: 'అవును', sttLang: 'te-IN' });
  assert.equal(first.lang, 'te-IN');
  assert.equal(first.step, 'phone');
  const next = await turn(session, { text: 'मेरा नंबर 123 है', sttLang: 'hi-IN' });
  assert.equal(next.id, first.id);
  assert.equal(next.lang, 'hi-IN');
  assert.equal(next.step, 'phone');
  const digits = await turn(session, { text: '123', sttLang: 'en-IN' });
  assert.equal(digits.id, first.id);
  assert.equal(digits.lang, 'hi-IN');
});
