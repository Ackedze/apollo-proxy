'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),{once}=require('node:events');
const E=require('../src/skills/editorial'),reviewer=require('../src/skills/text-reviewer'),v3=require('../src/skills/text-reviewer/v3'),native=require('../src/skills/editorial/native-reads');
const clone=v=>JSON.parse(JSON.stringify(v)),fixture=require('./fixtures/editorial-4cb3.json').reviewer;
const source=process.env.APOLLO_EDITORIAL_PACKAGE_SOURCE,runtime=process.env.APOLLO_PARITY_TEST_RUNTIME;
async function host(t,invoke){
  assert(source&&runtime,'Exact accepted package/runtime required.');const profile=E.load(source,runtime,'text-reviewer-original');
  const app=express();app.use(express.json({limit:'30mb'}));reviewer.mount(app,{loadOriginalSkill:()=>profile,loadSkill:()=>profile,agent:{provider:'codex',model:'fake',invoke}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,headers={'Content-Type':'application/json','X-Apollo-Text-Reviewer-Key':'a'.repeat(64),[native.HEADER]:native.VERSION};
  const post=async(path,body,key)=>{const r=await fetch(base+path,{method:'POST',headers:{...headers,...(key?{'X-Apollo-Text-Reviewer-Key':key}:{})},body:JSON.stringify(body)});return{status:r.status,body:await r.json()};};
  const get=async id=>(await(await fetch(base+'/skills/text-reviewer/runs/'+id,{headers})).json());
  const poll=async(id,predicate)=>{for(let i=0;i<100;i++){const v=await get(id);if(predicate(v))return v;await new Promise(r=>setTimeout(r,5));}throw Error('not settled');};
  return {profile,post,get,poll};
}
test('same Reviewer run requests original TEXT_IDS, scoped ack, exact rows and canonical REVIEW',async t=>{
  let calls=0;const h=await host(t,async args=>{
    calls++;if(calls===1)return{action:'request_texts',review:null,textIds:[fixture.request.capture.screens[0].id]};
    assert(args.prompt.includes('Дословная цитата'));return{action:'review',review:clone(fixture.modelReply),textIds:[]};
  });
  const input=clone(fixture.request);delete input.capture.screens[0].texts;
  const started=await h.post('/skills/text-reviewer/runs',input);assert.equal(started.status,202);
  const pending=await h.poll(started.body.id,v=>v.nativeRead);assert.equal(pending.nativeRead.kind,'reviewer-texts');
  const receipt={id:pending.nativeRead.id,kind:pending.nativeRead.kind,results:[{screenId:pending.nativeRead.screenIds[0],status:'available',texts:[{t:'Дословная цитата',size:16,layer:'Label',x:0,y:0}]}]};
  assert.equal((await h.post('/skills/text-reviewer/runs/'+started.body.id,receipt,'b'.repeat(64))).status,404);
  const bad=clone(receipt);bad.results[0].screenId='99:9';assert.equal((await h.post('/skills/text-reviewer/runs/'+started.body.id,bad)).status,400);
  assert.equal((await h.post('/skills/text-reviewer/runs/'+started.body.id,receipt)).status,202);
  assert.equal((await h.post('/skills/text-reviewer/runs/'+started.body.id,receipt)).status,409);
  const done=await h.poll(started.body.id,v=>v.status==='completed'||v.status==='failed');assert.equal(done.status,'completed');assert.equal(done.result.editorDecision.status,'pending');assert.equal(calls,2);assert(!done.nativeRead);
  assert.equal(input.capture.screens[0].texts,undefined);
});
test('unavailable TEXT_IDS preserve partial/classic original result without fabricating text',async t=>{
  let calls=0;const h=await host(t,async args=>{
    if(++calls===1)return{action:'request_texts',review:null,textIds:[fixture.request.capture.screens[0].id]};
    assert(args.prompt.includes('Тексты слоёв недоступны'));const raw=clone(fixture.modelReply);raw.verdict='classic';raw.coverage={reviewed:raw.screens.length,total:raw.screens.length,label:'partial',limitations:['Текст одного экрана недоступен']};raw.screens[0].status='checked-partial';return{action:'review',review:raw,textIds:[]};
  });
  const input=clone(fixture.request);delete input.capture.screens[0].texts;const started=await h.post('/skills/text-reviewer/runs',input),pending=await h.poll(started.body.id,v=>v.nativeRead);
  await h.post('/skills/text-reviewer/runs/'+started.body.id,{id:pending.nativeRead.id,kind:pending.nativeRead.kind,results:[{screenId:pending.nativeRead.screenIds[0],status:'unavailable',reason:'Не читается'}]});
  const done=await h.poll(started.body.id,v=>['completed','failed'].includes(v.status));assert.equal(done.status,'completed');assert.equal(done.result.review.coverage.label,'partial');assert.equal(done.result.review.verdict,'classic');
});
for(const status of ['stale','cancelled'])test('native '+status+' stops pending Reviewer without another provider call',async t=>{
  let calls=0;const h=await host(t,async()=>{calls++;return{action:'request_texts',review:null,textIds:[fixture.request.capture.screens[0].id]};});
  const input=clone(fixture.request);delete input.capture.screens[0].texts;const started=await h.post('/skills/text-reviewer/runs',input),pending=await h.poll(started.body.id,v=>v.nativeRead);
  await h.post('/skills/text-reviewer/runs/'+started.body.id,{id:pending.nativeRead.id,kind:pending.nativeRead.kind,status});
  const done=await h.poll(started.body.id,v=>['failed','cancelled'].includes(v.status));assert.equal(done.status,status==='stale'?'failed':'cancelled');if(status==='stale')assert.equal(done.error,'EDITORIAL_NATIVE_READ_STALE');assert.equal(calls,1);
});
test('history uses current namespaced run with legacy fallback; duplicate save is stable',async t=>{
  const h=await host(t,async()=>clone(fixture.modelReply)),input=clone(fixture.request),raw=clone(fixture.modelReply);
  input.capture.previous={state:{run:1,legacy:'keep',apolloReviewV3:{run:2}},screens:input.capture.screens.map(s=>s.id)};assert.equal(v3.previousRun(input),2);
  raw.run=3;const first=v3.validateResult(raw,input,h.profile);assert.equal(first.review.state.apolloReviewV3.run,3);assert.equal(first.review.state.legacy,'keep');
  const save=JSON.stringify(first.review.state);input.capture.previous.state=JSON.parse(save);
  const duplicate=v3.validateResult(raw,input,h.profile);assert.equal(JSON.stringify(duplicate.review.state),save);
  assert.equal(v3.previousRun(input),3);raw.run=4;const second=v3.validateResult(raw,input,h.profile);assert.equal(second.review.state.apolloReviewV3.run,4);
  input.capture.previous.state={run:7};assert.equal(v3.previousRun(input),7);
});
test('sparse Passport0.7 reaches original Reviewer0.5 with no inherited primary/readiness gate',async t=>{
  const passportInput=clone(require('./fixtures/editorial-4cb3.json').passport.request);passportInput.originalRevision='6fbc72aaa2c5d774c0656d3308db91a0d50918cf';
  const raw={status:'draft',passport:{flowIds:passportInput.capture.flowIds,title:'Паспорт задачи',subtitle:'Чаты',status:'Черновик',sections:[{name:'Контекст',rows:[{label:'Тип задачи',source:'brief',value:'Редизайн чатов'}]},{name:'Вопросы дизайнеру',rows:[{label:'Результат',source:'missing',value:'Какое действие пользователя означает успех?'}]}]},questions:[],links:[]};
  const passport=require('../src/skills/task-passport/v07').validateResult(raw,passportInput).passport;
  let calls=0;const h=await host(t,async args=>{calls++;assert(args.prompt.includes('Редизайн чатов'));const review=clone(fixture.modelReply);review.verdict='classic';return review;});
  const input=clone(fixture.request);input.capture.passport={id:'90:1',name:passport.title,texts:passport.sections.flatMap(s=>[s.name,...s.rows.flatMap(r=>[r.label,r.value])]),missing:1};input.capture.passportAmbiguous=false;
  const started=await h.post('/skills/text-reviewer/runs',input);assert.equal(started.status,202);const done=await h.poll(started.body.id,v=>['completed','failed'].includes(v.status));assert.equal(done.status,'completed');assert.equal(calls,1);assert.equal(done.result.review.verdict,'classic');
});
