import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.SARVAM_API_KEY='synthetic-test-key-not-real';
process.env.EXPERIENCE_LIVE_VOICE='1';
const {default:experience}=await import('../src/routes/experience.js');
const {decision,pendingDecision,languageFor,LANGUAGES}=await import('../src/experience-language.js');
const app=express();app.use(express.json());app.use('/api',experience);
app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message,code:err.code}));
const server=app.listen(0),realFetch=fetch;
let transcript='',language='en-IN',ttsLang;
globalThis.fetch=async(url,opts)=>{
  if(String(url).endsWith('api.sarvam.ai/speech-to-text'))return new Response(JSON.stringify({transcript,language_code:language}));
  if(String(url).endsWith('api.sarvam.ai/text-to-speech')){ttsLang=JSON.parse(opts.body).language_code;return new Response(JSON.stringify({audios:['UklGRgAAAAA=']}));}
  return realFetch(url,opts);
};
test.after(()=>{globalThis.fetch=realFetch;server.close();});
test('language detection, short affirmative and negative phrases across supported scripts',()=>{
  assert.equal(LANGUAGES.length,11);
  for(const yes of ['yes','అవును','हाँ','ಹೌದು','ஆம்','അതെ','হ্যাঁ','हो','હા','ਹਾਂ','ହଁ'])assert.equal(decision(yes),'yes',yes);
  for(const no of ['no','వద్దు','नहीं','ಇಲ್ಲ','இல்லை','ഇല്ല','না','नाही','ના','ਨਹੀਂ','ନା'])assert.equal(decision(no),'no',no);
  assert.equal(decision('yes but do not book'),null);
  for(const yes of ['Yes Yes','yeah, yeah','yes, please','అవును అవును','हाँ हाँ','ಹೌದು ಹೌದು','ஆம் ஆம்','അതെ അതെ','হ্যাঁ হ্যাঁ','हो हो','હા હા','ਹਾਂ ਹਾਂ','ହଁ ହଁ','yes, do it','OK, go ahead'])assert.equal(decision(yes),'yes',yes);
  for(const unclear of ['yes but not now','yes no','if yes','yes?','yes, tomorrow instead','yes, don’t book','please please','S'])assert.equal(pendingDecision(unclear,{kind:'booking'},{speech:true}),null,unclear);
  assert.equal(pendingDecision('S, book it',{kind:'booking'},{speech:true}),'yes');
  assert.equal(pendingDecision('S, book it',{kind:'booking'}),null);
  assert.equal(pendingDecision('S, book it',{kind:'rx-review'},{speech:true}),null);
  assert.equal(pendingDecision('yes, go ahead and book it',{kind:'rx-review'},{speech:true}),null);
  assert.equal(pendingDecision('yes yes',{kind:'rx-review'},{speech:true}),'yes');
  assert.equal(languageFor('அப்பாயிண்ட்மெண்ட்','ta-IN'),'ta-IN');
});
test('natural requests and speech-only fictional OPD role transitions with explicit review',async()=>{
  const base='http://127.0.0.1:'+server.address().port+'/api/experience';
  const start=await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  const cookie=start.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  assert.equal((await start.json()).appointment,null);
  async function say(text,lang='en-IN'){
    transcript=text;language=lang;
    const r=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':'audio/wav'},body:Buffer.from('fictional speech')});
    const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));assert.equal(d.transcript,text);assert.equal(d.audio,'UklGRgAAAAA=');return d;
  }
  let d=await say('Please do not book anything yet');assert.equal(d.state.proposed,null);
  d=await say('Can you get her a slot?');assert.equal(d.state.proposed.kind,'booking');assert.equal(d.state.appointment,null);
  const original=d.state.proposed;
  d=await say('yes but not now');assert.deepEqual(d.state.proposed,original);assert.equal(d.state.appointment,null);
  d=await say('S, book it');assert.ok(d.state.appointment.token);assert.equal(d.state.proposed,null);assert.equal(d.state.queue.length,3);assert.equal(ttsLang,'en-IN'); // no translation credentials in this test
  d=await say('Move on');assert.equal(d.state.stage,'desk');
  d=await say('She is here');assert.equal(d.state.proposed.kind,'arrival');
  d=await say('हाँ हाँ','hi-IN');assert.ok(d.state.appointment.checkedIn);
  d=await say('The doctor is running late');assert.equal(d.state.proposed.kind,'delay');
  d=await say('No, make it 15 minutes');assert.equal(d.state.proposed.minutes,15);assert.equal(d.state.delay,null);
  d=await say('Actually 30 minutes');assert.equal(d.state.proposed.minutes,30);assert.equal(d.state.delay,null);
  d=await say('Yes Yes');assert.equal(d.state.delay.moved.length,3);
  d=await say('Next role');assert.equal(d.state.stage,'doctor');
  d=await say('Prescribe Paracetamol 500 mg twice daily for three days after food. Rest.');assert.equal(d.state.proposed,null);assert.equal(d.state.rx.status,'draft');assert.equal(d.state.rx.items[0].dose_pattern,'');
  d=await say('Correction: Paracetamol 500 mg 1-0-1 for three days after food. Rest.');assert.equal(d.state.proposed.kind,'rx-review');assert.equal(d.state.rx.status,'draft');
  d=await say('Approve prescription');assert.equal(d.state.rx.status,'draft');
  d=await say('yes but do not approve');assert.equal(d.state.rx.status,'draft');
  d=await say('అవును అవును','te-IN');assert.equal(d.state.rx.status,'approved');assert.ok(d.state.note);
  d=await say('Continue');assert.equal(d.state.stage,'owner');
  d=await say('How many visits did we complete?');assert.match(d.reply,/1 completed/);
  d=await say('Next role');assert.equal(d.state.stage,'aftercare');
  d=await say('Read my prescription');assert.equal(d.readApproved,true);
  d=await say('Can I get another slot?');assert.equal(d.state.proposed.kind,'revisit');
  d=await say('yes, book it');assert.ok(d.state.revisit);
  d=await say('Continue');assert.equal(d.state.stage,'complete');
});

test('voice-credit exhaustion preserves the same booking preview for ordinary commands',async()=>{
  const {one,run}=await import('../src/db.js');
  const base='http://127.0.0.1:'+server.address().port+'/api/experience';
  const start=await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  const cookie=start.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  await start.json();
  const e=one('SELECT * FROM experience_sessions ORDER BY clinic_id DESC LIMIT 1');
  run('UPDATE clinic SET voice_credits=1 WHERE id=?',e.clinic_id);
  transcript='Book a visit for her';language='en-IN';
  const spoken=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':'audio/wav'},body:Buffer.from('fictional speech')});
  const preview=await spoken.json();assert.equal(spoken.status,200);assert.equal(preview.state.proposed.kind,'booking');assert.equal(preview.state.voice.status,'credits_exhausted');
  transcript='Yes Yes';
  const blocked=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':'audio/wav'},body:Buffer.from('fictional speech')});
  assert.equal(blocked.status,402);
  const typed=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({text:'Yes Yes'})});
  const confirmed=await typed.json();assert.equal(typed.status,200);assert.ok(confirmed.state.appointment.token);assert.equal(confirmed.state.proposed,null);assert.equal(confirmed.state.voice.stt,false);
});
