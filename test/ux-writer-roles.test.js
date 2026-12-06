'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const original=require('../src/skills/editorial/ux-writer'),editorial=require('../src/skills/editorial');
const source=process.env.APOLLO_EDITORIAL_ORIGINALS_SOURCE||path.resolve(__dirname,'../../../design ft editors/skills-updated-bundle-v0.5');
function profile(){
 const entry=editorial.upstream.skills['ux-writer'],root=path.join(source,'ux-writer');
 const pins=entry.files.map(pin=>({pin,file:path.join(root,pin.path)})).concat(entry.code.map(pin=>({pin,file:path.resolve(__dirname,'../src/skills/editorial/upstream/ux-writer',pin.path)})));
 const assertCurrent=()=>{for(const {pin,file}of pins){const bytes=fs.readFileSync(file);assert.equal(bytes.length,pin.bytes);assert.equal(require('../src/data-release').sha(bytes),pin.sha256);}};
 assertCurrent();return{version:'2.0.10',releaseId:'a'.repeat(64),revision:editorial.upstream.revision,documents:new Map(entry.files.map(pin=>[pin.path,fs.readFileSync(path.join(root,pin.path),'utf8')])),root,codeRoot:path.resolve(__dirname,'../src/skills/editorial/upstream/ux-writer'),assertCurrent};
}
function report(){return{facts:{scopes:[{nodeId:'11:1',name:'Synthetic screen',width:800,overlay:false}],texts:[
 {node:{id:'31:1',name:'Value',path:'Synthetic screen / Title / Value'},scopeNodeId:'11:1',text:'Новости',effectiveOpacity:1,ancestors:[{nodeId:'21:1',name:'Title',componentName:'Text / Full'}],owner:{nodeId:'21:1',name:'Title',componentName:'Text / Full'},componentPath:[{nodeId:'21:1',name:'Title',uniqueName:true},{nodeId:'31:1',name:'Value',uniqueName:true}]},
 {node:{id:'31:2',name:'Value',path:'Synthetic screen / Subtitle / Value'},scopeNodeId:'11:1',text:'Для  клиента',effectiveOpacity:1,ancestors:[{nodeId:'21:2',name:'Subtitle',componentName:'Text / Full'}],owner:{nodeId:'21:2',name:'Subtitle',componentName:'Text / Full'}},
 {node:{id:'31:3',name:'Value',path:'Synthetic screen / Unknown / Value'},scopeNodeId:'11:1',text:'Материал',effectiveOpacity:1,ancestors:[],owner:null},
]}};}
const assigned=()=>({roles:[{nodeId:'31:1',role:'title'},{nodeId:'31:2',role:'subtitle'},{nodeId:'31:3',role:''}]});

test('original role stage precedes the real checker and preserves generic-component context',async()=>{
 const p=profile(),r=report(),before=JSON.stringify(r);let calls=0;
 const prepared=await original.prepare(r,'desktop',p,async request=>{
  calls++;assert.equal(typeof request.prompt,'string');assert.equal(typeof request.input,'string');
  const data=JSON.parse(request.input);assert.equal(data.texts.length,3);assert.equal(data.texts[0].layer,'Value');
  assert.equal(data.texts[0].components[0].name,'Title');assert.equal(data.texts[0].components[0].componentName,'Text / Full');
  assert.equal(data.texts[0].componentPath.at(-2).name,'Title');
  assert(request.prompt.includes(p.documents.get('SKILL.md')));assert.equal(data.sources.find(row=>row.path==='references/layer-roles.md').text,p.documents.get('references/layer-roles.md'));
  assert.equal(Object.hasOwn(data,'checks'),false);assert.equal(Object.hasOwn(data.texts[0],'role'),false);
  return{roles:assigned().roles.reverse()};
 });
 assert.equal(calls,1);assert.equal(JSON.stringify(r),before);
 assert.deepEqual(prepared.request.texts.map(t=>[t.node,t.role]),[['31:1','title'],['31:2','subtitle'],['31:3','']]);
 assert.deepEqual(prepared.request.checks.hygiene.filter(row=>row.rule==='гигиена/роль').map(row=>row.node),['31:3']);
 assert.equal(prepared.request.checks.findings.find(row=>row.node==='31:2').fixed_text,'Для\u00a0клиента');
 p.assertCurrent();
});

for(const [name,edit]of [
 ['missing node',value=>value.roles.pop()],
 ['unknown node',value=>{value.roles[0].nodeId='unknown';}],
 ['duplicate node',value=>{value.roles[0].nodeId=value.roles[1].nodeId;}],
 ['unknown role',value=>{value.roles[0].role='invented_role';}],
 ['omitted role',value=>{delete value.roles[0].role;}],
 ['extra model field',value=>{value.findings=[];}],
])test('invalid role assignment refuses '+name+' before the original checker',async t=>{
 const p=profile(),old=editorial.check;let checks=0;editorial.check=async()=>{checks++;assert.fail('invalid roles reached checker');};t.after(()=>{editorial.check=old;});
 const value=assigned();edit(value);
 await assert.rejects(original.prepare(report(),'desktop',p,async()=>value),{code:'UX_WRITER_RESPONSE_INVALID'});assert.equal(checks,0);
});

test('missing role executor and an aborted role call cannot become an empty successful check',async t=>{
 const p=profile(),old=editorial.check;let checks=0;editorial.check=async()=>{checks++;};t.after(()=>{editorial.check=old;});
 await assert.rejects(original.prepare(report(),'desktop',p),{code:'UX_WRITER_ROLE_ASSIGNMENT_REQUIRED'});
 const controller=new AbortController();await assert.rejects(original.prepare(report(),'desktop',p,async()=>{controller.abort();controller.signal.throwIfAborted();}),{name:'AbortError'});assert.equal(checks,0);
});

test('source change during role assignment stops before code execution',async t=>{
 const p=profile(),old=editorial.check;let changed=false,checks=0;const current=p.assertCurrent;
 p.assertCurrent=()=>{current();if(changed)throw Object.assign(Error('source changed'),{code:'EDITORIAL_SOURCE_INVALID'});};
 editorial.check=async()=>{checks++;};t.after(()=>{editorial.check=old;});
 await assert.rejects(original.prepare(report(),'desktop',p,async()=>{changed=true;return assigned();}),{code:'EDITORIAL_SOURCE_INVALID'});assert.equal(checks,0);
});

test('overlay-only input requires no role call and keeps existing explicit partial coverage',async()=>{
 const p=profile(),r=report();r.facts.scopes[0].overlay=true;
 const prepared=await original.prepare(r,'desktop',p,()=>assert.fail('no checkable roles'));
 assert.equal(prepared.request.texts.length,0);assert.equal(prepared.unverifiedTexts.length,3);assert(prepared.request.coverageGaps.length);
});

test('role CLI adapter is data-only, schema-bound, uncapped and cleans temporary files',async()=>{
 const {createRoleInvoker}=require('../src/skills/editorial/role-agent');let directory,isolated=false;const controller=new AbortController(),schema={type:'object',required:['roles'],properties:{roles:{type:'array'}}};
 const invoke=createRoleInvoker({isolate:async(_binary,args,_environment,cwd)=>{directory=cwd;isolated=true;return args;},run:async(args,prompt,output,progress,stage,context)=>{
  assert(isolated);assert.equal(prompt,'Synthetic roles');assert.equal(stage,'analyzing_texts');assert.equal(context.signal,controller.signal);assert.equal(context.runtimeBudgetMs,null);
  assert.equal(args[args.indexOf('--sandbox')+1],'read-only');
  for(const feature of ['shell_tool','apps','plugins','remote_plugin','multi_agent'])assert(args.includes('features.'+feature+'=false'));
  assert(args.includes('web_search="disabled"'));assert.deepEqual(JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema')+1])),schema);assert.equal(path.dirname(output),directory);return assigned();
 }});
 assert.deepEqual(await invoke({prompt:'Synthetic roles',input:'{}',schema,cancellation:controller.signal}),assigned());assert.equal(fs.existsSync(directory),false);
});

test('role CLI cleanup also covers cancellation, stale source during isolation and provider errors',async()=>{
 const {createRoleInvoker}=require('../src/skills/editorial/role-agent');
 for(const kind of ['cancel','source','provider']){
  const controller=new AbortController();let directory,stale=false,runs=0;
  const invoke=createRoleInvoker({isolate:async(_binary,args,_environment,cwd)=>{directory=cwd;if(kind==='cancel')controller.abort();if(kind==='source')stale=true;return args;},run:async()=>{runs++;throw Object.assign(Error('synthetic auth failure'),{code:'CODEX_AUTH_REQUIRED'});}});
  await assert.rejects(invoke({prompt:'Synthetic roles',schema:{},cancellation:controller.signal,assertCurrent(){if(stale)throw Object.assign(Error('source changed'),{code:'EDITORIAL_SOURCE_INVALID'});}}),kind==='cancel'?{name:'AbortError'}:{code:kind==='source'?'EDITORIAL_SOURCE_INVALID':'CODEX_AUTH_REQUIRED'});
  assert.equal(runs,kind==='provider'?1:0);assert.equal(fs.existsSync(directory),false);
 }
});
