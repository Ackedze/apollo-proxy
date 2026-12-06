'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events'),express=require('express');
const editorial=require('../src/skills/editorial'),data=require('../src/data-release');
const passport=require('../src/skills/task-passport'),reviewer=require('../src/skills/text-reviewer');
const pv3=require('../src/skills/task-passport/v3'),rv3=require('../src/skills/text-reviewer/v3');
const fixtures=require('./fixtures/editorial-4cb3.json');
const clone=v=>JSON.parse(JSON.stringify(v));
const source=process.env.APOLLO_EDITORIAL_4CB3_SOURCE;
function fixture(t) {
  assert(source,'APOLLO_EDITORIAL_4CB3_SOURCE must name the exact pinned upstream input.');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-editorial-4cb3-test-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const release=path.join(root,'release'),runtime=path.join(root,'runtime'),files=[];
  const put=(r,f,b)=>{const p=path.join(r,f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b);};
  put(runtime,'runtime.cjs','// fixture');
  const rt={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:10,sha256:data.sha('// fixture')}]};
  rt.id=data.idOf(rt);put(runtime,'portable-runtime.json',JSON.stringify(rt));
  const add=(f,b)=>{put(release,f,b);files.push({file:f,bytes:Buffer.byteLength(b),sha256:data.sha(b)});};
  for(const [skill,entry] of Object.entries(editorial.editions.skills)) {
    for(const pin of [...entry.files,...entry.code]) {
      const b=fs.readFileSync(path.join(source,skill,pin.path));assert.equal(data.sha(b),pin.sha256);assert.equal(b.length,pin.bytes);
      add('skills/'+entry.packageId+'/'+pin.path,b);
    }
    add('skills/'+entry.packageId+'/manifest.json',JSON.stringify({schemaVersion:editorial.SCHEMA,id:entry.packageId,version:entry.version,name:skill,
      description:'Exact editorial original',executorId:entry.executorId,upstream:{repository:editorial.editions.repository,revision:editorial.editions.revision,skill},files:[...entry.files,...entry.code]}));
  }
  const m={schemaVersion:data.RELEASE_SCHEMA,generatedAt:'2026-12-04T11:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash,files};
  m.id=data.idOf(m);put(release,'manifest.json',JSON.stringify(m));
  return {root,release,runtime,passport:editorial.load(release,runtime,'task-passport-original'),reviewer:editorial.load(release,runtime,'text-reviewer-original')};
}
async function host(t,skill,options={}) {
  const f=fixture(t),subject=skill==='passport'?passport:reviewer,profile=f[skill],app=express();app.use(express.json({limit:'30mb'}));
  let entered=0,left=0,calls=0;
  const invoke=async args=>{calls++;return options.invoke?options.invoke(args):clone(fixtures[skill].modelReply);};
  subject.mount(app,{loadSkill:()=>({version:'0.5.0',revision:'1'.repeat(40),releaseId:'b'.repeat(64),assertCurrent(){}}),
    loadOriginalSkill:()=>profile,agent:{provider:'codex',model:'fake-model',invoke},enter:()=>{entered++;return()=>left++;},...options});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,key='c'.repeat(64),header=subject.KEY,route='/skills/'+(skill==='passport'?'task-passport':'text-reviewer')+'/runs';
  const request=async (method,p,body,k=key)=>fetch(base+p,{method,headers:{[header]:k,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const start=async body=>{const res=await request('POST',route,body);return {status:res.status,body:await res.json()};};
  const poll=async id=>{for(let i=0;i<100;i++){const res=await request('GET',route+'/'+id);const v=await res.json();if(['completed','failed','cancelled'].includes(v.status))return v;await new Promise(r=>setTimeout(r,5));}throw Error('fixture did not terminate');};
  return {f,base,route,key,request,start,poll,counts:()=>({entered,left,calls})};
}
function emit(t,name,input,result) {
  if(process.env.APOLLO_EDITORIAL_WIRE_EVIDENCE==='1')t.diagnostic('EDITORIAL_WIRE '+Buffer.from(JSON.stringify({name,input,result})).toString('base64'));
}

test('new profiles use exact separate original/code pins and pure REVIEW helpers; legacy manifest remains separate',t=>{
  const f=fixture(t);assert.equal(f.passport.version,'0.6.0');assert.equal(f.reviewer.version,'0.5.0');
  for(const [name,entry] of Object.entries(editorial.editions.skills)) {
    const p=f[name==='task-passport'?'passport':'reviewer'];assert.equal(p.revision,fixtures.revision);p.assertCurrent();
    for(const pin of entry.code)assert.equal(data.sha(fs.readFileSync(path.join(p.codeRoot,pin.path))),pin.sha256);
    assert(p.instructions.includes(fs.readFileSync(path.join(source,name,'SKILL.md'),'utf8')));
  }
  const original=fs.readFileSync(path.join(f.reviewer.codeRoot,'scripts/render_review.js'),'utf8');
  const pure=require('../src/skills/editorial/review-format').forProfile(f.reviewer);
  pure.validateReview(clone(fixtures.reviewer.modelReply));assert(pure.reviewCsv(fixtures.reviewer.modelReply).includes('checked-clean'));
  assert.equal(data.sha(Buffer.from(original)),editorial.editions.skills['text-reviewer'].code.find(p=>p.path==='scripts/render_review.js').sha256);
  const script=path.join(f.reviewer.codeRoot,'scripts/render_review.js');fs.appendFileSync(script,' ');
  assert.throws(()=>require('../src/skills/editorial/review-format').forProfile(f.reviewer),{code:'EDITORIAL_SOURCE_INVALID'});fs.writeFileSync(script,original);
  const acceptedPin={file:'skills/text-reviewer-original/scripts/render_review.js',...editorial.editions.skills['text-reviewer'].code.find(p=>p.path==='scripts/render_review.js')};
  assert(editorial.isPackagedScriptPin(acceptedPin));assert(!editorial.isPackagedScriptPin({...acceptedPin,sha256:'0'.repeat(64)}));assert(!editorial.isPackagedScriptPin({...acceptedPin,file:'skills/other/scripts/render_review.js'}));
  assert.equal(editorial.upstream.skills['task-passport'].revision,'1d38b6b1113362206ca19d05015209a47d750136');
  assert.equal(f.passport.codeRoot,f.passport.root);
  const store=require('../src/code-release/store');
  for(const name of ['task-passport/scripts/build_flow.py','text-reviewer/scripts/check.py'])assert(store.allowedFile('src/skills/editorial/upstream/4cb3/'+name));
  assert(!store.allowedFile('src/skills/editorial/upstream/4cb3/arbitrary.py'));
  const pin=f.passport.root+'/SKILL.md';fs.appendFileSync(pin,' ');assert.throws(()=>f.passport.assertCurrent(),{code:'EDITORIAL_SOURCE_INVALID'});
});

test('Passport v3 carries native evidence, nullable/out-of-scope targets and two-column CSV',t=>{
  fixture(t);const input=clone(fixtures.passport.request),raw=clone(fixtures.passport.modelReply);
  assert(pv3.validateInput(input));assert.equal(pv3.preflight(input),null);
  const result=pv3.validateResult(raw,input);assert.equal(result.links[0].status,'confirmed');assert.equal(result.links[1].to,null);assert.equal(result.links[2].to,'99:9');
  assert.deepEqual(result.captureEvidence.edges,input.capture.edges);assert.deepEqual(result.captureEvidence.screens[0].screenEvidence,input.capture.screens[0].screenEvidence);
  assert(result.csv.startsWith('"Раздел","Информация"'));assert(result.csv.includes('0,5%'));assert(!Object.hasOwn(result,'editorialContext'));
  emit(t,'passport-v3-prototype-null-external',input,result);
  for(const mutate of [r=>r.links[1].status='confirmed',r=>r.links[2].status='confirmed',r=>r.links.pop(),r=>r.links[0].source='connector',r=>r.passport.flowIds=['99:9']]){
    const bad=clone(raw);mutate(bad);assert.throws(()=>pv3.validateResult(bad,input),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
  }
  input.images[1]={screenId:'11:2',status:'unavailable',image:null,reason:'Снимок недоступен'};
  const partial=pv3.validateResult(raw,input);assert.equal(partial.captureEvidence.screens[1].image.status,'unavailable');
  emit(t,'passport-v3-png-unavailable',input,partial);
});

test('Passport v3 preflight rejects short/placeholder/repeated text before enter, approval or provider',async t=>{
  const h=await host(t,'passport');
  for(const brief of ['', 'asdf', Array(15).fill('оплата').join(' '), 'один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать']){
    const input=clone(fixtures.passport.request);input.brief=brief;const r=await h.start(input);assert.equal(r.status,400);assert.equal(r.body.error,'TASK_PASSPORT_BRIEF_REQUIRED');
  }
  assert.deepEqual(h.counts(),{entered:0,left:0,calls:0});
});

test('Passport v3 real mount sends images and original instructions; status and per-run ownership',async t=>{
  let seen;const h=await host(t,'passport',{invoke:async args=>{seen=args;return clone(fixtures.passport.modelReply);}});
  const status=await (await fetch(h.base+'/skills/task-passport/status')).json();assert(status.schemaVersions.includes(pv3.WIRE));assert.equal(status.originals[0].skillVersion,'0.6.0');
  emit(t,'passport-v3-status',null,status);
  const start=await h.start(fixtures.passport.request);assert.equal(start.status,202);const v=await h.poll(start.body.id);assert.equal(v.status,'completed');
  assert(seen.prompt.includes(h.f.passport.documents.get('SKILL.md')));assert.equal(seen.images.length,2);assert.equal(v.editorialDiagnostics.skillRevision,fixtures.revision);
  assert.equal((await h.request('GET',h.route+'/'+v.id,null,'d'.repeat(64))).status,404);
  assert.deepEqual(h.counts(),{entered:1,left:1,calls:1});emit(t,'passport-v3-completed-run',fixtures.passport.request,v);
});

test('Passport v3 semantic refusal has no PASSPORT/CSV; empty flow skips provider',async t=>{
  const h=await host(t,'passport',{invoke:async()=>({status:'brief_insufficient',passport:null,questions:['Какую задачу бизнеса решает флоу?'],links:[]})});
  const v=await h.poll((await h.start(fixtures.passport.request)).body.id);assert.equal(v.result.status,'brief_insufficient');assert.equal(v.result.csv,null);assert.equal(v.result.passport,null);
  emit(t,'passport-v3-brief-insufficient',fixtures.passport.request,v);
  const empty=clone(fixtures.passport.request);empty.capture.screens=[];empty.images=[];empty.capture.edges=[];
  const stopped=await h.poll((await h.start(empty)).body.id);assert.equal(stopped.result.status,'flow_not_found');assert.equal(h.counts().calls,1);
});

test('Reviewer v3 preserves canonical REVIEW, route/readiness and unknown hygiene without old fast-track gates',t=>{
  const f=fixture(t);const input=clone(fixtures.reviewer.request);assert(rv3.validateInput(input));
  const result=rv3.validateResult(clone(fixtures.reviewer.modelReply),input,f.reviewer);
  assert.equal(result.review.verdict,'fast-track');assert.equal(result.review.textOnlyReadiness,'text-only');assert.deepEqual(result.editorDecision,{status:'pending'});
  assert(result.csv.includes('"Тип записи","ID экрана","Имя экрана"'));assert(result.csv.includes('checked-clean'));assert(!Object.hasOwn(result,'gates'));
  emit(t,'reviewer-v3-unknown-ux-fast-track',input,result);
  const partial=clone(fixtures.reviewer.modelReply);partial.screens[1].status='checked-partial';partial.coverage.label='partial';partial.coverage.limitations=['Важное условие не читается.'];partial.verdict='classic';partial.reason='Условие второго экрана прочитано частично.';
  const output=rv3.validateResult(partial,input,f.reviewer);assert.equal(output.review.screens[1].status,'checked-partial');assert.equal(output.review.coverage.reviewed,2);emit(t,'reviewer-v3-partial',input,output);
  const bad=clone(partial);bad.verdict='fast-track';assert.throws(()=>rv3.validateResult(bad,input,f.reviewer),{code:'TEXT_REVIEWER_RESPONSE_INVALID'});
});

test('Reviewer v3 uses actual original validator for actions, screen names and coverage consistency',t=>{
  const f=fixture(t);const input=clone(fixtures.reviewer.request),raw=clone(fixtures.reviewer.modelReply);
  const rec={signal:'info',check:'Понятность',criterion:'Требуется уточнение условия',original:'Комиссия 0,5%',issue:'Условие требует решения команды.',source:'Точное требование паспорта',confidence:'высокая',action:'нужно решение команды/дизайнера',how:'design',variant:null,repeat:false};
  raw.verdict='classic';raw.textOnlyReadiness='requires-design/product';raw.screens[0].status='checked-issues';raw.screens[0].recs=[rec];
  assert.equal(rv3.validateResult(raw,input,f.reviewer).review.textOnlyReadiness,'requires-design/product');
  for(const mutate of [r=>r.screens[0].recs[0].action='нужно решение команды или дизайнера',r=>r.coverage.reviewed=1,r=>r.screens[0].status='checked-clean',r=>r.requirements[0].screenName='Другой экран',r=>r.screens[0].recs[0].variant='Выдуманная правка']){
    const bad=clone(raw);mutate(bad);assert.throws(()=>rv3.validateResult(bad,input,f.reviewer),{code:'TEXT_REVIEWER_RESPONSE_INVALID'});
  }
});

test('Reviewer v3 stops only missing/ambiguous passport or empty screens before provider',async t=>{
  const h=await host(t,'reviewer');
  for(const mutate of [b=>b.capture.passport=null,b=>{b.capture.passport=null;b.capture.passportAmbiguous=true;b.capture.passportQuestion='Какой паспорт относится к флоу?';},b=>{b.capture.screens=[];b.images=[];}]){
    const input=clone(fixtures.reviewer.request);mutate(input);const r=await h.start(input);assert.equal(r.status,202);assert.equal(r.body.result.status,'stopped');assert.equal(r.body.result.review,null);assert.equal(r.body.result.csv,null);emit(t,'reviewer-v3-native-context-stop',input,r.body);
  }
  assert.equal(h.counts().calls,0);
});

test('Reviewer v3 honours editorial connector clarification without changing raw orderMethod/source',t=>{
  const f=fixture(t);const input=clone(fixtures.reviewer.request);input.capture.edges=[{from:'11:1',to:'11:2',via:null,source:'connector'}];input.capture.orderMethod='explicit-links';
  const result=rv3.validateResult(clone(fixtures.reviewer.modelReply),input,f.reviewer);assert.equal(result.captureEvidence.orderMethod,'explicit-links');assert.equal(result.captureEvidence.edges[0].source,'connector');assert(!Object.hasOwn(result.captureEvidence.edges[0],'confirmation'));
  emit(t,'reviewer-v3-connector-editorial-clarification',input,result);
});

test('Reviewer v3 real mount, history subset preservation and cancelled/failed diagnostics',async t=>{
  const input=clone(fixtures.reviewer.request);input.capture.previous={frameId:'13:1',screens:['11:1','11:2','11:3'],state:{version:1,open:[{screenId:'11:3',issue:'Не просмотрено'}]}};
  let seen;const h=await host(t,'reviewer',{invoke:async args=>{seen=args;return clone(fixtures.reviewer.modelReply);}});
  const status=await (await fetch(h.base+'/skills/text-reviewer/status')).json();assert(status.schemaVersions.includes(rv3.WIRE));assert.equal(status.originals[0].skillVersion,'0.5.0');emit(t,'reviewer-v3-status',null,status);
  const v=await h.poll((await h.start(input)).body.id);assert.equal(v.status,'completed');assert(seen.prompt.includes(h.f.reviewer.documents.get('SKILL.md')));assert.equal(seen.images.length,2);
  assert.deepEqual(v.result.review.state.open,input.capture.previous.state.open);assert.deepEqual(v.result.previous,input.capture.previous);assert.equal(v.result.review.state.apolloReviewV3.verdict,'fast-track');emit(t,'reviewer-v3-completed-run',input,v);
  const cancelled=await host(t,'reviewer',{invoke:({cancellation})=>new Promise((resolve,reject)=>cancellation.addEventListener('abort',()=>reject(cancellation.reason),{once:true}))});
  const start=await cancelled.start(fixtures.reviewer.request);await cancelled.request('POST',cancelled.route+'/'+start.body.id+'/cancel');const cv=await cancelled.poll(start.body.id);assert.equal(cv.status,'cancelled');assert.equal(cv.editorialDiagnostics.status,'cancelled');
  const failed=await host(t,'reviewer',{invoke:async()=>({})});const fv=await failed.poll((await failed.start(fixtures.reviewer.request)).body.id);assert.equal(fv.status,'failed');assert.equal(fv.error,'TEXT_REVIEWER_RESPONSE_INVALID');assert.equal(fv.editorialDiagnostics.failure.code,fv.error);
});

test('new wire rejects mismatched revision, capture/image scope and untrusted executable bytes before provider',async t=>{
  const h=await host(t,'passport');
  for(const mutate of [b=>b.originalRevision='0'.repeat(40),b=>b.collectorSha256='0'.repeat(64),b=>b.images[0].screenId='99:9',b=>b.images[0].image='data:image/png;base64,YmFk',b=>b.capture.screens[1].id='11:1']){
    const b=clone(fixtures.passport.request);mutate(b);assert.equal((await h.start(b)).status,400);
  }
  assert.deepEqual(h.counts(),{entered:0,left:0,calls:0});
});

test('both v3 mounts use existing per-run OpenRouter approval before a fake provider',async t=>{
  for(const skill of ['passport','reviewer']) {
    const events=[];
    const h=await host(t,skill,{approvalSupported:true,approval:{wait:async details=>{events.push(details.kind);return 'synthetic-key';}},
      invoke:async args=>{assert.equal(args.key,'synthetic-key');assert.equal(events.length,1);events.push('provider');return clone(fixtures[skill].modelReply);}});
    const v=await h.poll((await h.start(fixtures[skill].request)).body.id);assert.equal(v.status,'completed');assert.deepEqual(events,[skill==='passport'?'task-passport':'text-reviewer','provider']);
  }
});

test('Passport agent image attachment uses local private temp files and removes them after its fake process',async()=>{
  let directory;
  const invoke=require('../src/skills/task-passport/agent').createAgentInvoker({isolate:async(_bin,args)=>args,
    run:async(args,prompt,_output,_unused,_phase,options)=>{
      directory=options.workingDirectory;assert(args.includes('--image'));assert(prompt.includes('SCREEN_IMAGES='));
      const file=args[args.indexOf('--image')+1];assert(fs.readFileSync(file).length>33);assert.equal(fs.statSync(file).mode&0o777,0o600);
      return {};
    }});
  await invoke({prompt:'Synthetic',images:[{id:'11:1',url:fixtures.passport.request.images[0].image}],format:{schema:{type:'object'}}});
  assert(directory);assert(!fs.existsSync(directory));
});

test('Passport Claude image adapter enables existing read-only image tools and keeps no-image/Codex tools disabled',async()=>{
  const Module=require('node:module'),filename=require.resolve('../src/skills/task-passport/agent');
  const common=require('../src/cli-agent'),config=require('../src/config');
  for(const provider of ['claude','codex'])for(const withImage of [true,false]){
    const instance=new Module(filename,module);instance.filename=filename;instance.paths=module.paths;
    const originalRequire=instance.require.bind(instance);
    instance.require=id=>id==='../../config'?{...config,CLI_PROVIDER:provider,AGENT_MODEL:'fixture-model'}:originalRequire(id);
    instance._compile(fs.readFileSync(filename,'utf8'),filename);
    let directory;
    const invoke=instance.exports.createAgentInvoker({isolate:async(_bin,args)=>args,run:async(args,prompt,output,_unused,_phase,options)=>{
      directory=options.workingDirectory;
      const image=args.includes('--image')?args[args.indexOf('--image')+1]:null;
      assert.equal(Boolean(image),withImage);
      assert(args.includes('features.apps=false'));assert(args.includes('features.web_search=false')||args.includes('web_search="disabled"'));
      assert.equal(args[args.indexOf('--model')+1],'fixture-model');
      if(image){assert.equal(fs.statSync(image).mode&0o777,0o600);assert.equal(path.dirname(image),directory);assert(prompt.includes('11:1'));}
      if(provider==='claude'){
        const adapted=common.buildClaudeInvocation(args,prompt,output,{model:'fixture-model'});
        for(const flag of ['--tools','--allowedTools'])assert.equal(adapted.args[adapted.args.indexOf(flag)+1],withImage?'Read,Glob,Grep':'');
        assert(adapted.args.includes('--permission-mode'));assert(adapted.args.includes('--strict-mcp-config'));assert(!adapted.args.includes('Bash'));
        if(image)assert(adapted.prompt.includes(image));
      }else assert(args.includes('features.shell_tool=false'));
      return {};
    }});
    await invoke({prompt:'Synthetic',images:withImage?[{id:'11:1',url:fixtures.passport.request.images[0].image}]:[],format:{schema:{type:'object'}}});
    assert(directory);assert(!fs.existsSync(directory));
    const controller=new AbortController();controller.abort();let called=false;
    const cancelled=instance.exports.createAgentInvoker({run:async()=>{called=true;}});
    await assert.rejects(cancelled({prompt:'Synthetic',format:{schema:{}},cancellation:{throwIfAborted:()=>controller.signal.throwIfAborted()}}));assert.equal(called,false);
  }
});

test('both v3 mounts fail closed on changed selected package after provider without publishing a result',async t=>{
  for(const skill of ['passport','reviewer']) {
    let h;h=await host(t,skill,{invoke:async()=>{
      fs.appendFileSync(path.join(h.f[skill].root,'SKILL.md'),' ');return clone(fixtures[skill].modelReply);
    }});
    const v=await h.poll((await h.start(fixtures[skill].request)).body.id);assert.equal(v.status,'failed');assert(!v.result);
    assert.equal(v.error,skill==='passport'?'EDITORIAL_SOURCE_INVALID':'TEXT_REVIEWER_DATA_CHANGED');assert.equal(v.editorialDiagnostics.status,'failed');
  }
});

test('both v3 mounts refuse an unavailable original profile before agent and approval',async t=>{
  for(const skill of ['passport','reviewer']) {
    const h=await host(t,skill,{loadOriginalSkill:()=>{throw Object.assign(Error('private error text'),{code:'EDITORIAL_SOURCE_INVALID'});}});
    const v=await h.start(fixtures[skill].request);assert.equal(v.status,503);assert(!JSON.stringify(v.body).includes('private error text'));assert.equal(h.counts().calls,0);
  }
});

test('Reviewer v3 mounted model verdicts preserve classic partial and canonical stopped without a false clean',async t=>{
  let reply;const h=await host(t,'reviewer',{invoke:async()=>reply});
  for(const stopped of [false,true]) {
    const input=clone(fixtures.reviewer.request);reply=clone(fixtures.reviewer.modelReply);reply.verdict=stopped?'stopped':'classic';
    reply.reason=stopped?'Необходимые экраны недоступны для содержательной проверки.':'Важное условие прочитано частично.';
    reply.coverage={reviewed:stopped?0:2,total:2,label:stopped?'none':'partial',limitations:[reply.reason]};
    reply.screens.forEach(s=>s.status=stopped?'not-checked':'checked-partial');reply.requirements.forEach(q=>{q.status='не проверено';q.evidence=reply.reason;});
    input.images.forEach(i=>{i.status='unavailable';i.image=null;i.reason='Снимок недоступен';});
    const v=await h.poll((await h.start(input)).body.id);assert.equal(v.status,'completed');assert.equal(v.result.review.verdict,reply.verdict);
    assert(v.result.review.screens.every(s=>s.status!=='checked-clean'));assert.equal(v.result.review.coverage.reviewed,stopped?0:2);
    assert.equal(v.editorialDiagnostics.outcome,reply.verdict);emit(t,'reviewer-v3-mounted-'+reply.verdict,input,v);
  }
});

test('Reviewer v3 sends editorial connector clarification and preserves material/classic versus immaterial/fast-track fake conclusions',async t=>{
  let important=false;
  const h=await host(t,'reviewer',{invoke:async args=>{
    assert(args.prompt.includes('https://github.com/nkichigin/figma-skills/pull/2#issuecomment-7409642557'));
    assert(args.prompt.includes('один коннектор не снимает ограничение по существенному переходу'));
    const r=clone(fixtures.reviewer.modelReply);
    r.reason=important?'Существенный переход к оплате подтверждён только коннектором и остаётся гипотезой.':'Переход несущественен для проверки указанного условия; остальные условия fast-track выполнены.';
    if(important){
      r.verdict='classic';r.textOnlyReadiness='mixed';r.flowRecs=[{screenId:null,screenName:null,signal:'info',check:'Переход',criterion:'Нужно подтвердить существенный переход прототипом',original:null,
        issue:'Коннектор задаёт порядок просмотра, но не подтверждает существенный переход к оплате.',source:'Гипотеза по connector; raw orderMethod=explicit-links',confidence:'не подтверждено',action:'задать вопрос',how:'question',variant:null,repeat:false}];
    }
    return r;
  }});
  for(important of [true,false]) {
    const input=clone(fixtures.reviewer.request);input.capture.orderMethod='explicit-links';input.capture.edges=[{from:'11:1',to:'11:2',via:null,source:'connector'}];
    const v=await h.poll((await h.start(input)).body.id);assert.equal(v.status,'completed');assert.equal(v.result.review.verdict,important?'classic':'fast-track');
    assert.equal(v.result.captureEvidence.orderMethod,'explicit-links');assert.equal(v.result.captureEvidence.edges[0].source,'connector');assert(!Object.hasOwn(v.result.captureEvidence.edges[0],'confirmation'));
    emit(t,'reviewer-v3-connector-'+(important?'material-classic':'immaterial-fast-track'),input,v);
  }
});
