'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createProductStatistics}=require('../src/product-statistics/delivery');
const {canonical}=require('../src/product-statistics/protocol');
const metadata=()=>({token:'apd_'+'a'.repeat(43),operation_id:crypto.randomUUID(),context:{figma_file_key:null,figma_file_name:null,page_id:null,user_id:null,user_name:null},feature_id:'landing',operation:'create',started_at:new Date().toISOString(),platform:'Desktop',is_test:true,plugin_version:'test'});
const value=()=>({id:crypto.randomUUID(),status:'completed',durationMs:10,provider:'fixture',model:'fixture',inputTokens:12,outputTokens:3,totalTokens:15,cachedInputTokens:2});
test('unconfigured reads do not create a store; accepted correlation creates a durable queue',async()=>{
 const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-opt-in-'))),root=path.join(parent,'queue');let delivery;
 try{
  delivery=createProductStatistics({root,onError:()=>{},request:async()=>{throw Error('offline');},retryMs:100000,maxRecords:1});
  assert.equal(fs.existsSync(root),false);await delivery.flush();assert.deepEqual(delivery.diagnostics(),{queued:0,unfinished:0});assert.equal(fs.existsSync(root),false);
  const v=value();delivery.observe('begin',v,null);assert.equal(fs.existsSync(root),false);
  const m=metadata(),headers={'x-apollo-statistics-token':m.token,'x-apollo-operation-id':m.operation_id,'x-apollo-statistics-context':encodeURIComponent(JSON.stringify(m))};
  delivery.middleware({method:'POST',get:key=>headers[key]},null,()=>{const context=delivery.readContext();assert.equal(context.operation_id,m.operation_id);delivery.observe('begin',v,context);delivery.observe('finish',v,context);});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(delivery.diagnostics().queued,1);assert.ok(fs.existsSync(path.join(root,v.id+'.pending.json')));
 }finally{delivery?.close();fs.rmSync(parent,{recursive:true,force:true});}
});
test('proxy keeps retryable events private, correlated and idempotent across restart',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-product-stats-'));let delivery;const calls=[];
 try{
  delivery=createProductStatistics({root,request:async()=>{throw Error('offline');},onError:()=>{},retryMs:100000});
  const v=value(),m=metadata();delivery.observe('begin',v,m);delivery.observe('finish',v,m);await new Promise(resolve=>setTimeout(resolve,20));delivery.close();
  assert.equal(fs.readdirSync(root).filter(f=>f.endsWith('.pending.json')).length,1);
  const file=path.join(root,v.id+'.pending.json');assert.equal(fs.statSync(file).mode&0o777,0o600);
  delivery=createProductStatistics({root,onError:()=>{},request:async(url,options)=>{const event=JSON.parse(options.body);calls.push(event);return Response.json({accepted:true,state:'database-saved',event_id:event.payload.event_id,event_hash:crypto.createHash('sha256').update(canonical(event)).digest('hex')});}});
  await delivery.flush();assert.equal(delivery.diagnostics().queued,0);assert.equal(calls.length,1);
  assert.equal(calls[0].payload.operation_id,m.operation_id);assert.equal(calls[0].payload.source,'proxy');assert.equal(calls[0].payload.metrics.total_tokens,15);
 }finally{delivery?.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('invalid headers never change request behavior; interrupted execution is recoverable',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-product-stats-'));let delivery;
 try{
  delivery=createProductStatistics({root,onError:()=>{},request:async()=>{throw Error();},retryMs:100000});
  let passed=0;delivery.middleware({method:'POST',get:()=>'{invalid'},null,()=>passed++);assert.equal(passed,1);
  const m=metadata(),v=value();delivery.observe('begin',Object.assign({},v,{status:'running'}),m);delivery.close();
  delivery=createProductStatistics({root,onError:()=>{},request:async()=>{throw Error();},retryMs:100000});
  await new Promise(resolve=>setTimeout(resolve,20));
  const row=JSON.parse(fs.readFileSync(path.join(root,v.id+'.pending.json'),'utf8'));
  assert.equal(row.event.payload.status,'interrupted');assert.equal(row.event.payload.metrics.total_tokens,null);
 }finally{delivery?.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('events queued during an in-flight receipt drain without another operation',async()=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-stats-drain-'))),calls=[];
 let delivery,releaseFirst,enteredFirst,deliveredSecond,deadline;
 const firstEntered=new Promise(resolve=>{enteredFirst=resolve;}),firstReceipt=new Promise(resolve=>{releaseFirst=resolve;});
 const secondDelivered=new Promise(resolve=>{deliveredSecond=resolve;});
 try{
  delivery=createProductStatistics({root,retryMs:5,onError:()=>{},request:async(url,options)=>{
   const event=JSON.parse(options.body);calls.push(event.payload.event_id);
   if(calls.length===1){enteredFirst();await firstReceipt;}
   else deliveredSecond();
   return Response.json({accepted:true,state:'database-saved',event_id:event.payload.event_id,event_hash:crypto.createHash('sha256').update(canonical(event)).digest('hex')});
  }});
  const a=value(),b=value(),m=metadata();delivery.observe('begin',a,m);delivery.observe('finish',a,m);
  await firstEntered;delivery.observe('begin',b,m);delivery.observe('finish',b,m);releaseFirst();
  await Promise.race([secondDelivered,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('second event was not delivered automatically')),500);})]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[a.id,b.id]);assert.deepEqual(delivery.diagnostics(),{queued:0,unfinished:0});
 }finally{clearTimeout(deadline);delivery?.close();releaseFirst?.();fs.rmSync(root,{recursive:true,force:true});}
});
test('close during a send keeps durable events and prevents another send',async()=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-stats-close-'))),calls=[];
 let delivery,releaseFirst,enteredFirst;
 const firstEntered=new Promise(resolve=>{enteredFirst=resolve;}),firstReceipt=new Promise(resolve=>{releaseFirst=resolve;});
 try{
  delivery=createProductStatistics({root,retryMs:5,onError:()=>{},request:async(url,options)=>{
   const event=JSON.parse(options.body);calls.push(event.payload.event_id);enteredFirst();await firstReceipt;
   return Response.json({accepted:true,state:'database-saved',event_id:event.payload.event_id,event_hash:crypto.createHash('sha256').update(canonical(event)).digest('hex')});
  }});
  const a=value(),b=value(),m=metadata();delivery.observe('begin',a,m);delivery.observe('finish',a,m);
  await firstEntered;delivery.observe('begin',b,m);delivery.observe('finish',b,m);delivery.close();releaseFirst();
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(calls,[a.id]);assert.deepEqual(delivery.diagnostics(),{queued:2,unfinished:0});
 }finally{delivery?.close();releaseFirst?.();fs.rmSync(root,{recursive:true,force:true});}
});
