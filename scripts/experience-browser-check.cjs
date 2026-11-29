// Test the scroll-only and live opt-in journeys in disposable local fictional clinics.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const url=process.env.BD_TEST_URL||'http://127.0.0.1:3000';
assert.ok(['localhost','127.0.0.1'].includes(new URL(url).hostname));
const dir=process.env.BD_QA_DIR||'experience-qa';
fs.mkdirSync(dir,{recursive:true});
const roles=['patient','desk','doctor','owner','aftercare'];
async function verify(browser,mobile){
 const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,reducedMotion:'reduce'});
 const page=await ctx.newPage(),errors=[],name=mobile?'mobile':'desktop';
 page.on('pageerror',e=>errors.push(e.message));
 const visible=sel=>page.locator(sel).waitFor({state:'visible',timeout:15000});
 const state=async()=>{const r=await ctx.request.get(url+'/api/experience');assert.equal(r.status(),200);return r.json();};
 const action=(role,a)=>page.locator('#story-'+role+' [data-relay-action="'+a+'"]').first().click();
 const scroll=async(role,p)=>page.evaluate(([role,p])=>{const el=document.querySelector('#story-'+role),stick=el.querySelector('.relay-sticky'),top=parseFloat(getComputedStyle(stick).top)||0;const y=scrollY+el.getBoundingClientRect().top-top+(el.offsetHeight-stick.offsetHeight)*p;window.scrollTo({top:y,behavior:'instant'});},[role,p]);
 const shot=async(step)=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),name+' horizontal overflow '+step);await page.screenshot({path:path.join(dir,name+'-'+step+'.png'),animations:'disabled'});};
 const next=async(role,n)=>{await visible('#story-'+role+'.is-achieved');await scroll(role,.94);await visible(n==='complete'?'#story-complete':'#story-'+n);};
 try{
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await visible('#story-patient');
  assert.equal(await page.locator('#story-desk').isVisible(),false);
  assert.equal(await page.locator('video, #reg-form').count(),0);
  assert.ok(await page.evaluate(()=>document.querySelector('.relay-hero').getBoundingClientRect().width>=innerWidth-2));
  const handset=async sel=>{
   await visible(sel+' .bd-display');
   const box=await page.locator(sel).evaluate(el=>({w:el.offsetWidth,h:el.offsetHeight,display:el.querySelector('.bd-display').getBoundingClientRect().height,status:!!el.querySelector('.bd-status'),footer:!!el.querySelector('.relay-phone-footer')}));
   assert.ok(Math.abs(box.h/box.w-19.5/9)<.12,name+' incorrect handset proportions '+JSON.stringify(box));
   assert.ok(box.status&&box.footer&&box.display>0,name+' incomplete handset');
  };
  await handset('.relay-hero-phone');
  await shot('01-hero');
  // The default scroll experience cannot create a fictional tenant.
  for(let i=0;i<roles.length;i++){
   const r=roles[i],n=roles[i+1]||'complete';
   await scroll(r,.25);await visible('#story-'+r+' .relay-bubble.user');
   await handset('#story-'+r+' .relay-phone');
   assert.equal(await page.locator(n==='complete'?'#story-complete':'#story-'+n).isVisible(),false);
   await scroll(r,.54);await visible('#story-'+r+' .relay-bubble.agent');
   await scroll(r,.77);await visible('#story-'+r+'.is-achieved');
   const portrait=await page.locator('#story-'+r+' .relay-portrait-frame').boundingBox();
   assert.ok(portrait && portrait.width<=(mobile?160:370)+2,name+' oversized portrait');
   await shot('watch-'+r);
   await scroll(r,.94);await visible(n==='complete'?'#story-complete':'#story-'+n);
  }
  assert.equal((await ctx.request.get(url+'/api/experience')).status(),401);
  assert.equal((await (await ctx.request.get(url+'/api/experience/status')).json()).resumable,false);
  await page.locator('#relay-live').click();
  await visible('#story-patient.is-live .relay-micro');
  assert.equal((await state()).appointment,null);
  assert.equal(await page.locator('#story-desk').isVisible(),false);
  await action('patient','example');await visible('#story-patient [data-relay-action=confirm]');
  assert.equal((await state()).appointment,null);
  assert.equal(await page.locator('#story-desk').isVisible(),false);
  await action('patient','confirm');await visible('#story-patient.is-achieved');
  let s=await state();const appt=s.appointment.id,oldTime=s.appointment.time;
  assert.ok(s.appointment.token);
  await action('patient','qr');await visible('#story-patient img[alt*="Single-use"]');
  // No screenshots containing bearer QR tokens.
  await action('patient','patient-app');
  const back=page.locator('a[href="/#resume-story"]').filter({hasText:'Return to the guided experience'});
  await back.waitFor({state:'visible',timeout:15000});await back.click();
  await visible('#story-patient.is-live.is-achieved');assert.equal((await state()).appointment.id,appt);
  await next('patient','desk');
  await action('desk','example');await visible('#story-desk [data-relay-action=confirm]');await action('desk','confirm');
  await page.waitForFunction(()=>document.querySelector('#story-desk .relay-screen').textContent.includes('Arrival and vitals recorded'));
  await action('desk','example');await visible('#story-desk [data-relay-action=confirm]');s=await state();assert.equal(s.appointment.time,oldTime);assert.ok(s.proposed.plan.moves.length>0);
  await action('desk','confirm');await visible('#story-desk.is-achieved');s=await state();assert.equal(s.appointment.id,appt);assert.notEqual(s.appointment.time,oldTime);await shot('live-desk');
  await next('desk','doctor');
  await action('doctor','doctor-block');await visible('#story-doctor [data-relay-action=confirm]');assert.equal((await state()).schedule.blocks.some(b=>b.start==='14:00'),false);await action('doctor','confirm');
  await page.waitForFunction(()=>document.querySelector('#story-doctor .relay-screen').textContent.includes('calendar is blocked'));
  assert.ok((await state()).schedule.blocks.some(b=>b.start==='14:00'));
  await action('doctor','example');await visible('#story-doctor form[data-relay-form=rx]');assert.equal((await state()).rx.status,'draft');
  assert.equal(await page.locator('#story-owner').isVisible(),false);
  await page.locator('#story-doctor input[name=reviewed]').check();
  await page.locator('#story-doctor form[data-relay-form=rx] button[type=submit]').click();
  await visible('#story-doctor.is-achieved');assert.equal((await state()).rx.status,'approved');
  await next('doctor','owner');assert.equal(await page.locator('#story-aftercare').isVisible(),false);
  await action('owner','example');await visible('#story-owner.is-achieved');await shot('live-owner');
  await next('owner','aftercare');await action('aftercare','read-approved');
  await page.waitForFunction(()=>document.querySelector('#story-aftercare .relay-screen').textContent.includes('Approved instructions retrieved'));
  await action('aftercare','example');await visible('#story-aftercare [data-relay-action=confirm]');await action('aftercare','confirm');await visible('#story-aftercare.is-achieved');await next('aftercare','complete');
  s=await state();assert.equal(s.stage,'complete');assert.equal(s.appointment.id,appt);assert.ok(s.achievement.aftercare);assert.equal(errors.length,0,errors.join('\n'));
  await shot('live-complete');
  await page.locator('#story-complete a[href="/register"]').click();
  await page.waitForURL('**/register');
  await visible('#reg-form');
  assert.equal(await page.locator('video,#relay-story').count(),0);
  await shot('registration');
  // Form validation and submission are checked against the disposable server only.
  await page.waitForTimeout(3100);
  await page.locator('#reg-submit').click();
  await page.waitForFunction(()=>document.getElementById('e-clinic_name').textContent.length>0);
  await page.locator('#clinic_name').fill('Fictional Browser QA '+name);
  await page.locator('#contact_name').fill('Test Owner');
  await page.locator('#mobile').fill(mobile?'9000000124':'9000000123');
  await page.locator('#city').fill('Test City');
  await page.locator('#locality').fill('Test Colony');
  await page.locator('label:has(input[name=doctors][value="1"])').click();
  await page.locator('label:has(input[name=daily_patients][value="30-60"])').click();
  await page.locator('label:has(input[name=contact_pref][value="call"])').click();
  await page.locator('#consent').check();
  await page.waitForTimeout(3100);
  await page.locator('#reg-submit').click();
  await visible('#reg-box .done .ref');
  assert.match(await page.locator('#reg-box .ref').textContent(),/^BD-[A-Z0-9]{6}$/);
  assert.equal(errors.length,0,errors.join('\n'));
  console.log(name+': scroll-only and real fictional journeys passed');
 }finally{await ctx.close();}
}
(async()=>{const b=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']}:{})});try{await verify(b,false);await verify(b,true);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
