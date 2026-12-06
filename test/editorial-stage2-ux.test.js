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
function roles(rows,scopes,platforms,empty=[],requests=[],keyLayers=requests){return{roles:rows.map(t=>({nodeId:t.node,role:empty.includes(t.node)?'':'caption',keyLayer:keyLayers.includes(t.node),roleBasis:empty.includes(t.node)?'unresolved':'component',roleEvidence:empty.includes(t.node)?'Компонент и имя не определяют назначение текста.':'Подпись в переданном компоненте.',keyLayerReason:keyLayers.includes(t.node)?'Текст определяет действие в сценарии экрана.':'Вспомогательная подпись к основному содержимому.'})),platforms:scopes.map(s=>({scopeNodeId:s.nodeId,platform:platforms[s.nodeId]||'unknown'})),imageRequests:requests};}

const productCell=(id,text)=>({...fact(id,'s1','ProductCell'),node:{id,name:'Label',path:'Screen/[D] SideMenu/Cells/ProductCell/Content/Label'},text,ancestors:[{nodeId:'menu',name:'[D] SideMenu',componentName:'[D] SideMenu'},{nodeId:'cell-'+id,name:'ProductCell',componentName:'ProductCell'}]});
test('unexplained ProductCell empty/non-key answer cannot silently finish role assignment',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы')];let checks=0;
  await assert.rejects(original.prepare({facts:{scopes,texts}},'desktop',p,async()=>({roles:[{nodeId:'n1',role:'',keyLayer:false}],platforms:[{scopeNodeId:'s1',platform:'ab'}],imageRequests:[]}),{onCheck:e=>{if(e.status==='started')checks++;}}),{code:'UX_WRITER_RESPONSE_INVALID'});
  assert.equal(checks,0);
});

test('ProductCell keeps SideMenu evidence, requests one PNG and resolves navigation before the real checker',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы'),productCell('n2','Альфа-Выгодно')];let calls=0,reads=0,checks=0;
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    calls++;const data=JSON.parse(request.input);assert(data.texts[0].components.some(c=>c.componentName==='[D] SideMenu'));
    assert.equal(data.sources.find(s=>s.path==='references/layer-roles.md').text,p.documents.get('references/layer-roles.md'));
    assert(request.prompt.includes('Положение и вид'));assert(request.prompt.includes('keyLayerReason'));
    const reply=roles(data.texts,scopes,{s1:'ab'},calls===1?['n1']:[],[],['n1']);
    Object.assign(reply.roles[1],{role:'product_name',roleEvidence:'Название продукта, показанное внутри пункта меню.'});
    if(calls===1)assert.equal(request.images.length,0);
    else{assert.equal(request.images[0].url,png);Object.assign(reply.roles[0],{role:'navigation',roleBasis:'position',roleEvidence:'На снимке текст расположен в навигационном меню.'});}
    return reply;
  },{nativeRead:async ids=>{reads++;assert.deepEqual(ids,['s1']);return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}});
  assert.equal(calls,2);assert.equal(reads,1);assert.equal(checks,1);
  assert.deepEqual(prepared.request.texts.map(t=>[t.role,t.roleBasis]),[['navigation','position'],['product_name','component']]);
  assert.equal(prepared.request.texts[0].roleImageRequested,true);assert.equal(prepared.unverifiedTexts.length,0);
  assert(!prepared.request.checks.hygiene.some(h=>h.rule==='гигиена/роль'));
  assert(original.buildInvocation(prepared.request).prompt.includes('роль определена по положению'));
});

test('ProductCell navigation can resolve from component context without PNG or changing the role reference',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы')];
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},[],[],['n1']);Object.assign(reply.roles[0],{role:'navigation',roleEvidence:'ProductCell находится внутри [D] SideMenu.'});return reply;},{nativeRead:async()=>assert.fail('resolved role needs no PNG')});
  assert.equal(prepared.request.texts[0].role,'navigation');assert.equal(prepared.request.texts[0].roleEvidence,'ProductCell находится внутри [D] SideMenu.');
});

for(const [name,edit]of [
  ['platforms',reply=>delete reply.platforms],
  ['imageRequests',reply=>delete reply.imageRequests],
  ['keyLayer',reply=>delete reply.roles[0].keyLayer],
  ['boolean keyLayer',reply=>{reply.roles[0].keyLayer='true';}],
  ['roleBasis',reply=>delete reply.roles[0].roleBasis],
  ['roleEvidence',reply=>{reply.roles[0].roleEvidence=' ';}],
  ['keyLayerReason',reply=>delete reply.roles[0].keyLayerReason],
  ['unresolved basis with a known role',reply=>{reply.roles[0].roleBasis='unresolved';}],
])test('standard role stage requires '+name+' before original checker',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];let checks=0;
  await assert.rejects(original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'});edit(reply);return reply;
  },{onCheck:e=>{if(e.status==='started')checks++;}}),{code:'UX_WRITER_RESPONSE_INVALID'});
  assert.equal(checks,0);
});

test('key position-only guess still requests PNG; non-key coordinate inference remains allowed',async t=>{
  for(const keyLayer of [false,true]){
    const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы')];let calls=0,reads=0;
    const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
      calls++;const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},[],[],keyLayer?['n1']:[]);
      Object.assign(reply.roles[0],{role:'navigation',roleBasis:'position',roleEvidence:request.images.length?'На снимке слева расположено меню.':'Координаты показывают вертикальный список слева.'});return reply;
    },{nativeRead:async()=>{reads++;return[{scopeNodeId:'s1',status:'available',image:png}];}});
    assert.equal(calls,keyLayer?2:1);assert.equal(reads,keyLayer?1:0);assert.equal(prepared.request.texts[0].role,'navigation');
  }
});

test('unavailable required PNG keeps a key position-only guess visibly partial',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[productCell('n1','Все сервисы')];
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},[],[],['n1']);
    Object.assign(reply.roles[0],{role:'navigation',roleBasis:'position',roleEvidence:'Координаты показывают вертикальный список слева.'});return reply;
  },{nativeRead:async()=>[{scopeNodeId:'s1',status:'unavailable',reason:'Нет снимка'}]});
  assert.equal(prepared.unverifiedTexts[0].nodeId,'n1');assert.equal(ux.validateResult({findings:[]},prepared).coverage.status,'partial');
});

test('key role forces one scope PNG despite empty imageRequests and retries only that scope',async t=>{
  const p=profile(t),scopes=[scope('s1'),scope('s2')],texts=[fact('n1','s1'),fact('n2','s1'),fact('n3','s2')];let calls=0,reads=0,checks=0;
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    calls++;const data=JSON.parse(request.input);
    if(calls===1){
      assert(request.schema.required.includes('imageRequests'));
      return roles(data.texts,scopes,{s1:'ab',s2:'ab'},['n1','n2'],[],['n1','n2']);
    }
    assert.deepEqual(data.scopes.map(s=>s.nodeId),['s1']);
    assert.deepEqual(data.texts.map(t=>t.node),['n1','n2']);
    assert.equal(request.images[0].url,png);
    return roles(data.texts,data.scopes,{s1:'ab'});
  },{nativeRead:async ids=>{reads++;assert.deepEqual(ids,['s1']);return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}});
  assert.equal(calls,2);assert.equal(reads,1);assert.equal(checks,1);
  assert.deepEqual(prepared.request.texts.map(t=>[t.node,t.role]),[['n1','caption'],['n2','caption'],['n3','caption']]);
  assert(prepared.request.texts.slice(0,2).every(t=>t.roleImageRequested));
  assert.equal(prepared.unverifiedTexts.length,0);
});

test('a non-key unknown role stays empty without a blanket screenshot request',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},['n1']),{nativeRead:async()=>assert.fail('non-key role requested screenshot')});
  assert.equal(prepared.request.texts[0].role,'');assert.equal(prepared.unverifiedTexts.length,0);
  assert(prepared.request.checks.hygiene.some(row=>row.node==='n1'));
});

test('an unresolved key role with an already available screenshot is partial without another native read',async t=>{
  const p=profile(t),scopes=[scope('s1',800,true)],texts=[fact('n1','s1')];let checks=0;
  const prepared=await original.prepare({facts:{scopes,texts,overlayScreens:[{scopeNodeId:'s1',image:png}]}},'desktop',p,async request=>{
    const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},['n1'],[],['n1']);
    reply.overlayVisibility=[{nodeId:'n1',visibility:'foreground'}];return reply;
  },{nativeRead:async()=>assert.fail('image already available'),onCheck:e=>{if(e.status==='started')checks++;}});
  assert.equal(checks,1);assert.equal(prepared.request.texts[0].role,'');assert.equal(prepared.unverifiedTexts.length,1);
  assert.equal(ux.validateResult({findings:[]},prepared).coverage.status,'partial');
});

test('standard overlay role stage requires the declared visibility field before checker',async t=>{
  const p=profile(t),scopes=[scope('s1',800,true)],texts=[fact('n1','s1')];let checks=0;
  await assert.rejects(original.prepare({facts:{scopes,texts,overlayScreens:[{scopeNodeId:'s1',image:png}]}},'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{s1:'ab'}),{onCheck:e=>{if(e.status==='started')checks++;}}),{code:'UX_WRITER_RESPONSE_INVALID'});
  assert.equal(checks,0);
});

test('strict overlay response keeps foreground checks and excludes only confirmed dimmed text',async t=>{
  const p=profile(t),scopes=[scope('s1',800,true)],texts=[fact('n1','s1'),fact('n2','s1')];
  const prepared=await original.prepare({facts:{scopes,texts,overlayScreens:[{scopeNodeId:'s1',image:png}]}},'desktop',p,async request=>{
    const reply=roles(JSON.parse(request.input).texts,scopes,{s1:'ab'});
    reply.overlayVisibility=[{nodeId:'n1',visibility:'foreground'},{nodeId:'n2',visibility:'dimmed'}];return reply;
  });
  assert.deepEqual(prepared.request.texts.map(t=>t.node),['n1']);assert.equal(prepared.excludedTextCount,1);
  assert.equal(prepared.request.checks.stats.texts,1);assert.equal(prepared.unverifiedTexts.length,0);
});

test('cancellation during the key-role PNG read cannot reach the primary checker',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')],controller=new AbortController();let checks=0,calls=0;
  await assert.rejects(original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    calls++;return roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},['n1'],[],['n1']);
  },{signal:controller.signal,nativeRead:async()=>{controller.abort();return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}}),{name:'AbortError'});
  assert.equal(checks,0);assert.equal(calls,1);
});

test('an unresolved key cannot disappear from partial coverage by being relabelled non-key after PNG',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];let calls=0;
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{
    calls++;return roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},['n1'],[],calls===1?['n1']:[]);
  },{nativeRead:async()=>[{scopeNodeId:'s1',status:'available',image:png}]});
  assert.equal(calls,2);assert.equal(prepared.unverifiedTexts.length,1);
  assert.equal(ux.validateResult({findings:[]},prepared).coverage.status,'partial');
});
test('mixed screens own exact component patterns/default; unknown never inherits picker or other screen resources',async t=>{
  const p=profile(t),scopes=[scope('s1'),scope('s2',390),scope('s3',500),scope('s4')],texts=scopes.map((s,i)=>fact('n'+i,s.nodeId,i===3?'Amountish':'Amount'));
  let checks=0;const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{const data=JSON.parse(request.input);return roles(data.texts,scopes,{s1:'ab',s2:'abm',s3:'unknown',s4:'ab'});},{onCheck:e=>{if(e.status==='started')checks++;}});
  const sources=new Map(prepared.request.scopeSources.map(s=>[s.scopeNodeId,s]));
  assert(sources.get('s1').paths.includes('patterns/ab/p_amount_component.md'));assert(!sources.get('s1').paths.some(p=>p.startsWith('patterns/abm/')));
  assert(sources.get('s2').paths.includes('patterns/abm/p_abm_amount_formatting.md'));assert(!sources.get('s2').paths.some(p=>p.startsWith('patterns/ab/')));
  assert(sources.get('s3').paths.includes('references/default.md'));assert(!sources.get('s3').paths.some(p=>p.startsWith('patterns/')));
  assert(sources.get('s4').paths.includes('references/default.md'));assert(!sources.get('s4').paths.includes('patterns/ab/p_amount_component.md'));
  assert(prepared.request.coverageNotes.some(n=>n.includes('Платформа экрана «s3» не определена')));assert.equal(checks,1);assert.equal(prepared.request.checks.stats.texts,4);
  assert(original.buildInvocation(prepared.request).prompt.includes('scopeSources'));
});
test('key role uses one requested screenshot and then real checker; ordinary resolved roles request no image',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];let calls=0,reads=0,checks=0;
  const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>{calls++;const data=JSON.parse(request.input);if(calls===1)return roles(data.texts,scopes,{s1:'ab'},['n1'],['n1']);assert.equal(request.images[0].url,png);return roles(data.texts,scopes,{s1:'ab'});},{nativeRead:async ids=>{reads++;assert.deepEqual(ids,['s1']);return[{scopeNodeId:'s1',status:'available',image:png}];},onCheck:e=>{if(e.status==='started')checks++;}});
  assert.equal(calls,2);assert.equal(reads,1);assert.equal(checks,1);assert.equal(prepared.request.texts[0].role,'caption');assert.equal(prepared.unverifiedTexts.length,0);
  await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{s1:'ab'}),{nativeRead:async()=>{throw Error('unexpected screenshot');}});
});
test('missing screenshot or absent PNG consent preserves available formal checks and honest partial',async t=>{
  for(const allowImages of [true,false]){
    const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];let reads=0;
    const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{s1:'ab'},['n1'],['n1']),{allowImages,nativeRead:async()=>{reads++;return[{scopeNodeId:'s1',status:'unavailable',reason:'Не удалось прочитать экран'}];}});
    assert.equal(reads,allowImages?1:0);assert.equal(prepared.request.codeStatus,'run');assert.equal(prepared.unverifiedTexts.length,1);
    const result=ux.validateResult({findings:[]},prepared);assert.equal(result.coverage.status,'partial');assert(result.findings.length);assert(!result.coverageGaps.some(text=>text.toLowerCase().includes('оверле')));
  }
});
test('foreign screen finding is omitted, independent primary finding and individual replacement stay intact',async t=>{
  const p=profile(t),scopes=[scope('s1')],texts=[fact('n1','s1')];const prepared=await original.prepare({facts:{scopes,texts}},'desktop',p,async request=>roles(JSON.parse(request.input).texts,scopes,{s1:'ab'}));
  const check=prepared.request.checks.findings[0];const raw={findings:[{nodeId:'n1',priority:'warning',category:check.type,message:check.write,replacement:null,group:'Типографика',sources:[{path:'scripts/check.py',ruleId:check.rule}]}],screenFindings:[{scopeNodeId:'foreign',priority:'info',category:'Редполитика',message:'Неодинаковое название',group:'Редполитика',replacement:null,sources:[{path:'SKILL.md',ruleId:'Алгоритм'}]}]};
  const result=ux.validateResult(raw,prepared);assert.equal(result.coverage.status,'partial');assert.equal(result.screenFindings.length,0);assert.equal(result.findings.length,1);assert.equal(result.findings[0].nodeId,'n1');assert.equal(result.findings[0].primaryGroup.label,'Типографика');assert(result.coverageGaps.length);
});
