import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFileSync } from 'node:fs';
process.env.SARVAM_API_KEY = 'fictional-sarvam-test-key';
process.env.LLM_API_KEY = '';
const { seed } = await import('../src/seed.js');
const { one } = await import('../src/db.js');
const { default: staff } = await import('../src/routes/staff.js');
const { staffVoiceResponse } = await import('../src/assistant.js');
seed();
const app = express();
app.use(express.json());
app.use('/api', staff);
app.use((err,req,res,next) => res.status(err.status||500).json({code:err.code,error:err.message}));
const server = app.listen(0);
const base = 'http://127.0.0.1:'+server.address().port;
const realFetch = globalThis.fetch;
let transcript = '', sttLocale = 'en-IN', ttsCalls = [], failTts = false;
const fakeAudio = 'UklGRgAAAAA=';
globalThis.fetch = async (url,opts) => {
  if (String(url).endsWith('api.sarvam.ai/speech-to-text')) return new Response(JSON.stringify({transcript,language_code:sttLocale}));
  if (String(url).endsWith('api.sarvam.ai/text-to-speech')) {
    ttsCalls.push(JSON.parse(opts.body));
    return failTts ? new Response('fictional outage',{status:503}) : new Response(JSON.stringify({audios:[fakeAudio]}));
  }
  return realFetch(url,opts);
};
test.after(()=>{ globalThis.fetch=realFetch;server.close(); });
async function login(id,pin){
  const r=await realFetch(base+'/api/staff/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({staffId:id,pin})});
  assert.equal(r.status,200,await r.clone().text());
  const cookie = r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  return async function request(path,body,spoken=false){
    if(spoken) transcript=body;
    const r=await realFetch(base+path,{method:'POST',headers:{cookie,'content-type':spoken?'audio/wav':'application/json'},body:spoken?Buffer.from('fictional audio'):JSON.stringify(body)});
    assert.equal(r.status,200,await r.clone().text());return r.json();
  };
}
test('front desk receives Sarvam output for queue, schedule preview and spoken confirmation; no secret in response',async()=>{
  const call=await login(4,'4444');
  const answer=await call('/api/voice/command','How many patients are waiting?',true);
  assert.equal(answer.status,'answer');assert.equal(answer.audio,fakeAudio);assert.equal(answer.speechProvider,'sarvam');
  assert.ok(answer.speechText);assert.equal(ttsCalls.at(-1).language_code,'en-IN');
  assert.ok(!JSON.stringify(answer).includes('fictional-sarvam-test-key'));
  const preview=await call('/api/voice/command','Dr. Rao is 30 minutes late',true);
  assert.equal(preview.status,'preview');assert.equal(preview.audio,fakeAudio);assert.match(ttsCalls.at(-1).text,/Say yes to confirm or no to cancel/);
  const before=ttsCalls.length;
  const again=await call('/api/voice/command/'+preview.id+'/reply','I am not sure',true);
  assert.equal(again.keep,true);assert.equal(again.audio,fakeAudio);assert.equal(ttsCalls.length,before+1);
  const done=await call('/api/voice/command/'+preview.id+'/reply','yes go ahead',true);
  assert.equal(done.status,'done');assert.equal(done.audio,fakeAudio);
});
test('doctor and owner also use the provider; ordinary typing does not call it', async()=>{
  for(const [id,pin] of [[1,'1111'],[2,'2222']]){
    const call=await login(id,pin);
    const voice=await call('/api/voice/command','How many patients are waiting?',true);
    assert.equal(voice.audio,fakeAudio);assert.equal(voice.speechProvider,'sarvam');
    const before=ttsCalls.length;
    const typed=await call('/api/voice/command',{text:'How many patients are waiting?'});
    assert.equal(typed.audio,undefined);assert.equal(ttsCalls.length,before);
  }
});
test('voice-mode example receives real provider audio; failed provider leaves result usable',async()=>{
  const call=await login(4,'4444');
  const answer=await call('/api/voice/command?voice=1',{text:'How many patients are waiting?'});
  assert.equal(answer.audio,fakeAudio);
  failTts=true;
  try {
    const fallback=await call('/api/voice/command','How many patients are waiting?',true);
    assert.equal(fallback.status,'answer');assert.equal(fallback.audio,null);assert.equal(fallback.speechProvider,'browser-fallback');
    assert.ok(fallback.speechText);
  } finally { failTts=false; }
});
test('Hindi and Hinglish owner questions use Hindi Sarvam speech with the exact DB values, then switch back to English', async()=>{
  const call=await login(1,'1111');
  for (const [query, intent] of [
    ['आज कितने मरीज़ इंतज़ार कर रहे हैं?', 'count.waiting'],
    ['Aaj kitne OPD hue?', 'report.opd'],
    ['आज कितना कलेक्शन हुआ?', 'billing.collections'],
    ['Aaj kitna collection hua?', 'billing.collections'],
  ]) {
    sttLocale = 'en-IN'; // even when the provider mislabels code mixing as English
    const result=await call('/api/voice/command',query,true);
    assert.equal(result.status,'answer');
    assert.equal(result.intent,intent);
    assert.equal(result.speechLang,'hi-IN');
    assert.equal(ttsCalls.at(-1).language_code,'hi-IN');
    assert.match(result.speechText,/[\u0900-\u097f]/u);
    assert.equal(result.audio,fakeAudio);
    if(intent==='billing.collections') assert.ok(result.speechText.includes(result.items[0].value));
  }
  const typed=await call('/api/voice/command',{text:'आज कितना पैसा आया?'});
  assert.equal(typed.speechLang,'hi-IN'); assert.match(typed.speechText,/प्राप्त राशि/); assert.equal(typed.audio,undefined);
  const english=await call('/api/voice/command','How many patients are waiting?',true);
  assert.equal(english.speechLang,'en-IN');
});
test('desk and doctor reply in detected language, and confirmation keeps the conversation locale', async()=>{
  const desk=await login(4,'4444');
  sttLocale='hi-IN';
  const preview=await desk('/api/voice/command','Dr. Rao is 30 minutes late',true);
  assert.equal(preview.status,'preview');assert.equal(preview.speechLang,'hi-IN');
  assert.match(preview.speechText,/हाँ/);
  sttLocale='en-IN';
  const done=await desk('/api/voice/command/'+preview.id+'/reply','yes',true);
  assert.equal(done.status,'done');assert.equal(done.speechLang,'hi-IN');
  const doctor=await login(2,'2222');
  sttLocale='te-IN';
  const telugu=await doctor('/api/voice/command','ఎంత మంది వేచి ఉన్నారు?',true);
  assert.equal(telugu.status,'answer');assert.equal(telugu.speechLang,'te-IN');
  assert.match(telugu.speechText,/[\u0c00-\u0c7f]/u);
  sttLocale='kn-IN';
  const kannada=await doctor('/api/voice/command','ಎಷ್ಟು ರೋಗಿಗಳು ಕಾಯುತ್ತಿದ್ದಾರೆ?',true);
  assert.equal(kannada.status,'answer');assert.equal(kannada.speechLang,'kn-IN');
  sttLocale='en-IN';
});
test('staff audio output respects an exhausted clinic and client plays Sarvam before fallback', async()=>{
  const desk=one('SELECT * FROM staff WHERE id=4');
  const { run }=await import('../src/db.js');
  run('UPDATE clinic SET voice_credits=0 WHERE id=?',desk.clinic_id);
  const before=ttsCalls.length;
  const result=await staffVoiceResponse({status:'answer',title:'Queue',items:[]},desk,true);
  assert.equal(result.audio,null);assert.equal(ttsCalls.length,before);
  const client=readFileSync(new URL('../public/js/command.js',import.meta.url),'utf8');
  assert.match(client, /return audio \? playB64\(audio, onPlaying\('Sarvam voice'\)\) : false/);
  assert.match(client, /import \{[^\n]+\bVOICE_AUDIO_TIMEOUT_MS\b[^\n]+\} from '\.\/core\.js'/);
  assert.match(client, /deviceVoice: \(\) => replayVoice\(true\)/);
  const automatic = client.slice(client.indexOf('function afterResult('), client.indexOf('async function listen('));
  assert.doesNotMatch(automatic, /speakBrowser\(/);
});

test('staff can read a deferred result before synthesis and only its session can redeem audio', async () => {
  const { run } = await import('../src/db.js');
  run('UPDATE clinic SET voice_credits=10 WHERE id=1');
  const desk = await login(4, '4444');
  const otherSession = await login(4, '4444');
  const before = ttsCalls.length;
  const result = await desk('/api/voice/command?voice=1&audio=deferred', { text: 'How many patients are waiting?' });
  assert.equal(result.status, 'answer');
  assert.ok(result.speechTicket);
  assert.equal(ttsCalls.length, before);
  const url = '/api/voice/speech/' + result.speechTicket;
  assert.equal((await otherSession(url, {})).audio, null);
  assert.equal((await desk(url, {})).audio, fakeAudio);
  assert.equal((await desk(url, {})).audio, null);
  assert.equal(ttsCalls.length, before + 1);
});
