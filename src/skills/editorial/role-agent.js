'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {CLI_PROVIDER,CODEX_BIN,AGENT_MODEL}=require('../../config');
const {assertLocalAgent}=require('../../cli-agent');
const {runCodexProcess,buildCodexEnvironment}=require('../../reports/process');
const {isolateAbmTools}=require('../../reports/ABM-tool-isolation');

function createRoleInvoker({run=runCodexProcess,isolate=isolateAbmTools}={}){
 return async({prompt,input,schema,images=[],cancellation,onProgress,onInput,assertCurrent=()=>{}})=>{
  assertLocalAgent(CLI_PROVIDER);cancellation?.throwIfAborted();assertCurrent();
  const directory=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'apollo-ux-roles-'));
  try{
   const schemaPath=path.join(directory,'schema.json'),output=path.join(directory,'result.json');
   await fs.writeFile(schemaPath,JSON.stringify(schema),{flag:'wx',mode:0o600});
   const captures=[];
   for(const [index,image]of images.entries()){
    if(!require('./capture').id(image?.id)||!require('./capture').png(image?.url)||captures.some(row=>row.scopeNodeId===image.id))throw Object.assign(Error('UX_WRITER_INPUT_INVALID'),{code:'UX_WRITER_INPUT_INVALID'});
    const file=path.join(directory,'overlay-'+index+'.png');await fs.writeFile(file,Buffer.from(image.url.slice(22),'base64'),{flag:'wx',mode:0o600});captures.push({scopeNodeId:image.id,file});
   }
   let args=['exec','--json','--ephemeral','--ignore-user-config','--sandbox','read-only','--skip-git-repo-check','--cd',directory,'--output-schema',schemaPath,'--output-last-message',output];
   for(const {file}of captures)args.push('--image',file);
   for(const feature of ['apps','plugins','remote_plugin','multi_agent'])args.push('--config','features.'+feature+'=false');
   if(CLI_PROVIDER==='codex'||!captures.length)args.push('--config','features.shell_tool=false');
   args.push('--config','web_search="disabled"');
   if(AGENT_MODEL)args.push('--model',AGENT_MODEL);
   args.push('-');
   if(CLI_PROVIDER==='codex')args=await isolate(CODEX_BIN,args,buildCodexEnvironment(),directory);
   cancellation?.throwIfAborted();assertCurrent();
   return await run(args,prompt+(captures.length?'\nSCREEN_IMAGES='+JSON.stringify(captures):''),output,onProgress,'analyzing_texts',{signal:cancellation,workingDirectory:directory,runtimeBudgetMs:null,onInput:onInput?()=>onInput(input):undefined});
  }finally{await fs.rm(directory,{recursive:true,force:true});}
 };
}
module.exports={createRoleInvoker};
