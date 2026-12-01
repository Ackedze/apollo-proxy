'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const p = require('./protocol');
const ENDPOINT = 'https://dwjnndpxzqizrcwpasrs.supabase.co/functions/v1/apollo-telemetry';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function createProductStatistics({ root, request = fetch, now = Date.now, retryMs = 30000, maxBytes = 8*1024*1024, maxRecords = 1024, onError = () => console.warn('[Apollo][product-statistics] delivery deferred') }) {
  const context = new AsyncLocalStorage(); let flushing = false, timer = null, closed = false;
  function files() {
    if(!fs.existsSync(root))return [];
    if(!path.isAbsolute(root)||fs.realpathSync(root)!==root)throw Error('STATISTICS_ROOT_INVALID');
    return fs.readdirSync(root).filter(name=>/^[a-f0-9-]{36}\.(work|pending)\.json$/.test(name));
  }
  function read(name) {
    const file=path.join(root,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>200000)throw Error('STATISTICS_RECORD_INVALID');
    return JSON.parse(fs.readFileSync(file,'utf8'));
  }
  function write(name,record) {
    if(!path.isAbsolute(root))throw Error('STATISTICS_ROOT_INVALID');
    fs.mkdirSync(root,{recursive:true,mode:0o700});
    const names=files(),body=JSON.stringify(record),target=path.join(root,name);
    const used=names.reduce((sum,n)=>sum+fs.lstatSync(path.join(root,n)).size,0);
    const replacing=name.endsWith('.pending.json')?name.replace('.pending.json','.work.json'):name;
    const previous=names.includes(replacing)?fs.lstatSync(path.join(root,replacing)).size:0;
    if(names.length-(previous?1:0)>=maxRecords||used-previous+Buffer.byteLength(body)>maxBytes)throw Error('STATISTICS_QUEUE_FULL');
    const temporary=target+'.'+crypto.randomUUID()+'.tmp';
    try{fs.writeFileSync(temporary,body,{mode:0o600,flag:'wx'});fs.renameSync(temporary,target);}finally{fs.rmSync(temporary,{force:true});}
  }
  function safe(fn) { try { return fn(); } catch (_) { onError(); return null; } }
  function retry() { if(!closed&&!timer){timer=setTimeout(()=>{timer=null;void flush();},retryMs);timer.unref?.();} }
  function build(value,metadata) {
    const metrics={provider:value.provider||null,model:value.model||null,
      input_tokens:value.totalTokens===null?null:value.inputTokens,output_tokens:value.totalTokens===null?null:value.outputTokens,
      total_tokens:value.totalTokens,cache_read_tokens:value.cachedInputTokens??null,reasoning_tokens:value.reasoningOutputTokens??null};
    return Object.assign({},metadata.context,{payload:{schema_version:1,event_id:value.id,operation_id:metadata.operation_id,parent_operation_id:null,
      feature:p.FEATURES[metadata.feature_id],feature_id:metadata.feature_id,skill_version:null,plugin_version:metadata.plugin_version,
      proxy_version:require('../../package.json').version,data_version:null,event_type:'execution.finished',source:'proxy',operation:metadata.operation,
      status:value.status,started_at:metadata.started_at,occurred_at:new Date(now()).toISOString(),duration_ms:value.durationMs,
      platform:metadata.platform,is_test:metadata.is_test,metrics,batch_index:null,findings:[]}});
  }
  function observe(phase,value,metadata) {
    if(!metadata)return;
    safe(()=>{
      if(phase==='begin')write(value.id+'.work.json',{value,metadata});
      else {
        const event=build(value,metadata);
        if(!p.valid(event))throw Error('STATISTICS_EVENT_INVALID');
        write(value.id+'.pending.json',{event,token:metadata.token});
        fs.rmSync(path.join(root,value.id+'.work.json'),{force:true});void flush();
      }
    });
  }
  async function flush() {
    if(flushing||closed)return;flushing=true;let remaining=false;
    try {
      for(const name of files().filter(n=>n.endsWith('.pending.json'))) {
        if(closed)break;
        try {
          const row=read(name);
          if(!p.valid(row.event)||row.event.payload.event_id+'.pending.json'!==name||!/^apd_[A-Za-z0-9_-]{43}$/.test(row.token))throw Error('STATISTICS_RECORD_INVALID');
          const body=p.canonical(row.event),hash=sha(body),abort=new AbortController();let deadline;
          try {
            await Promise.race([(async()=>{
              const reply=await request(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+row.token},body,signal:abort.signal});
              const receipt=await reply.json();
              if(!reply.ok||receipt.accepted!==true||receipt.state!=='database-saved'||receipt.event_id!==row.event.payload.event_id||receipt.event_hash!==hash)throw Error('STATISTICS_RECEIPT_INVALID');
            })(),new Promise((_,reject)=>{deadline=setTimeout(()=>{abort.abort();reject(Error('STATISTICS_HTTP_TIMEOUT'));},10000);})]);
          }finally{clearTimeout(deadline);}
          if(!closed)fs.unlinkSync(path.join(root,name));
        }catch(_){remaining=true;onError();}
      }
    }catch(_){remaining=true;onError();}
    finally{flushing=false;if(remaining||safe(()=>files().some(name=>name.endsWith('.pending.json'))))retry();}
  }
  // Recover only this module's own unfinished executions; the legacy journal is unchanged.
  safe(()=>{for(const name of files().filter(n=>n.endsWith('.work.json'))){try{const row=read(name);if(!row.value||!p.UUID.test(row.value.id)||row.value.id+'.work.json'!==name)throw Error();observe('finish',Object.assign({},row.value,{status:'interrupted',durationMs:null,totalTokens:null}),row.metadata);}catch(_){onError();}}});
  return {
    observe, readContext:()=>context.getStore()||null,flush,
    middleware(req,res,next) {
      if(req.method!=='POST')return next();
      try {
        const token=req.get('x-apollo-statistics-token'),operationId=req.get('x-apollo-operation-id'),encoded=req.get('x-apollo-statistics-context');
        if(!/^apd_[A-Za-z0-9_-]{43}$/.test(token)||!p.UUID.test(operationId)||!encoded||encoded.length>8000)return next();
        const metadata=JSON.parse(decodeURIComponent(encoded));metadata.token=token;metadata.operation_id=operationId;
        const probe=build({id:crypto.randomUUID(),status:'completed',durationMs:0,totalTokens:null},metadata);
        if(!p.valid(probe))return next();
        return context.run(metadata,next);
      }catch(_){return next();}
    },
    close(){closed=true;clearTimeout(timer);},
    diagnostics(){return safe(()=>({queued:files().filter(n=>n.endsWith('.pending.json')).length,unfinished:files().filter(n=>n.endsWith('.work.json')).length}));}
  };
}
module.exports={createProductStatistics,ENDPOINT};
