import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.SARVAM_API_KEY='synthetic-test-key-not-a-real-credential';
process.env.EXPERIENCE_LIVE_VOICE='1';
const {default:experience}=await import('../src/routes/experience.js');
const app=express();app.use(express.json());app.use('/api',experience);
app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message,code:err.code}));
const server=app.listen(0);
const realFetch=globalThis.fetch;let calls=[];
globalThis.fetch=async(url,opts)=>{
  if(String(url).startsWith('https://api.sarvam.ai/')){
    calls.push(String(url));
    if(String(url).endsWith('/speech-to-text'))return new Response(JSON.stringify({transcript:'Book a routine check-up for fictional patient Asha Demo.',language_code:'en-IN'}));
    assert.equal(JSON.parse(opts.body).target_language_code,'en-IN');
    return new Response(JSON.stringify({audios:['UklGRgAAAAA=']}));
  }
  return realFetch(url,opts);
};
test.after(()=>{globalThis.fetch=realFetch;server.close()});
test('guided provider speech capture and replies are connected; keyless and passive paths stay free',async()=>{
  const base='http://127.0.0.1:'+server.address().port+'/api/experience';
  const started=await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  const cookie=started.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  assert.equal((await started.json()).voice.stt,true);
  const turn=async(body,raw=false)=>{const r=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':raw?'audio/wav':'application/json'},body:raw?body:JSON.stringify(body)});assert.equal(r.status,200);return r.json();};
  const result=await turn(Buffer.from('fictional audio'),true);
  assert.equal(result.audio,'UklGRgAAAAA=');assert.equal(result.mode,'speech');assert.equal(result.state.proposed.kind,'booking');
  assert.equal(calls.length,2);
  const res=await fetch(base+'/action',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({kind:'confirm',speak:true})});
  const confirmed=await res.json();assert.equal(res.status,200);assert.ok(confirmed.state.appointment);assert.equal(confirmed.audio,'UklGRgAAAAA=');assert.equal(calls.length,3);
  await fetch(base,{headers:{cookie}});assert.equal(calls.length,3);
  await turn({text:'Hello'});assert.equal(calls.length,3);
  process.env.EXPERIENCE_LIVE_VOICE='0';
  assert.equal((await turn({text:'Hello',speak:true})).audio,null);assert.equal(calls.length,3);
});
