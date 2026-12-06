'use strict';
const {randomUUID}=require('node:crypto');
const c=require('./capture');
const VERSION='apollo.editorial-native-read.v1',HEADER='X-Apollo-Editorial-Native-Read';
const KINDS=['reviewer-texts','ux-screen-images'];
const fail=(code='EDITORIAL_NATIVE_READ_INVALID',status=400)=>{throw Object.assign(Error(code),{code,status});};
function validateResults(kind,ids,results){
  if(!Array.isArray(results)||results.length!==ids.length)fail();
  const metadata=kind==='ux-screen-images'?results.map(row=>row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.image==='string'?
    Object.fromEntries(Object.entries(row).filter(([key])=>key!=='image')):row):results;
  if(!c.jsonData(metadata)||Buffer.byteLength(JSON.stringify(results))>24*1024*1024)fail();
  const field=kind==='reviewer-texts'?'screenId':'scopeNodeId',seen=new Set();
  for(const row of results){
    if(!row||!ids.includes(row[field])||seen.has(row[field]))fail();seen.add(row[field]);
    if(row.status==='unavailable'){
      if(!c.exact(row,[field,'status','reason'])||!c.text(row.reason)||!row.reason.trim())fail();
    }else if(row.status==='available'&&kind==='ux-screen-images'){
      if(!c.exact(row,[field,'status','image'])||!c.png(row.image))fail();
    }else if(row.status==='available'&&kind==='reviewer-texts'){
      if(!c.exact(row,[field,'status','texts'])||!Array.isArray(row.texts)||row.texts.some(t=>!c.exact(t,['t','size','layer','x','y'])||
          !c.text(t.t)||!t.t.trim()||!c.text(t.layer)||!['size','x','y'].every(k=>Number.isFinite(t[k]))))fail();
    }else fail();
  }
  return structuredClone(results);
}
function create({kind,screenIds,signal,onRequest=()=>{},onEvent=()=>{},onCancel=()=>{}}){
  if(!KINDS.includes(kind)||!Array.isArray(screenIds)||new Set(screenIds).size!==screenIds.length||!screenIds.every(c.id))fail();
  let pending=null,closed=false;const delivered=new Set();
  async function request(ids){
    signal?.throwIfAborted();
    if(closed||pending||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!screenIds.includes(id)||delivered.has(id)))fail();
    const job={id:'read_'+randomUUID(),kind,screenIds:ids.slice()};
    const promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
    const abort=()=>job.reject(signal.reason||new DOMException('Aborted','AbortError'));
    pending=job;signal?.addEventListener('abort',abort,{once:true});
    onRequest({id:job.id,kind,screenIds:job.screenIds.slice()});onEvent({status:'requested',screens:ids.length});
    try{return await promise;}finally{
      signal?.removeEventListener('abort',abort);if(pending===job)pending=null;onRequest(null);
    }
  }
  function acknowledge(body){
    if(closed||!pending||body?.id!==pending.id)fail('EDITORIAL_NATIVE_READ_UNAVAILABLE',409);
    if(body.kind!==kind)fail();
    const job=pending;
    if(c.exact(body,['id','kind','status'])&&['stale','cancelled'].includes(body.status)){
      pending=null;onRequest(null);
      if(body.status==='cancelled'){onCancel();job.reject(signal?.reason||new DOMException('Aborted','AbortError'));}
      else job.reject(Object.assign(Error('EDITORIAL_NATIVE_READ_STALE'),{code:'EDITORIAL_NATIVE_READ_STALE'}));
      return;
    }
    if(!c.exact(body,['id','kind','results']))fail();
    const results=validateResults(kind,job.screenIds,body.results);
    pending=null;for(const id of job.screenIds)delivered.add(id);onRequest(null);
    onEvent({status:'completed',screens:results.length,unavailable:results.filter(row=>row.status==='unavailable').length});job.resolve(results);
  }
  return {request,acknowledge,close(){closed=true;if(pending){pending.reject(Object.assign(Error('EDITORIAL_NATIVE_READ_UNAVAILABLE'),{code:'EDITORIAL_NATIVE_READ_UNAVAILABLE'}));pending=null;onRequest(null);}}};
}
module.exports={VERSION,HEADER,KINDS,create,validateResults};
