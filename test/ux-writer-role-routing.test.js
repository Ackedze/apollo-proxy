'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {fork}=require('node:child_process'),{once}=require('node:events');
const data=require('../src/data-release'),editorial=require('../src/skills/editorial');
const source=process.env.APOLLO_EDITORIAL_ORIGINALS_SOURCE||path.resolve(__dirname,'../../../design ft editors/skills-updated-bundle-v0.5');

for(const provider of ['openrouter','codex','claude'])test('ordinary '+provider+' accepts roles before primary checker and accounts for both calls',{timeout:25000},async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ux-role-http-')));let child,exited;
 t.after(async()=>{try{if(child){child.kill();await exited;}}finally{fs.rmSync(root,{recursive:true,force:true});}});
 const put=(file,value,mode)=>{const p=path.join(root,file);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,value,{mode});return p;};
 const runtimeRoot=path.join(root,'runtime'),releaseRoot=path.join(root,'release');
 const runtimeText='// synthetic, never executed';put('runtime/runtime.cjs',runtimeText);
 const runtime={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'1.0.0',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:Buffer.byteLength(runtimeText),sha256:data.sha(runtimeText)}]};runtime.id=data.idOf(runtime);put('runtime/portable-runtime.json',JSON.stringify(runtime));
 const up=editorial.upstream.skills['ux-writer'],files=[];
 const add=(file,bytes)=>{put('release/'+file,bytes);files.push({file,bytes:Buffer.byteLength(bytes),sha256:data.sha(bytes)});};
 for(const pin of up.files){const bytes=fs.readFileSync(path.join(source,'ux-writer',pin.path));assert.equal(data.sha(bytes),pin.sha256);add('skills/ux-writer-v2/'+pin.path,bytes);}
 add('skills/ux-writer-v2/manifest.json',JSON.stringify({schemaVersion:editorial.SCHEMA,id:'ux-writer-v2',version:'2.0.10',name:'Synthetic UX Writer',description:'Original role transport fixture',executorId:up.executorId,upstream:{repository:editorial.upstream.repository,revision:editorial.upstream.revision,skill:'ux-writer'},files:up.files}));
 const manifest={schemaVersion:data.RELEASE_SCHEMA,generatedAt:'2026-12-04T08:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',runtimeId:runtime.id,profileVersion:runtime.profileVersion,nativeSourceHash:runtime.nativeSourceHash,files};manifest.id=data.idOf(manifest);put('release/manifest.json',JSON.stringify(manifest));
 for(const [name,value]of Object.entries({'ds/JSONS/apollo/indexes/componentContractIndex.json':'{"schemaVersion":2,"packages":[{}]}','ds/JSONS/apollo/designPatternRules.json':'{"rules":[]}','ds/redpolrules/dictionary.json':'{"rules":[]}','ds/patterns/fixture.md':'# Synthetic','hub/core/web/components/fixture/figma-keys.json':'{}','hub/products/ab/components/fixture/figma-keys.json':'{}','hub/products/ab/patterns/fixture.md':'# Synthetic','workspace/.agents/skills/apollo-design-validator/SKILL.md':'Version: `1.3.0`\n','workspace/.agents/skills/apollo-design-validator/references/audit-response.schema.json':'{}','workspace/.agents/skills/apollo-design-validator/references/pattern-assessment-response.schema.json':'{}'}))put(name,value);
 const events=path.join(root,'events.jsonl'),bad=path.join(root,'bad-roles'),badFinal=path.join(root,'bad-final');
 const responder=put('responder.cjs',`
 const fs=require('node:fs'),assert=require('node:assert/strict');
 module.exports=(prompt,schema,args)=>{
  const marker='\\nDATA=',data=JSON.parse(prompt.slice(prompt.lastIndexOf(marker)+marker.length).split('\\n')[0]);
  const roles=schema.required.includes('roles');
  fs.appendFileSync(${JSON.stringify(events)},JSON.stringify({stage:roles?'roles':'analysis',roles:data.texts.map(t=>t.role),args})+'\\n');
  if(roles){
   assert.equal(data.texts[0].layer,'Value');assert.equal(data.texts[0].components[0].name,'Title');assert.equal(data.texts[0].components[0].componentName,'Text / Full');
   assert(!Object.hasOwn(data,'checks'));assert(data.sources.some(s=>s.path==='references/layer-roles.md'));
   const values=[{nodeId:'31:1',role:'title'},{nodeId:'31:2',role:'subtitle'},{nodeId:'31:3',role:''}];
   if(fs.existsSync(${JSON.stringify(bad)}))values[1].nodeId=values[0].nodeId;
   if(schema.required.includes('overlayVisibility')){const found=/SCREEN_IMAGES=(\\[[^\\n]+\\])/.exec(prompt);assert(found,'real PNG mapping must reach provider prompt');const images=JSON.parse(found[1]);assert.equal(images.length,1);assert(fs.existsSync(images[0].file));return{roles:values,overlayVisibility:values.map(row=>({nodeId:row.nodeId,visibility:row.nodeId==='31:3'?'foreground':'dimmed'}))};}
   return{roles:values};
  }
  assert.deepEqual(data.texts.map(t=>t.role),data.scopes.some(s=>s.overlay)?['']:['title','subtitle','']);
  assert.deepEqual(data.checks.hygiene.filter(t=>t.rule==='гигиена/роль').map(t=>t.node),['31:3']);
  const h=data.checks.hygiene.find(t=>t.node==='31:3');
  const result={findings:[{nodeId:h.node,priority:'info',category:h.type,message:h.write,replacement:null,sources:[h.source],group:'Гигиена макета'}],screenFindings:[]};
  if(fs.existsSync(${JSON.stringify(badFinal)})&&fs.readFileSync(${JSON.stringify(badFinal)},'utf8')==='invalid-replacement')result.findings[0].replacement=42;
  return result;
 };
 `);
 const agent=put('agent','#!'+process.execPath+'\n'+`
 const fs=require('node:fs'),args=process.argv.slice(2);if(args.includes('mcp')&&args.includes('list')){console.log('[]');process.exit(0);}
 let prompt='';process.stdin.on('data',x=>prompt+=x);process.stdin.on('end',()=>{
  const codex=args.includes('--output-schema'),schema=JSON.parse(codex?fs.readFileSync(args[args.indexOf('--output-schema')+1],'utf8'):args[args.indexOf('--json-schema')+1]);
  const result=require(${JSON.stringify(responder)})(prompt,schema,args);
  const invalidFinal=!schema.required.includes('roles')&&fs.existsSync(${JSON.stringify(badFinal)})&&fs.readFileSync(${JSON.stringify(badFinal)},'utf8')==='invalid-json';
  if(codex){fs.writeFileSync(args[args.indexOf('--output-last-message')+1],invalidFinal?'private-final-not-json':JSON.stringify(result));console.log(JSON.stringify({type:'thread.started',thread_id:require('node:crypto').randomUUID()}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3,cached_input_tokens:2}}));}
  else console.log(JSON.stringify({type:'result',is_error:false,structured_output:invalidFinal?'private-final-not-json':result,usage:{input_tokens:10,output_tokens:3,cache_read_input_tokens:0,cache_creation_input_tokens:0}}));
 });
 `,0o700);
 const checker=put('checker','#!'+process.execPath+'\n'+`
 const fs=require('node:fs'),cp=require('node:child_process');let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>{
  const data=JSON.parse(input);fs.appendFileSync(${JSON.stringify(events)},JSON.stringify({stage:'checker',roles:data.texts.map(t=>t.role)})+'\\n');
  const result=cp.spawnSync('/usr/bin/python3',process.argv.slice(2),{input,encoding:'utf8'});process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');process.exit(result.status??1);
 });
 `,0o700);
 const boot=put('boot.cjs',`
 if(${provider==='openrouter'})globalThis.fetch=async(url,request)=>{
  const assert=require('node:assert/strict'),body=JSON.parse(request.body);assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(request.headers.Authorization,'Bearer fake-role-key');
  assert.equal(body.model,require(${JSON.stringify(path.resolve(__dirname,'../src/skills/ux-writer/openrouter'))}).MODEL);
  const fs=require('node:fs'),p=require('node:path'),content=body.messages[0].content,captures=[],args=[];
  let prompt=Array.isArray(content)?content[0].text:content;
  if(Array.isArray(content))for(let i=1;i<content.length;i++)if(content[i].type==='image_url'){
   const file=p.join(${JSON.stringify(root)},'or-image-'+i+'.png');fs.writeFileSync(file,Buffer.from(content[i].image_url.url.slice(22),'base64'));captures.push({scopeNodeId:content[i-1].text.split(' ').at(-1),file});args.push('--image',file);
  }
  if(captures.length)prompt+='\\nSCREEN_IMAGES='+JSON.stringify(captures);
  const result=require(${JSON.stringify(responder)})(prompt,body.response_format.json_schema.schema,args);
  const invalidFinal=!body.response_format.json_schema.schema.required.includes('roles')&&require('node:fs').existsSync(${JSON.stringify(badFinal)})&&require('node:fs').readFileSync(${JSON.stringify(badFinal)},'utf8')==='invalid-json';
  return Response.json({choices:[{finish_reason:'stop',message:{content:invalidFinal?'private-final-not-json':JSON.stringify(result)}}],usage:{prompt_tokens:10,completion_tokens:3,prompt_tokens_details:{cached_tokens:2}}});
 };
 const {app}=require(${JSON.stringify(path.resolve(__dirname,'../server.js'))});const server=app.listen(0,'127.0.0.1',()=>process.send(server.address().port));
 `);
 child=fork(boot,[],{cwd:root,env:{PATH:process.env.PATH,TMPDIR:os.tmpdir(),APOLLO_PROXY_MANAGED:'0',APOLLO_CLI_PROVIDER:provider==='openrouter'?'alfagen':provider,APOLLO_UX_WRITER_OPENROUTER:provider==='openrouter'?'1':'0',APOLLO_CODE_UPDATE_KEY:'c'.repeat(64),CODEX_BIN:agent,CLAUDE_BIN:agent,CODEX_MODEL:'synthetic-role-model',CLAUDE_MODEL:'synthetic-role-model',CODEX_WORKSPACE:path.join(root,'workspace'),CODEX_DS_AI_HUB:path.join(root,'hub'),CODEX_DESIGN_SYSTEM:path.join(root,'ds'),APOLLO_CODEX_DEBUG_ENABLED:'0',APOLLO_RELEASE_ROOT:releaseRoot,APOLLO_PROJECT_ROOT:runtimeRoot,APOLLO_STATE_ROOT:path.join(root,'state'),APOLLO_UX_WRITER_PYTHON:checker},stdio:['ignore','ignore','inherit','ipc']});
 exited=once(child,'exit');
 const [port]=await Promise.race([once(child,'message'),exited.then(()=>{throw Error('Fake Proxy exited');})]),base='http://127.0.0.1:'+port;
 const headers={'Content-Type':'application/json','X-Apollo-Input-Key':'a'.repeat(64),...(provider==='openrouter'?{Origin:'null'}:{})};
 const report={reportKind:'apollo-ux-writer-report',reportId:'synthetic-role-order',scan:{channel:'Desktop'},facts:{scopes:[{nodeId:'11:1',name:'Synthetic screen',width:800,overlay:false}],texts:['Новости','Материал','Запись'].map((text,i)=>({node:{id:'31:'+(i+1),name:'Value'},scopeNodeId:'11:1',effectiveOpacity:1,text,ancestors:i<2?[{nodeId:'21:'+i,name:i?'Subtitle':'Title',componentName:'Text / Full'}]:[],owner:null}))}};
 const readEvents=()=>fs.existsSync(events)?fs.readFileSync(events,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[];
 async function start(accept=true){
  const before=readEvents().length;const response=await fetch(base+'/v1/analyze/codex/runs',{method:'POST',headers,body:JSON.stringify({report})});assert.equal(response.status,202);let {run}=await response.json(),approvals=0;
  for(let i=0;i<500&&['queued','running'].includes(run.status);i++){
   if(run.stage==='awaiting_openrouter_approval'&&approvals===0){assert.equal(readEvents().length,before,'no model or checker before approval');approvals++;
    const reply=await fetch(base+'/ux-writer/openrouter/approval',{method:'POST',headers:{'Content-Type':'application/json','X-Apollo-Code-Key':'c'.repeat(64)},body:JSON.stringify({runId:run.id,key:accept?'fake-role-key':null})});assert.equal(reply.status,200);
   }
   await new Promise(resolve=>setTimeout(resolve,10));({run}=await(await fetch(base+'/v1/analyze/codex/runs/'+run.id)).json());
  }
  assert(!['queued','running'].includes(run.status));assert.equal(approvals,provider==='openrouter'&&report.facts.texts.some(t=>!report.facts.scopes.find(s=>s.nodeId===t.scopeNodeId).overlay||report.facts.overlayScreens?.some(image=>image.scopeNodeId===t.scopeNodeId))?1:0);return run;
 }
 const retired=await fetch(base+'/v1/analyze/codex/runs',{method:'POST',headers,body:JSON.stringify({report,editorialNative:{schemaVersion:'apollo.ux-writer-native.v1'}})});assert.equal(retired.status,400);assert.equal((await retired.json()).error,'EDITORIAL_NATIVE_RETIRED');assert.deepEqual(readEvents(),[]);assert.equal((await fetch(base+'/v1/editorial/ux-writer/status')).status,404);
 const completed=await start();assert.equal(completed.status,'completed',JSON.stringify(completed.error));assert.deepEqual(readEvents().map(e=>e.stage),['roles','checker','analysis']);
 assert.deepEqual(readEvents()[1].roles,['title','subtitle','']);assert.deepEqual(completed.editorialCheck,{attempts:1,completed:1,inputTexts:3});assert.equal(completed.editorialDiagnostics.status,'completed');assert.equal(completed.editorialDiagnostics.provider,provider);assert(completed.editorialDiagnostics.steps.some(s=>s.phase==='role_assignment'&&s.status==='completed'));assert(completed.editorialDiagnostics.steps.some(s=>s.phase==='primary_check'&&s.status==='completed'));assert(completed.editorialDiagnostics.steps.some(s=>s.phase==='validation'&&s.status==='completed'));if(provider==='openrouter')assert(completed.editorialDiagnostics.steps.findIndex(s=>s.phase==='approval')<completed.editorialDiagnostics.steps.findIndex(s=>s.phase==='role_assignment'));assert.deepEqual(completed.validation.findings.map(f=>f.nodeId),['31:3']);
 if(process.env.APOLLO_DIAGNOSTIC_FIXTURES==='1')for(const [name,run]of [['ux-completed',completed]])t.diagnostic('EDITORIAL_RUN_DTO '+JSON.stringify({name,status:run.status,editorialDiagnostics:run.editorialDiagnostics,editorialCheck:run.editorialCheck}));
 const journal=await(await fetch(base+'/usage')).json();assert(journal.records.some(row=>row.status==='completed'&&row.calls===2&&row.inputTokens===20&&row.outputTokens===6));
 if(provider!=='openrouter'){
  const args=readEvents()[0].args;assert.equal(args[args.indexOf('--model')+1],'synthetic-role-model');
  if(provider==='codex')for(const feature of ['shell_tool','apps','plugins','remote_plugin','multi_agent'])assert(args.includes('features.'+feature+'=false'));
  else{assert.equal(args[args.indexOf('--tools')+1],'');assert(args.includes('--strict-mcp-config'));}
 }
 const previous=readEvents().length;fs.writeFileSync(bad,'duplicate role ID');const failed=await start();assert.equal(failed.status,'failed');assert.equal(failed.error.code,'UX_WRITER_RESPONSE_INVALID');assert.deepEqual(failed.editorialCheck,{attempts:0,completed:0,inputTexts:0});assert.deepEqual(failed.editorialDiagnostics.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'role-assignment-duplicate-node'});assert.equal(failed.editorialDiagnostics.phase,'role_assignment');assert.deepEqual(readEvents().slice(previous).map(e=>e.stage),['roles']);
 if(process.env.APOLLO_DIAGNOSTIC_FIXTURES==='1')t.diagnostic('EDITORIAL_RUN_DTO '+JSON.stringify({name:'ux-role-failed',status:failed.status,editorialDiagnostics:failed.editorialDiagnostics,editorialCheck:failed.editorialCheck}));
 const failedJournal=await(await fetch(base+'/usage')).json();assert(failedJournal.records.some(row=>row.status==='failed'&&row.calls===1&&row.outputTokens===3));
 fs.rmSync(bad);
 for(const mode of ['invalid-replacement','invalid-json']){
  fs.writeFileSync(badFinal,mode);const result=await start();assert.equal(result.status,'failed');assert.deepEqual(result.editorialCheck,{attempts:1,completed:1,inputTexts:3});assert(!JSON.stringify(result.editorialDiagnostics).includes('private-final'));
  if(mode==='invalid-replacement'){assert.deepEqual(result.editorialDiagnostics.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:1,field:'replacement'});assert.equal(result.editorialDiagnostics.phase,'validation');}
  else if(provider!=='claude')assert.deepEqual(result.editorialDiagnostics.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_JSON_INVALID'});
  else assert.equal(result.editorialDiagnostics.failure.code,'CLAUDE_OUTPUT_INVALID');
 }
 fs.rmSync(badFinal);
 if(provider==='openrouter'){
 const previous=readEvents().length,declined=await start(false);assert.equal(declined.error.code,'OPENROUTER_APPROVAL_REQUIRED');assert.deepEqual(declined.editorialCheck,{attempts:0,completed:0,inputTexts:0});assert.equal(declined.editorialDiagnostics.phase,'approval');assert(!declined.editorialDiagnostics.steps.some(s=>s.phase==='role_assignment'));assert.equal(readEvents().length,previous);
 }
 fs.writeFileSync(events,'');report.facts.scopes[0].overlay=true;
 report.facts.overlayScreens=[{scopeNodeId:'11:1',image:require('./fixtures/editorial-4cb3.json').passport.request.images[0].image}];
 for(const [i,row]of report.facts.texts.entries()){row.x=i*20;row.y=i*40;}
 const overlay=await start();assert.equal(overlay.status,'completed',JSON.stringify(overlay.error));
 assert.deepEqual(readEvents().map(e=>e.stage),['roles','checker','analysis']);assert.deepEqual(readEvents()[1].roles,['']);assert.equal(overlay.validation.excludedTextCount,2);assert.equal(overlay.validation.coverage.status,'complete');assert(overlay.validation.coverageNotes.length);assert.deepEqual(overlay.editorialCheck,{attempts:1,completed:1,inputTexts:1});

});
