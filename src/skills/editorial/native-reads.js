'use strict';
const {randomUUID}=require('node:crypto');
const c=require('./capture');
const VERSION='apollo.editorial-native-read.v1',HEADER='X-Apollo-Editorial-Native-Read';
const KINDS=['reviewer-texts','ux-screen-images','ux-screen-texts'];
const fail=(code='EDITORIAL_NATIVE_READ_INVALID',status=400)=>{throw Object.assign(Error(code),{code,status});};
function validateResults(kind,ids,results,visualReviewer){
  if(!Array.isArray(results)||results.length!==ids.length||kind==='ux-screen-texts'&&ids.length!==1)fail();
  const metadata=kind==='ux-screen-texts'?results.map(row=>{
    if(!Array.isArray(row?.report?.facts?.overlayScreens))return row;
    return {...row,report:{...row.report,facts:{...row.report.facts,overlayScreens:row.report.facts.overlayScreens.map(image=>({scopeNodeId:image?.scopeNodeId}))}}};
  }):kind==='ux-screen-images'?results.map(row=>row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.image==='string'?
    Object.fromEntries(Object.entries(row).filter(([key])=>key!=='image')):row):results;
  if(!visualReviewer&&(!c.jsonData(metadata)||Buffer.byteLength(JSON.stringify(results))>24*1024*1024))fail();
  const field=kind==='reviewer-texts'?'screenId':'scopeNodeId',seen=new Set();
  const validText=visualReviewer ? value=>typeof value==='string' : c.text;
  for(const row of results){
    if(!row||!ids.includes(row[field])||seen.has(row[field]))fail();seen.add(row[field]);
    if(row.status==='unavailable'){
      if(!c.exact(row,[field,'status','reason'])||!validText(row.reason)||!row.reason.trim())fail();
    }else if(row.status==='available'&&kind==='ux-screen-images'){
      if(!c.exact(row,[field,'status','image'])||!c.png(row.image))fail();
    }else if(row.status==='available'&&kind==='reviewer-texts'){
      if(!c.exact(row,[field,'status','texts'])||!Array.isArray(row.texts)||row.texts.some(t=>!c.exact(t,['t','size','layer','x','y'])||
          !validText(t.t)||!t.t.trim()||!validText(t.layer)||!['size','x','y'].every(k=>Number.isFinite(t[k]))))fail();
    }else if(row.status==='available'&&kind==='ux-screen-texts'){
      const report=row.report;
      if(ids.length!==1 || !c.exact(row,[field,'status','report']) || report?.facts?.pendingScopes!==undefined ||
          require('../../reports/request').validateCodexReportRequest({report}) || report.reportKind!=='apollo-ux-writer-report' ||
          report.facts.scopes.length!==1 || report.facts.scopes[0].nodeId!==row.scopeNodeId ||
          report.facts.overlayScreens!==undefined && (!Array.isArray(report.facts.overlayScreens) || report.facts.overlayScreens.length>1 ||
            report.facts.overlayScreens.some(image=>!c.exact(image,['scopeNodeId','image']) || image.scopeNodeId!==row.scopeNodeId || !c.png(image.image))))fail();
    }else fail();
  }
  return structuredClone(results);
}
function create({kind,kinds=[kind],screenIds,signal,onRequest=()=>{},onEvent=()=>{},onCancel=()=>{},visualReviewer=false}){
  const id=visualReviewer ? value=>typeof value==='string'&&/^[A-Za-z0-9:;_-]+$/.test(value) : c.id;
  if(!KINDS.includes(kind)||!Array.isArray(kinds)||!kinds.includes(kind)||kinds.some(k=>!KINDS.includes(k))||!Array.isArray(screenIds)||new Set(screenIds).size!==screenIds.length||!screenIds.every(id))fail();
  let pending=null,closed=false;const delivered=new Set();
  async function request(ids,requestedKind=kind){
    signal?.throwIfAborted();
    if(closed||pending||!kinds.includes(requestedKind)||!Array.isArray(ids)||!ids.length||requestedKind==='ux-screen-texts'&&ids.length!==1||new Set(ids).size!==ids.length||ids.some(id=>!screenIds.includes(id)||delivered.has(requestedKind+':'+id)))fail();
    const job={id:'read_'+randomUUID(),kind:requestedKind,screenIds:ids.slice()};
    const promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
    const abort=()=>job.reject(signal.reason||new DOMException('Aborted','AbortError'));
    pending=job;signal?.addEventListener('abort',abort,{once:true});
    onRequest({id:job.id,kind:job.kind,screenIds:job.screenIds.slice()});onEvent({status:'requested',screens:ids.length});
    try{return await promise;}finally{
      signal?.removeEventListener('abort',abort);if(pending===job)pending=null;onRequest(null);
    }
  }
  function acknowledge(body){
    if(closed||!pending||body?.id!==pending.id)fail('EDITORIAL_NATIVE_READ_UNAVAILABLE',409);
    if(body.kind!==pending.kind)fail();
    const job=pending;
    if(c.exact(body,['id','kind','status'])&&['stale','cancelled'].includes(body.status)){
      pending=null;onRequest(null);
      if(body.status==='cancelled'){onCancel();job.reject(signal?.reason||new DOMException('Aborted','AbortError'));}
      else job.reject(Object.assign(Error('EDITORIAL_NATIVE_READ_STALE'),{code:'EDITORIAL_NATIVE_READ_STALE'}));
      return;
    }
    if(!c.exact(body,['id','kind','results']))fail();
    const results=validateResults(job.kind,job.screenIds,body.results,visualReviewer);
    pending=null;for(const id of job.screenIds)delivered.add(job.kind+':'+id);onRequest(null);
    onEvent({status:'completed',screens:results.length,unavailable:results.filter(row=>row.status==='unavailable').length});job.resolve(results);
  }
  return {request,acknowledge,close(){closed=true;if(pending){pending.reject(Object.assign(Error('EDITORIAL_NATIVE_READ_UNAVAILABLE'),{code:'EDITORIAL_NATIVE_READ_UNAVAILABLE'}));pending=null;onRequest(null);}}};
}
module.exports={VERSION,HEADER,KINDS,create,validateResults};
