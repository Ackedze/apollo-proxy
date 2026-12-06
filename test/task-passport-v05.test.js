'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events'),express=require('express');
const passport=require('../src/skills/task-passport'),pp=require('../src/skills/task-passport/profile'),v05=require('../src/skills/task-passport/v05');
const editorial=require('../src/skills/editorial'),data=require('../src/data-release');
const protocol=require('../../../projects/Apollo/src/skills/task-passport/protocol');
const source=process.env.APOLLO_EDITORIAL_ORIGINALS_SOURCE || path.resolve(__dirname,'../../../design ft editors/skills-updated-bundle-v0.5');
const skill=process.env.APOLLO_PASSPORT_V05_SKILL || path.resolve(__dirname,'../../../shared/design-system_ab/apollo/skills/task-passport/SKILL.md');
const goal='Клиент должен самостоятельно оплатить выставленный счёт или отдельно скачать выписку без обращения в поддержку банка.';
const brief=goal+' Из уведомления клиент переходит к оплате, а из раздела Документы открывает выписки.';
const story='Клиент проверяет счёт, оплачивает его и получает подтверждение. В документах он отдельно скачивает выписку. Ошибка оплаты предлагает локальный повтор.';
const item=(field,value,source='hypothesis',screenId=null,quote=null)=>({field,value,source,screenId,quote});
const edge=(from,to,signal)=>({from,to,signal});
function input(links=[]) {return {schemaVersion:passport.WIRE_V2,brief,snapshot:{name:'Платёж и документы',notes:[],links,screens:[
  {id:'s1',name:'Счёт',box:[0,0,400,600],texts:['Комиссия 0,5%'],buttons:['Оплатить'],components:[]},
  {id:'s2',name:'Результат',box:[0,700,400,600],texts:['Платёж отправлен'],buttons:[],components:[]},
  {id:'s3',name:'Документы',box:[500,0,400,600],texts:['Выписка за месяц'],buttons:['Скачать выписку'],components:[]},
  {id:'s4',name:'Ошибка',box:[900,0,400,600],texts:['Платёж не отправлен'],buttons:['Попробовать ещё раз'],components:[]}]}};}
function raw(items=[],links=[],questions=[]) {const rows=[item('goal',goal,'brief',null,goal),item('scenario',story),...items];return {status:'draft',items:rows,links,questions,
  fields:{task_type:'missing',origin:'missing',goal:'grounded',action:items.some(i=>i.field==='action')?'grounded':'missing',required_copy:items.some(i=>i.field==='required_copy')?'grounded':'missing'},
  actionEvidence:rows.flatMap((i,itemIndex)=>i.field==='action'?[{itemIndex,kind:'task',briefQuote:goal,question:null}]:[])};}
function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-passport-v05-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const release=path.join(root,'data'),runtime=path.join(root,'runtime'),files=[];
  const put=(file,b)=>{const p=path.join(release,file);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b);files.push({file,bytes:Buffer.byteLength(b),sha256:data.sha(b)});};
  fs.mkdirSync(runtime);fs.writeFileSync(path.join(runtime,'runtime.cjs'),'// fixture');const rt={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:10,sha256:data.sha('// fixture')}]};rt.id=data.idOf(rt);fs.writeFileSync(path.join(runtime,'portable-runtime.json'),JSON.stringify(rt));
  const entry=editorial.upstream.skills['task-passport'];assert.equal(entry.revision,v05.REVISION);
  for(const pin of entry.files){const b=fs.readFileSync(pin.path==='SKILL.md'?skill:path.join(source,'task-passport',pin.path));assert.equal(data.sha(b),pin.sha256);put('skills/task-passport/'+pin.path,b);}
  const descriptor={schemaVersion:editorial.SCHEMA,id:'task-passport',version:'0.5.0',name:'Task Passport',description:'Exact v0.5 fixture',executorId:entry.executorId,upstream:{repository:editorial.upstream.repository,revision:entry.revision,skill:'task-passport'},files:entry.files};
  put('skills/task-passport/manifest.json',JSON.stringify(descriptor));
  const m={schemaVersion:data.RELEASE_SCHEMA,generatedAt:'2026-12-02T19:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash,files};m.id=data.idOf(m);fs.writeFileSync(path.join(release,'manifest.json'),JSON.stringify(m));
  const profile=editorial.load(release,runtime,'task-passport');return {profile,release,runtime,descriptor};
}
const values=(r,label)=>r.sections.flatMap(s=>s.rows).find(row=>row.label===label).items.map(i=>i.value);

test('v0.5 machine readiness agrees with unknown-flow status while all five facts stay grounded',t=>{
  const {profile}=fixture(t),body=input(),chunks=['Это доработка оплаты счёта','Пользователь приходит из уведомления','Бизнесу нужно увеличить долю оплаченных счетов','Самостоятельно оплатить счёт'];
  body.brief=chunks.join('. ');
  const items=['task_type','origin','goal','action'].map((field,i)=>item(field,chunks[i],'brief',null,chunks[i]));
  items.push(item('required_copy','Комиссия 0,5%','layout','s1','Комиссия 0,5%'));
  const answer={status:'draft',items,links:[],questions:[],fields:Object.fromEntries(pp.CONTEXT_FIELDS.map(f=>[f,'grounded'])),actionEvidence:[{itemIndex:3,kind:'task',briefQuote:chunks[3],question:null}]};
  const known=check(body,answer,profile);assert.equal(known.editorialContext.readiness,'sufficient');
  const unknown=structuredClone(answer);unknown.links=[{from:'s1',to:null,signal:'prototype',status:'unknown',confidence:'low',reason:'Экран назначения не прочитан.',question:'Куда ведёт переход?'}];
  const result=check(body,unknown,profile);assert.equal(result.editorialContext.readiness,'insufficient');
  assert.deepEqual(result.editorialContext.fields,known.editorialContext.fields);assert(Object.values(result.editorialContext.fields).every(f=>f==='grounded'));
  assert(values(result,'Статус').some(s=>s.includes('Контекст требует подтверждения')));
  emit(t,'v05-all-grounded-unknown',body,result);emit(t,'v05-all-grounded-known',body,known);
});

function check(body,answer,profile) {const result=passport.validateResult(answer,{...body,originalProfile:profile});assert(protocol.resultValid(result,passport.WIRE_V2,body.snapshot,body.brief));return result;}
function emit(t,name,input,result) {if(process.env.APOLLO_EDITORIAL_WIRE_EVIDENCE==='1')t.diagnostic('EDITORIAL_WIRE '+Buffer.from(JSON.stringify({name,input,result})).toString('base64'));}
test('v0.5 reader atomically selects new and old resource revisions; mixed sets reject',t=>{
  const f=fixture(t);assert.equal(f.profile.revision,v05.REVISION);assert.equal(f.profile.version,'0.5.0');f.profile.assertCurrent();
  const entry=editorial.upstream.skills['task-passport'];editorial.descriptorFiles({...f.descriptor,version:'0.4.1',upstream:{...f.descriptor.upstream,revision:entry.previous.revision},files:entry.previous.files},'task-passport');
  assert.throws(()=>editorial.descriptorFiles({...f.descriptor,upstream:{...f.descriptor.upstream,revision:entry.previous.revision}},'task-passport'));
  assert.throws(()=>editorial.descriptorFiles({...f.descriptor,upstream:{...f.descriptor.upstream,revision:'0'.repeat(40)}},'task-passport'));
});
test('actual prototype wins connector in either order, connector remains hypothesis, geometry leaves narrative unchanged',t=>{
  const {profile}=fixture(t),proto=edge('s1','s2','prototype'),arrow=edge('s1','s2','connector');
  for(const links of [[proto,arrow],[arrow,proto]]){const b=input(links),r=check(b,raw(),profile);assert.deepEqual(r.editorialContext.links,[{...proto,confidence:'high',confirmation:'observed'}]);assert.deepEqual(values(r,'Сценарий по экранам'),[story]);}
  const connector=check(input([arrow]),raw(),profile);assert.deepEqual(connector.editorialContext.links,[{...arrow,confidence:'low',confirmation:'unconfirmed'}]);
  const answer=raw([],[{...edge('s1','s2','geometry'),status:'hypothesis',confidence:'high',reason:null,question:null}]);const a=input(),b=input();b.snapshot.screens[1].box=[999,0,400,600];
  for(const body of [a,b]){const r=check(body,answer,profile);assert.deepEqual(r.editorialContext.links,[]);assert.deepEqual(values(r,'Сценарий по экранам'),[story]);}
});
function addScreens(body,count) {
  const {screens}=body.snapshot;
  for (let index=screens.length;index<count;index++) {
    screens.push({id:'s'+(index+1),name:'Экран '+(index+1),box:[index*400,0,400,600],texts:[],buttons:[],components:[]});
  }
}

test('input and v0.5 output preserve screen references past s999 within the request budget',t=>{
  const {profile}=fixture(t),body=input();
  addScreens(body,1001);
  const link=edge('s1000','s1001','prototype');
  body.snapshot.links.push(link);
  body.snapshot.screens.at(-1).texts=['Комиссия 0,5%'];
  assert.equal(passport.validateInput(body),true);
  const answer=raw([item('required_copy','Комиссия 0,5%','layout','s1001','Комиссия 0,5%')],
    [{...link,status:'confirmed',confidence:'high',reason:null,question:null}]);
  const result=check(body,answer,profile);
  assert.deepEqual(result.editorialContext.links,[{...link,confidence:'high',confirmation:'observed'}]);
  assert.deepEqual(values(result,'Что тексты обязаны донести'),['Комиссия 0,5%']);
  const invalid=structuredClone(body);
  invalid.snapshot.screens.at(-1).id='s1000';
  assert.equal(passport.validateInput(invalid),false);
  body.snapshot.screens[0].texts=Array.from({length:160},()=>'я'.repeat(400));
  assert.equal(passport.validateInput(body),false);
});

test('unknown/unread destination keeps exact reason and question, and never invents native endpoints',t=>{
  const {profile}=fixture(t),body=input(),reason='Экран назначения прототипа не прочитан.',question='Куда ведёт Продолжить?';
  const answer=raw([],[{from:'s1',to:null,signal:'prototype',status:'unknown',confidence:'low',reason,question}]);
  const r=check(body,answer,profile);assert.deepEqual(r.editorialContext.links,[]);assert(values(r,'Что уточнить').includes(reason));assert(values(r,'Что уточнить').includes(question));assert(values(r,'Статус').some(s=>s.includes('Контекст требует подтверждения')));emit(t,'v05-unknown',body,r);
  assert.equal(passport.validateInput(input([edge('s1',null,'prototype')])),false,'Current native input contract remains unchanged');
  const known=input([edge('s1','s2','prototype')]);answer.links[0].to='s2';const unread=check(known,answer,profile);assert.equal(unread.editorialContext.links[0].confirmation,'unconfirmed');assert.equal(unread.editorialContext.links[0].confidence,'low');
});
test('two supported task actions and original narrative/states survive; local retry is not a task target',t=>{
  const {profile}=fixture(t),body=input([edge('s1','s2','prototype')]);
  const answer=raw([item('action','Самостоятельно оплатить счёт','brief',null,goal),item('action','Отдельно скачать выписку','brief',null,goal),item('action','Попробовать ещё раз','layout','s4','Попробовать ещё раз'),item('states','Ошибка предлагает локальный повтор.'),item('required_copy','Комиссия 0,5%','layout','s1','Комиссия 0,5%')]);
  answer.actionEvidence[2].kind='local';answer.actionEvidence[2].question='Нужно ли отдельно описать повтор после ошибки?';const r=check(body,answer,profile);
  assert.deepEqual(values(r,'Целевое действие'),['Самостоятельно оплатить счёт','Отдельно скачать выписку']);assert.equal(r.editorialContext.fields.action,'grounded');assert.equal(r.editorialContext.fields.required_copy,'grounded');assert.deepEqual(values(r,'Сценарий по экранам'),[story]);assert.deepEqual(values(r,'Корнер-кейсы'),['Ошибка предлагает локальный повтор.']);emit(t,'v05-two-goals',body,r);
});
test('layout-derived coherent action remains hypothesis unless its actual native literal anchor supports grounded',t=>{
  const {profile}=fixture(t),body=input();const answer=raw([item('action','Проверить и самостоятельно оплатить счёт','layout','s1','Оплатить')]);const r=check(body,answer,profile);
  assert.deepEqual(values(r,'Целевое действие'),['Проверить и самостоятельно оплатить счёт']);assert.equal(r.editorialContext.fields.action,'missing');assert.equal(r.sections.flatMap(s=>s.rows).find(x=>x.label==='Целевое действие').items[0].source,'hypothesis');emit(t,'v05-layout-derived',body,r);
  const local=raw([item('action','Попробовать ещё раз','layout','s4','Попробовать ещё раз')]);local.actionEvidence[0].kind='unknown';local.actionEvidence[0].question='Какое действие завершает задачу пользователя?';const out=check(body,local,profile);assert.deepEqual(values(out,'Целевое действие'),['Нужно заполнить']);assert.equal(out.editorialContext.readiness,'insufficient');
});
test('action evidence binds one-to-one and rejects missing, forged, duplicate and non-action references',t=>{
  const {profile}=fixture(t),body=input(),answer=raw([item('action','Оплатить','layout','s1','Оплатить')]);
  for(const mutate of [r=>r.actionEvidence=[],r=>r.actionEvidence.push(r.actionEvidence[0]),r=>r.actionEvidence[0].itemIndex=0,r=>r.actionEvidence[0].itemIndex=99,r=>r.actionEvidence[0].briefQuote='Чужая цель']){const x=structuredClone(answer);mutate(x);assert.throws(()=>passport.validateResult(x,{...body,originalProfile:profile}),{code:'TASK_PASSPORT_RESPONSE_INVALID'});}
  const bad=structuredClone(answer);bad.items.at(-1).quote='Несуществующая кнопка';assert.throws(()=>passport.validateResult(bad,{...body,originalProfile:profile}));
});
test('original Reviewer freshness includes consumed UX descriptor/resources and prevents stale route completion',async t=>{
  const f=fixture(t),m=JSON.parse(fs.readFileSync(path.join(f.release,'manifest.json')));
  const put=(file,bytes)=>{const target=path.join(f.release,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);m.files.push({file,bytes:Buffer.byteLength(bytes),sha256:data.sha(bytes)});};
  for(const skill of ['text-reviewer','ux-writer']){
    const entry=editorial.upstream.skills[skill];
    for(const pin of entry.files)put('skills/'+entry.packageId+'/'+pin.path,fs.readFileSync(path.join(source,skill,pin.path)));
    put('skills/'+entry.packageId+'/manifest.json',JSON.stringify({schemaVersion:editorial.SCHEMA,id:entry.packageId,version:skill==='text-reviewer'?'0.2.2':'2.0.10',name:skill,description:'Exact original fixture',executorId:entry.executorId,upstream:{repository:editorial.upstream.repository,revision:editorial.upstream.revision,skill},files:entry.files}));
  }
  m.id=data.idOf(m);fs.writeFileSync(path.join(f.release,'manifest.json'),JSON.stringify(m));
  const profile=require('../src/skills/text-reviewer/profile').load(f.release,f.runtime),descriptor=path.join(f.release,'skills/ux-writer-v2/manifest.json');
  const pristine=fs.readFileSync(descriptor);fs.appendFileSync(descriptor,' ');profile.assertCurrent();fs.writeFileSync(descriptor,pristine);
  profile.uxWriterProfile();profile.assertCurrent();
  for(const name of ['manifest.json','SKILL.md','scripts/glossary.csv']){
    const file=path.join(f.release,'skills/ux-writer-v2',name),bytes=fs.readFileSync(file);fs.appendFileSync(file,' ');assert.throws(()=>profile.assertCurrent());fs.writeFileSync(file,bytes);profile.assertCurrent();
  }
  const reviewer=require('../src/skills/text-reviewer'),app=express();app.use(express.json());
  reviewer.mount(app,{loadSkill:()=>profile,agent:{provider:'synthetic',invoke:async()=>{fs.appendFileSync(descriptor,' ');return {};}}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const base='http://127.0.0.1:'+server.address().port,route='/skills/text-reviewer/runs',headers={'Content-Type':'application/json',Origin:'null',[reviewer.KEY]:'f'.repeat(64)};
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
  const body={schemaVersion:'apollo.text-reviewer.v1',name:'Оплата',platform:'ab',history:null,passport:pp.CONTEXT_FIELDS.map((field,i)=>({id:'41:'+i,field,text:goal,hypothesis:false})),screens:[{id:'11:1',name:'Оплата',image:png,texts:[{id:'31:1',text:'Оплатить',role:'button'}]}],links:[]};
  const response=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body)});assert.equal(response.status,202);const started=await response.json();
  let done;for(let i=0;i<100;i++){done=await fetch(base+route+'/'+started.id,{headers}).then(r=>r.json());if(done.status==='failed')break;await new Promise(r=>setTimeout(r,5));}
  assert.equal(done.status,'failed');assert.equal(done.error,'TEXT_REVIEWER_DATA_CHANGED');assert.equal(done.result,undefined);
});
for(const provider of ['openrouter','agent'])test('actual v0.5 route: pinned prompt, preflight, completion/status, refusal, cancellation, legacy '+provider,async t=>{
  const f=fixture(t),app=express();app.use(express.json());let calls=0,entered=0,mode='draft';
  const invoke=async request=>{calls++;if(request.format.name==='task_passport_v1'){assert(!request.format.schema.properties.actionEvidence);return {status:'draft',items:[],links:[],questions:[]};}assert(request.prompt.includes(fs.readFileSync(skill,'utf8')));assert(request.format.schema.properties.actionEvidence);return mode==='refusal'?{status:'brief_insufficient',items:[],links:[],questions:['Уточните предмет задачи.'],fields:Object.fromEntries(pp.CONTEXT_FIELDS.map(x=>[x,'missing'])),actionEvidence:[]}:raw([item('action','Самостоятельно оплатить счёт','brief',null,goal),item('action','Отдельно скачать выписку','brief',null,goal),item('states','Ошибка предлагает локальный повтор.')],[{from:'s3',to:null,signal:'prototype',status:'unknown',confidence:'low',reason:'Экран назначения прототипа не прочитан.',question:'Куда ведёт действие после документов?'}]);};
  passport.mount(app,{loadSkill:()=>f.profile,approval:provider==='openrouter'?{wait:async(_r,signal)=>{if(mode==='cancel')await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));return 'fake';}}:null,agent:{provider:'synthetic',invoke},invoke,enter(){entered++;return()=>{};}});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});const base='http://127.0.0.1:'+server.address().port,route='/skills/task-passport/runs',headers={'Content-Type':'application/json',Origin:'null',[passport.KEY]:'a'.repeat(64)};
  const post=(url,b)=>fetch(base+url,{method:'POST',headers,body:JSON.stringify(b)});const wait=async id=>{for(let i=0;i<200;i++){const r=await fetch(base+route+'/'+id,{headers}).then(r=>r.json());if(['completed','cancelled','failed'].includes(r.status))return r;await new Promise(r=>setTimeout(r,5));}throw Error('fixture timeout');};
  const status=await fetch(base+'/skills/task-passport/status',{headers}).then(r=>r.json());assert.equal(status.skillVersion,'0.5.0');assert.equal(status.originalRevision,v05.REVISION);
  for(const brief of ['asdf','']){const response=await post(route,{...input(),brief});assert.equal(response.status,400);if(!brief)emit(t,'v05-layout-only-'+provider,{status,input:{...input(),brief}},await response.json());}assert.deepEqual([calls,entered],[0,0]);
  const highScreenEdge=edge('s25','s29','prototype');
  const body=input([edge('s1','s2','prototype'),edge('s2','s3','connector'),highScreenEdge]);
  addScreens(body,29);
  const started=await post(route,body);
  assert.equal(started.status,202);
  let start=await started.json(),done=await wait(start.id);
  assert.equal(done.status,'completed');
  assert(protocol.resultValid(done.result,passport.WIRE_V2,body.snapshot,body.brief));
  assert(done.result.editorialContext.links.some(link=>link.from==='s25' && link.to==='s29' && link.confirmation==='observed'));
  emit(t,'v05-route-'+provider,{status,input:body},done);
  mode='refusal';start=await post(route,input()).then(r=>r.json());done=await wait(start.id);assert.deepEqual(done.result,{status:'brief_insufficient',questions:['Уточните предмет задачи.']});
  mode='legacy';start=await post(route,{...input(),schemaVersion:passport.WIRE,brief:''}).then(r=>r.json());done=await wait(start.id);assert.equal(done.status,'completed');assert.deepEqual(Object.keys(done.result).sort(),['sections','status']);
  if(provider==='openrouter'){mode='cancel';start=await post(route,input()).then(r=>r.json());const cancelled=await post(route+'/'+start.id+'/cancel',{}).then(r=>r.json());assert.equal(cancelled.status,'cancelled');}
});
