'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{once}=require('node:events'),express=require('express');
const v3=require('../src/skills/task-passport/v3'),subject=require('../src/skills/task-passport'),fixture=require('./fixtures/editorial-4cb3.json');
const clone=v=>JSON.parse(JSON.stringify(v));
function reply(){const r=clone(fixture.passport.modelReply);r.passport.sections.at(-1).rows=[
  {label:'Откуда приходит пользователь?',source:'missing',value:'Уточнить точку входа.'},
  {label:'Когда доступно действие?',source:'hypothesis',value:'Подтвердить условие.'}];return r;}
test('Passport original question rows retain distinct labels/order/values and two-column CSV',()=>{
  const raw=reply(),input=clone(fixture.passport.request),before=JSON.stringify(raw);const out=v3.validateResult(raw,input);
  assert.equal(JSON.stringify(raw),before);assert.deepEqual(out.passport.sections.at(-1).rows,raw.passport.sections.at(-1).rows);
  assert(out.csv.includes('Откуда приходит пользователь?'));assert(out.csv.includes('Когда доступно действие?'));assert(out.csv.startsWith('"Раздел","Информация"'));
  assert.equal(out.links[1].status,'unknown');assert.equal(out.links[1].to,null);assert.equal(out.links[2].to,'99:9');
  raw.passport.sections.at(-1).rows=[];assert.deepEqual(v3.validateResult(raw,input).passport.sections.at(-1).rows,[]);
  const prompt=v3.promptFor(input,{instructions:'Original fixture'});assert(!prompt.includes('["Что уточнить"]'));
});
const cases=[
  ['OUTPUT_ENVELOPE',r=>{r.extra='PRIVATE_BODY';}],['OUTPUT_BYTES',r=>{r.questions=Array(140).fill('q'.repeat(4000));}],
  ['OUTPUT_QUESTIONS',r=>{r.questions=[''];}],['OUTPUT_REFUSAL',r=>{r.status='brief_insufficient';}],
  ['OUTPUT_PASSPORT_FIELDS',r=>{r.passport=null;}],['OUTPUT_FLOW_IDS',r=>{r.passport.flowIds=['99:9'];}],
  ['OUTPUT_PASSPORT_METADATA',r=>{r.passport.title='';}],['OUTPUT_SECTIONS',r=>{r.passport.sections=[];}],
  ['OUTPUT_SECTION_FIELDS',r=>{r.passport.sections[0].rows='bad';}],['OUTPUT_ROW_FIELDS',r=>{r.passport.sections.at(-1).rows[0].value='';}],
  ['OUTPUT_ROW_SOURCE',r=>{r.passport.sections.at(-1).rows[0].source='prototype';}],
  ['OUTPUT_SECTION_ORDER',r=>{r.passport.sections.reverse();}],['OUTPUT_SECTION_ROWS',r=>{r.passport.sections[0].rows.pop();}],
  ['OUTPUT_LINKS',r=>{r.links=null;}],['OUTPUT_LINK_FIELDS',r=>{r.links[0].reason={};}],
  ['OUTPUT_LINK_SOURCE',r=>{r.links[0].source='geometry';}],['OUTPUT_LINK_EVIDENCE',r=>{r.links[0].from='99:9';}],
  ['OUTPUT_LINK_CONFIRMATION',r=>{r.links[1].status='confirmed';}],['OUTPUT_LINK_HYPOTHESIS',r=>{r.links[2].status='hypothesis';}],
  ['OUTPUT_LINK_COVERAGE',r=>{r.links.pop();}],
];
test('Passport output rejections distinguish fixed safe reasons and preserve prior guard failures',()=>{
  for(const [reason,change] of cases){const raw=reply();change(raw);assert.throws(()=>v3.validateResult(raw,clone(fixture.passport.request)),e=>e.code==='TASK_PASSPORT_RESPONSE_INVALID'&&e.details?.reason===reason,reason);}
});
test('Passport v3 mounted failure logs contain only safe tags; success has no retry and legacy is silent',async t=>{
  const app=express();app.use(express.json());let calls=0,entered=0,mode='good';const logs=[],warn=console.warn;
  console.warn=s=>logs.push(s);t.after(()=>{console.warn=warn;});
  subject.mount(app,{loadOriginalSkill:()=>({version:'0.6.0',revision:fixture.revision,releaseId:'a'.repeat(64),instructions:'Original fixture',assertCurrent(){}}),
    agent:{provider:'codex',model:'fake',invoke:async()=>{calls++;if(mode==='throw')throw Object.assign(Error('PRIVATE_RAW'),{code:'TASK_PASSPORT_RESPONSE_INVALID',details:{reason:'PRIVATE_BODY'}});const raw=reply();if(mode!=='good')cases.find(([name])=>name===mode)[1](raw);return raw;}},enter:()=>{entered++;return()=>{};}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/skills/task-passport/runs',headers={'Content-Type':'application/json',[subject.KEY]:'c'.repeat(64)};
  for(mode of ['good','OUTPUT_SECTION_ROWS','OUTPUT_LINK_CONFIRMATION','throw']){
    const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(fixture.passport.request)});assert.equal(response.status,202);const began=await response.json();let result;
    for(let i=0;i<100;i++){result=await(await fetch(url+'/'+began.id,{headers})).json();if(['completed','failed'].includes(result.status))break;await new Promise(r=>setTimeout(r,5));}
    if(mode==='good'){assert.equal(result.status,'completed');assert.equal(result.result.passport.sections.at(-1).rows.length,2);assert.equal(logs.length,0);}
    else{assert.equal(result.status,'failed');assert.equal(result.error,'TASK_PASSPORT_RESPONSE_INVALID');assert.deepEqual(JSON.parse(logs.at(-1)),{event:'task_passport_v3_output_rejected',reason:mode==='throw'?'OUTPUT_PROVIDER_RESPONSE':mode});}
  }
  assert.equal(calls,4);assert.equal(entered,4);assert(logs.every(s=>!s.includes('PRIVATE')&&!s.includes('11:')&&!s.includes('99:')&&!s.includes('Откуда')));
  const count=logs.length;await fetch(url,{method:'POST',headers,body:JSON.stringify({schemaVersion:'apollo.task-passport.v1'})});assert.equal(logs.length,count);
});


test('Passport unknown notes allow null questions and preserve questions wherever supplied',()=>{
  const input=clone(fixture.passport.request);
  for(const location of ['irrelevant','section','top-level','link']){
    const raw=reply();raw.questions=[];raw.passport.sections.at(-1).rows=[];
    raw.links.filter(l=>l.status==='unknown').forEach(l=>{l.question=null;});
    if(location==='section')raw.passport.sections.at(-1).rows=[{label:'Важный переход',source:'missing',value:'Уточните дальнейший путь.'}];
    if(location==='top-level')raw.questions=['Уточните дальнейший путь.'];
    if(location==='link')raw.links[1].question='Уточните дальнейший путь.';
    const out=v3.validateResult(raw,input);assert.deepEqual(out.links,raw.links);assert.deepEqual(out.questions,raw.questions);
    assert.deepEqual(out.passport.sections.at(-1).rows,raw.passport.sections.at(-1).rows);
  }
  const forged=reply();forged.links[1].status='confirmed';forged.links[1].question=null;
  assert.throws(()=>v3.validateResult(forged,input),e=>e.details?.reason==='OUTPUT_LINK_CONFIRMATION');
  const prompt=v3.promptFor(input,{instructions:'Original fixture'});assert(prompt.includes('Если неизвестная связь важна для сценария'));assert(prompt.includes('вопрос может быть null'));
});

test('Passport provider failure logs only numeric exit and closed signal/event metadata',async t=>{
  const app=express();app.use(express.json());const logs=[],warn=console.warn;console.warn=s=>logs.push(JSON.parse(s));t.after(()=>{console.warn=warn;});
  const exits=[{event:'close',exitCode:2,signal:'SIGTERM'},{event:'close',exitCode:null,signal:'SIGKILL'},{event:'PRIVATE_EVENT',exitCode:'PRIVATE_EXIT',signal:'PRIVATE_SIGNAL'}];let calls=0;
  subject.mount(app,{loadOriginalSkill:()=>({version:'0.6.0',revision:fixture.revision,instructions:'Original fixture',assertCurrent(){}}),
    agent:{provider:'codex',model:'fake',invoke:async()=>{throw Object.assign(Error('PRIVATE_MESSAGE'),{code:'CODEX_PROCESS_FAILED',processExit:exits[calls++],details:{stderr:'PRIVATE_STDERR',stdout:'PRIVATE_STDOUT'}});}},enter:()=>()=>{}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
  const url='http://127.0.0.1:'+server.address().port+'/skills/task-passport/runs',headers={'Content-Type':'application/json',[subject.KEY]:'d'.repeat(64)};
  for(const unused of exits){
    const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(fixture.passport.request)});assert.equal(response.status,202);const began=await response.json();let result;
    for(let i=0;i<100;i++){result=await(await fetch(url+'/'+began.id,{headers})).json();if(result.status==='failed')break;await new Promise(r=>setTimeout(r,5));}
    assert.equal(result.status,'failed');assert.equal(result.error,'CODEX_PROCESS_FAILED');assert(!JSON.stringify(result).includes('PRIVATE'));
  }
  assert.deepEqual(logs,[{event:'task_passport_v3_provider_failed',processEvent:'close',exitCode:2,signal:'SIGTERM'},
    {event:'task_passport_v3_provider_failed',processEvent:'close',signal:'SIGKILL'},{event:'task_passport_v3_provider_failed'}]);
});
