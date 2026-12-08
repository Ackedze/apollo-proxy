'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{once}=require('node:events'),express=require('express');
const editorial=require('../src/skills/editorial'),c=require('../src/skills/editorial/capture'),pv3=require('../src/skills/task-passport/v3'),rv3=require('../src/skills/text-reviewer/v3');
const ux=require('../src/skills/ux-writer'),uxOriginal=require('../src/skills/editorial/ux-writer');
const fixture=require('./fixtures/editorial-4cb3.json'),clone=v=>structuredClone(v);
const release=process.env.APOLLO_PARITY_TEST_RELEASE,runtime=process.env.APOLLO_PARITY_TEST_RUNTIME;
assert(release&&runtime,'Name the pinned package/runtime explicitly.');
const profiles=Object.fromEntries(['task-passport-original','text-reviewer-original','ux-writer-v2'].map(id=>[id,editorial.load(release,runtime,id)]));
const pure=require('../src/skills/editorial/review-format').forProfile(profiles['text-reviewer-original']);
const rkeys=['schemaVersion','originalRevision','collectorSha256','capture','images','uxWriterStatus'];

test('all three actual profiles retain exact original documents and admitted code',()=>{
 for(const p of Object.values(profiles)){assert(p.original);p.assertCurrent();assert(p.documents.get('SKILL.md').length);}
 assert.equal(profiles['task-passport-original'].version,'0.7.0');assert.equal(profiles['text-reviewer-original'].version,'0.5.0');
});

test('Reviewer passes original names/texts beyond old 240/4000 caps without truncating capture',()=>{
 const input=clone(fixture.reviewer.request);input.capture.page='p'.repeat(5000);input.capture.section.name='s'.repeat(5000);
 input.capture.screens[0].name='n'.repeat(5000);input.capture.edges[0].via='v'.repeat(5000);
 input.capture.passport.name='p'.repeat(5000);input.capture.passport.texts=['t'.repeat(5000)];
 const before=JSON.stringify(input);assert.equal(c.inputError(input,'text-reviewer',rkeys),null);assert(rv3.validateInput(input));assert.equal(JSON.stringify(input),before);
 const raw=clone(fixture.reviewer.modelReply);raw.screens[0].name=input.capture.screens[0].name;
 for(const row of [...raw.requirements,...raw.flowRecs])if(row.screenId===raw.screens[0].id)row.screenName=raw.screens[0].name;
 pure.validateReview(raw);assert.equal(rv3.validateResult(raw,input,profiles['text-reviewer-original']).review.screens[0].name,input.capture.screens[0].name);
});

test('Passport keeps original composition/order while allowing labels and text beyond adapter-only caps',()=>{
 const input=clone(fixture.passport.request);input.brief+=' '+('содержательное описание задачи '.repeat(400));assert(input.brief.length>8000);assert(pv3.validateInput(input));
 const raw=clone(fixture.passport.modelReply);raw.passport.title='Заголовок '.repeat(400);raw.passport.subtitle='Подзаголовок '.repeat(300);
 raw.passport.sections[0].rows[0].label='Название флоу';raw.passport.sections[0].rows[0].value='Описание '.repeat(2200);
 raw.passport.sections.at(-1).rows[0].label='Вопрос '.repeat(100);raw.questions=['Уточните '.repeat(600)];raw.links[1].reason='Недостаточно данных '.repeat(200);
 const before=JSON.stringify(raw),out=pv3.validateResult(raw,input);assert.equal(JSON.stringify(raw),before);assert.deepEqual(out.passport,raw.passport);assert.deepEqual(out.questions,raw.questions);assert.equal(out.links[1].reason,raw.links[1].reason);
 const bad=clone(raw);bad.passport.sections[0].rows.pop();assert.throws(()=>pv3.validateResult(bad,input),e=>e.details.reason==='OUTPUT_SECTION_ROWS');
});

test('Reviewer accepts original optional cells and null screen names without inventing decisions',()=>{
 const input=clone(fixture.reviewer.request),p=profiles['text-reviewer-original'];
 for(const omitted of ['flowRecs','original','variant','screenName']){
  const raw=clone(fixture.reviewer.modelReply);
  raw.screens[0].status='checked-issues';raw.screens[0].recs=[{signal:'info',check:'Уточнение',criterion:'Уточнить условие',issue:'Нужен ответ команды',source:'Паспорт',confidence:'неизвестно',action:'задать вопрос',how:'question',repeat:false}];
  raw.requirements[0].screenId=raw.screens[0].id;raw.requirements[0].screenName=null;
  if(omitted==='flowRecs')delete raw.flowRecs;
  if(omitted==='screenName')delete raw.requirements[0].screenName;
  pure.validateReview(raw);const before=JSON.stringify(raw),out=rv3.validateResult(raw,input,p);
  assert.equal(JSON.stringify(raw),before);assert.equal(out.review.screens[0].recs[0].original,null);assert.equal(out.review.screens[0].recs[0].variant,null);assert.equal(out.review.requirements[0].screenName,null);assert.deepEqual(out.editorDecision,{status:'pending'});
 }
});

function prepared(){return {version:'2.0.10',releaseId:'a'.repeat(64),originalRevision:profiles['ux-writer-v2'].revision,unverifiedTexts:[],
 request:{original:true,platform:'desktop',instructions:profiles['ux-writer-v2'].documents.get('SKILL.md'),scopes:[{nodeId:'11:1',name:'Экран',overlay:false}],texts:[{node:'31:1',scopeNodeId:'11:1',screen:'Экран',text:'Материал',role:'description',layer:'Описание',documentOrder:0}],sources:[],checks:{findings:[],model_candidates:[],hygiene:[]},coverageGaps:[],checkerSource:'scripts/check.py',glossarySource:'scripts/glossary.csv',codeStatus:'run'}};}
const info=()=>({nodeId:'31:1',priority:'info',category:'Гигиена макета',message:'Нужно уточнить условие',group:'Уточнение',sources:[{path:'SKILL.md',ruleId:'Приоритеты'}]});

test('UX Writer accepts absent no-change text and an exact original SKILL citation',()=>{
 const input={findings:[info()],screenFindings:[]},before=JSON.stringify(input),out=ux.validateResult(input,prepared());
 assert.equal(JSON.stringify(input),before);assert.equal(out.findings[0].replacement,null);assert.equal(out.findings[0].bulkApplicable,false);assert.equal(out.findings[0].sources[0].path,'SKILL.md');
 const noGroup=info();delete noGroup.group;const partial=ux.validateResult({findings:[noGroup]},prepared());assert.equal(partial.findings.length,1);assert.equal(partial.findings[0].primaryGroup,null);assert.equal(partial.coverage.status,'partial');
 const falseSource=info();falseSource.sources[0].path='UNKNOWN_FILE.md';assert.throws(()=>ux.validateResult({findings:[falseSource]},prepared()),e=>e.details.reason==='unverified-sources');
});

test('UX Writer screen observations permit null replacement and remain read-only/scoped',()=>{
 const row={scopeNodeId:'11:1',priority:'info',category:'Согласованность',message:'Нужно уточнить название',group:'Согласованность экрана',sources:[{path:'SKILL.md',ruleId:'Группировка одинаковых ошибок'}],replacement:null};
 const out=ux.validateResult({findings:[],screenFindings:[row]},prepared());assert.equal(out.screenFindings[0].bulkApplicable,false);assert(!Object.hasOwn(out.screenFindings[0],'replacement'));
 for(const bad of [{...row,replacement:'Новый текст'},{...row,scopeNodeId:'foreign'}])assert.throws(()=>ux.validateResult({findings:[],screenFindings:[bad]},prepared()),{code:'UX_WRITER_RESPONSE_INVALID'});
});

test('UX Writer uses the agent material selection and actual checker retains all layers',async()=>{
 const p=profiles['ux-writer-v2'],report={facts:{scopes:[{nodeId:'11:1',name:'Экран',width:800,overlay:false}],texts:['Кнопка','Описание'].map((name,i)=>({node:{id:'31:'+i,name,path:'Экран/'+name},scopeNodeId:'11:1',text:'Материал',effectiveOpacity:1,ancestors:[{name:'Button',nodeId:'untyped-parent'}],owner:null}))}};
 for(const roles of [['button','description'],['description','description']]){
  const x=await uxOriginal.prepare(report,'desktop',p,async({input})=>{const data=JSON.parse(input),file=roles.includes('button')?'roles/button.md':'references/default.md';assert(data.availablePaths.includes(file));return {roles:roles.map((role,i)=>({nodeId:'31:'+i,role})),platforms:[{scopeNodeId:'11:1',platform:'ab'}],imageRequests:[],positionRoles:[],resources:[{scopeNodeId:'11:1',paths:[file]}]};});
  assert.equal(x.request.sources.some(s=>s.path==='references/default.md'),!roles.includes('button'));assert.equal(x.request.texts.length,2);assert.equal(x.request.codeStatus,'run');p.assertCurrent();
 }
});

test('technical envelopes, original preflight, source/ID/PNG and original Reviewer rules remain enforced',()=>{
 const input=clone(fixture.reviewer.request);input.capture.page='p'.repeat(65537);assert(!rv3.validateInput(input));
 const wrong=clone(fixture.passport.modelReply);wrong.links[1].status='confirmed';assert.throws(()=>pv3.validateResult(wrong,fixture.passport.request),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
 const raw=clone(fixture.reviewer.modelReply);raw.requirements[0].screenId=raw.screens[0].id;raw.requirements[0].screenName='foreign';assert.throws(()=>rv3.validateResult(raw,fixture.reviewer.request,profiles['text-reviewer-original']),{code:'TEXT_REVIEWER_RESPONSE_INVALID'});
 const partial=clone(fixture.reviewer.modelReply);partial.verdict='fast-track';partial.screens[0].status='checked-partial';partial.coverage.label='partial';pure.validateReview(partial);
 assert.throws(()=>rv3.validateResult(partial,fixture.reviewer.request,profiles['text-reviewer-original']),{code:'TEXT_REVIEWER_RESPONSE_INVALID'});
 assert(pv3.preflight({...fixture.passport.request,brief:'asdf'}));
});

test('ordinary Reviewer HTTP accepts long names and canonical optional cells with fake provider',async t=>{
 const app=express();app.use(express.json({limit:'30mb'}));let calls=0;
 const input=clone(fixture.reviewer.request);input.capture.screens[0].name='Имя '.repeat(100);
 const raw=clone(fixture.reviewer.modelReply);raw.screens[0].name=input.capture.screens[0].name;delete raw.flowRecs;
 for(const r of raw.requirements)if(r.screenId===raw.screens[0].id)r.screenName=null;
 require('../src/skills/text-reviewer').mount(app,{loadSkill:()=>({version:'0.2.2',releaseId:'a'.repeat(64)}),loadOriginalSkill:()=>profiles['text-reviewer-original'],agent:{provider:'codex',model:'fake',invoke:async()=>{calls++;return clone(raw);}}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port+'/skills/text-reviewer/runs',headers={'Content-Type':'application/json','X-Apollo-Text-Reviewer-Key':'c'.repeat(64)};
 const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(input)});assert.equal(response.status,202);const start=await response.json();let result;
 for(let i=0;i<100;i++){result=await(await fetch(url+'/'+start.id,{headers})).json();if(['completed','failed'].includes(result.status))break;await new Promise(r=>setTimeout(r,5));}
 assert.equal(result.status,'completed');assert.equal(calls,1);assert.equal(result.result.review.screens[0].name,input.capture.screens[0].name);
});


test('UX Writer has no arbitrary 5000 text/scope quota; other report contracts stay unchanged',()=>{
 const report={reportKind:ux.REPORT_KIND,reportId:'large-synthetic',scan:{channel:'Desktop'},facts:{scopes:[],texts:[]}};
 for(let i=0;i<5001;i++){const nodeId='11:'+i;report.facts.scopes.push({nodeId,name:'Screen',overlay:false,width:800});report.facts.texts.push({scopeNodeId:nodeId,node:{id:'31:'+i,visible:true},text:'Material',ancestors:[],effectiveOpacity:1});}
 const {validateCodexReportRequest:valid}=require('../src/reports/request');assert.equal(valid({report}),null);
 assert.equal(valid({report:{...report,reportKind:'apollo-text-audit-report'}}),'Apollo text report contains too many text nodes.');
 const duplicate=clone(report);duplicate.facts.scopes[1].nodeId=duplicate.facts.scopes[0].nodeId;assert(valid({report:duplicate}));
});


test('optional image/link explanations do not block a truthful unavailable receipt or unknown link',()=>{
 const input=clone(fixture.passport.request);input.images[0]={screenId:input.images[0].screenId,status:'unavailable',image:null,reason:null};assert(pv3.validateInput(input));
 const partial=clone(fixture.reviewer.request);partial.images[0].status='partial';partial.images[0].reason=null;assert(rv3.validateInput(partial));
 const raw=clone(fixture.passport.modelReply);delete raw.links[1].question;delete raw.links[1].reason;raw.links[2].question='';
 const before=JSON.stringify(raw),out=pv3.validateResult(raw,input);assert.equal(JSON.stringify(raw),before);assert.equal(out.links[1].question,null);assert.equal(out.links[1].reason,'');assert.equal(out.links[2].question,null);assert.equal(out.captureEvidence.screens[0].image.status,'unavailable');assert.equal(out.captureEvidence.screens[0].image.reason,null);
 input.images[0].image=fixture.passport.request.images[0].image;assert(!pv3.validateInput(input));
 const bad=clone(raw);bad.links[1].reason={};assert.throws(()=>pv3.validateResult(bad,fixture.passport.request),{code:'TASK_PASSPORT_RESPONSE_INVALID'});
});


const screenRecommendation={signal:'info',check:'Уточнение',criterion:'Уточнить условие',issue:'Нужен ответ команды',source:'Паспорт',confidence:'неизвестно',action:'задать вопрос',how:'question',original:null,variant:null,repeat:false};
const textRecommendation={...screenRecommendation,action:'исправить текстом',how:'text',variant:'Подтвердить перевод'};

function matchesModelSchema(value,schema) {
 if(!c.matches(value,schema))return false;
 if(schema.anyOf)return schema.anyOf.some(branch=>matchesModelSchema(value,branch));
 if(schema.pattern&&!new RegExp(schema.pattern,'u').test(value))return false;
 if(schema.items)return value.length>=(schema.minItems??0) && value.length<=(schema.maxItems??Infinity)
  && value.every(item=>matchesModelSchema(item,schema.items));
 return !schema.properties || Object.entries(schema.properties).every(([key,prop])=>matchesModelSchema(value[key],prop));
}

test('Reviewer asks for findings before status and encodes the original screen contract where supported',()=>{
 const input=fixture.reviewer.request,p=profiles['text-reviewer-original'];
 for(const prompt of [rv3.promptFor(input,p),rv3.nativePrompt(input,p)]) {
  assert.match(prompt,/сначала заполни recs.+затем укажи status/);
  assert.match(prompt,/checked-clean[^\n]+recs = \[\]/);
  assert.match(prompt,/checked-partial[^\n]+частично/);
 }
 for(const provider of ['codex','openrouter','claude']) for(const native of [false,true]) {
  const {schema}=rv3.modelFormat(native,provider);
  const screen=(native?schema.properties.review.anyOf[0]:schema).properties.screens.items;
  for(const {properties} of screen.anyOf||[screen]) assert.deepEqual(Object.keys(properties),['id','name','recs','status']);
  if(provider==='claude') {
   assert.equal(screen.anyOf,undefined);
   continue;
  }
  assert.equal(screen.anyOf[0].properties.recs.maxItems,0);
  const allows=(status,recs)=>matchesModelSchema({id:'1:1',name:'Экран',status,recs},screen);
  for(const [status,empty,withFinding] of [
   ['checked-clean',true,false],['checked-issues',false,true],['checked-partial',true,true],['not-checked',true,false],
  ]) {
   assert.equal(allows(status,[]),empty,status);
   assert.equal(allows(status,[screenRecommendation]),withFinding,status);
  }
 }
});

test('Reviewer model formats and original renderer agree on recommendation branches and required text',()=>{
 const input=fixture.reviewer.request,profile=profiles['text-reviewer-original'];
 const variants=[
  [textRecommendation,true], [{...textRecommendation,variant:null},false],
  [{...textRecommendation,variant:''},false],[{...textRecommendation,variant:' \u00a0\uFEFF\t\n'},false],
  [{...textRecommendation,variant:'  Подтвердить  '},true],
  [{...textRecommendation,action:'задать вопрос'},false],
  [screenRecommendation,true],[{...screenRecommendation,variant:''},true],[{...screenRecommendation,variant:'Новая строка'},false],
  [{...screenRecommendation,how:'design',action:'нужно решение команды/дизайнера'},true],
  [{...screenRecommendation,how:'design',action:'нужно решение команды/дизайнера',variant:''},true],
  [{...screenRecommendation,how:'design',action:'нужно решение команды/дизайнера',variant:' '},false],
  [{...screenRecommendation,check:'\u2000'},false],
 ];
 for(const provider of ['codex','openrouter','claude']) for(const native of [false,true]) {
  const {schema}=rv3.modelFormat(native,provider);
  const resultSchema=native?schema.properties.review.anyOf[0]:schema;
  assert.equal(resultSchema.properties.coverage.properties.total.minimum,provider==='claude'?undefined:0);
  for(const [finding,accepted] of variants) for(const scope of ['screen','flow']) {
   const raw=clone(fixture.reviewer.modelReply);
   if(scope==='screen') {
    raw.screens[0].status='checked-issues';
    raw.screens[0].recs=[finding];
   } else raw.flowRecs=[{screenId:null,screenName:null,...finding}];
   const payload=native?{action:'review',review:raw,textIds:[]}:raw;
   assert.equal(matchesModelSchema(payload,schema),accepted,JSON.stringify({provider,native,scope,finding}));
   if(accepted) {
    assert.doesNotThrow(()=>pure.validateReview(raw));
    assert.equal(rv3.validateResult(raw,input,profile).status,'reviewed');
   } else assert.throws(()=>pure.validateReview(raw),/Некорректный REVIEW/);
  }
  for(const edit of [
   r=>{r.screenIds=[];},r=>{r.flowName=' ';},r=>{r.reason=' ';},r=>{r.screens[0].name=' ';},
   r=>{r.requirements[0].evidence=' ';},r=>{r.toFastTrack=[' '];},
   r=>{r.history=[{run:1,date:' ',verdict:'classic',red:0,yellow:0,nonText:0}];},
   r=>{r.sinceLast={asRecommended:0,ownWay:0,notFixed:0,newItems:0,notFixedList:[' ']};},
  ]) {
   const raw=clone(fixture.reviewer.modelReply);edit(raw);
   assert.equal(matchesModelSchema(raw,resultSchema),false);
   assert.throws(()=>pure.validateReview(raw),/Некорректный REVIEW/);
  }
 }
 for(const prompt of [rv3.promptFor(input,profile),rv3.nativePrompt(input,profile)]) {
  assert.match(prompt,/how="text".+непустой текст замены в variant/);
  assert.match(prompt,/screenIds.+уникальных ID.+том же порядке/);
  assert.match(prompt,/label = none при reviewed = 0.+иначе complete/);
 }
});

test('Reviewer rejection reasons identify safe stages without weakening original acceptance',()=>{
 const p=profiles['text-reviewer-original'],input=fixture.reviewer.request;
 for(const [reason,edit] of [
  ['OUTPUT_FIELDS',r=>{r.extra='PRIVATE_MODEL_TEXT';}],
  ['OUTPUT_BYTES',r=>{r.coverage.limitations=Array(9).fill('x'.repeat(65536));}],
  ['OUTPUT_ORIGINAL_COVERAGE_MISMATCH',r=>{r.coverage.reviewed++;}],
  ['OUTPUT_ORIGINAL_VERDICT',r=>{r.reason='';}],
  ['OUTPUT_ORIGINAL_CLEAN_HAS_RECS',r=>{r.screens[0].status='checked-clean';r.screens[0].recs=[screenRecommendation];}],
  ['OUTPUT_ORIGINAL_ISSUES_WITHOUT_RECS',r=>{r.screens[0].name='PRIVATE «quoted» NAME';r.screens[0].status='checked-issues';}],
  ['OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED',r=>{r.screens[0].status='checked-issues';r.screens[0].recs=[{...textRecommendation,variant:null}];}],
  ['OUTPUT_ORIGINAL_NON_TEXT_VARIANT',r=>{r.screens[0].status='checked-issues';r.screens[0].recs=[{...screenRecommendation,variant:'лишний вариант'}];}],
  ['OUTPUT_ORIGINAL_RECOMMENDATION_FIELDS',r=>{r.screens[0].status='checked-issues';r.screens[0].recs=[{...textRecommendation,action:'задать вопрос'}];}],
  ['OUTPUT_ORIGINAL_FLOW_RECOMMENDATIONS',r=>{r.flowRecs=[{screenId:null,screenName:null,...textRecommendation,variant:' '}];}],
  ['OUTPUT_ORIGINAL_SCREEN_IDS',r=>{r.screenIds.push(r.screenIds[0]);}],
  ['OUTPUT_ORIGINAL_REQUIREMENT_FIELDS',r=>{r.requirements[0].screenId='99:99';}],
  ['OUTPUT_SCREEN_SCOPE',r=>{r.screens[0].name='PRIVATE_SCREEN_NAME';}],
  ['OUTPUT_FAST_TRACK_COVERAGE',r=>{r.verdict='fast-track';r.screens[0].status='checked-partial';r.coverage.label='partial';}],
  ['OUTPUT_REFERENCE_SCOPE',r=>{r.requirements[0].screenId=r.screens[0].id;r.requirements[0].screenName='PRIVATE_SCREEN_NAME';}],
 ]){
  const raw=clone(fixture.reviewer.modelReply);edit(raw);assert.throws(()=>rv3.validateResult(raw,input,p),e=>e.code==='TEXT_REVIEWER_RESPONSE_INVALID'&&rv3.failureReason(e)===reason,reason);
 }
 assert.equal(rv3.failureReason({details:{reason:'PRIVATE_UNTRUSTED'}}),'OUTPUT_VALIDATION');
});

test('Reviewer real route exports and logs only the exact safe reason and keeps public error/call count',async t=>{
 const app=express();app.use(express.json());const logs=[],warn=console.warn;console.warn=s=>logs.push(JSON.parse(s));t.after(()=>{console.warn=warn;});let calls=0,mode='scope';
 require('../src/skills/text-reviewer').mount(app,{loadSkill:()=>({version:'0.2.2',releaseId:'a'.repeat(64)}),loadOriginalSkill:()=>profiles['text-reviewer-original'],agent:{provider:'codex',model:'fake',invoke:async({prompt,format})=>{
  assert.match(prompt,/сначала заполни recs.+затем укажи status/);
  const schema=format.schema.properties.review?.anyOf[0]||format.schema;
  assert(Array.isArray(schema.properties.screens.items.anyOf));
  calls++;if(mode==='provider')throw Object.assign(Error('PRIVATE_RAW_RESPONSE'),{code:'TEXT_REVIEWER_RESPONSE_INVALID',details:{reason:'PRIVATE_REASON'}});
  if(mode==='native')return {action:'review',review:null,textIds:[]};
  const raw=clone(fixture.reviewer.modelReply);
  raw.screens[0].name='PRIVATE_SCREEN_NAME';
  if(mode==='original')raw.screens[0].status='checked-issues';
  if(mode==='inconsistent') {
   raw.screens[0].status='checked-clean';raw.screens[0].recs=[screenRecommendation];
   return {action:'review',review:raw,textIds:[]};
  }
  if(mode==='variant') {
   raw.screens[0].status='checked-issues';raw.screens[0].recs=[{...textRecommendation,variant:null}];
   return {action:'review',review:raw,textIds:[]};
  }
  return raw;
 }}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port+'/skills/text-reviewer/runs',headers={'Content-Type':'application/json','X-Apollo-Text-Reviewer-Key':'b'.repeat(64)};
 const native=require('../src/skills/editorial/native-reads');
 const cases=[['scope','OUTPUT_SCREEN_SCOPE','validation'],['provider','OUTPUT_PROVIDER_RESPONSE','provider'],
  ['original','OUTPUT_ORIGINAL_ISSUES_WITHOUT_RECS','validation'],['native','OUTPUT_NATIVE_REVIEW_ACTION','validation'],
  ['inconsistent','OUTPUT_ORIGINAL_CLEAN_HAS_RECS','validation'],['variant','OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED','validation']];
 for(const [kind,reason,phase] of cases){
  mode=kind;
  const requestHeaders=['native','inconsistent','variant'].includes(kind)?{...headers,[native.HEADER]:native.VERSION}:headers;
  const response=await fetch(url,{method:'POST',headers:requestHeaders,body:JSON.stringify(fixture.reviewer.request)});assert.equal(response.status,202);const start=await response.json();let result;
  for(let i=0;i<100;i++){result=await(await fetch(url+'/'+start.id,{headers})).json();if(result.status==='failed')break;await new Promise(r=>setTimeout(r,5));}
  assert.equal(result.error,'TEXT_REVIEWER_RESPONSE_INVALID');
  assert.equal(result.editorialDiagnostics.phase,phase);
  assert.deepEqual(result.editorialDiagnostics.failure,{code:result.error,reason});
  assert.equal(result.result,undefined);
  assert(!JSON.stringify(result).includes('PRIVATE'));
 }
 assert.equal(calls,cases.length);
 assert.deepEqual(logs,cases.map(([,reason])=>({event:'text_reviewer_v3_output_rejected',reason})));
});
