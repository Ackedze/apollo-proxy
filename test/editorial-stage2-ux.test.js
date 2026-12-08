'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const E=require('../src/skills/editorial'),original=require('../src/skills/editorial/ux-writer'),ux=require('../src/skills/ux-writer');
const source=process.env.APOLLO_EDITORIAL_PACKAGE_SOURCE,runtime=process.env.APOLLO_PARITY_TEST_RUNTIME;
const packageReader=process.env.APOLLO_EDITORIAL_PACKAGE_READER?require(process.env.APOLLO_EDITORIAL_PACKAGE_READER):E;
const png=require('./fixtures/editorial-4cb3.json').passport.request.images[0].image;
let admittedProfile;
function profile(t){
  assert(source&&runtime,'Exact accepted package/runtime required.');const admitted=admittedProfile||=packageReader.load(source,runtime,'ux-writer-v2');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-ux-scoped-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pins=[...admitted.codePins,...[{path:'scripts/glossary.csv'}].map(p=>({...p,bytes:fs.statSync(path.join(admitted.root,p.path)).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(admitted.root,p.path))).digest('hex')}))];
  for(const p of pins){const input=path.join(p.path.endsWith('.csv')?admitted.root:admitted.codeRoot,p.path),file=path.join(root,p.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(input,file);}
  return {...admitted,root,codeRoot:root,compatibilityProfile:'ux-writer-standard',assertCurrent(){admitted.assertCurrent();for(const p of pins){const b=fs.readFileSync(path.join(root,p.path));assert.equal(b.length,p.bytes);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),p.sha256);}}};
}
const scope=(id,width=800,overlay=false)=>({nodeId:id,name:id,overlay,width});
const fact=(id,scopeId,component='Amount')=>({node:{id,name:'Caption',path:'Frame/Caption'},scopeNodeId:scopeId,text:'Для кого',effectiveOpacity:1,ancestors:[],owner:{componentName:component,name:'User instance name'},x:20,y:20});
function roles(rows,scopes,platforms={},empty=[],images=[]){return {roles:rows.map(t=>({nodeId:t.node,role:empty.includes(t.node)?'':'caption'})),platforms:scopes.map(s=>({scopeNodeId:s.nodeId,platform:platforms[s.nodeId]||'ab'})),imageRequests:images,positionRoles:[],resources:scopes.map(s=>({scopeNodeId:s.nodeId,paths:['references/default.md']}))};}
const productCell=(id,text)=>({...fact(id,'s1','ProductCell'),node:{id,name:'Label',path:'Screen/[D] SideMenu/Cells/ProductCell/Content/Label'},text,ancestors:[{nodeId:'menu',name:'[D] SideMenu',componentName:'[D] SideMenu'},{nodeId:'cell-'+id,name:'ProductCell',componentName:'ProductCell'}]});
function diagnostics(){const d=require('../src/skills/editorial/run-diagnostics'),view=d.create('ux-writer-v2');d.step(view,'role_assignment');return {view,onRoles:d.roleObserver(view)};}
for(const mode of ['empty','missing','invalid','malformed'])test('role response diagnostics distinguish '+mode+' without changing the agent contract',async t=>{
 const p=profile(t),scopes=[scope('s1')],diag=diagnostics();
 const run=()=>original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>{
  assert.deepEqual(request.schema.properties.roles.items.required,['nodeId','role']);
  if(mode==='malformed')return {roles:'secret-value',imageRequests:[]};
  const r=roles(JSON.parse(request.input).texts,scopes,{},['n1']);
  if(mode==='missing')delete r.imageRequests;if(mode==='invalid')r.imageRequests='secret-value';return r;
 },{onRoles:diag.onRoles,nativeRead:async()=>assert.fail('No image was requested')});
 if(mode==='malformed')await assert.rejects(run(),{code:'UX_WRITER_RESPONSE_INVALID'});else await run();
 const [a]=diag.view.roleAttempts;assert.equal(a.attempt,1);assert.equal(a.received.imageRequests.state,mode==='missing'?'missing':mode==='invalid'?'invalid':'array');
 if(mode==='empty'){assert.deepEqual(a.received.roles.rows,[{nodeId:'n1',role:''}]);assert.deepEqual(a.accepted.roles,a.received.roles.rows);assert.deepEqual(a.accepted.missingRoleNodeIds,[]);}
 if(mode==='malformed'){assert.equal(a.received.roles.state,'invalid');assert.equal(a.status,'failed');assert(a.rejected.some(r=>r.reason==='FIELD_NOT_ARRAY'));}
 assert(!JSON.stringify(diag.view).includes('secret-value'));
});
test('role diagnostics retain first and PNG retry responses, safe rejections and selected source bytes through Apollo reader',async t=>{
 const p=profile(t),scopes=[scope('s1')],diag=diagnostics();let calls=0;
 const prepared=await original.prepare(input(scopes,[fact('n1','s1'),fact('n2','s1')]),'desktop',p,async request=>{
  const d=JSON.parse(request.input),r=roles(d.texts,scopes,{},calls++?[]:['n1'],calls===1?['n1']:[]);
  if(calls===1){r.roles.push({nodeId:'foreign-secret',role:'button'});r.imageRequests.push('foreign-secret');r.positionRoles=['foreign-secret'];}
  else{r.roles[0].role='button';r.positionRoles=['n1'];r.resources[0].paths=['button.md','patterns/ab/p_buttons-and-buttons-group.md'];}
  return r;
 },{onRoles:diag.onRoles,nativeRead:async()=>[{scopeNodeId:'s1',status:'available',image:png}]});
 const [first,retry]=diag.view.roleAttempts;assert.equal(first.inputTexts,2);assert.equal(retry.inputTexts,1);assert.equal(retry.contextTexts,1);assert.equal(retry.imageCount,1);
 assert.deepEqual(first.accepted.imageRequests,['n1']);assert(first.rejected.some(r=>r.field==='imageRequests'&&r.reason==='UNKNOWN_NODE'));assert(first.rejected.some(r=>r.field==='positionRoles'));
 assert.deepEqual(retry.received.resources.rows[0].paths,['button.md','patterns/ab/p_buttons-and-buttons-group.md']);assert.equal(first.accepted.roles[0].role,'');assert.equal(retry.accepted.roles[0].role,'button');
 assert.equal(prepared.request.sources.find(s=>s.path==='roles/button.md').text,p.documents.get('roles/button.md'));
 const reader=require('../../../projects/Apollo/src/skills/shared/editorial-diagnostics');
 assert.deepEqual(reader.readEditorialRunDetails({editorialDiagnostics:diag.view},'ux-writer-v2').editorialDiagnostics.roleAttempts,diag.view.roleAttempts);
 assert(!JSON.stringify(diag.view).includes('foreign-secret'));assert(!JSON.stringify(diag.view).includes('data:image/png'));
});
test('diagnostic truncation never rejects a valid repeated source selection',async t=>{
 const p=profile(t),scopes=[scope('s1')],diag=diagnostics();
 const prepared=await original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>{
  const r=roles(JSON.parse(request.input).texts,scopes);r.resources[0].paths=Array(65).fill('references/default.md');return r;
 },{onRoles:diag.onRoles});
 const a=diag.view.roleAttempts[0];assert.equal(a.received.resources.rows[0].paths.length,64);assert.equal(a.received.resources.rows[0].pathCount,65);assert.equal(a.received.resources.rows[0].truncated,true);
 assert.deepEqual(a.accepted.resources[0].paths,['references/default.md']);assert.equal(prepared.request.coverageGaps.length,0);
 const reader=require('../../../projects/Apollo/src/skills/shared/editorial-diagnostics');assert.deepEqual(reader.readEditorialRunDetails({editorialDiagnostics:diag.view},'ux-writer-v2').editorialDiagnostics.roleAttempts,diag.view.roleAttempts);
});
const input=(scopes,texts)=>({facts:{scopes,texts}});
for(const component of ['[D] Button','кнопка','OurAction'])test('agent selects original button pattern for '+component+' without host alias gate',async t=>{
 const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1',component)];
 const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{const d=JSON.parse(request.input);assert.equal(d.sources.find(s=>s.path==='patterns/index.md').text,p.documents.get('patterns/index.md'));assert(d.availablePaths.includes('patterns/ab/p_buttons-and-buttons-group.md'));const r=roles(d.texts,scopes);r.roles[0].role='button';r.resources[0].paths=['roles/button.md','patterns/ab/p_buttons-and-buttons-group.md'];return r;});
 assert(prepared.request.scopeSources[0].paths.includes('patterns/ab/p_buttons-and-buttons-group.md'));assert.equal(prepared.request.sources.find(s=>s.path==='patterns/ab/p_buttons-and-buttons-group.md').text,p.documents.get('patterns/ab/p_buttons-and-buttons-group.md'));assert.equal(prepared.request.checks.stats.texts,1);
});
test('minimal original role record needs no key/evidence explanations; no screenshot without an original request',async t=>{
 const p=profile(t),scopes=[scope('s1')];const prepared=await original.prepare(input(scopes,[productCell('n1','Все сервисы')]),'desktop',p,async request=>{assert.deepEqual(request.schema.properties.roles.items.required,['nodeId','role']);return roles(JSON.parse(request.input).texts,scopes);},{nativeRead:async()=>assert.fail('no screenshot request')});assert.equal(prepared.unverifiedTexts.length,0);assert.deepEqual(prepared.request.texts.map(t=>t.role),['caption']);
});
test('ProductCell unknown key asks for PNG, keeps other roles and passes the same image to final analysis',async t=>{
 const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы'),productCell('n2','Альфа-Выгодно')];let calls=0,reads=0,checks=0;
 const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{calls++;const d=JSON.parse(request.input);assert.equal(d.texts[0].component,'ProductCell');assert.equal(d.texts[0].instance,'User instance name');assert.equal(Object.hasOwn(d.texts[0],'components'),false);assert.equal(Object.hasOwn(d.texts[0],'componentPath'),false);
 const r=roles(d.texts,d.scopes,{},calls===1?['n1']:[],calls===1?['n1']:[]);if(calls===1)r.roles[1].role='product_name';else{assert.deepEqual(d.texts.map(t=>t.node),['n1']);assert.equal(d.contextTexts[0].role,'product_name');assert.equal(request.images[0].url,png);r.roles[0].role='navigation';r.positionRoles=['n1'];}return r;
 },{nativeRead:async ids=>{reads++;assert.deepEqual(ids,['s1']);return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}});
 assert.deepEqual([calls,reads,checks],[2,1,1]);assert.deepEqual(prepared.request.texts.map(t=>t.role),['navigation','product_name']);assert.equal(prepared.request.texts[0].roleBasis,'position');assert.equal(prepared.images[0].url,png);assert(!JSON.stringify(prepared.request).includes('data:image/png'));
});
for(const count of [2,20])test('PNG retry targets '+count+' of 82 while preserving full context and original checker input',async t=>{
 const p=profile(t),scopes=[scope('s1')],texts=Array.from({length:82},(_,i)=>({...fact('n'+i,'s1'),text:'Материал '+i})),ids=texts.slice(0,count).map(t=>t.node.id);let calls=0;
 const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{const d=JSON.parse(request.input);calls++;if(calls===1)return roles(d.texts,d.scopes,{},ids,ids);assert.equal(d.texts.length,count);assert.equal(d.contextTexts.length,82-count);assert.deepEqual([...d.texts,...d.contextTexts].map(t=>t.documentOrder).sort((a,b)=>a-b),Array.from({length:82},(_,i)=>i));assert(d.contextTexts.every(t=>t.role==='caption'));return roles(d.texts,d.scopes);},{nativeRead:async()=>[{scopeNodeId:'s1',status:'available',image:png}]});
 assert.equal(calls,2);assert.equal(prepared.request.checks.stats.texts,82);assert.equal(prepared.request.texts.length,82);
});
test('foreign/missing role rows preserve independent assignments with explicit partial evidence',async t=>{
 const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1'),fact('n2','s1')];const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{const r=roles(JSON.parse(request.input).texts,scopes);r.roles[1].nodeId='foreign';return r;});assert.equal(prepared.request.texts[0].role,'caption');assert.equal(prepared.request.texts[1].role,'');assert(prepared.unverifiedTexts.some(t=>t.nodeId==='n2'));assert(prepared.coverageGaps===undefined);assert(prepared.request.coverageGaps.length);assert.equal(prepared.request.checks.stats.texts,2);
});
test('retry cannot overwrite a context role with a foreign role or image request',async t=>{
 const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1'),fact('n2','s1')];let calls=0;
 const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{const d=JSON.parse(request.input);if(++calls===1)return roles(d.texts,scopes,{},['n1'],['n1']);const r=roles(d.texts,scopes);r.roles=[{nodeId:'n2',role:'button'}];r.imageRequests=['n2'];return r;},{nativeRead:async()=>[{scopeNodeId:'s1',status:'available',image:png}]});assert.equal(prepared.request.texts[1].role,'caption');assert.equal(prepared.request.texts[0].role,'');assert(prepared.request.coverageGaps.length);
});
test('missing material selection is partial and never invokes the old component matcher/default',async t=>{
 const p=profile(t),scopes=[scope('s1')];const prepared=await original.prepare(input(scopes,[fact('n1','s1','Button')]),'desktop',p,async request=>{const r=roles(JSON.parse(request.input).texts,scopes);delete r.resources;return r;});assert(prepared.request.coverageGaps.some(s=>s.includes('выбор материалов')));assert(!prepared.request.sources.some(s=>s.path.startsWith('roles/')||s.path==='references/default.md'||s.path==='patterns/ab/p_buttons-and-buttons-group.md'));
});
test('agent cannot read files outside the admitted original package',async t=>{
 const p=profile(t),scopes=[scope('s1')];const prepared=await original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>{const r=roles(JSON.parse(request.input).texts,scopes);r.resources[0].paths=['../../.env'];return r;});assert(prepared.request.coverageGaps.some(s=>s.includes('вне доступных')));assert(!prepared.request.sources.some(s=>s.path.includes('.env')));
});
test('mixed screens use the materials selected by the agent without cross-screen inheritance',async t=>{
 const p=profile(t),scopes=[scope('s1'),scope('s2',390),scope('s3')],texts=scopes.map((s,i)=>fact('n'+i,s.nodeId));
 const prepared=await original.prepare(input(scopes,texts),'desktop',p,async request=>{const r=roles(JSON.parse(request.input).texts,scopes,{s1:'ab',s2:'abm',s3:'unknown'});r.resources[0].paths=['patterns/ab/p_amount_component.md'];r.resources[1].paths=['patterns/abm/p_abm_amount_formatting.md'];return r;});
 assert(prepared.request.scopeSources[0].paths.includes('patterns/ab/p_amount_component.md'));assert(!prepared.request.scopeSources[0].paths.includes('patterns/abm/p_abm_amount_formatting.md'));assert(prepared.request.scopeSources[1].paths.includes('patterns/abm/p_abm_amount_formatting.md'));assert(prepared.request.coverageNotes.some(s=>s.includes('не определена')));
});
test('overlay only foreground is checked, dimmed is excluded and unknown remains partial',async t=>{
 const p=profile(t),scopes=[scope('s1',800,true)],texts=['n1','n2','n3'].map(id=>fact(id,'s1'));const report=input(scopes,texts);report.facts.overlayScreens=[{scopeNodeId:'s1',image:png}];
 const prepared=await original.prepare(report,'desktop',p,async request=>{const r=roles(JSON.parse(request.input).texts,scopes);r.overlayVisibility=['foreground','dimmed','unknown'].map((visibility,i)=>({nodeId:'n'+(i+1),visibility}));return r;});assert.deepEqual(prepared.request.texts.map(t=>t.node),['n1']);assert.equal(prepared.excludedTextCount,1);assert(prepared.unverifiedTexts.some(t=>t.nodeId==='n3'));assert(prepared.request.coverageNotes.some(s=>s.includes('под оверлеем')));
});
test('unavailable overlay PNG is honest partial without claiming any foreground',async t=>{
 const p=profile(t),scopes=[scope('s1',800,true)];const prepared=await original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async()=>assert.fail('no overlay visibility facts'),{nativeRead:async()=>[{scopeNodeId:'s1',status:'unavailable',reason:'image-export: no PNG'}]});assert.equal(prepared.request.texts.length,0);assert.equal(prepared.unverifiedTexts.length,1);assert(prepared.request.coverageGaps.length);
});
test('missing requested key PNG stays partial while available formal checks survive',async t=>{
 const p=profile(t),scopes=[scope('s1')];const prepared=await original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{},['n1'],['n1']),{nativeRead:async()=>[{scopeNodeId:'s1',status:'unavailable',reason:'No PNG'}]});assert.equal(prepared.unverifiedTexts[0].nodeId,'n1');assert(prepared.request.checks.findings.length);assert.equal(ux.validateResult({findings:[]},prepared).coverage.status,'partial');
});
test('unknown non-key role follows original hygiene without an invented image requirement',async t=>{
 const p=profile(t),scopes=[scope('s1')];const prepared=await original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{},['n1']),{nativeRead:async()=>assert.fail('blanket PNG')});assert.equal(prepared.unverifiedTexts.length,0);assert(prepared.request.checks.hygiene.some(h=>h.rule==='гигиена/роль'));
});
for(const mode of ['cancel','source'])test(mode+' during role/image exchange stops before checker',async t=>{
 const p=profile(t),current=p.assertCurrent,scopes=[scope('s1')],controller=new AbortController();let stale=false,checks=0;p.assertCurrent=()=>{current();if(stale)throw Object.assign(Error('stale'),{code:'EDITORIAL_SOURCE_INVALID'});};
 await assert.rejects(original.prepare(input(scopes,[fact('n1','s1')]),'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{},['n1'],['n1']),{signal:controller.signal,nativeRead:async()=>{if(mode==='cancel')controller.abort();else stale=true;return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}}));assert.equal(checks,0);
});
