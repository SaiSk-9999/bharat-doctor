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
