import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanReferral} from '../src/clean-url.js';
function call(originalUrl,method='GET') {
  let result;const res={setHeader(){},redirect(status,location){result={status,location};}};
  cleanReferral({originalUrl,method},res,()=>{result=null;});return result;
}
test('ChatGPT referral stripped from public entry routes without losing other parameters',()=>{
  for(const p of ['/','/kiosk','/app','/staff','/register','/experience','/explore','/clinic/rao-family-clinic/kiosk'])
    assert.deepEqual(call(p+'?utm_source=chatgpt.com&token=123'),{status:302,location:p+'?token=123'});
  assert.deepEqual(call('/kiosk?utm_source=CHATGPT.COM'),{status:302,location:'/kiosk'});
  for(const p of ['/api/status','/c/key','//evil.com','/kiosk?utm_source=other'])
    assert.equal(call(p+(p.includes('?')?'':'?utm_source=chatgpt.com')),null);
  assert.equal(call('/kiosk?utm_source=chatgpt.com','POST'),null);
});
