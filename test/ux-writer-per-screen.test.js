'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runScreens}=require('../src/skills/editorial/ux-writer');
const native=require('../src/skills/editorial/native-reads');
test('original instruction occurs once in the prompt, unchanged inside DATA; serialization and sources retain their meaning',()=>{
 const {buildInvocation}=require('../src/skills/editorial/ux-writer');
 const request={original:true,instructions:'Оригинальный навык\n«Для\u00a0кого» — без изменений.',texts:[],scopes:[],sources:[],checks:{findings:[],model_candidates:[],hygiene:[]}};
 const before=structuredClone(request),{prompt,input}=buildInvocation(request),marker='\nDATA=',index=prompt.lastIndexOf(marker);
 assert.equal(prompt.slice(index+marker.length),input);assert(!prompt.slice(0,index).includes(request.instructions));
 assert.equal(JSON.parse(input).instructions,request.instructions);assert.equal(prompt.split(JSON.stringify(request.instructions)).length-1,1);
 assert.deepEqual(request,before);assert(prompt.includes('DATA.instructions'));
});
const profile={original:true,version:'2.0.11',releaseId:'release',revision:'revision',assertCurrent(){}};
const scopes=[{nodeId:'1:1',name:'Первый',width:800},{nodeId:'1:2',name:'Второй',width:390}];
const discovery={reportKind:'apollo-ux-writer-report',reportId:'discovery',scan:{channel:'Desktop'},facts:{scopes:[],texts:[],pendingScopes:scopes}};
function captured(id){return {reportKind:'apollo-ux-writer-report',reportId:id,scan:{channel:'Desktop'},facts:{scopes:[{...scopes.find(s=>s.nodeId===id),overlay:false}],
 texts:[{node:{id:'text-'+id,name:'Label',visible:true},scopeNodeId:id,effectiveOpacity:1,text:'Для кого\n«Пример»',ancestors:[]}]}};}
function finalized(report){return {skillId:'ux-writer-v2',skillVersion:profile.version,releaseId:profile.releaseId,originalRevision:profile.revision,
 findings:report.facts.texts.map(t=>({nodeId:t.node.id,priority:'warning',category:'Типографика',message:'Правка',replacement:'Для\u00a0кого',primaryGroup:{id:'same',label:'Типографика'},sources:[{path:'scripts/check.py',ruleId:'short'}],bulkApplicable:true})),
 screenFindings:[],unverifiedTexts:[],coverageGaps:[],coverage:{status:'complete',code:'run',screens:1,texts:1}};}
function prepared(report){return {scopes:report.facts.scopes,texts:report.facts.texts.map((t,i)=>({node:t.node.id,screen:report.facts.scopes[0].name,layer:t.node.name,role:'label',text:t.text,documentOrder:i}))};}
test('one original screen finishes role/check/analysis/replacement validation before collecting the next; CSV quotes multiline text',async()=>{
 const order=[],inputs=[];
 const result=await runScreens(discovery,{profile,onInput:x=>inputs.push(JSON.parse(x)),readScreen:async id=>{order.push('collect:'+id);return[{scopeNodeId:id,status:'available',report:captured(id)}];},
  analyzeScreen:async(report,options)=>{const id=report.facts.scopes[0].nodeId;assert.equal(report.facts.texts.length,1);
   for(const step of ['roles','check','analysis','validation']){await new Promise(setImmediate);order.push(step+':'+id);}
   options.onPrepared(prepared(report));options.onInput(JSON.stringify({scope:id}));return finalized(report);}});
 assert.deepEqual(order,scopes.flatMap(s=>['collect','roles','check','analysis','validation'].map(step=>step+':'+s.nodeId)));
 assert.equal(result.findings.length,2);assert(result.findings.every(f=>f.bulkApplicable));assert.deepEqual(result.coverage,{status:'complete',code:'run',screens:2,texts:2});
 assert(result.editorialCsv.includes('"Для кого\n«Пример»"'));assert.equal(inputs.at(-1).screens.length,2);
});
test('unavailable is partial and continues; zero available screens never report complete or executed checker',async()=>{
 for(const all of [false,true]){
  const called=[];const result=await runScreens(discovery,{profile,readScreen:async id=>{called.push(id);return id==='1:1'||all?[{scopeNodeId:id,status:'unavailable',reason:'read-characters: unavailable'}]:[{scopeNodeId:id,status:'available',report:captured(id)}];},
   analyzeScreen:async(report,o)=>{o.onPrepared(prepared(report));return finalized(report);}});
  assert.deepEqual(called,['1:1','1:2']);assert.equal(result.coverage.status,'partial');assert.equal(result.coverage.code,'not-run');assert.equal(result.findings.length,all?0:1);
  assert.equal(result.coverageGaps.length,all?2:1);
 }
});
test('cancel, source drift and stage failure prevent all subsequent native reads',async()=>{
 for(const mode of ['cancel','stale','stage']){
  const controller=new AbortController(),reads=[];let stale=false;
  await assert.rejects(runScreens(discovery,{profile:{...profile,assertCurrent(){if(stale)throw Error('UX_WRITER_DATA_CHANGED');}},signal:controller.signal,
   readScreen:async id=>{reads.push(id);return[{scopeNodeId:id,status:'available',report:captured(id)}];},analyzeScreen:async()=>{
    if(mode==='cancel')controller.abort();else if(mode==='stale')stale=true;else throw Error('UX_WRITER_RESPONSE_INVALID');return finalized(captured('1:1'));}}));
  assert.deepEqual(reads,['1:1']);
 }
});
test('foreign scope, overlapping text identity, wrong file/channel and release drift cannot be merged',async()=>{
 for(const mode of ['foreign','duplicate','file','channel','release']){
  let first=true;
  await assert.rejects(runScreens(discovery,{profile,readScreen:async id=>{
   const report=captured(id);
   if(mode==='foreign')report.facts.scopes[0].nodeId='9:9';
   if(mode==='duplicate')report.facts.texts[0].node.id='same';
   if(mode==='file')report.figma={fileKey:'other'};
   if(mode==='channel')report.scan.channel='iOS';
   return[{scopeNodeId:id,status:'available',report}];},analyzeScreen:async(report,o)=>{o.onPrepared(prepared(report));const r=finalized(report);if(mode==='release'&&!first)r.releaseId='other';first=false;return r;}}));
 }
});
test('text native ticket is one owned screen, supports a later image ticket for the same screen, rejects malformed/foreign/replay',async()=>{
 const controller=new AbortController(),requests=[];
 const reader=native.create({kind:'ux-screen-images',kinds:['ux-screen-texts','ux-screen-images'],screenIds:['1:1','1:2'],signal:controller.signal,onRequest:r=>requests.push(r)});
 await assert.rejects(reader.request(['1:1','1:2'],'ux-screen-texts'),{code:'EDITORIAL_NATIVE_READ_INVALID'});
 const pending=reader.request(['1:1'],'ux-screen-texts'),ticket=requests.at(-1),body={id:ticket.id,kind:ticket.kind,results:[{scopeNodeId:'1:1',status:'available',report:captured('1:1')}]};
 for(const edit of [b=>b.kind='ux-screen-images',b=>b.results[0].report.facts.texts[0].scopeNodeId='1:2',b=>b.results[0].report.facts.pendingScopes=[],b=>b.results[0].report.facts.overlayScreens='invalid']){
  const invalid=structuredClone(body);edit(invalid);assert.throws(()=>reader.acknowledge(invalid),{code:'EDITORIAL_NATIVE_READ_INVALID'});
 }
 reader.acknowledge(body);await pending;assert.throws(()=>reader.acknowledge(body),{code:'EDITORIAL_NATIVE_READ_UNAVAILABLE'});
 const image=reader.request(['1:1'],'ux-screen-images'),next=requests.at(-1);reader.acknowledge({id:next.id,kind:next.kind,results:[{scopeNodeId:'1:1',status:'unavailable',reason:'No PNG'}]});await image;
 const cancelled=reader.request(['1:2'],'ux-screen-texts');controller.abort();await assert.rejects(cancelled,{name:'AbortError'});reader.close();
});
