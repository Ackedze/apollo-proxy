'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{once}=require('node:events'),express=require('express');
const subject=require('../src/skills/task-passport'),v3=require('../src/skills/task-passport/v3'),capture=require('../src/skills/editorial/capture');
const fixture=require('./fixtures/editorial-4cb3.json'),clone=v=>JSON.parse(JSON.stringify(v));
async function host(t){
  const app=express();app.use(express.json({limit:'32mb'}));let calls=0,entered=0;const logs=[],warn=console.warn;
  console.warn=message=>logs.push(message);t.after(()=>{console.warn=warn;});
  subject.mount(app,{loadOriginalSkill:()=>({version:'0.6.0',revision:fixture.revision,releaseId:'a'.repeat(64),instructions:'Synthetic original',assertCurrent(){}}),
    agent:{provider:'codex',model:'fake',invoke:async args=>{calls++;return {status:'brief_insufficient',passport:null,questions:['Уточните задачу.'],links:[]};}},enter:()=>{entered++;return()=>{};}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/skills/task-passport/runs',key='c'.repeat(64);
  const post=async(body,k=key)=>{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',[subject.KEY]:k},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  return {post,logs,counts:()=>({calls,entered})};
}
test('Passport v3 route preserves original empty/long names and long edge via before provider',async t=>{
  const h=await host(t),input=clone(fixture.passport.request);
  input.capture.page='p'.repeat(300);input.capture.section.name='s'.repeat(300);input.capture.screens[0].name='';input.capture.screens[1].name='n'.repeat(300);input.capture.edges[0].via='v'.repeat(5000);
  const before=JSON.stringify(input.capture),r=await h.post(input);assert.equal(r.status,202);assert.equal(h.counts().calls,1);assert.equal(JSON.stringify(input.capture),before);assert.deepEqual(h.logs,[]);
  const reviewer=clone(fixture.reviewer.request);reviewer.capture.screens[0].name='';assert.equal(capture.valid(reviewer,'text-reviewer',Object.keys(reviewer)),false);
});
test('Passport v3 route logs fixed safe reasons and never enters slot/provider on invalid input',async t=>{
  const h=await host(t);
  const cases=[
    ['INPUT_ENVELOPE',b=>{b.extra='PRIVATE_BODY';}],['INPUT_SOURCE',b=>{b.originalRevision='0'.repeat(40);}],
    ['INPUT_BRIEF',b=>{b.brief=12;}],['INPUT_CAPTURE_JSON',b=>{b.capture.notes=[{constructor:'PRIVATE_BODY'}];}],
    ['INPUT_CAPTURE_METADATA',b=>{b.capture.page=12;}],['INPUT_FLOW_IDS',b=>{b.capture.flowIds.push(b.capture.flowIds[0]);}],
    ['INPUT_SCREEN',b=>{b.capture.screens[0].w=0;}],['INPUT_SCREEN_DUPLICATE',b=>{b.capture.screens[1].id=b.capture.screens[0].id;}],
    ['INPUT_EDGE',b=>{b.capture.edges[0].from='invalid id';}],['INPUT_IMAGES',b=>{b.images.pop();}],
    ['INPUT_IMAGE_SCOPE',b=>{b.images[0].screenId='99:999';}],['INPUT_IMAGE_RECEIPT',b=>{b.images[0].reason=12;}],
    ['INPUT_PNG',b=>{b.images[0].image='data:image/png;base64,YmFk';}],['BRIEF_REQUIRED',b=>{b.brief='';}],
    ['INPUT_CAPTURE_BYTES',b=>{b.capture.notes=Array(65).fill('x'.repeat(65536));}],
  ];
  for(const [reason,change] of cases){const b=clone(fixture.passport.request);change(b);const r=await h.post(b);assert.equal(r.status,400,reason);assert.equal(r.body.error,reason==='BRIEF_REQUIRED'?'TASK_PASSPORT_BRIEF_REQUIRED':'TASK_PASSPORT_INPUT_INVALID');assert.deepEqual(JSON.parse(h.logs.at(-1)),{event:'task_passport_v3_input_rejected',reason});}
  const r=await h.post(clone(fixture.passport.request),'PRIVATE_KEY');assert.equal(r.status,400);assert.equal(JSON.parse(h.logs.at(-1)).reason,'INPUT_KEY');assert.deepEqual(h.counts(),{calls:0,entered:0});
  assert(h.logs.every(s=>!s.includes('PRIVATE')&&!s.includes('11:')&&!s.includes('99:')&&!s.includes(fixture.passport.request.brief)));
});
test('Passport keeps global string/body limits and exact PNG, ID and scope guards; Reviewer uses the same original text bounds',()=>{
  const input=clone(fixture.passport.request);input.capture.page='p'.repeat(65536);assert(v3.validateInput(input));input.capture.page+='p';assert.equal(v3.inputError(input),'INPUT_CAPTURE_JSON');
  const reviewer=clone(fixture.reviewer.request),keys=Object.keys(reviewer);assert(capture.valid(reviewer,'text-reviewer',keys));
  for(const change of [b=>b.capture.page='p'.repeat(241),b=>b.capture.edges[0].via='v'.repeat(4001)]){const b=clone(reviewer);change(b);assert.equal(capture.valid(b,'text-reviewer',keys),true);}
  const blank=clone(reviewer);blank.capture.screens[0].name='';assert.equal(capture.valid(blank,'text-reviewer',keys),false);
  for(const mutate of [b=>b.writeUInt32BE(1601,16),b=>b.write('BAD!',12)]){
    const b=clone(fixture.passport.request),png=Buffer.from(b.images[0].image.slice(22),'base64');mutate(png);b.images[0].image='data:image/png;base64,'+png.toString('base64');assert.equal(v3.inputError(b),'INPUT_PNG');
  }
  const huge=clone(fixture.passport.request),png=Buffer.alloc(2*1024*1024);Buffer.from(huge.images[0].image.slice(22),'base64').copy(png);
  huge.capture.screens=Array.from({length:11},(_,i)=>({...huge.capture.screens[0],id:'12:'+i}));huge.capture.flowIds=huge.capture.screens.map(s=>s.id);
  huge.images=huge.capture.screens.map(s=>({screenId:s.id,status:'available',reason:null,image:'data:image/png;base64,'+png.toString('base64')}));
  assert.equal(v3.inputError(huge),'INPUT_BODY_BYTES');
});
