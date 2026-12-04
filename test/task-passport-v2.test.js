'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const express = require('express');
const { createTokenJournal } = require('../src/token-journal');
const { WIRE, WIRE_V2, KEY, mount, validateInput, validateResult } = require('../src/skills/task-passport');
const profile = require('../src/skills/task-passport/profile');
const { createApproval, completeStructured } = require('../src/skills/ux-writer/openrouter');
const controlKey = 'a'.repeat(64), runKey = 'b'.repeat(64);
const input = {schemaVersion:WIRE_V2,brief:'Доработка платежей. Цель — уменьшить ошибки. Вход — список счетов.',snapshot:{
  name:'Платёж',notes:[],links:[{from:'s1',to:'s2',signal:'prototype'}],screens:[
    {id:'s1',name:'Сумма',box:[0,0,400,800],texts:['Комиссия 3 ₽'],buttons:['Подписать'],components:[]},
    {id:'s2',name:'Готово',box:[500,0,400,800],texts:[],buttons:[],components:[]},
  ],
}};
const model = {status:'draft',questions:[],links:[],fields:Object.fromEntries(profile.CONTEXT_FIELDS.map(field => [field,'grounded'])),items:[
  {field:'task_type',value:'Доработка платежей',source:'brief',quote:'Доработка платежей',screenId:null},
  {field:'goal',value:'уменьшить ошибки',source:'brief',quote:'уменьшить ошибки',screenId:null},
  {field:'origin',value:'список счетов',source:'brief',quote:'список счетов',screenId:null},
  {field:'action',value:'Подписать',source:'layout',quote:'Подписать',screenId:'s1'},
  {field:'required_copy',value:'Комиссия 3 ₽',source:'layout',quote:'Комиссия 3 ₽',screenId:'s1'},
]};
const copy = value => JSON.parse(JSON.stringify(value));
const refusal = {status:'brief_insufficient',questions:['Уточните предмет задачи.'],items:[],links:[],fields:Object.fromEntries(profile.CONTEXT_FIELDS.map(field => [field,'missing']))};

test('v2 readiness needs five grounded fields with accepted non-hypothetical evidence', () => {
  const result = validateResult(model,input);
  assert.equal(result.status,'draft'); assert.equal(result.sections.length,7);
  assert.deepEqual(result.editorialContext.fields,model.fields); assert.equal(result.editorialContext.readiness,'sufficient');
  const amount = copy(model), amountInput = copy(input); amountInput.snapshot.screens[0].texts = ['100 ₽'];
  Object.assign(amount.items.find(item => item.field === 'required_copy'),{value:'100 ₽',quote:'100 ₽'});
  assert.equal(validateResult(amount,amountInput).editorialContext.fields.required_copy,'grounded');
  for (const field of profile.CONTEXT_FIELDS) {
    const missing = copy(model); missing.items = missing.items.filter(item => item.field !== field);
    const checked = validateResult(missing,input);
    assert.equal(checked.editorialContext.readiness,'insufficient'); assert.equal(checked.editorialContext.fields[field],'missing');
    const vague = copy(model); vague.fields[field] = 'vague';
    assert.equal(validateResult(vague,input).editorialContext.readiness,'insufficient');
    const hypothesis = copy(model); hypothesis.items.find(item => item.field === field).source = 'hypothesis';
    assert.equal(validateResult(hypothesis,input).editorialContext.fields[field],'missing');
  }
  const forged = copy(model); forged.items.find(item => item.field === 'required_copy').quote = 'Комиссия 5 ₽';
  const checked = validateResult(forged,input); assert.equal(checked.editorialContext.fields.required_copy,'missing');
  assert.doesNotMatch(JSON.stringify(checked),/Комиссия 5/);
  const changed = copy(model); changed.items.find(item => item.field === 'required_copy').value = 'Комиссия 5 ₽';
  assert.equal(validateResult(changed,input).editorialContext.fields.required_copy,'missing');
  const briefCopy = copy(model); Object.assign(briefCopy.items.find(item => item.field === 'action'),{source:'brief',screenId:null,quote:'Доработка платежей',value:'Оплатить 100 ₽'});
  assert.equal(validateResult(briefCopy,input).editorialContext.fields.action,'missing');
});
test('v2 semantics keep meaningful partial and short Latin/Cyrillic/mixed briefs but refuse layout-only meaning', () => {
  for (const brief of ['Доработка платежей','Improve payments','Редизайн payment flow','Add asdf field']) {
    assert.equal(profile.briefRequired(brief),false); const raw = copy(model);
    raw.items = [{field:'task_type',value:brief,source:'brief',screenId:null,quote:brief}];
    raw.fields = {...refusal.fields,task_type:'grounded'};
    const result = validateResult(raw,{...input,brief}); assert.equal(result.status,'draft'); assert.equal(result.editorialContext.readiness,'insufficient');
  }
  const layoutOnly = copy(model); layoutOnly.items = model.items.filter(item => item.source === 'layout');
  const checked = validateResult(layoutOnly,input);
  assert.equal(checked.status,'brief_insufficient'); assert.deepEqual(Object.keys(checked).sort(),['questions','status']);
  assert(checked.questions.length);
  assert.deepEqual(validateResult(refusal,input),{status:'brief_insufficient',questions:refusal.questions});
  for (const change of [raw => raw.questions=[],raw => raw.items=[model.items[0]],raw => raw.fields.task_type='grounded']) {
    const invalid = copy(refusal); change(invalid); assert.throws(() => validateResult(invalid,input),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
  }
  for (const fields of [{...model.fields,extra:'grounded'},{...model.fields,goal:'sufficient'},{task_type:'grounded'},null])
    assert.throws(() => validateResult({...model,fields},input),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
});
test('v2 transition confirmation is derived only from native connector/prototype pairs', () => {
  const raw = copy(model); raw.links = [
    {from:'s1',to:'s2',signal:'connector'}, // Not observed: cannot outrank the actual prototype.
    {from:'s2',to:'s1',signal:'geometry'},
    {from:'s1',to:'s3',signal:'prototype'},
    {from:'s1',to:'s1',signal:'numbering'},
  ];
  assert.deepEqual(validateResult(raw,input).editorialContext.links,[
    {from:'s1',to:'s2',signal:'prototype',confidence:'high',confirmation:'observed'},
    {from:'s2',to:'s1',signal:'geometry',confidence:'low',confirmation:'unconfirmed'},
  ]);
  for (const signal of ['connector','prototype']) {
    const native = {...input,snapshot:{...input.snapshot,links:[{from:'s1',to:'s2',signal},{from:'s2',to:null,signal:'connector'}]}};
    assert(validateInput(native)); const links = validateResult(model,native).editorialContext.links;
    assert.deepEqual(links,[{from:'s1',to:'s2',signal,confidence:'high',confirmation:'observed'}]);
  }
  for (const [signal,confidence] of [['numbering','high'],['stepper','high'],['button','medium'],['screen_type','medium']]) {
    const links=validateResult({...model,links:[{from:'s2',to:'s1',signal}]},input).editorialContext.links;
    assert.equal(links[1].confidence,confidence); assert.equal(links[1].confirmation,'unconfirmed');
  }
});
test('v1 keeps its old model/result shape, layout-only draft and profile', () => {
  const old = {status:'draft',items:[],links:[],questions:[]};
  const result=validateResult(old,{...input,schemaVersion:WIRE,brief:''});
  assert.deepEqual(Object.keys(result).sort(),['sections','status']);
  assert.equal(profile.VERSION,'0.3.1'); assert.equal(profile.promptFor({...input,schemaVersion:WIRE}).includes('Бриф необязателен.'),true);
  assert.throws(() => validateResult(refusal,{...input,schemaVersion:WIRE}),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
  assert.equal(validateInput({...input,schemaVersion:'apollo.task-passport.v3'}),false);
  assert.equal(validateInput({...input,editorialContext:{readiness:'sufficient'}}),false);
});

async function fixture(t, provider, options = {}) {
  const app=express(), approval=provider==='openrouter'?createApproval(controlKey,3000):null;
  const metrics={entered:0,left:0,calls:0,journal:0,finishes:[]}; let busy=false;
  let journal = {begin(){metrics.journal++;return {};},within(_e,work){return work();},call(){return {event(){},end(){}};},finish(_e,status){metrics.finishes.push(status);}};
  if (options.journalRoot) {
    journal = createTokenJournal(options.journalRoot);
    const finish = journal.finish;
    journal.finish = (entry,status) => { metrics.finishes.push(status); return finish(entry,status); };
  }
  app.use(express.json()); if(approval)app.post('/approval',approval.respond);
  const invoke=async request => { metrics.calls++; assert.equal(request.format.name,'task_passport_v2');
    assert.deepEqual(request.format.schema,profile.schemaV2); assert.match(request.prompt,/Макет сам по себе не закрывает бриф/);
    if(options.invoke)return options.invoke(request);
    if(provider!=='openrouter')return copy(options.raw || model);
    assert.equal(request.key,'fixture-key');
    return completeStructured({...request,transport:async(url,wire) => {
      assert.equal(url,'https://openrouter.ai/api/v1/chat/completions'); const body=JSON.parse(wire.body);
      assert.deepEqual(body.response_format.json_schema.schema,profile.schemaV2);
      for(const key of ['max_tokens','max_completion_tokens','max_output_tokens'])assert.equal(Object.hasOwn(body,key),false);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(options.raw || model)}}]});
    }});
  };
  mount(app,{approval,agent:provider==='none'?null:{provider,invoke:provider==='openrouter'?()=>assert.fail('fallback'):invoke},
    invoke:provider==='openrouter'?invoke:()=>assert.fail('unexpected OpenRouter'),
    enter(){metrics.entered++;if(busy)return null;busy=true;return()=>{busy=false;metrics.left++;};},
    journal,
  });
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port, route=base+'/skills/task-passport/runs';
  const headers={'Content-Type':'application/json',[KEY]:runKey,Origin:'null'};
  const post=(url,body,extra=headers)=>fetch(url,{method:'POST',headers:extra,body:JSON.stringify(body)});
  return {approval,metrics,headers,base,post,
    start:body=>post(route,body||input),read:id=>fetch(route+'/'+id,{headers}).then(r=>r.json()),
    cancel:id=>post(route+'/'+id+'/cancel',{}),
    confirm:id=>post(base+'/approval',{runId:id,key:'fixture-key'},{'Content-Type':'application/json','X-Apollo-Code-Key':controlKey}),
    async wait(id,status='completed'){for(let i=0;i<100;i++){const run=await this.read(id);if(run.status===status)return run;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('run did not settle');},
  };
}
for(const provider of ['openrouter','codex','claude','none'])test('preflight precedes provider, consent, journal and busy slot: '+provider,async t=>{
  const f=await fixture(t,provider);
  for(const brief of ['', '  ', 'asdf', ' \tASDF\n ', '123 / … 🤷', 'Нужно заполнить', 'Доработка: …', 'Доработка: …\nЦель бизнеса: …\nПользователь приходит из…\nМожет потерять… / Ограничения…\nУсловия и исключения…']) {
    const response=await f.start({...input,brief});assert.equal(response.status,400);assert.deepEqual(await response.json(),{error:'TASK_PASSPORT_BRIEF_REQUIRED'});
  }
  assert.deepEqual(f.metrics,{entered:0,left:0,calls:0,journal:0,finishes:[]});assert.equal(f.approval?.current??null,null);
  assert.equal((await f.start({...input,brief:'x'.repeat(8001)})).status,400);
  assert.equal((await f.start({...input,brief:null})).status,400);
  if(provider==='none')assert.equal((await f.start()).status,503);
});
test('status advertises only supported schemas to local callers without needing a provider',async t=>{
  const f=await fixture(t,'none'),url=f.base+'/skills/task-passport/status';
  const response=await fetch(url);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{schemaVersions:[WIRE,WIRE_V2]});
  assert.equal((await fetch(url,{headers:{Origin:'https://outside.test'}})).status,403);
  assert.equal(f.metrics.entered,0);assert.equal(f.metrics.calls,0);
});
for(const provider of ['openrouter','codex','claude'])test('v2 draft and semantic refusal use the same private/cancellable handler: '+provider,async t=>{
  const f=await fixture(t,provider);
  const response=await f.start();assert.equal(response.status,202);const started=await response.json();
  assert.equal(started.schemaVersion,WIRE_V2);assert.equal(started.skillVersion,profile.VERSION_V2);
  assert.equal((await fetch(f.base+'/skills/task-passport/runs/'+started.id)).status,404);
  if(f.approval){assert.equal(f.metrics.calls,0);assert.equal((await f.confirm(started.id)).status,200);}
  const done=await f.wait(started.id);assert.equal(done.schemaVersion,WIRE_V2);assert.equal(done.result.editorialContext.readiness,'sufficient');
  assert.equal(f.metrics.entered,1);assert.equal(f.metrics.left,1);assert.deepEqual(f.metrics.finishes,['completed']);
  const g=await fixture(t,provider,{raw:refusal}),run=await g.start().then(r=>r.json());
  if(g.approval)await g.confirm(run.id);
  const refused=await g.wait(run.id);assert.deepEqual(refused.result,{status:'brief_insufficient',questions:refusal.questions});
  assert.equal(refused.schemaVersion,WIRE_V2);assert.equal(g.metrics.left,1);assert.deepEqual(g.metrics.finishes,['completed']);
});
test('v2 cancellation before approval sends no model data and frees its slot',async t=>{
  const f=await fixture(t,'openrouter'),run=await f.start().then(r=>r.json());
  const denied=await f.start({...input,brief:''});assert.equal(denied.status,400);assert.equal(f.metrics.entered,1);
  await f.cancel(run.id);await f.wait(run.id,'cancelled');assert.equal(f.approval.current,null);
  assert.equal(f.metrics.calls,0);assert.equal(f.metrics.left,1);assert.deepEqual(f.metrics.finishes,['cancelled']);
  assert.equal((await f.confirm(run.id)).status,409);
});
for(const provider of ['openrouter','codex','claude'])test('v2 typed provider and invalid-model failures stay private: '+provider,async t=>{
  const code=provider==='openrouter'?'OPENROUTER_KEY_REJECTED':provider==='codex'?'CODEX_AUTH_REQUIRED':'CLAUDE_AUTH_REQUIRED';
  for(const [invoke,expected] of [[()=>{throw Object.assign(Error('private upstream text'),{code});},code],[()=>({status:'draft'}),'TASK_PASSPORT_RESPONSE_INVALID']]) {
    const f=await fixture(t,provider,{invoke}),run=await f.start().then(r=>r.json());if(f.approval)await f.confirm(run.id);
    const failed=await f.wait(run.id,'failed');assert.equal(failed.schemaVersion,WIRE_V2);assert.equal(failed.error,expected);
    assert.doesNotMatch(JSON.stringify(failed),/private upstream text/);assert.equal(f.metrics.left,1);assert.deepEqual(f.metrics.finishes,['failed']);
  }
});
test('invalid passport response keeps its public code and logs only a static failure category', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-passport-diagnostic-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cases = [
    { name: 'agent format', invoke: async () => { throw Object.assign(Error('PRIVATE_ERROR_SENTINEL'), { code: 'TASK_PASSPORT_RESPONSE_INVALID' }); }, category: 'task_passport_agent_format_invalid' },
    { name: 'Proxy result validation', raw: { ...model, privateText: 'MODEL_RESPONSE_SENTINEL' }, category: 'task_passport_proxy_result_invalid' },
  ];
  for (const [index, item] of cases.entries()) {
    const journalRoot = path.join(root, String(index)); fs.mkdirSync(journalRoot);
    const f = await fixture(t, 'codex', { ...item, journalRoot });
    const response = await f.start({ ...input, brief: 'PRIVATE_BRIEF_SENTINEL' });
    assert.equal(response.status, 202);
    const started = await response.json();
    const failed = await f.wait(started.id, 'failed');
    assert.equal(failed.error, 'TASK_PASSPORT_RESPONSE_INVALID');
    assert.equal(failed.result, undefined);
    assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_(?:ERROR|BRIEF)_SENTINEL|MODEL_RESPONSE_SENTINEL/);
    const journal = createTokenJournal(journalRoot), records = journal.read().records;
    assert.equal(records.length, 1);
    assert.equal(records[0].diagnosticCategory, item.category);
    const bytes = fs.readFileSync(path.join(journalRoot, records[0].id + '.json'), 'utf8');
    assert.doesNotMatch(bytes, /PRIVATE_(?:ERROR|BRIEF)_SENTINEL|MODEL_RESPONSE_SENTINEL/);
  }
});
for(const provider of ['openrouter','codex','claude'])test('v2 late completion after cancellation cannot publish a draft: '+provider,async t=>{
  let resolve,started;const ready=new Promise(r=>{started=r;});
  const f=await fixture(t,provider,{invoke:request=>new Promise(r=>{resolve=r;started(request.cancellation);})});
  const run=await f.start().then(r=>r.json());if(f.approval)await f.confirm(run.id);
  const signal=await ready;await f.cancel(run.id);assert(signal.aborted);resolve(copy(model));
  await f.wait(run.id,'cancelled');await new Promise(r=>setImmediate(r));
  const final=await f.read(run.id);assert.equal(final.result,undefined);assert.equal(final.schemaVersion,WIRE_V2);assert.equal(f.metrics.left,1);
});
