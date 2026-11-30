import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
process.env.SARVAM_API_KEY='synthetic-test-key-not-real';
process.env.LLM_API_KEY='synthetic-llm-key-not-real';
process.env.EXPERIENCE_LIVE_VOICE='1';
const {default:experience}=await import('../src/routes/experience.js');
const app=express();app.use(express.json());app.use('/api',experience);
app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message}));
const server=app.listen(0),realFetch=fetch;
let speech='ఆవిడకి డాక్టర్ దగ్గరకి అపాయింట్మెంట్ ఇవ్వండి',language='te-IN',audioLang;
globalThis.fetch=async(url,opts)=>{
  if(String(url).endsWith('api.sarvam.ai/speech-to-text'))return new Response(JSON.stringify({transcript:speech,language_code:language}));
  if(String(url).endsWith('api.sarvam.ai/text-to-speech')){audioLang=JSON.parse(opts.body).target_language_code;return new Response(JSON.stringify({audios:['UklGRgAAAAA=']}));}
  if(String(url).endsWith('/chat/completions')){
    const input=JSON.parse(JSON.parse(opts.body).messages[1].content);
    let result;
    if(input.utterance)result={english:'Can you book an appointment for her?',language:'te-IN'};
    else result={reply:'ఆశ కోసం '+input.reply};
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));
  }
  return realFetch(url,opts);
};
test.after(()=>{globalThis.fetch=realFetch;server.close();});
test('provider language is retained through translation, booking and spoken reply',async()=>{
  const base='http://127.0.0.1:'+server.address().port+'/api/experience';
  const start=await fetch(base+'/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  const cookie=start.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  async function call(){const r=await fetch(base+'/turn',{method:'POST',headers:{cookie,'Content-Type':'audio/wav'},body:Buffer.from('fictional speech')});const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;}
  let d=await call();assert.equal(d.state.proposed.kind,'booking');assert.equal(d.lang,'te-IN');assert.equal(audioLang,'te-IN');assert.match(d.reply,/ఆశ/);
  speech='అవును';d=await call();assert.ok(d.state.appointment);assert.equal(d.lang,'te-IN');assert.equal(audioLang,'te-IN');
});
