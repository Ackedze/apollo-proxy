'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
const format={name:'text_reviewer_fixture',schema:{type:'object',properties:{status:{type:'string'}},required:['status'],additionalProperties:false}};

for(const provider of ['codex','claude']) test('actual '+provider+' adapter outlasts host timers and preserves cancellation',t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'review-agent-test-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const record=path.join(root,'call.json'),binary=path.join(root,'cli'),config=path.join(root,'codex');fs.mkdirSync(config);
  fs.writeFileSync(path.join(config,'config.toml'),'[mcp_servers.fixture]\ncommand="false"\n');
  fs.writeFileSync(binary,'#!'+process.execPath+'\n'+`
const fs=require('node:fs');let prompt='';const args=process.argv.slice(2);
if(args.includes('mcp')&&args.includes('list')){console.log(JSON.stringify([{name:'fixture',enabled:!args.includes('mcp_servers.fixture.enabled=false')}]));process.exit(0);}
process.stdin.on('data',c=>prompt+=c);process.stdin.on('end',async()=>{
 const captures=JSON.parse(prompt.split('SCREEN_IMAGES=')[1].split('\\n')[0]);
 const images=captures.map(c=>({screenId:c.screenId,png:fs.readFileSync(c.file).toString('base64')}));
 fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({pid:process.pid,cwd:process.cwd(),prompt,args,images}));
 if(prompt.startsWith('cancel')){setInterval(()=>{},1000);return;}
 if(prompt.startsWith('auth')){console.error('Not logged in. Authentication required');console.log(JSON.stringify({type:'result',is_error:true,result:'Not logged in'}));process.exitCode=1;return;}
 if(prompt.startsWith('bad-model')){console.error('model_not_found');console.log(JSON.stringify({type:'result',is_error:true,result:'model_not_found'}));process.exitCode=1;return;}
 await new Promise(resolve=>setTimeout(resolve,2200));
 if(${JSON.stringify(provider)}==='codex'){
  fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({status:'ok'}));
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3}}));
 }else console.log(JSON.stringify({type:'result',is_error:false,structured_output:{status:'ok'},usage:{input_tokens:10,output_tokens:3}}));
});
`,{mode:0o700});
  const rootModule=process.env.APOLLO_TEST_PROXY_ROOT||path.resolve(__dirname,'..'),adapter=path.join(rootModule,'src/skills/text-reviewer/agent');
  function run(prompt,cancel=false){
    const journalRoot=path.join(root,'journal-'+prompt);const script=`const fs=require('node:fs'),controller=new AbortController(),j=require(${JSON.stringify(path.join(rootModule,'src/token-journal'))});
const journal=j.createTokenJournal(${JSON.stringify(journalRoot)});j.configure(journal);const operation=journal.begin('Reviewer fixture');
const timer=${cancel}?setInterval(()=>{if(fs.existsSync(${JSON.stringify(record)}))controller.abort();},5):null;
const deadline=setTimeout(()=>controller.abort(),6000);
journal.within(operation,()=>require(${JSON.stringify(adapter)}).createAgentInvoker()({prompt:${JSON.stringify(prompt)},images:[{id:'1:2',url:${JSON.stringify(png)}}],format:${JSON.stringify(format)},cancellation:controller.signal}))
.then(value=>console.log(JSON.stringify({value}))).catch(error=>console.log(JSON.stringify({error:error.code||error.name})))
.finally(()=>{journal.finish(operation,'completed');clearTimeout(deadline);clearInterval(timer);});`;
    const output=execFileSync(process.execPath,['-e',script],{encoding:'utf8',timeout:15000,env:{...process.env,APOLLO_CLI_PROVIDER:provider,CODEX_BIN:binary,CLAUDE_BIN:binary,CODEX_MODEL:'codex-selected',CLAUDE_MODEL:'claude-selected',CODEX_HOME:config,CODEX_WORKSPACE:root,CODEX_IDLE_TIMEOUT_MS:'1000',CODEX_MAX_RUNTIME_MS:'2000',APOLLO_STATE_ROOT:root,APOLLO_CODEX_DEBUG_ENABLED:'0',APOLLO_CODEX_DEBUG_ROOT:path.join(root,'debug')}});
    return {result:JSON.parse(output.trim().split('\n').at(-1)),call:JSON.parse(fs.readFileSync(record)),journalRoot};
  }
  const first=run('review');assert.deepEqual(first.result,{value:{status:'ok'}});assert.equal(first.call.args[first.call.args.indexOf('--model')+1],provider+'-selected');
  assert.equal(first.call.images[0].screenId,'1:2');assert.equal(first.call.images[0].png,png.slice(22));assert.equal(fs.existsSync(first.call.cwd),false);
  if(provider==='codex'){
    assert(first.call.args.includes('--image'));assert(first.call.args.includes('features.shell_tool=false'));assert(first.call.args.includes('web_search="disabled"'));assert(first.call.args.some(a=>a.startsWith('mcp_servers.fixture=')));assert(first.call.args.includes('--output-schema'));
  }else{
    assert.equal(first.call.args[first.call.args.indexOf('--tools')+1],'Read,Glob,Grep');assert.equal(first.call.args[first.call.args.indexOf('--permission-mode')+1],'dontAsk');assert.equal(first.call.args[first.call.args.indexOf('--mcp-config')+1],'{"mcpServers":{}}');assert(first.call.args.includes('--json-schema'));
  }
  const entries=fs.readdirSync(first.journalRoot);assert.equal(entries.length,1);
  const entry=JSON.parse(fs.readFileSync(path.join(first.journalRoot,entries[0])));assert.equal(entry.calls,1);
  for(const [prompt,error] of [['auth',provider==='codex'?'CODEX_AUTH_REQUIRED':'CLAUDE_AUTH_REQUIRED'],['bad-model','AGENT_MODEL_UNAVAILABLE'],['cancel','CLI_CANCELLED']]){
    fs.rmSync(record);const outcome=run(prompt,prompt==='cancel');assert.deepEqual(outcome.result,{error});assert.equal(fs.existsSync(outcome.call.cwd),false);if(prompt==='cancel')assert.throws(()=>process.kill(outcome.call.pid,0),{code:'ESRCH'});
  }
});

test('unsupported selected provider never launches a different agent',()=>{
  const adapter=path.resolve(__dirname,'../src/skills/text-reviewer/agent');
  const script=`require(${JSON.stringify(adapter)}).createAgentInvoker()({prompt:'fixture',images:[],format:${JSON.stringify(format)}}).catch(e=>console.log(e.code));`;
  assert.equal(execFileSync(process.execPath,['-e',script],{encoding:'utf8',env:{...process.env,APOLLO_CLI_PROVIDER:'alfagen'}}).trim(),'AGENT_PROVIDER_CAPABILITY_UNAVAILABLE');
});

for(const provider of ['codex','claude','openrouter']) test('shared server dispatches Reviewer via '+provider,{timeout:20000},async t=>{
  const {fork}=require('node:child_process'),{once}=require('node:events');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'reviewer-dispatch-'))),record=path.join(root,'call.json'),binary=path.join(root,'cli');
  const proxy=process.env.APOLLO_TEST_PROXY_ROOT||path.resolve(__dirname,'..');
  const body={schemaVersion:'apollo.text-reviewer.v1',name:'Synthetic flow',platform:'ab',history:null,links:[],passport:['task_type','origin','goal','action','required_copy'].map(field=>({id:field,field,text:'Оплата счёта',hypothesis:false})),screens:[{id:'1:1',name:'Экран',image:png,texts:[{id:'2:1',role:'button',text:'Оплатить'}]}]};
  const observation={screens:[{screenId:'1:1',status:'readable'}],coverage:[{requirementId:'required_copy',screenId:'1:1',status:'covered',evidence:'Оплата счёта'}],findings:[],previous:[]};
  fs.mkdirSync(path.join(root,'hub/products/ab/components/fixture'),{recursive:true});fs.mkdirSync(path.join(root,'hub/products/ab/patterns'),{recursive:true});
  fs.writeFileSync(path.join(root,'hub/products/ab/components/fixture/meta.json'),'{"id":"fixture","name":"Fixture"}');
  fs.writeFileSync(binary,'#!'+process.execPath+'\n'+`const fs=require('node:fs'),args=process.argv.slice(2);if(args.includes('mcp')&&args.includes('list')){console.log('[]');process.exit(0);}let prompt='';process.stdin.on('data',b=>prompt+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({args,prompt}));if(args.includes('--output-last-message')){fs.writeFileSync(args[args.indexOf('--output-last-message')+1],${JSON.stringify(JSON.stringify(observation))});console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3}}));}else console.log(JSON.stringify({type:'result',is_error:false,structured_output:${JSON.stringify(observation)},usage:{input_tokens:10,output_tokens:3}}));});`,{mode:0o700});
  const boot=path.join(root,'boot.cjs');fs.writeFileSync(boot,`
globalThis.fetch=async()=>{throw Error('External HTTP forbidden');};
require(${JSON.stringify(path.join(proxy,'src/skills/text-reviewer/profile'))}).load=()=>({version:'0.2.1',releaseId:'b'.repeat(64),rules:['clarity.action'],instructions:'Review fixture',assertCurrent(){},cleanVariants:async()=>{}});
if(${provider==='openrouter'})require(${JSON.stringify(path.join(proxy,'src/skills/ux-writer/openrouter'))}).completeStructured=async options=>{require('node:fs').writeFileSync(${JSON.stringify(record)},JSON.stringify({key:options.key,images:options.images}));return ${JSON.stringify(observation)};};
const {app}=require(${JSON.stringify(path.join(proxy,'server'))});const server=app.listen(0,'127.0.0.1',()=>process.send(server.address().port));`);
  const child=fork(boot,[],{cwd:root,env:{PATH:process.env.PATH,NODE_PATH:process.env.NODE_PATH||path.join(proxy,'node_modules'),TMPDIR:os.tmpdir(),APOLLO_STATE_ROOT:root,APOLLO_PROXY_MANAGED:'0',APOLLO_CODEX_DEBUG_ENABLED:'0',APOLLO_CLI_PROVIDER:provider==='openrouter'?'alfagen':provider,APOLLO_UX_WRITER_OPENROUTER:provider==='openrouter'?'1':'0',APOLLO_CODE_UPDATE_KEY:'a'.repeat(64),APOLLO_TEXT_REVIEWER_APPROVAL:'1',CODEX_BIN:binary,CLAUDE_BIN:binary,CODEX_MODEL:'codex-selected',CLAUDE_MODEL:'claude-selected',CODEX_WORKSPACE:root,CODEX_DESIGN_SYSTEM:root+'/ds',CODEX_DS_AI_HUB:root+'/hub'},stdio:['ignore','ignore','pipe','ipc']});
  let stderr='';child.stderr.on('data',b=>stderr+=b);t.after(async()=>{if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}fs.rmSync(root,{recursive:true,force:true});});
  const [port]=await Promise.race([once(child,'message'),once(child,'exit').then(()=>{throw Error(stderr);})]);const base='http://127.0.0.1:'+port,headers={'Content-Type':'application/json','X-Apollo-Text-Reviewer-Key':'b'.repeat(64)};
  const status=await (await fetch(base+'/skills/text-reviewer/status')).json();assert.equal(status.available,true);
  const view=await (await fetch(base+'/skills/text-reviewer/runs',{method:'POST',headers,body:JSON.stringify(body)})).json();
  assert.equal(view.status,provider==='openrouter'?'awaiting_approval':'analyzing');
  if(provider==='openrouter'){
    assert.equal(fs.existsSync(record),false);const consent=await fetch(base+'/ux-writer/openrouter/approval',{method:'POST',headers:{'Content-Type':'application/json','X-Apollo-Code-Key':'a'.repeat(64)},body:JSON.stringify({runId:view.id,key:'synthetic-key'})});assert.equal(consent.status,200);
  }
  let result;for(let i=0;i<150;i++){result=await (await fetch(base+'/skills/text-reviewer/runs/'+view.id,{headers})).json();if(['completed','failed'].includes(result.status))break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.result.model,provider==='openrouter'?'openai/gpt-4.1-mini':provider+'-selected');assert.equal(fs.existsSync(record),true);
});
