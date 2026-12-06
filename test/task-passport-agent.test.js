'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
process.env.APOLLO_CLI_PROVIDER = 'codex';
const { createAgentInvoker } = require('../src/skills/task-passport/agent');
const format = {name:'task_passport_v1',schema:{type:'object',properties:{status:{type:'string'}},required:['status'],additionalProperties:false}};

test('agent request is isolated, schema-bound and cleans its temporary files after success',async () => {
  const controller = new AbortController();let directory, isolated = false;
  const invoke = createAgentInvoker({
    async isolate(binary,args,environment,cwd) { assert.equal(typeof binary,'string');assert(environment.PATH);directory=cwd;isolated=true;return args; },
    async run(args,prompt,output,progress,stage,context) {
      assert.equal(isolated,true);assert.equal(prompt,'Synthetic passport input');
      assert.equal(args[args.indexOf('--sandbox')+1],'read-only');
      assert(args.includes('--ephemeral'));assert(args.includes('--ignore-user-config'));
      for (const feature of ['shell_tool','apps','plugins','remote_plugin','multi_agent']) assert(args.includes('features.'+feature+'=false'));
      assert(args.includes('web_search="disabled"'));
      const schema = args[args.indexOf('--output-schema')+1];
      assert.deepEqual(JSON.parse(fs.readFileSync(schema)),format.schema);
      assert.equal(fs.realpathSync(directory),directory);assert.equal(path.dirname(output),directory);
      assert.equal(context.workingDirectory,directory);assert.equal(context.signal,controller.signal);
      assert.equal(context.runtimeBudgetMs,10 * 60_000);assert.equal(stage,'analyzing_texts');
      return {status:'draft'};
    },
  });
  assert.deepEqual(await invoke({prompt:'Synthetic passport input',format,cancellation:controller.signal}),{status:'draft'});
  assert.equal(fs.existsSync(directory),false);
});

test('agent failure, tool-isolation failure and cancellation remove only their own temporary files',async () => {
  let directory;
  const isolate = async (_binary,args,_environment,cwd) => { directory=cwd;return args; };
  const failed = createAgentInvoker({isolate,run:async () => { throw Object.assign(Error('Owned failure'),{code:'CODEX_AUTH_REQUIRED'}); }});
  await assert.rejects(failed({prompt:'fixture',format}),{code:'CODEX_AUTH_REQUIRED'});
  assert.equal(fs.existsSync(directory),false);
  const blocked = createAgentInvoker({isolate:async (...args) => {directory=args[3];throw Object.assign(Error('Owned isolation failure'),{code:'ABM_TOOL_ISOLATION_FAILED'});},run:() => assert.fail('tools were not isolated')});
  await assert.rejects(blocked({prompt:'fixture',format}),{code:'ABM_TOOL_ISOLATION_FAILED'});
  assert.equal(fs.existsSync(directory),false);
  const controller = new AbortController();let started;
  const ready = new Promise(resolve => {started=resolve;});
  const cancelled = createAgentInvoker({isolate,run:async (_args,_prompt,_out,_progress,_stage,context) => new Promise((_resolve,reject) => {
    context.signal.addEventListener('abort',() => reject(context.signal.reason),{once:true});started();
  })});
  const pending = cancelled({prompt:'fixture',format,cancellation:controller.signal});await ready;
  controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(fs.existsSync(directory),false);
  const early = createAgentInvoker({isolate:() => assert.fail('already cancelled'),run:() => assert.fail('already cancelled')});
  await assert.rejects(early({prompt:'fixture',format,cancellation:controller.signal}),{name:'AbortError'});
});

for (const provider of ['codex','claude']) {
  test('selected '+provider+' executes through the shared CLI adapter with its selected model and no tools',t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'passport-cli-test-')));
    t.after(() => fs.rmSync(root,{recursive:true,force:true}));
    const binary = path.join(root,'agent'),record = path.join(root,'record.json');
    fs.writeFileSync(binary,'#!'+process.execPath+'\n'+`
const fs=require('node:fs'),args=process.argv.slice(2);
if(args.includes('mcp')&&args.includes('list')){console.log(JSON.stringify([{name:'fixture_mcp',enabled:!args.includes('mcp_servers.fixture_mcp.enabled=false')}]));process.exit(0);}
let prompt='';process.stdin.on('data',s=>prompt+=s);process.stdin.on('end',()=>{
 fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({args,prompt,cwd:process.cwd(),pid:process.pid}));
 if(prompt.includes('Owned auth failure')){console.error('not logged in');process.exit(1);}
 if(prompt.includes('Owned cancel')){setInterval(()=>{},1000);return;}
 if(args.includes('--output-last-message')){
  fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({status:'draft'}));
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3}}));
 }else console.log(JSON.stringify({type:'result',is_error:false,structured_output:{status:'draft'},usage:{input_tokens:10,output_tokens:3}}));
});
`,{mode:0o700});
    const adapter = path.resolve(__dirname,'../src/skills/task-passport/agent');
    const runCase = (prompt,cancel = false) => {
      const script = `const fs=require('node:fs'),controller=new AbortController();
const timer=${cancel}?setInterval(()=>{if(fs.existsSync(${JSON.stringify(record)}))controller.abort();},5):null;
const maximum=${cancel}?setTimeout(()=>controller.abort(),5000):null;
require(${JSON.stringify(adapter)}).createAgentInvoker()({prompt:${JSON.stringify(prompt)},format:${JSON.stringify(format)},cancellation:controller.signal})
.then(r=>console.log(JSON.stringify(r))).catch(e=>console.log(JSON.stringify({error:e.code||e.name})))
.finally(()=>{clearInterval(timer);clearTimeout(maximum);});`;
      const output = execFileSync(process.execPath,['-e',script],{encoding:'utf8',timeout:15000,
        env:Object.assign({},process.env,{APOLLO_CLI_PROVIDER:provider,CODEX_BIN:binary,CLAUDE_BIN:binary,CODEX_MODEL:'codex-fixture',CLAUDE_MODEL:'claude-fixture',CODEX_WORKSPACE:root,APOLLO_STATE_ROOT:root,APOLLO_CODEX_DEBUG_ENABLED:'0'})});
      return JSON.parse(output.trim().split('\n').at(-1));
    };
    assert.deepEqual(runCase('Owned passport'),{status:'draft'});
    const call = JSON.parse(fs.readFileSync(record));
    assert.equal(call.args[call.args.indexOf('--model')+1],provider+'-fixture');assert(call.prompt.includes('Owned passport'));
    if (provider === 'claude') {
      assert.equal(call.args[call.args.indexOf('--tools')+1],'');
      assert.equal(call.args[call.args.indexOf('--mcp-config')+1],'{"mcpServers":{}}');
    } else {
      assert(call.args.includes('mcp_servers.fixture_mcp={command="false",enabled=false}'));
      assert(call.args.includes('features.multi_agent=false'));
      assert(call.args.includes('web_search="disabled"'));
    }
    assert.equal(fs.existsSync(call.cwd),false);
    fs.rmSync(record);
    assert.deepEqual(runCase('Owned auth failure'),{error:provider === 'codex' ? 'CODEX_AUTH_REQUIRED' : 'CLAUDE_AUTH_REQUIRED'});
    assert.equal(fs.existsSync(JSON.parse(fs.readFileSync(record)).cwd),false);
    fs.rmSync(record);
    assert.deepEqual(runCase('Owned cancel',true),{error:'CLI_CANCELLED'});
    const cancelled = JSON.parse(fs.readFileSync(record));
    assert.equal(fs.existsSync(cancelled.cwd),false);
    assert.throws(() => process.kill(cancelled.pid,0),{code:'ESRCH'});
  });
}

test('unsupported AlfaGen remains an explicit capability error and cannot start another provider',t => {
  const script = `require(${JSON.stringify(path.resolve(__dirname,'../src/skills/task-passport/agent'))}).createAgentInvoker()({prompt:'fixture',format:${JSON.stringify(format)}}).catch(e=>console.log(e.code));`;
  const output = execFileSync(process.execPath,['-e',script],{encoding:'utf8',timeout:5000,env:Object.assign({},process.env,{APOLLO_CLI_PROVIDER:'alfagen',APOLLO_CODEX_DEBUG_ENABLED:'0'})});
  assert.equal(output.trim(),'AGENT_PROVIDER_CAPABILITY_UNAVAILABLE');
});
