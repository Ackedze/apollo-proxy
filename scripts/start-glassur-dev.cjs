#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {spawn}=require('node:child_process');
async function main(){
 const proxy=path.resolve(__dirname,'..'),state=path.join(proxy,'.local/glassur'),installed=path.join(os.homedir(),'Library/Application Support/ApolloProxyControl');
 const runtime=process.env.APOLLO_GLASSUR_RUNTIME_ROOT||path.join(installed,'proxy/runtime/apollo');
 const seed=process.env.APOLLO_GLASSUR_SEED_ROOT||JSON.parse(fs.readFileSync(path.join(installed,'data-releases/state.json'),'utf8')).current?.path;
 if(!seed)throw Error('No accepted installed data package. Configure APOLLO_GLASSUR_SEED_ROOT.');
 // Fail before initializing state when another process already owns the test port.
 await new Promise((resolve,reject)=>{const check=net.createServer();check.once('error',reject);check.listen(3002,'127.0.0.1',()=>check.close(resolve));});
 fs.mkdirSync(state,{recursive:true});
 const workspace=path.join(state,'workspace');fs.mkdirSync(workspace,{recursive:true});
 const skill='apollo-design-validator';
 fs.cpSync(path.join(proxy,'codex-workspace/.agents/skills',skill),path.join(workspace,'.agents/skills',skill),{recursive:true});
 const env=Object.assign({},process.env,{APOLLO_LIQUID_GLASS_MIGRATION_FILE:path.join(proxy,'src/audit-data/policies/liquid-glass-migration.json'),PORT:'3002',HOST:'127.0.0.1',APOLLO_STATE_ROOT:state,CODEX_WORKSPACE:workspace,APOLLO_CODEX_DEBUG_ROOT:path.join(state,'history/validation'),APOLLO_CLI_PROVIDER:'codex',TMPDIR:'/private/tmp'});
 console.log('Apollo (Глазурь) Proxy: http://localhost:3002\nState: '+state);
 const child=spawn(process.execPath,[path.join(proxy,'scripts/git-data-cli.js'),'run','--store',path.join(state,'data-releases'),'--seed',seed,'--runtime',runtime],{cwd:proxy,env,stdio:'inherit'});
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
 child.on('error',error=>{console.error(error.message);process.exitCode=1;});
 child.on('exit',code=>{process.exitCode=code??1;});
}
main().catch(error=>{console.error(error.code==='EADDRINUSE'?'Port 3002 is occupied; no process was stopped.':error.message);process.exitCode=1;});
