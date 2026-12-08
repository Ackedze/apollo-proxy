'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const express = require('express');
const editorial = require('../src/skills/editorial');
const data = require('../src/data-release');
const passport = require('../src/skills/task-passport');
const pp = require('../src/skills/task-passport/profile');
const reviewer = require('../src/skills/text-reviewer');
const rp = require('../src/skills/text-reviewer/profile');
const v2 = require('../src/skills/text-reviewer/v2');
const ux = require('../src/skills/ux-writer');
// Explicit fake agent output for these synthetic role fixtures.
const fixtureRoles = async ({input}) => ({roles:JSON.parse(input).texts.map(row=>({nodeId:row.node,role:({'Button/Primary':'button',Description:'description'})[row.layer] || ''}))});
const source = process.env.APOLLO_EDITORIAL_ORIGINALS_SOURCE || path.resolve(__dirname,'../../../design ft editors/skills-updated-bundle-v0.5');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
function emit(t,name,input,result) { if(process.env.APOLLO_EDITORIAL_WIRE_EVIDENCE==='1') t.diagnostic('EDITORIAL_WIRE '+Buffer.from(JSON.stringify({name,input,result})).toString('base64')); }
const brief = 'Цель проекта увеличить долю клиентов, которые успешно завершают оплату счёта после перехода к подтверждению платежа.';
const vague = 'Цель задачи состоит в том, чтобы улучшить пользовательский опыт и повысить конверсию для наших клиентов.';
function put(root,file,bytes) { const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes); }
function json(root,file,value) { put(root,file,JSON.stringify(value)); }
function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-originals-')));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const release=path.join(root,'package'),runtime=path.join(root,'runtime');
  put(runtime,'runtime.cjs','// synthetic, never executed');
  const r={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:28,sha256:data.sha(Buffer.from('// synthetic, never executed'))}]};
  r.files[0].bytes=Buffer.byteLength('// synthetic, never executed');r.id=data.idOf(r);json(runtime,'portable-runtime.json',r);
  const files=[];
  function add(file,bytes) { put(release,file,bytes);files.push({file,bytes:Buffer.byteLength(bytes),sha256:data.sha(Buffer.from(bytes))}); }
  for (const [skill,current] of Object.entries(editorial.upstream.skills)) {
    const entry=current.previous ? {...current,files:current.previous.files} : current;
    for (const pin of entry.files) {
      const bytes=fs.readFileSync(path.join(source,skill,pin.path));assert.equal(data.sha(bytes),pin.sha256);assert.equal(bytes.length,pin.bytes);
      add('skills/'+entry.packageId+'/'+pin.path,bytes);
    }
    add('skills/'+entry.packageId+'/manifest.json',JSON.stringify({schemaVersion:editorial.SCHEMA,id:entry.packageId,
      version:skill==='ux-writer'?'2.0.10':skill==='text-reviewer'?'0.2.2':'0.4.1',name:skill,description:'Exact original fixture',executorId:entry.executorId,
      upstream:{repository:editorial.upstream.repository,revision:editorial.upstream.revision,skill},files:entry.files}));
  }
  const manifest={schemaVersion:data.RELEASE_SCHEMA,generatedAt:'2026-12-02T16:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',
    runtimeId:r.id,profileVersion:r.profileVersion,nativeSourceHash:r.nativeSourceHash,files};
  manifest.id=data.idOf(manifest);json(release,'manifest.json',manifest);
  return {root,release,runtime,manifest,load:id=>editorial.load(release,runtime,id)};
}
function passportInput(text=brief) { return {schemaVersion:passport.WIRE_V2,brief:text,snapshot:{name:'Платёж',notes:[],links:[],screens:[
  {id:'s1',name:'Подтверждение',box:[0,0,400,600],texts:['Комиссия 0,7%'],buttons:['Оплатить'],components:[]}]}}; }
function passportRaw(text=brief,state='grounded') { return {status:'draft',items:[{field:'goal',value:text,source:'brief',screenId:null,quote:text}],links:[],
  questions:state==='vague'?['Уточните целевое поведение или метрику.']:[],fields:{task_type:'missing',origin:'missing',goal:state,action:'missing',required_copy:'missing'}}; }
async function appFixture(t,app) {
  app.use((e,_req,res,_next) => res.status(500).json({error:e.code || e.message}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(() => {server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  return 'http://127.0.0.1:'+server.address().port;
}
async function wait(base,route,id,key) {
  for(let n=0;n<100;n++) {const run=await fetch(base+route+'/'+id,{headers:key}).then(r=>r.json());if(['completed','failed','cancelled'].includes(run.status))return run;await new Promise(resolve=>setTimeout(resolve,5));}
  assert.fail('fake run did not settle');
}

test('actual release reader selects three v5 profiles and binds original data/code',t => {
  const f=fixture(t);assert.equal(data.readReleaseFiles(f.release,f.runtime).files.length,71);
  for(const id of ['task-passport','text-reviewer','ux-writer-v2']) {const p=f.load(id);assert.equal(p.original,true);p.assertCurrent();assert.match(p.instructions,/#/);}
  const p=f.load('task-passport');put(f.release,'skills/task-passport/references/brief.md','tampered');
  assert.throws(p.assertCurrent);assert.throws(()=>f.load('task-passport'));
});
test('v5 descriptor rejects changed rules, revision, paths and executable data',t => {
  const f=fixture(t),entry=editorial.upstream.skills['task-passport'];
  const original=JSON.parse(fs.readFileSync(path.join(f.release,'skills/task-passport/manifest.json')));
  for(const edit of [v=>v.upstream.revision='0'.repeat(40),v=>v.files[0].sha256='0'.repeat(64),v=>v.files[0].path='../SKILL.md',v=>v.files.push(entry.code[0])]) {
    const v=structuredClone(original);edit(v);assert.throws(()=>editorial.descriptorFiles(v,'task-passport'));
  }
  const manifest=structuredClone(f.manifest);manifest.files.push({file:'knowledge/script.py',bytes:0,sha256:data.sha('')});manifest.id=data.idOf(manifest);json(f.release,'manifest.json',manifest);
  assert.throws(()=>data.readReleaseFiles(f.release,f.runtime),/EXECUTABLE_FORBIDDEN/);
});
test('original brief boundary uses only entered content and permits vague draft',t => {
  const f=fixture(t),profile=f.load('task-passport');
  assert.equal(editorial.briefRequired(brief),false);assert.equal(editorial.briefRequired(brief.split(' ').slice(0,14).join(' ')),true);
  assert.equal(editorial.briefRequired('Цель бизнеса: '+brief.split(' ').slice(0,14).join(' ')),true);
  const greek=' πληρωμή τιμολόγιο έγκριση πελάτης χρέωση αποτέλεσμα';
  const fourteen='Цель проекта увеличить долю клиентов, которые успешно завершают оплату счёта после перехода к подтверждению.';
  assert.equal(editorial.briefRequired(fourteen+greek),false);
  assert.equal(editorial.briefRequired(fourteen.replace('успешно','επιτυχώς')+greek),true);
  assert.equal(editorial.briefRequired(Array(15).fill('тест').join(' ')),true);
  const result=passport.validateResult(passportRaw(vague,'vague'),{...passportInput(vague),originalProfile:profile});
  assert.equal(result.status,'draft');assert.equal(result.editorialContext.fields.goal,'vague');
  assert.equal(passport.validateResult(passportRaw(vague,'vague'),passportInput(vague)).status,'brief_insufficient');
});
for(const provider of ['openrouter','agent']) test('original Passport route preflight, real reads and fake '+provider,async t => {
  const f=fixture(t),app=express();app.use(express.json());let entered=0,calls=0,consents=0;
  const invoke=async request => {calls++;assert(request.prompt.includes(fs.readFileSync(path.join(source,'task-passport/SKILL.md'),'utf8')));assert(request.prompt.includes(fs.readFileSync(path.join(source,'task-passport/references/brief.md'),'utf8')));return passportRaw(vague,'vague');};
  passport.mount(app,{loadSkill:()=>f.load('task-passport'),approval:provider==='openrouter'?{wait:async()=>{consents++;return 'fake';}}:null,
    invoke,agent:{provider:'synthetic',invoke},enter(){entered++;return()=>{};}});
  const base=await appFixture(t,app),route='/skills/task-passport/runs',headers={'Content-Type':'application/json',Origin:'null',[passport.KEY]:'a'.repeat(64)};
  const post=body=>fetch(base+route,{method:'POST',headers,body:JSON.stringify(body)});
  for(const text of ['',brief.split(' ').slice(0,14).join(' '),Array(15).fill('тест').join(' ')]) assert.equal((await post(passportInput(text))).status,400);
  assert.deepEqual([entered,calls,consents],[0,0,0]);
  const run=await post(passportInput(vague)).then(r=>r.json());const done=await wait(base,route,run.id,headers);
  assert.equal(done.status,'completed');assert.equal(done.result.status,'draft');emit(t,'passport-vague',passportInput(vague),done.result);assert.deepEqual([entered,calls,consents],[1,1,provider==='openrouter'?1:0]);
});

function reviewInput(profile) {
  const fields=['task_type','origin','goal','action','required_copy'];
  const b={schemaVersion:v2.WIRE,name:'Оплата',platform:'ab',history:null,passport:fields.map((field,i)=>({id:'41:'+i,field,text:'Оплата счёта поставщика',hypothesis:false})),
    screens:[{id:'11:1',name:'Оплата',image:png,texts:[{id:'31:1',text:'Оплатить счёт',role:'button'}]},
      {id:'11:2',name:'Результат',image:png,texts:[{id:'31:2',text:'Счёт оплачен',role:'title'}]}],links:[],
    scope:{fileKey:'synthetic',pageId:'11:0',screenIds:['11:1','11:2'],scopeRevision:''},
    passportEvidence:{readiness:'sufficient',fields:Object.fromEntries(fields.map(field=>[field,'grounded'])),links:[{from:'11:1',to:'11:2',signal:'button',confidence:'medium',confirmation:'unconfirmed'}]},uxWriterEvidence:null};
  b.scope.scopeRevision=v2.scopeRevision(b);b.uxWriterEvidence={runState:'completed',runId:'fake',coverage:'complete',freshness:'current',outcome:'passed',unresolvedRequiredCount:0,pin:{...b.scope,releaseId:profile.releaseId,skillVersion:'2.0.10'}};return b;
}
function reviewRaw(b) {return {screens:b.screens.map(s=>({screenId:s.id,status:'readable'})),coverage:[{requirementId:'41:4',screenId:'11:1',status:'covered',evidence:'Оплата счёта поставщика'}],findings:[],previous:[],
  criticalCopy:b.screens.map(s=>({screenId:s.id,status:'complete',nodeIds:s.texts.map(t=>t.id),evidence:'Прочитано'})),expertUncertainty:[],passportCheck:{status:'sufficient',questions:[]},classicRequired:{required:false,reasons:[]}};}
test('original Reviewer medium confidence, expert classic, missing stop and subset history',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p);assert(v2.validateInput(b));assert.equal(v2.initialGates(b,p).flow.status,'passed');
  const raw=reviewRaw(b),options={model:'fake',date:'2026-12-02T16:00:00Z',cleanVariants:p.cleanVariants};
  const candidate=await v2.review(raw,b,p,options);assert.equal(candidate.recommendation.status,'fast_track_candidate');assert.deepEqual(candidate.editorDecision,{status:'pending'});emit(t,'reviewer-candidate',b,candidate);
  raw.expertUncertainty=[{screenId:'11:1',kind:'legal',requiresExpertDecision:true,evidence:'Требуется отдельное заключение юриста.'}];
  const classic=await v2.review(raw,b,p,options);assert.equal(classic.recommendation.status,'classic');assert(classic.recommendation.reasons.some(r=>r.kind==='expert_legal'));emit(t,'reviewer-classic',b,classic);
  raw.expertUncertainty[0].requiresExpertDecision=false;
  raw.expertUncertainty[0].evidence='Юрист упомянут в справочном материале; отдельное решение не требуется.';
  assert.equal((await v2.review(raw,b,p,options)).recommendation.status,'fast_track_candidate');
  const missing=structuredClone(b);missing.passport=missing.passport.filter(row=>row.field!=='required_copy');missing.passportEvidence.readiness='insufficient';missing.passportEvidence.fields.required_copy='missing';
  assert(v2.validateInput(missing));const stopped=v2.stopped(missing,p);assert.equal(stopped.recommendation.status,'stopped');assert.equal(stopped.history,null);emit(t,'reviewer-stopped',missing,stopped);
  const partial=structuredClone(b);partial.history={version:1,run:1,open:[{id:'a'.repeat(24),screenId:'11:3',nodeId:'31:3',ruleId:p.rules[0],issue:'Старое замечание',variant:null,firstRun:1,repeat:false}],runs:[{run:1,date:'2026-12-01',verdict:'classic',model:'fake',version:'0.2.1'}],stats:{given:1,asRecommended:0,ownWay:0,dropped:0}};
  assert(v2.validateInput(partial));const repeated=await v2.review(reviewRaw(partial),partial,p,options);assert.deepEqual(repeated.history.open,partial.history.open);assert.deepEqual(repeated.history.stats,partial.history.stats);emit(t,'reviewer-subset',partial,repeated);
});
test('Reviewer missing field does not invoke provider or approval',async t => {
  const f=fixture(t),profile=rp.load(f.release,f.runtime),b=reviewInput(profile),app=express();app.use(express.json());let calls=0;
  reviewer.mount(app,{approval:{wait(){calls++;}},approvalSupported:true,loadSkill:()=>profile,invoke(){calls++;}});
  const base=await appFixture(t,app);b.passport=b.passport.filter(row=>row.field!=='required_copy');b.passportEvidence.readiness='insufficient';b.passportEvidence.fields.required_copy='missing';
  const response=await fetch(base+reviewer.ROUTE+'/runs',{method:'POST',headers:{'Content-Type':'application/json',Origin:'null',[reviewer.KEY]:'b'.repeat(64)},body:JSON.stringify(b)});
  assert.equal(response.status,202);assert.equal((await response.json()).result.recommendation.status,'stopped');assert.equal(calls,0);
});
test('original UX checker, sources, grouping, screen output and honest overlay coverage',async t => {
  const f=fixture(t),report={facts:{scopes:[{nodeId:'11:1',name:'Оплата',overlay:false,width:800}],texts:[{node:{id:'31:1',name:'Button/Primary'},text:'Оплатить  счёт',effectiveOpacity:1,scopeNodeId:'11:1',ancestors:[{nodeId:'10:1',name:'Button',componentName:'Button'}],owner:null}]}};
  const prepared=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles);assert(prepared.request.original);assert(prepared.request.sources.some(s=>s.path==='roles/button.md'));
  assert.equal(prepared.request.checks.findings.find(f=>f.fixed_text).fixed_text,'Оплатить счёт');
  const raw={findings:[],screenFindings:[]},result=ux.validateResult(raw,prepared);assert.equal(result.findings.length,1);assert.equal(result.findings[0].replacement,'Оплатить счёт');assert.equal(result.findings[0].bulkApplicable,true);
  const guide=prepared.request.sources.find(s=>s.path==='references/rules.md');const heading=guide.text.match(/^#{1,6} (.+)$/m)[1];
  const screen=ux.validateResult({findings:[],screenFindings:[{scopeNodeId:'11:1',priority:'warning',category:'Редполитика',message:'Термины расходятся.',group:'Термины',sources:[{path:guide.path,ruleId:heading}]}]},prepared);
  assert.equal(screen.screenFindings[0].targetKind,'screen');assert.equal(screen.screenFindings[0].bulkApplicable,false);assert(!Object.hasOwn(screen.screenFindings[0],'replacement'));
  const bad=structuredClone(screen.screenFindings[0]);bad.scopeNodeId='other';assert.throws(()=>ux.validateResult({findings:[],screenFindings:[bad]},prepared));
  report.facts.scopes[0].overlay=true;const overlay=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles);assert.equal(overlay.request.texts.length,0);assert.equal(overlay.unverifiedTexts.length,1);assert(overlay.request.coverageGaps.length);emit(t,'ux-overlay',report,ux.validateResult({findings:[],screenFindings:[]},overlay));
});

test('primary group survives two different mechanical proofs and OpenRouter selects original schema',async t => {
  const f=fixture(t),report={facts:{scopes:[{nodeId:'11:1',name:'Клиенты',overlay:false,width:800}],texts:['Для кого','Для  клиента'].map((text,i)=>({
    node:{id:'31:'+i,name:'Description'},text,effectiveOpacity:1,scopeNodeId:'11:1',ancestors:[],owner:null}))}};
  const prepared=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles),checks=prepared.request.checks.findings.filter(row=>row.fixed_text);
  assert.equal(checks.length,2);assert.notDeepEqual(checks[0].operation_ids,checks[1].operation_ids);
  const raw={findings:checks.map(row=>({nodeId:row.node,priority:'warning',category:row.type,message:row.write,replacement:row.fixed_text,
    group:'Неразрывные пробелы',sources:[{path:'scripts/check.py',ruleId:row.rule}]})),screenFindings:[]};
  const value=ux.validateResult(raw,prepared);assert.equal(value.findings.length,2);assert.equal(value.findings[0].groupKey,value.findings[1].groupKey);
  assert(value.findings.every(f=>f.primaryGroup.label==='Неразрывные пробелы' && f.bulkApplicable));assert(value.editorialCsv.includes('\u00a0'));
  const schema=require(prepared.schema);
  await require('../src/skills/ux-writer/openrouter').complete({key:'fake',prompt:ux.buildInvocation(prepared.request).prompt,schema,
    transport:async (_url,options)=>{const body=JSON.parse(options.body);assert.deepEqual(body.response_format.json_schema.schema,schema);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw)}}]});}});
});

test('original Passport cancellation releases slot and rejects data changed during provider call',async t => {
  for(const cancelled of [true,false]) {
    const f=fixture(t),app=express();app.use(express.json());let finish,entered=0,left=0;
    const providerDone=new Promise(resolve=>{finish=resolve;});
    passport.mount(app,{loadSkill:()=>f.load('task-passport'),agent:{provider:'synthetic',invoke:async()=>{await providerDone;return passportRaw();}},
      enter(){entered++;return()=>{left++;};}});
    const base=await appFixture(t,app),route='/skills/task-passport/runs',headers={'Content-Type':'application/json',Origin:'null',[passport.KEY]:'c'.repeat(64)};
    const start=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(passportInput())}).then(r=>r.json());
    if(cancelled) await fetch(base+route+'/'+start.id+'/cancel',{method:'POST',headers,body:'{}'});
    else put(f.release,'skills/task-passport/references/brief.md','changed while awaiting provider');
    finish();const done=await wait(base,route,start.id,headers);assert.equal(done.status,cancelled?'cancelled':'failed');
    if(!cancelled) assert.equal(done.error,'EDITORIAL_SOURCE_INVALID');
    assert.deepEqual([entered,left],[1,1]);
  }
});

test('original Reviewer provider receives original resources and exact technical schema',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p),app=express();app.use(express.json());let calls=0;
  reviewer.mount(app,{loadSkill:()=>rp.load(f.release,f.runtime),agent:{provider:'synthetic',invoke:async request=>{
    calls++;for(const name of ['SKILL.md','references/fast-track.md','references/flow-checklist.md','references/text-checks.md']) assert(request.prompt.includes(fs.readFileSync(path.join(source,'text-reviewer',name),'utf8')));
    assert(request.format.schema.required.includes('expertUncertainty'));assert(!request.prompt.includes('uxWriterEvidence'));
    return reviewRaw(b);
  }}});
  const base=await appFixture(t,app),route=reviewer.ROUTE+'/runs',headers={'Content-Type':'application/json',Origin:'null',[reviewer.KEY]:'d'.repeat(64)};
  const start=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(b)}).then(r=>r.json());
  const done=await wait(base,route,start.id,headers);assert.equal(done.status,'completed');assert.equal(done.result.recommendation.status,'fast_track_candidate');assert.equal(calls,1);
});

test('original UX fallback, default rule and hygiene survive without model findings',async t => {
  const f=fixture(t),report={facts:{scopes:[{nodeId:'11:1',name:'Текст',overlay:false,width:800}],texts:[{
    node:{id:'31:1',name:'Unknown'},text:'Тестовый материал',effectiveOpacity:0,scopeNodeId:'11:1',ancestors:[],owner:null}]}};
  const prepared=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles);assert(prepared.request.sources.some(s=>s.path==='references/default.md'));
  const result=ux.validateResult({findings:[],screenFindings:[]},prepared);assert.equal(result.findings.length,1);assert.equal(result.findings[0].priority,'info');
  assert(result.findings[0].message.includes('прозрачный'));assert(result.findings[0].message.includes('Роль'));
  const previous=process.env.APOLLO_UX_WRITER_PYTHON;
  try {
    process.env.APOLLO_UX_WRITER_PYTHON=path.join(f.root,'absent-python');
    const fallback=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles);assert.equal(fallback.request.codeStatus,'not-run');
    assert(fallback.request.sources.some(s=>s.path==='references/deterministic.md'));
    const out=ux.validateResult({findings:[],screenFindings:[]},fallback);assert.equal(out.coverage.status,'partial');assert.equal(out.coverage.code,'not-run');
  } finally { if(previous===undefined) delete process.env.APOLLO_UX_WRITER_PYTHON;else process.env.APOLLO_UX_WRITER_PYTHON=previous; }
});

test('combined individual proposal remains owned by the original executor and keeps bulk disabled',async t => {
  const f=fixture(t),report={facts:{scopes:[{nodeId:'11:1',name:'Перевод',overlay:false,width:800}],texts:[{
    node:{id:'31:1',name:'Description'},text:'Для  клиента',effectiveOpacity:1,scopeNodeId:'11:1',ancestors:[],owner:null}]}};
  const diagnostics=require('../src/skills/editorial/run-diagnostics'),trace=diagnostics.create('ux-writer-v2'),counts={attempts:0,completed:0,inputTexts:0};
  const originalCheck=editorial.check,calls=[];
  editorial.check=(profile,payload,options)=>{calls.push(payload.texts.length);return originalCheck(profile,payload,options);};
  t.after(()=>{editorial.check=originalCheck;});
  const prepared=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles,{onCheck:diagnostics.checkObserver(counts,trace)}),source=prepared.request.sources.find(s=>s.path==='references/default.md');
  const heading=source.text.match(/^#{1,6} (.+)$/m)[1];
  const result=await ux.finalizeResult({findings:[{nodeId:'31:1',priority:'warning',category:'Редполитика',message:'Контекстное уточнение.',replacement:'Для нового клиента',group:'Ясность',sources:[{path:source.path,ruleId:heading}]}],screenFindings:[]},prepared);
  assert.equal(result.findings.length,1);assert.equal(result.findings[0].replacement,'Для нового клиента');
  assert.equal(result.findings[0].bulkApplicable,false);assert.equal(result.findings[0].primaryGroup.label,'Ясность');
  assert.deepEqual(calls,[1]);assert.deepEqual(counts,{attempts:1,completed:1,inputTexts:1});
});

test('actual primary diagnostics count completed Python before a later source guard, never before preflight',async t=>{
  const f=fixture(t),profile=f.load('ux-writer-v2'),diagnostics=require('../src/skills/editorial/run-diagnostics');
  const counts={attempts:0,completed:0,inputTexts:0},observe=diagnostics.checkObserver(counts,diagnostics.create('ux-writer-v2'));
  const invalid=Object.assign(Error('EDITORIAL_SOURCE_INVALID'),{code:'EDITORIAL_SOURCE_INVALID'});
  await assert.rejects(editorial.check({...profile,assertCurrent(){throw invalid;}},{platform:'ab',texts:[]},{onCheck:observe}),e=>e===invalid);
  const controller=new AbortController();controller.abort();
  await assert.rejects(editorial.check(profile,{platform:'ab',texts:[]},{signal:controller.signal,onCheck:observe}),{name:'AbortError'});
  assert.deepEqual(counts,{attempts:0,completed:0,inputTexts:0});
  let stale=false;
  await assert.rejects(editorial.check({...profile,assertCurrent(){if(stale)throw invalid;profile.assertCurrent();}},
    {platform:'ab',texts:[{node:'31:1',screen:'Synthetic',layer:'Description',role:'description',text:'Для клиента',opacity:1}]},
    {onCheck:event=>{observe(event);if(event.status==='completed')stale=true;}}),e=>e===invalid);
  assert.deepEqual(counts,{attempts:1,completed:1,inputTexts:1});
});

test('original semantic passport refusal does no analysis or history write',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p);
  const raw={screens:[],coverage:[],findings:[],previous:[],criticalCopy:[],expertUncertainty:[],passportCheck:{status:'insufficient',questions:['Уточните, что именно пользователь должен сделать.']},classicRequired:{required:false,reasons:[]}};
  const stopped=await v2.review(raw,b,p,{model:'fake',date:'2026-12-02',cleanVariants:p.cleanVariants});
  assert.equal(stopped.recommendation.status,'stopped');assert.equal(stopped.history,null);assert.deepEqual(stopped.findings,[]);
  assert.equal(stopped.gates.passport.status,'blocked');assert.deepEqual(stopped.gates.passport.reasons.map(r=>r.message),raw.passportCheck.questions);emit(t,'reviewer-semantic-stopped',b,stopped);
  raw.findings=[{}];await assert.rejects(()=>v2.review(raw,b,p,{}),/TEXT_REVIEWER_RESPONSE_INVALID/);
});

test('UI fixture: one primary group, separate mechanical eligibility and real screen target',async t => {
  const f=fixture(t),report={facts:{scopes:[{nodeId:'11:1',name:'Клиенты',overlay:false,width:800}],texts:['Для кого','для  клиента','Папка','Каталог'].map((text,i)=>({
    node:{id:'31:'+i,name:'Description'},text,effectiveOpacity:1,scopeNodeId:'11:1',ancestors:[],owner:null}))}};
  const prepared=await ux.prepare(report,'desktop',f.release,f.runtime,undefined,fixtureRoles),checks=prepared.request.checks.findings.filter(row=>row.fixed_text);
  const rules=prepared.request.sources.find(s=>s.path==='references/rules.md'),heading=rules.text.match(/^#{1,6} (.+)$/m)[1];
  const raw={findings:checks.map(row=>({nodeId:row.node,priority:'warning',category:row.type,message:row.write,replacement:row.fixed_text,group:'Неразрывные пробелы',sources:[{path:'scripts/check.py',ruleId:row.rule}]})),
    screenFindings:[{scopeNodeId:'11:1',priority:'info',category:'Редполитика',message:'Папка и Каталог обозначают одну сущность.',group:'Согласованность экрана',sources:[{path:rules.path,ruleId:heading}]}]};
  const out=await ux.finalizeResult(raw,prepared);assert.equal(out.findings.length,2);assert.equal(out.findings[0].groupKey,out.findings[1].groupKey);
  assert.deepEqual(out.findings.map(row=>row.bulkApplicable),[true,false]);assert.notDeepEqual(out.findings[0].operationIds,out.findings[1].operationIds);
  assert.equal(out.screenFindings[0].scopeNodeId,'11:1');assert.equal(out.screenFindings[0].priority,'info');emit(t,'ux-primary-screen',report,out);
  const legacyPrepared={request:{texts:prepared.request.texts,checks:{findings:[],model_candidates:[],hygiene:[]},sources:[rules],coverageGaps:[]},version:'2.0.9',releaseId:'a'.repeat(64)};
  const legacy=ux.validateResult({findings:[]},legacyPrepared);assert(!Object.hasOwn(legacy,'screenFindings'));emit(t,'ux-legacy',report,legacy);
});

test('fixed upstream Python paths survive code snapshot and bootstrap; unknown executables stay forbidden',async t => {
  const f=fixture(t),api=require('../src/code-release/store'),home=path.join(f.root,'home');
  json(home,'package.json',{version:'1.4.67-local.editorial',dependencies:{}});put(home,'package-lock.json','{}');put(home,'node_modules/.package-lock.json','{}');put(home,'server.js','// synthetic, never launched');
  for(const [skill,entry] of Object.entries(editorial.upstream.skills)) for(const pin of entry.code) {
    const name='src/skills/editorial/upstream/'+skill+'/'+pin.path;assert(api.allowedFile(name));
    const bytes=fs.readFileSync(path.resolve(__dirname,'..',name));assert.equal(data.sha(bytes),pin.sha256);put(home,name,bytes);
  }
  put(home,'src/skills/editorial/original-manifest.json',fs.readFileSync(path.resolve(__dirname,'../src/skills/editorial/original-manifest.json')));
  for(const file of ['src/other.py','src/skills/editorial/upstream/ux-writer/scripts/other.py','../server.js','/server.js','src\\evil.py','src/a\u0000.py']) assert.equal(api.allowedFile(file),false);
  const payload=path.join(f.root,'payload'),profile=api.compatibility(home);
  const m=await api.snapshotCode({sourceRoot:home,destination:payload,profile,version:'1.4.67-local.editorial'});
  assert.equal(m.files.filter(pin=>pin.file.endsWith('.py')).length,5);assert.equal(api.readRelease(payload,profile).id,m.id);
  const state=await api.ensureStore({home,store:path.join(f.root,'code-store')});assert(state.current.id);
  const python=path.join(payload,'src/skills/editorial/upstream/ux-writer/scripts/check.py');fs.chmodSync(python,0o600);fs.appendFileSync(python,'# drift');assert.throws(()=>api.readRelease(payload,profile));
  put(home,'src/unknown.py','print(1)');assert.throws(()=>api.codeFiles(home),/CODE_PAYLOAD_UNSAFE/);
});

test('runtime mismatch and unlisted CSV are rejected and original model data retains exact spacing',t => {
  const f=fixture(t),rt=JSON.parse(fs.readFileSync(path.join(f.runtime,'portable-runtime.json')));
  rt.nativeSourceHash='c'.repeat(64);rt.id=data.idOf(rt);json(f.runtime,'portable-runtime.json',rt);assert.throws(()=>f.load('task-passport'),/RUNTIME_INCOMPATIBLE/);
  const other=fixture(t);put(other.release,'knowledge/unknown.csv','x');const m=other.manifest;m.files.push({file:'knowledge/unknown.csv',bytes:1,sha256:data.sha('x')});m.id=data.idOf(m);json(other.release,'manifest.json',m);
  assert.throws(()=>data.readReleaseFiles(other.release,other.runtime),/EXECUTABLE_FORBIDDEN/);
  const b={name:'Контроль',passport:[],links:[],screens:[{id:'11:1',name:'Текст',texts:[{id:'31:1',text:'Для\u00a0клиента',role:'description'}]}]};
  assert.equal(v2.modelInput(b,[],true).screens[0].texts[0].text,'Для\u00a0клиента');
  assert.equal(v2.modelInput(b,[]).screens[0].texts[0].text,'Для клиента');
});

test('CSV preserves ten columns and sorts priority, input screens and captured document order',() => {
  const decorate=require('../src/skills/editorial/ux-writer').decorate;
  const scopes=[{nodeId:'s1',name:'Первый',overlay:false},{nodeId:'s2',name:'Второй',overlay:false}];
  const texts=[{node:'a',scopeNodeId:'s2',screen:'Второй',layer:'A',text:'A',documentOrder:0},
    {node:'b',scopeNodeId:'s1',screen:'Первый',layer:'B',text:'B',documentOrder:20},
    {node:'c',scopeNodeId:'s1',screen:'Первый',layer:'C',text:'C',documentOrder:10},
    {node:'d',scopeNodeId:'s1',screen:'Первый',layer:'D',text:'D',documentOrder:30}];
  const message='Текст "цитата", проверка\nВторая строка';
  const result=decorate({coverageGaps:[],findings:texts.map(t=>({nodeId:t.node,priority:t.node==='d'?'error':'warning',group:'Группа',category:'Тип',message,replacement:null,sources:[{path:'original.md',ruleId:'Исходное правило'}]}))},
    {screenFindings:[]},{request:{scopes,texts,sources:[],codeStatus:'run'},unverifiedTexts:[],originalRevision:editorial.upstream.revision},()=>null);
  const rows=JSON.parse(require('node:child_process').execFileSync('/usr/bin/python3',['-B','-I','-c','import csv,io,json,sys; print(json.dumps(list(csv.reader(io.StringIO(sys.stdin.read()))),ensure_ascii=False))'],{input:result.editorialCsv,encoding:'utf8'}));
  assert(rows.every(row=>row.length===10));assert.deepEqual(rows.slice(1).map(row=>row[4]),['D','C','B','A']);assert(rows.slice(1).every(row=>row[7]===message));
});

const originalCheckerGoldens=[{"id":"primary-group-extra-minor-operation","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"A","layer":"Label","component":null,"role":"caption","text":"Для кого","opacity":1},{"screen":"Контрольный экран","node":"B","layer":"Label","component":null,"role":"caption","text":"Для  клиента","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"A","layer":"Label","role":"caption","text":"Для кого","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"неразрывный пробел после «Для»","write":"Неразрывный пробел после «для»","fixed_text":"Для кого","context":""},{"screen":"Контрольный экран","node":"B","layer":"Label","role":"caption","text":"Для  клиента","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"двойной пробел; неразрывный пробел после «Для»","write":"Двойной пробел; неразрывный пробел после «для»","fixed_text":"Для клиента","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":2,"checked":2,"glossary_pairs":145,"findings":2,"model_candidates":0,"hygiene":0}}},{"id":"already-fixed-is-idempotent","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"A","layer":"Label","component":null,"role":"caption","text":"Для кого","opacity":1},{"screen":"Контрольный экран","node":"B","layer":"Label","component":null,"role":"caption","text":"Для клиента","opacity":1}]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[],"stats":{"texts":2,"checked":2,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":0}}},{"id":"full-text-capitalization-glue-dot","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"C","layer":"Label","component":null,"role":"button","text":"оплатить в банке.","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"C","layer":"Label","role":"button","text":"оплатить в банке.","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"неразрывный пробел после «в»; строка — с большой буквы; точка в конце не нужна","write":"Неразрывный пробел после «в»; строка — с большой буквы; точка в конце не нужна","fixed_text":"Оплатить в банке","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"url-original-characterization","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","layer":"Label","component":null,"opacity":1,"node":"10:15","role":"caption","text":"Условия: https://example.com/legal"}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"10:15","layer":"Label","role":"caption","text":"Условия: https://example.com/legal","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"адрес сайта без https:// и www","write":"Адрес сайта без https:// и www","fixed_text":"Условия: example.com/legal","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"context-glossary-is-candidate","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"D","layer":"Label","component":null,"role":"button","text":"Далее","opacity":1}]},"exactCheckerOutput":{"findings":[],"model_candidates":[{"screen":"Контрольный экран","node":"D","layer":"Label","role":"button","text":"Далее","type":"Глоссарий","rule":"глоссарий/кнопки","severity":"🟡","found":"Далее","write":"Дальше","context":"Онбординги. В заявках пара — Продолжить/Назад"}],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":0,"model_candidates":1,"hygiene":0}}},{"id":"glossary-write-is-term-not-full-layer","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"E","layer":"Label","component":null,"role":"caption","text":"Канал: колцентр","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"E","layer":"Label","role":"caption","text":"Канал: колцентр","type":"Глоссарий","rule":"глоссарий/термины","severity":"🟡","found":"колцентр","write":"поддержка","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"code-skip-roles-and-empty","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"F","layer":"Label","component":null,"role":"product_name","text":"Для  бизнеса","opacity":1},{"screen":"Контрольный экран","node":"G","layer":"Label","component":null,"role":"stub","text":"Label","opacity":1},{"screen":"Контрольный экран","node":"H","layer":"Label","component":null,"role":"caption","text":" \n\t","opacity":1}]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[{"screen":"Контрольный экран","node":"G","layer":"Label","role":"stub","text":"Label","type":"Гигиена макета","rule":"гигиена/заглушка","severity":"ℹ️","found":"Label","write":"Заглушка вместо текста — не проверялась"}],"stats":{"texts":2,"checked":0,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":1}}},{"id":"visible-zero-opacity-is-hygiene","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"I","layer":"Label","component":null,"role":"caption","text":"Готово","opacity":0}]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[{"screen":"Контрольный экран","node":"I","layer":"Label","role":"caption","text":"Готово","type":"Гигиена макета","rule":"гигиена/прозрачный слой","severity":"ℹ️","found":"opacity 0","write":"Слой видимый, но полностью прозрачный — скрыть или удалить, если он не нужен"}],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":1}}},{"id":"decimal-digits-preserved","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"J","layer":"Label","component":null,"role":"caption","text":"10.123 ₽","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"J","layer":"Label","role":"caption","text":"10.123 ₽","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"дробная часть — через запятую; перед ₽ — узкий неразрывный пробел","write":"Дробная часть — через запятую; перед ₽ — узкий неразрывный пробел","fixed_text":"10,123 ₽","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"clean-checker-is-not-whole-workflow","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"K","layer":"Label","component":null,"role":"caption","text":"Готово","opacity":1}]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":0}}},{"id":"overlay-after-original-visual-selection","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"M","layer":"Label","component":null,"role":"caption","text":"Для кого","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"M","layer":"Label","role":"caption","text":"Для кого","type":"Типографика","rule":"гайд/автоисправления","severity":"🟡","found":"неразрывный пробел после «Для»","write":"Неразрывный пробел после «для»","fixed_text":"Для кого","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":1,"checked":1,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"organisation-is-original-glossary","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"N","layer":"Label","component":null,"role":"caption","text":"Организация","opacity":1},{"screen":"Контрольный экран","node":"O","layer":"Label","component":null,"role":"caption","text":"Компания","opacity":1}]},"exactCheckerOutput":{"findings":[{"screen":"Контрольный экран","node":"N","layer":"Label","role":"caption","text":"Организация","type":"Глоссарий","rule":"глоссарий/термины","severity":"🟡","found":"Организация","write":"компания","context":""}],"model_candidates":[],"hygiene":[],"stats":{"texts":2,"checked":2,"glossary_pairs":145,"findings":1,"model_candidates":0,"hygiene":0}}},{"id":"screen-consistency-is-model-stage","payload":{"platform":"ab","texts":[{"screen":"Контрольный экран","node":"N","layer":"Label","component":null,"role":"caption","text":"Папка","opacity":1},{"screen":"Контрольный экран","node":"O","layer":"Label","component":null,"role":"caption","text":"Каталог","opacity":1}]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[],"stats":{"texts":2,"checked":2,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":0}}},{"id":"empty-code-input","payload":{"platform":"ab","texts":[]},"exactCheckerOutput":{"findings":[],"model_candidates":[],"hygiene":[],"stats":{"texts":0,"checked":0,"glossary_pairs":145,"findings":0,"model_candidates":0,"hygiene":0}}}];

test('all 14 original checker goldens survive actual code and normalization without promoting candidates',async t => {
  const f=fixture(t),profile=f.load('ux-writer-v2');
  for(const golden of originalCheckerGoldens) {
    const checks=await editorial.check(profile,golden.payload),raw=structuredClone(checks);
    for(const row of raw.findings) delete row.operation_ids;
    assert.deepEqual(raw,golden.exactCheckerOutput,golden.id);
    const texts=golden.payload.texts.map((row,i)=>({...row,scopeNodeId:'s1',components:[],documentOrder:i}));
    const request={original:true,platform:golden.payload.platform==='abm'?'ios':'desktop',scopes:[{nodeId:'s1',name:'Контрольный экран',overlay:false}],texts,checks,
      sources:[{path:'scripts/glossary.csv',text:profile.documents.get('scripts/glossary.csv')}],coverageGaps:[],checkerSource:'scripts/check.py',glossarySource:'scripts/glossary.csv',codeStatus:'run'};
    const prepared={request,originalProfile:profile,originalRevision:profile.revision,version:profile.version,releaseId:profile.releaseId,unverifiedTexts:[]};
    const out=await ux.finalizeResult({findings:[],screenFindings:[]},prepared);
    const formal=[...checks.findings,...checks.hygiene],nodes=new Set(formal.map(row=>row.node));
    assert.equal(out.findings.length,nodes.size,golden.id);
    for(const row of formal) {
      const finding=out.findings.find(f=>f.nodeId===row.node);assert(finding,golden.id);
      assert(finding.message.includes(row.write),golden.id);
      assert(finding.sources.some(source=>source.path===(row.rule.startsWith('глоссарий/')?'scripts/glossary.csv':'scripts/check.py') && source.ruleId===row.rule),golden.id);
    }
  }
});
test('original glossary provenance rejects unknown, wrong-node and wrong-source model claims',async t => {
  const f=fixture(t),profile=f.load('ux-writer-v2'),golden=originalCheckerGoldens.find(c=>c.id==='organisation-is-original-glossary');
  const checks=await editorial.check(profile,golden.payload),texts=golden.payload.texts.map((row,i)=>({...row,scopeNodeId:'s1',components:[],documentOrder:i}));
  const request={original:true,platform:'desktop',scopes:[{nodeId:'s1',name:'Контрольный экран',overlay:false}],texts,checks,
    sources:[{path:'scripts/glossary.csv',text:profile.documents.get('scripts/glossary.csv')}],coverageGaps:[],checkerSource:'scripts/check.py',glossarySource:'scripts/glossary.csv',codeStatus:'run'};
  for(const [nodeId,path,ruleId] of [['N','scripts/glossary.csv','глоссарий/несуществующее'],['O','scripts/glossary.csv','глоссарий/термины'],['N','scripts/check.py','глоссарий/термины']]) {
    const out=ux.validateResult({findings:[{nodeId,priority:'warning',category:'Глоссарий',message:'Unobserved fake claim',replacement:'Fake full replacement',group:'Глоссарий',sources:[{path,ruleId}]}],screenFindings:[]},
      {request,version:profile.version,releaseId:profile.releaseId,originalRevision:profile.revision,unverifiedTexts:[]});
    assert.equal(out.findings.length,1);assert.equal(out.findings[0].nodeId,'N');assert(!out.findings[0].message.includes('Unobserved fake claim'));
    assert.equal(out.findings[0].replacement,null);assert.equal(out.findings[0].bulkApplicable,false);assert(out.coverageGaps.some(g=>g.includes('без подтверждённой ссылки')));
  }
});

test('original confirmed mismatch uses source Classic ground despite a text-only replacement',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p);
  b.passport.find(row=>row.field==='required_copy').text='Комиссия 0,5%';b.screens[0].texts[0].text='Комиссия 0,7%';b.screens[0].texts[0].role='description';
  b.scope.scopeRevision=v2.scopeRevision(b);b.uxWriterEvidence.pin.scopeRevision=b.scope.scopeRevision;
  const raw=reviewRaw(b),rule='1. Решает ли текст задачу';assert(p.rules.includes(rule));
  raw.coverage[0]={requirementId:'41:4',screenId:'11:1',status:'missing',evidence:'В паспорте 0,5%, в макете 0,7%.'};
  raw.findings=[{ruleId:rule,screenId:'11:1',nodeId:'31:1',requirementId:'41:4',signal:'red',how:'text',evidence:'Комиссия 0,7%',issue:'Подтверждённое расхождение с паспортом.',variant:'Комиссия 0,5%',previousId:null}];
  raw.classicRequired={required:true,reasons:[{screenId:'11:1',issue:'Уточните верную комиссию: в паспорте 0,5%, на экране 0,7%.'}]};
  assert(v2.validateInput(b));const out=await v2.review(raw,b,p,{model:'fake',date:'2026-12-02',cleanVariants:p.cleanVariants});
  assert.deepEqual(out.gaps,[]);assert.equal(out.readiness.status,'text_only');assert.equal(out.recommendation.status,'classic');assert.equal(out.editorDecision.status,'pending');
  assert(out.recommendation.reasons.some(r=>r.kind==='original_classic'&&r.message===raw.classicRequired.reasons[0].issue));assert.deepEqual(out.toFastTrack,raw.classicRequired.reasons);
  emit(t,'reviewer-original-classic',b,out);
});

test('original Classic false preserves host gates, while malformed and unknown reasons are rejected',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p),options={model:'fake',date:'2026-12-02',cleanVariants:p.cleanVariants};
  for(const value of [{required:true,reasons:[]},{required:false,reasons:[{screenId:'11:1',issue:'Причина'}]},
    {required:true,reasons:[{screenId:'outside',issue:'Причина'}]},{required:'true',reasons:[]}]) {
    const raw=reviewRaw(b);raw.classicRequired=value;await assert.rejects(()=>v2.review(raw,b,p,options),/TEXT_REVIEWER_RESPONSE_INVALID/);
  }
  b.uxWriterEvidence={runState:'not_run',runId:null,coverage:'unknown',freshness:'unknown',outcome:'unknown',unresolvedRequiredCount:null,pin:null};
  const result=await v2.review(reviewRaw(b),b,p,options);assert.equal(result.recommendation.status,'classic');assert(result.recommendation.reasons.some(r=>r.kind==='ux_writer_not_run'));
});

test('hypothesis and unconfirmed promise do not invent an intrinsic Classic reason or stop analysis',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),b=reviewInput(p),options={model:'fake',date:'2026-12-02',cleanVariants:p.cleanVariants};
  b.passport.push({id:'41:9',field:'sensitivity',text:'Условие ещё предстоит подтвердить.',hypothesis:true});
  b.scope.scopeRevision=v2.scopeRevision(b);b.uxWriterEvidence.pin.scopeRevision=b.scope.scopeRevision;
  const raw=reviewRaw(b);raw.findings=[{ruleId:'3. Продаёт ли текст целевое действие',screenId:'11:1',nodeId:'31:1',requirementId:null,signal:'info',how:'question',
    evidence:'Оплатить счёт',issue:'Уточните неподтверждённое обещание.',variant:null,previousId:null}];
  const out=await v2.review(raw,b,p,options);assert.equal(out.recommendation.status,'fast_track_candidate');assert(!out.recommendation.reasons.some(r=>r.kind==='original_classic'));
  const hypotheses=structuredClone(b);for(const row of hypotheses.passport)row.hypothesis=true;
  hypotheses.passportEvidence.readiness='insufficient';for(const field of Object.keys(hypotheses.passportEvidence.fields))hypotheses.passportEvidence.fields[field]='missing';
  assert.equal(v2.stopped(hypotheses,p),null);const limited=await v2.review(reviewRaw(hypotheses),hypotheses,p,options);assert.equal(limited.recommendation.status,'classic');
});

test('original v1 keeps public shape and explicitly limits missing authoritative evidence',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),next=reviewInput(p),body={schemaVersion:rp.WIRE,name:next.name,platform:next.platform,history:null,
    passport:next.passport,screens:next.screens,links:next.links},app=express();app.use(express.json());
  reviewer.mount(app,{loadSkill:()=>rp.load(f.release,f.runtime),agent:{provider:'synthetic',invoke:async request=>{
    assert.equal(request.format.name,'text_reviewer_v1');assert(request.format.schema.required.includes('classicRequired'));
    const {criticalCopy,expertUncertainty,passportCheck,...raw}=reviewRaw(next);return raw;
  }}});
  const base=await appFixture(t,app),route=reviewer.ROUTE+'/runs',headers={'Content-Type':'application/json',Origin:'null',[reviewer.KEY]:'e'.repeat(64)};
  const start=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body)}).then(r=>r.json());
  const done=await wait(base,route,start.id,headers);assert.equal(done.status,'completed');assert.equal(done.result.verdict,'classic');assert.equal(done.result.hub,null);
  assert(done.result.gaps.some(g=>g.includes('Клиент v1')));assert(!Object.hasOwn(done.result,'editorDecision'));emit(t,'reviewer-original-v1-limited',body,done.result);
});

test('Reviewer glossary cleanup preserves full text and formatting without replacing inside another word',async t => {
  const f=fixture(t),p=rp.load(f.release,f.runtime),items=[{id:'f'.repeat(24),screenId:'11:1',nodeId:'31:1',variant:'Организация и неОрганизация'}];
  await p.cleanVariants(items,new Map([['11:1',{texts:[{id:'31:1',role:'description'}]}]]),'ab');
  assert(items[0].variant.startsWith('Компания'));assert(items[0].variant.includes('неОрганизация'));assert(!items[0].variant.includes('некомпания'));
  assert(items[0].variant.includes('\u00a0'));
});
