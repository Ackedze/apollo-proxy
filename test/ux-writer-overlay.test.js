'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const E=require('../src/skills/editorial'),original=require('../src/skills/editorial/ux-writer'),ux=require('../src/skills/ux-writer');
const release=process.env.APOLLO_PARITY_TEST_RELEASE,runtime=process.env.APOLLO_PARITY_TEST_RUNTIME;
assert(release&&runtime,'Explicit exact package and runtime are required.');const profile=E.load(release,runtime,'ux-writer-v2');
const png=require('./fixtures/editorial-4cb3.json').passport.request.images[0].image;
function report(){return{facts:{scopes:[{nodeId:'11:1',name:'Модалка',overlay:true,width:800},{nodeId:'11:2',name:'Обычный экран',overlay:false,width:800}],
 overlayScreens:[{scopeNodeId:'11:1',image:png}],texts:[
 {node:{id:'31:1',name:'Кнопка',path:'Modal/Button'},scopeNodeId:'11:1',text:'Для  клиента',effectiveOpacity:1,ancestors:[],x:400,y:100,bounds:{x:.5,y:.2,width:.2,height:.1}},
 {node:{id:'31:2',name:'Фон',path:'Modal/Background'},scopeNodeId:'11:1',text:'Канал: колцентр',effectiveOpacity:1,ancestors:[],x:5,y:5},
 {node:{id:'31:3',name:'Описание',path:'Normal/Description'},scopeNodeId:'11:2',text:'Материал',effectiveOpacity:1,ancestors:[],x:4,y:7},
 ]}};}
function model(request){const data=JSON.parse(request.input);return{roles:data.texts.map(row=>({nodeId:row.node,role:row.node==='31:1'?'button':'description'})),
 platforms:data.scopes.map(row=>({scopeNodeId:row.nodeId,platform:'ab'})),imageRequests:[],positionRoles:[],resources:data.scopes.map(row=>({scopeNodeId:row.nodeId,paths:['references/default.md']})),
 ...(request.images?.length?{overlayVisibility:data.texts.filter(row=>data.scopes.find(s=>s.nodeId===row.scopeNodeId).overlay).map(row=>({nodeId:row.node,visibility:row.node==='31:2'?'dimmed':'foreground'}))}:{})};}
function spy(t){const check=E.check,calls=[];E.check=async(p,payload,options)=>{calls.push(structuredClone(payload));return check(p,payload,options);};t.after(()=>{E.check=check;});return calls;}

test('overlay screenshot shares the role call; only foreground and normal reach original checker',async t=>{
 const calls=spy(t),r=report(),before=JSON.stringify(r);let providers=0,seen;
 const prepared=await original.prepare(r,'desktop',profile,async req=>{providers++;seen=req;return model(req);});
 assert.equal(providers,1);assert.equal(calls.length,1);assert.deepEqual(calls[0].texts.map(t=>t.node),['31:1','31:3']);assert.equal(JSON.stringify(r),before);
 assert.equal(seen.images[0].url,png);assert(!seen.prompt.includes('передай только roles'));assert(!seen.input.includes('base64'));const data=JSON.parse(seen.input);assert(data.visualContext.available);assert.equal(data.texts[0].x,400);assert.deepEqual(data.texts[0].bounds,r.facts.texts[0].bounds);
 assert.equal(prepared.excludedTextCount,1);assert.equal(prepared.unverifiedTexts.length,0);assert(prepared.verifiedOverlayScopes.has('11:1'));
 const check=prepared.request.checks.findings.find(row=>row.node==='31:1');assert.equal(check.fixed_text,'Для\u00a0клиента');
 assert(!prepared.request.checks.findings.some(row=>row.node==='31:2'));
 const out=ux.validateResult({findings:[{nodeId:'31:1',priority:'warning',category:check.type,message:check.write,group:'Неразрывные пробелы',replacement:check.fixed_text,sources:[{path:'scripts/check.py',ruleId:check.rule}]}]},prepared);
 assert.equal(out.coverage.status,'complete');assert.equal(out.coverage.screens,2);assert.equal(out.excludedTextCount,1);assert(out.coverageNotes[0].includes('Модалка'));assert.equal(out.findings.length,1);
});

for(const [name,mutate]of [
 ['missing PNG',r=>{delete r.facts.overlayScreens;}],
 ['invalid PNG',r=>{r.facts.overlayScreens[0].image='data:image/png;base64,AAAA';}],
 ['foreign scope',r=>{r.facts.overlayScreens[0].scopeNodeId='foreign';}],
 ['duplicate image',r=>{r.facts.overlayScreens.push({...r.facts.overlayScreens[0]});}],
])test(name+' preserves independent normal scope and never checks obscured text',async t=>{
 const calls=spy(t),r=report();mutate(r);let providers=0;
 const p=await original.prepare(r,'desktop',profile,async req=>{providers++;assert.equal(req.images.length,0);return model(req);});
 assert.equal(providers,1);assert.deepEqual(calls[0].texts.map(t=>t.node),['31:3']);assert.equal(p.unverifiedTexts.length,2);assert.equal(ux.validateResult({findings:[]},p).coverage.status,'partial');
});

test('overlay-only without PNG invokes neither roles nor checker and remains not-run/partial',async t=>{
 const calls=spy(t),r=report();r.facts.texts.pop();r.facts.scopes.pop();delete r.facts.overlayScreens;
 const p=await original.prepare(r,'desktop',profile,()=>assert.fail('role provider must not run'));assert.equal(calls.length,0);assert.equal(p.request.codeStatus,'not-run');assert.equal(ux.validateResult({findings:[]},p).coverage.status,'partial');
});

for(const [name,edit]of [
 ['foreign visibility ID',v=>{v.overlayVisibility.push({nodeId:'foreign',visibility:'foreground'});}],
 ['duplicate visibility ID',v=>{v.overlayVisibility.push({...v.overlayVisibility[0]});}],
 ['missing visibility row',v=>{v.overlayVisibility.pop();}],
 ['malformed visibility',v=>{v.overlayVisibility[0].visibility='invented';}],
 ['missing visibility array',v=>{delete v.overlayVisibility;}],
])test(name+' fails closed for overlay while retaining normal checker input',async t=>{
 const calls=spy(t),p=await original.prepare(report(),'desktop',profile,async req=>{const v=model(req);edit(v);return v;});
 assert.deepEqual(calls[0].texts.map(t=>t.node),['31:3']);assert.equal(p.unverifiedTexts.length,2);assert.equal(ux.validateResult({findings:[]},p).coverage.status,'partial');
});

test('explicit unknown does not discard independently verified foreground',async t=>{
 const calls=spy(t),p=await original.prepare(report(),'desktop',profile,async req=>{const v=model(req);v.overlayVisibility[1].visibility='unknown';return v;});
 assert.deepEqual(calls[0].texts.map(t=>t.node),['31:1','31:3']);assert.equal(p.unverifiedTexts.length,1);assert(!p.verifiedOverlayScopes.has('11:1'));assert(p.request.coverageGaps.length);
});

test('invalid image in one overlay does not discard another overlay',async t=>{
 const calls=spy(t),r=report();r.facts.scopes.push({nodeId:'11:3',name:'Вторая модалка',overlay:true,width:800});r.facts.overlayScreens[0].image='bad';r.facts.overlayScreens.push({scopeNodeId:'11:3',image:png});r.facts.texts.push({...r.facts.texts[2],node:{id:'31:4',name:'Текст',path:'Other/Text'},scopeNodeId:'11:3'});
 const p=await original.prepare(r,'desktop',profile,async req=>model(req));assert.deepEqual(calls[0].texts.map(t=>t.node),['31:3','31:4']);assert(p.verifiedOverlayScopes.has('11:3'));assert.equal(p.unverifiedTexts.length,2);
});

test('current text-only OpenRouter consent disables PNG without dropping normal work',async t=>{
 const calls=spy(t),p=await original.prepare(report(),'desktop',profile,async req=>{assert.equal(req.images.length,0);assert(!req.input.includes('base64'));return model(req);},{allowImages:false});
 assert.deepEqual(calls[0].texts.map(t=>t.node),['31:3']);assert.equal(p.unverifiedTexts.length,2);
});

test('actual Codex role adapter attaches exact private PNG and cleans success/failure',async()=>{
 const {createRoleInvoker}=require('../src/skills/editorial/role-agent');
 for(const fail of [false,true]){let directory;
 const invoke=createRoleInvoker({isolate:async(_b,args,_env,cwd)=>{directory=cwd;return args;},run:async(args,prompt,output,_p,_s,context)=>{
  const file=args[args.indexOf('--image')+1];assert(file);assert(fs.readFileSync(file).equals(Buffer.from(png.slice(22),'base64')));assert.equal(fs.statSync(file).mode&0o777,0o600);assert(prompt.includes('SCREEN_IMAGES='));assert(args.includes('features.shell_tool=false'));assert.equal(context.runtimeBudgetMs,null);
  if(fail)throw Object.assign(Error('synthetic'),{code:'CODEX_PROCESS_FAILED'});return{roles:[]};
 }});
 const work=invoke({prompt:'Synthetic',input:'{}',schema:{type:'object'},images:[{id:'11:1',url:png}]});if(fail)await assert.rejects(work,{code:'CODEX_PROCESS_FAILED'});else await work;assert(!fs.existsSync(directory));}
});

test('actual Claude adaptation keeps readonly image reader instead of disabling tools',()=>{
 const script=`const fs=require('fs'),assert=require('assert/strict');let dir;
 const {createRoleInvoker}=require(${JSON.stringify(path.resolve(__dirname,'../src/skills/editorial/role-agent'))});
 const {buildClaudeInvocation}=require(${JSON.stringify(path.resolve(__dirname,'../src/cli-agent'))});
 createRoleInvoker({run:async(args,prompt,output)=>{dir=require('path').dirname(output);assert(!args.includes('features.shell_tool=false'));const v=buildClaudeInvocation(args,prompt,output);assert.equal(v.args[v.args.indexOf('--tools')+1],'Read,Glob,Grep');assert(v.prompt.includes('Read'));assert(!v.args.includes('Bash'));assert(fs.existsSync(args[args.indexOf('--image')+1]));return{roles:[]};}})({prompt:'Synthetic',input:'{}',schema:{type:'object'},images:[{id:'11:1',url:${JSON.stringify(png)}}]}).then(()=>{assert(!fs.existsSync(dir));console.log('Claude readonly image PASS');}).catch(e=>{console.error(e.code||e.message);process.exitCode=1;});`;
 assert.match(execFileSync(process.execPath,['-e',script],{env:{...process.env,APOLLO_CLI_PROVIDER:'claude'},encoding:'utf8'}),/PASS/);
});

test('OpenRouter SDK sends real image content with the existing role schema',async()=>{
 let body;const result=await require('../src/skills/ux-writer/openrouter').completeStructured({key:'synthetic',prompt:'Synthetic roles',images:[{id:'11:1',url:png}],format:{name:'overlay_roles',schema:{type:'object'},invalidCode:'UX_WRITER_RESPONSE_INVALID'},transport:async(_url,options)=>{
  body=JSON.parse(options.body);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({roles:[],overlayVisibility:[]})}}]});}});
 assert.deepEqual(result,{roles:[],overlayVisibility:[]});assert(body.messages.some(m=>Array.isArray(m.content)&&m.content.some(v=>v.type==='image_url'&&v.image_url.url===png)));
});


test('cancellation after role/vision response cannot reach primary checker',async t=>{
 const calls=spy(t),controller=new AbortController();await assert.rejects(original.prepare(report(),'desktop',profile,async request=>{const out=model(request);controller.abort();return out;},{signal:controller.signal}),{name:'AbortError'});assert.equal(calls.length,0);
});
