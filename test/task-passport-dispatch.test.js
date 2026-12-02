'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { fork, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const proxyRoot = path.resolve(process.env.APOLLO_TEST_PROXY_ROOT || path.join(__dirname,'..'));
const apolloRoot = path.resolve(__dirname,'../../../projects/Apollo');
const legacyCommit = '0cecf7b1df4d5a0c00c86e24f6a1380073b39646';
const legacyPins = {
  'package.json':[1846,'3c1536d0cc237bd418d0b0a240386e162bdc94708b13f82f94a958ae98dda4a5'],
  'src/skills/task-passport/client.js':[10650,'ff881c0ce3e6194d592e42ffae6c643306bcd5bda7d939d88ab10de7f6e94d43'],
  'src/skills/task-passport/protocol.js':[2925,'d92628239b5e8e858ecaab4a6be602ebe7b3b56d7a9251be21b71b66d9e0ab23'],
  'src/design-check/opaque-id.js':[808,'3dfd9ec278c0f2c0207815f3fb0136bcb46234c5c8b53cb7d9a03fc60fc705bc'],
};
const gitFile = file => {
  const bytes=execFileSync('git',['show',legacyCommit+':'+file],{cwd:apolloRoot});
  assert.deepEqual([bytes.length,createHash('sha256').update(bytes).digest('hex')],legacyPins[file],'legacy client input drift: '+file);
  return bytes.toString('utf8');
};
const clientVersion = JSON.parse(gitFile('package.json')).version;
const legacyModules = new Map();
function loadLegacy(file) {
  if(legacyModules.has(file))return legacyModules.get(file).exports;
  assert(Object.hasOwn(legacyPins,file),'unexpected legacy dependency: '+file);
  const filename=path.join(apolloRoot,file),loaded=new Module(filename,module);
  loaded.filename=filename;
  // Never import the mutable v2 protocol while testing the committed v1 client.
  loaded.require=name=>loadLegacy(path.relative(apolloRoot,path.resolve(path.dirname(filename),name+'.js')).split(path.sep).join('/'));
  legacyModules.set(file,loaded);loaded._compile(gitFile(file),filename);return loaded.exports;
}
const { createTaskPassportClient } = loadLegacy('src/skills/task-passport/client.js');
const input = {schemaVersion:'apollo.task-passport.v1',brief:'Доработка платежей',snapshot:{name:'Флоу',screens:[
  {id:'s1',name:'Платёж',box:[0,0,400,800],texts:['Оплатить'],buttons:['Оплатить'],components:[]},
],links:[],notes:[]}};
const model = {status:'draft',items:[],links:[],questions:[]};
const controlKey = 'a'.repeat(64);
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

for (const provider of ['codex','claude','openrouter','alfagen']) {
  test('Task Passport dispatch '+provider+' preserves the selected provider and committed Apollo client wire',{timeout:25000},async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'passport-dispatch-')));
    const binary = path.join(root,'agent'),record = path.join(root,'received.json'),failure = path.join(root,'failure');
    fs.mkdirSync(path.join(root,'hub/products/ab/components/fixture'),{recursive:true});
    fs.mkdirSync(path.join(root,'hub/products/ab/patterns'),{recursive:true});
    fs.writeFileSync(path.join(root,'hub/products/ab/components/fixture/meta.json'),'{"id":"fixture","name":"Fixture"}');
    fs.writeFileSync(path.join(root,'hub/products/ab/patterns/fixture.md'),'# Fixture\nSynthetic pattern rule.');
    fs.writeFileSync(binary,'#!'+process.execPath+'\n'+`
const fs=require('node:fs'),args=process.argv.slice(2);
if(args.includes('mcp')&&args.includes('list')){console.log('[]');process.exit(0);}
let prompt='';process.stdin.on('data',s=>prompt+=s);process.stdin.on('end',()=>{
 fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({provider:${JSON.stringify(provider)},args,prompt}));
 if(fs.existsSync(${JSON.stringify(failure)})){console.error(fs.readFileSync(${JSON.stringify(failure)},'utf8')==='bad-model'?'model_not_found':'not logged in');process.exit(1);}
 if(args.includes('--output-last-message')){fs.writeFileSync(args[args.indexOf('--output-last-message')+1],${JSON.stringify(JSON.stringify(model))});console.log(JSON.stringify({type:'thread.started',thread_id:require('node:crypto').randomUUID()}));console.log(JSON.stringify({type:'turn.started'}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3,cached_input_tokens:0}}));}
 else console.log(JSON.stringify({type:'result',is_error:false,structured_output:${JSON.stringify(model)},usage:{input_tokens:10,output_tokens:3,cache_read_input_tokens:0,cache_creation_input_tokens:0}}));
});
`,{mode:0o700});
    const boot = path.join(root,'server.cjs');
    fs.writeFileSync(boot,`
const fs=require('node:fs');
globalThis.fetch=async()=>{fs.writeFileSync(${JSON.stringify(path.join(root,'external-http-attempt'))},'blocked');throw Error('External HTTP is forbidden in this fixture');};
if(${provider === 'openrouter'}) require(${JSON.stringify(path.join(proxyRoot,'src/skills/ux-writer/openrouter'))}).completeStructured=async options=>{
 fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({provider:'openrouter',key:options.key,prompt:options.prompt}));
 if(fs.existsSync(${JSON.stringify(failure)}))throw Object.assign(Error('Owned OpenRouter failure'),{code:'OPENROUTER_KEY_REJECTED'});
 options.onUsage?.({input_tokens:10,output_tokens:3});
 return ${JSON.stringify(model)};
};
const {app}=require(${JSON.stringify(path.join(proxyRoot,'server'))});
const server=app.listen(0,'127.0.0.1',()=>process.send(server.address().port));
`);
    const server = fork(boot,[],{cwd:root,env:{PATH:process.env.PATH,TMPDIR:os.tmpdir(),APOLLO_STATE_ROOT:root,
      APOLLO_PROXY_MANAGED:'0',APOLLO_CODEX_DEBUG_ENABLED:'0',APOLLO_CLI_PROVIDER:provider === 'openrouter' ? 'alfagen' : provider,
      APOLLO_UX_WRITER_OPENROUTER:provider === 'openrouter' ? '1' : '0',APOLLO_CODE_UPDATE_KEY:controlKey,
      CODEX_BIN:binary,CLAUDE_BIN:binary,CODEX_MODEL:'codex-fixture',CLAUDE_MODEL:'claude-fixture',CODEX_WORKSPACE:root,
      CODEX_DESIGN_SYSTEM:path.join(root,'ds'),CODEX_DS_AI_HUB:path.join(root,'hub'),
    },stdio:['ignore','ignore','pipe','ipc']});
    let stderr = '',client,base,remote;
    server.stderr.on('data',b => { if (stderr.length < 4000) stderr += b; });
    t.after(async () => {
      if (base && remote && server.exitCode === null) await fetch(base+'/skills/task-passport/runs/'+remote.id+'/cancel',
        {method:'POST',headers:remote.headers,signal:AbortSignal.timeout(2000)}).catch(() => {});
      client?.cancel();
      if (server.exitCode === null) { const exit = once(server,'exit');server.kill();await exit; }
      fs.rmSync(root,{recursive:true,force:true});
    });
    const [port] = await Promise.race([once(server,'message'),once(server,'exit').then(() => {throw Error('Fixture server failed: '+stderr);})]);
    base = 'http://127.0.0.1:'+port;
    const health = () => fetch(base+'/health').then(r => r.json()).catch(error => {
      throw Error('Fixture health failed: '+error.message+'; exit='+server.exitCode+'; stderr='+stderr);
    });
    client = createTaskPassportClient({endpoint:base+'/skills/task-passport',send(message) {
      assert.equal(message.operation,'capture');
      queueMicrotask(() => client.accept({type:'task-passport-reply',schemaVersion:input.schemaVersion,requestId:message.requestId,
        result:{captureId:'owned-capture',snapshot:input.snapshot}}));
    },async request(url,options) {
      const reply = await fetch(url,options);
      if (options?.method === 'POST' && url.endsWith('/runs') && reply.ok) remote = Object.assign(await reply.clone().json(),{headers:options.headers});
      return reply;
    }});
    client.selection({pageId:'page',id:'scope',name:'Флоу',valid:true});client.edit(input.brief);
    if (provider === 'alfagen') {
      await client.start();assert.equal(client.getState().phase,'idle');
      assert.doesNotMatch(client.getState().error,/Включите OpenRouter/);
      const unavailable = await fetch(base+'/skills/task-passport/runs/'+remote.id,{headers:remote.headers}).then(r => r.json());
      assert.equal(unavailable.provider,'alfagen');assert.equal(unavailable.error,'AGENT_PROVIDER_CAPABILITY_UNAVAILABLE');
      assert.equal(fs.existsSync(record),false,'unsupported provider cannot invoke Codex, Claude or OpenRouter');
      return;
    }
    const run = async () => {
      const pending = client.start();
      if (provider === 'openrouter') {
        const deadline = Date.now()+5000;let review;
        while (Date.now()<deadline && !(review=(await health()).openRouterApproval)) await sleep(10);
        assert(review,'OpenRouter must wait for native approval');
        assert.equal(fs.existsSync(record),false,'no request before consent');
        const reply = await fetch(base+'/ux-writer/openrouter/approval',{method:'POST',headers:{'Content-Type':'application/json','X-Apollo-Code-Key':controlKey},
          body:JSON.stringify({runId:review.runId,key:'owned-openrouter-key'})});assert.equal(reply.status,200);
      }
      await pending;
    };
    await run();
    assert.equal(client.getState().phase,'draft',client.getState().error);
    assert.equal(client.getState().result.sections.length,7);assert.equal((await health()).taskPassport.busy,false);
    let received = JSON.parse(fs.readFileSync(record));assert.equal(received.provider,provider);assert(received.prompt.includes(input.brief));
    if (provider === 'openrouter') assert.equal(received.key,'owned-openrouter-key');
    else {assert.equal(received.args[received.args.indexOf('--model')+1],provider+'-fixture');assert.equal((await health()).openRouterApproval,undefined);}
    const first = await fetch(base+'/skills/task-passport/runs/'+remote.id,{headers:remote.headers}).then(r => r.json());
    assert.equal(first.provider,provider);assert.equal(first.status,'completed');
    const usage = await fetch(base+'/usage').then(r => r.json());
    const records = usage.records.filter(r => r.operation === 'Паспорт задачи');
    assert.equal(records.length,1);assert.equal(records[0].provider,provider);
    assert.equal(records[0].model,provider === 'openrouter' ? 'openai/gpt-4.1-mini' : provider+'-fixture');
    assert.equal(records[0].calls,1);assert.equal(records[0].inputTokens,10);assert.equal(records[0].outputTokens,3);assert.equal(records[0].totalTokens,13);
    fs.rmSync(record);fs.writeFileSync(failure,'owned failure');
    await run();assert.equal(client.getState().phase,'idle');assert(client.getState().error);assert.doesNotMatch(client.getState().error,/Включите OpenRouter/);
    const failed = await fetch(base+'/skills/task-passport/runs/'+remote.id,{headers:remote.headers}).then(r => r.json());
    assert.equal(failed.status,'failed');assert.equal(failed.provider,provider);
    assert.equal(failed.error,provider === 'openrouter' ? 'OPENROUTER_KEY_REJECTED' : provider === 'codex' ? 'CODEX_AUTH_REQUIRED' : 'CLAUDE_AUTH_REQUIRED');
    if (provider !== 'openrouter') {
      fs.rmSync(record);fs.writeFileSync(failure,'bad-model');await run();
      const badModel = await fetch(base+'/skills/task-passport/runs/'+remote.id,{headers:remote.headers}).then(r => r.json());
      assert.equal(badModel.status,'failed');assert.equal(badModel.provider,provider);assert.equal(badModel.error,'AGENT_MODEL_UNAVAILABLE');
    }
    assert.equal(fs.existsSync(path.join(root,'external-http-attempt')),false);
    t.diagnostic('Committed Apollo client '+clientVersion+'; provider/model, old result wire, consent and typed failure verified');
  });
}
