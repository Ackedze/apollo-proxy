'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {once}=require('node:events'),express=require('express'),E=require('../src/skills/editorial'),D=require('../src/data-release');
const v07=require('../src/skills/task-passport/v07'),v3=require('../src/skills/task-passport/v3'),mount=require('../src/skills/task-passport').mount;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),clone=v=>JSON.parse(JSON.stringify(v));
const REVISION='6fbc72aaa2c5d774c0656d3308db91a0d50918cf';
function fixture(t){
  const source=process.env.APOLLO_PASSPORT_07_SOURCE;assert(source,'Exact approved Passport0.7 source required.');
  const inventory=JSON.parse(fs.readFileSync(path.join(path.dirname(source),'inventory.json')));assert.equal(inventory.revision,REVISION);
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-passport07-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(folder,file,b)=>{const target=path.join(folder,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,b);};
  const runtime=path.join(root,'runtime'),release=path.join(root,'release');put(runtime,'runtime.cjs','// fixture');
  const rt={schemaVersion:D.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:10,sha256:sha('// fixture')}]};rt.id=D.idOf(rt);put(runtime,'portable-runtime.json',JSON.stringify(rt));
  const id='task-passport-original',prefix='skills/'+id+'/',files=[],pins=[];
  for(const p of inventory.files){const b=fs.readFileSync(path.join(source,p.file));assert.equal(b.length,p.bytes);assert.equal(sha(b),p.sha256);put(release,prefix+p.file,b);pins.push({path:p.file,bytes:b.length,sha256:sha(b)});files.push({file:prefix+p.file,bytes:b.length,sha256:sha(b)});}
  const keys=crypto.generateKeyPairSync('ed25519'),trust=require('../src/skills/editorial/trusted-issuers.json'),issuer={id:crypto.randomUUID(),profiles:[id],publicKey:keys.publicKey.export({type:'spki',format:'pem'})};trust.issuers.push(issuer);t.after(()=>trust.issuers.splice(trust.issuers.indexOf(issuer),1));
  const descriptor=require('../scripts/authorize-editorial-profile').authorize({descriptor:{schemaVersion:'apollo.skill-package.v7',id,version:'0.7.0',name:'Task Passport',description:'Pinned original',executorId:'apollo.task-passport',upstream:{repository:'https://github.com/nkichigin/figma-skills',revision:REVISION,skill:'task-passport'},files:pins,compatibility:{profile:'passport-v4',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash}},root:path.join(release,prefix),issuer:issuer.id,privateKey:keys.privateKey.export({type:'pkcs8',format:'pem'})});
  const bytes=Buffer.from(JSON.stringify(descriptor));put(release,prefix+'manifest.json',bytes);files.push({file:prefix+'manifest.json',bytes:bytes.length,sha256:sha(bytes)});
  const m={schemaVersion:D.RELEASE_SCHEMA,generatedAt:'2026-12-04T21:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash,files};m.id=D.idOf(m);put(release,'manifest.json',JSON.stringify(m));
  const profile=E.load(release,runtime,id),input=clone(require('./fixtures/editorial-4cb3.json').passport.request);input.schemaVersion=v07.WIRE;input.originalRevision=REVISION;input.brief='Редизайн чатов';
  return {root,runtime,release,profile,input};
}
function sparse(input){return {status:'draft',passport:{flowIds:input.capture.flowIds,title:'Паспорт задачи',subtitle:'Чаты',status:'Черновик: дизайнер дополняет и подтверждает',sections:[{name:'Контекст',rows:[{label:'Тип задачи',source:'brief',value:'Редизайн чатов'}]},{name:'Флоу',rows:[{label:'Сценарий по экранам',source:'none',value:'Из брифа: редизайн чатов. Из макета: показан список сообщений. Гипотеза: пользователь выбирает нужный чат.'}]},{name:'Вопросы дизайнеру',rows:[{label:'Цель',source:'missing',value:'Какое действие пользователя означает успех?'}]}]},questions:[],links:[]};}
async function host(t,f,reply){
  let calls=0,entered=0;const app=express();app.use(express.json({limit:'30mb'}));mount(app,{loadSkill:()=>({version:'0.4.1',revision:'a'.repeat(40)}),loadOriginalSkill:()=>{throw Error('old profile absent');},loadOriginalSkillV4:()=>f.profile,enter:()=>{entered++;return()=>{};},agent:{provider:'codex',model:'fake',invoke:async args=>{calls++;assert(args.prompt.includes(f.profile.documents.get('SKILL.md')));return typeof reply==='function'?reply(args):clone(reply);}}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));const base='http://127.0.0.1:'+server.address().port,key='a'.repeat(64),headers={'Content-Type':'application/json','X-Apollo-Task-Passport-Key':key};
  const post=async input=>{const r=await fetch(base+'/skills/task-passport/runs',{method:'POST',headers,body:JSON.stringify(input)});return{status:r.status,body:await r.json()};};
  const poll=async id=>{for(let i=0;i<100;i++){const v=await(await fetch(base+'/skills/task-passport/runs/'+id,{headers})).json();if(['completed','failed','cancelled'].includes(v.status))return v;await new Promise(r=>setTimeout(r,5));}throw Error('not settled');};
  return {base,post,poll,counts:()=>({calls,entered})};
}
test('v7 actual loader exposes distinct0.7 capability and sparse source-none passport without readiness',t=>{
  const f=fixture(t),cap=v07.capability(f.profile);assert.equal(cap.schemaVersion,v07.WIRE);assert.equal(cap.originalRevision,REVISION);assert.equal(cap.rendererSha256,'f83bc67fe31b3bc2182930c56ac1090fe0d2caa62094c180a08960c3b5659153');
  assert.equal(v07.inputError(f.input,f.profile),null);assert.equal(v07.preflight(f.input),null);assert.equal(v3.preflight({...f.input,brief:'Редизайн чатов'}),'TASK_PASSPORT_BRIEF_REQUIRED');
  const result=v07.validateResult(sparse(f.input),f.input);assert.equal(result.passport.sections.length,3);assert.equal(result.passport.sections[1].rows[0].source,'none');assert(!JSON.stringify(result).includes('readiness'));assert(!JSON.stringify(result).includes('Для оценки задачи'));assert(result.csv.startsWith('"Раздел","Информация"'));assert.deepEqual(result.captureEvidence.edges,f.input.capture.edges);
});
test('formal v0.7 preflight accepts short content; excludes template/spam and exact70% boundary',t=>{
  const f=fixture(t);
  for(const brief of ['Оплата','Редизайн чатов','Собрать платежи API2 ISO20022','один два три четыре пять шесть семь 123 456 789'])assert.equal(v07.preflight({...f.input,brief}),null,brief);
  for(const brief of ['', '-', 'нет.', 'тест', 'asdf', '123','яяяя','оплата оплата','Цель бизнеса: …','один два три четыре пять шесть 123 456 789 012'])assert.equal(v07.preflight({...f.input,brief}),'TASK_PASSPORT_BRIEF_REQUIRED',brief);
});
test('real mount returns status and one sparse draft after short brief, rejected brief occupies no slot',async t=>{
  const f=fixture(t),h=await host(t,f,sparse(f.input));const status=await(await fetch(h.base+'/skills/task-passport/status')).json();assert(status.schemaVersions.includes(v07.WIRE));assert.equal(status.originals[0].skillVersion,'0.7.0');
  const bad=await h.post({...f.input,brief:'тест'});assert.equal(bad.status,400);assert.deepEqual(h.counts(),{calls:0,entered:0});
  const started=await h.post(f.input);assert.equal(started.status,202);const done=await h.poll(started.body.id);assert.equal(done.status,'completed');assert.equal(done.result.passport.sections.length,3);assert.equal(done.editorialDiagnostics.skillRevision,REVISION);
  if(process.env.APOLLO_EDITORIAL_WIRE_EVIDENCE==='1')t.diagnostic('PASSPORT07_WIRE '+Buffer.from(JSON.stringify({status,request:f.input,run:done})).toString('base64'));
});
test('unknown subject asks one question without brief readiness, frame, CSV or provider retry',async t=>{
  const f=fixture(t),reply={status:'clarification_required',passport:null,questions:['Что меняется, для кого и в каком продукте?'],links:[]},h=await host(t,f,reply);
  const start=await h.post({...f.input,brief:'Что-то меняется'}),done=await h.poll(start.body.id);assert.equal(done.status,'completed');assert.equal(done.result.status,'clarification_required');assert.equal(done.result.csv,null);assert.equal(done.editorialDiagnostics.outcome,'clarification_required');assert(!done.editorialDiagnostics.reasonCodes);assert.deepEqual(h.counts(),{calls:1,entered:1});
  assert.throws(()=>v07.validateResult({...reply,questions:[...reply.questions,'Второй вопрос']},f.input),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
});
test('bound links retain confirmed/hypothesis guards; irrelevant unknown need not be echoed',t=>{
  const f=fixture(t),raw=sparse(f.input);raw.links=clone(require('./fixtures/editorial-4cb3.json').passport.modelReply.links);assert(v07.validateResult(raw,f.input));
  raw.links[0].source='connector';assert.throws(()=>v07.validateResult(raw,f.input),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
});
