'use strict';

const reviewer = require('../text-reviewer/diagnostics');
const SCHEMA='apollo.editorial-run-diagnostics.v1';
const SKILLS=new Set(['ux-writer-v2','task-passport','text-reviewer']);
const PHASES=new Set(['queued','preflight','prepare','approval','role_assignment','primary_check','provider','validation','context_gate','completed']);
const STATUSES=new Set(['queued','running','awaiting_approval','analyzing','completed','failed','cancelled']);
const FIELDS=new Set(['findings','screenFindings','nodeId','scopeNodeId','priority','category','message','replacement','group','sources']);
const FINAL_REASONS=new Set(['FINAL_JSON_INVALID','FINAL_FINDINGS_INVALID','FINAL_FINDING_FIELD_INVALID','FINAL_PRIMARY_GROUP_REQUIRED','FINAL_SOURCES_REQUIRED','FINAL_SOURCES_UNVERIFIED','FINAL_SCREEN_FINDINGS_INVALID','FINAL_SCREEN_FINDING_INVALID','FINAL_VALIDATION_FAILED']);
const ROW_REASONS=new Set(['FINAL_FINDING_FIELD_INVALID','FINAL_PRIMARY_GROUP_REQUIRED','FINAL_SOURCES_REQUIRED','FINAL_SCREEN_FINDING_INVALID']);
const ROLE_REASONS=new Set(['role-assignment-count','role-assignment-entry','role-assignment-duplicate-node','role-assignment-missing-node']);
const CONTEXT_CODES=new Set(['TASK_PASSPORT_BRIEF_INSUFFICIENT','passport_missing','brief_insufficient','passport_unverified','transition_unverified','critical_texts_unverified','ux_writer_unknown','ux_writer_not_run','ux_writer_failed','ux_writer_cancelled','ux_writer_running','ux_writer_partial','ux_writer_stale','ux_writer_mismatch','corrections_required','expert_product','expert_legal','expert_financial','original_classic','flow_blocker','analysis_incomplete','readiness_unknown',...['task_type','origin','goal','action','required_copy'].map(v=>'passport_field_'+v)]);
const OUTCOMES=new Set(['completed','complete','partial','draft','brief_insufficient','clarification_required','stopped','classic','fast_track_candidate']);
const code=value=>typeof value==='string'&&/^(UX_WRITER|TASK_PASSPORT|TEXT_REVIEWER|EDITORIAL|OPENROUTER|CODEX|CLAUDE|CLI|AGENT|DATA_RELEASE)_[A-Z_]+$/.test(value)&&value.length<=80?value:null;
const safeInt=value=>Number.isSafeInteger(value)&&value>=0;

function metadata(view,values={}) {
  if(!view||!values)return view;
  for(const key of ['skillVersion','proxyVersion'])if(typeof values[key]==='string'&&/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(values[key])&&values[key].length<=80)view[key]=values[key];
  for(const [key,size] of [['releaseId',64],['dataId',64],['skillRevision',40],['scriptSha256',64]])if(typeof values[key]==='string'&&new RegExp('^[a-f0-9]{'+size+'}$').test(values[key]))view[key]=values[key];
  if(values.scriptFile==='scripts/check.py'&&/^[a-f0-9]{64}$/.test(values.scriptSha256||''))view.scriptFile=values.scriptFile;
  if(['openrouter','codex','claude','alfagen'].includes(values.provider))view.provider=values.provider;
  if(typeof values.model==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/:@+-]{0,159}$/.test(values.model)&&!/^sk-/i.test(values.model))view.model=values.model;
  return view;
}
function create(skillId,values={},status='queued') {
  return metadata({schemaVersion:SCHEMA,...(SKILLS.has(skillId)?{skillId}:{}),phase:'queued',status:STATUSES.has(status)?status:'queued',steps:[]},values);
}
function step(view,phase,status='started',failureCode) {
  if(!view||!PHASES.has(phase)||!['started','completed','failed','cancelled','stopped'].includes(status))return;
  view.phase=phase;
  let row=view.steps.find(v=>v.phase===phase);
  if(!row){row={phase,status};view.steps.push(row);}else row.status=status;
  if(code(failureCode))row.code=code(failureCode);
}
function validationFailure(error,raw) {
  const d=error?.details||{},mapping={
    'missing-findings':['FINAL_FINDINGS_INVALID','findings'],
    'invalid-finding-fields':['FINAL_FINDING_FIELD_INVALID'],
    'missing-primary-group':['FINAL_PRIMARY_GROUP_REQUIRED','group'],
    'missing-sources':['FINAL_SOURCES_REQUIRED','sources'],
    'unverified-sources':['FINAL_SOURCES_UNVERIFIED','sources'],
    'invalid-screen-findings':['FINAL_SCREEN_FINDINGS_INVALID','screenFindings'],
    'invalid-screen-finding':['FINAL_SCREEN_FINDING_INVALID'],
  };
  const [reason,field]=Object.hasOwn(mapping,d.reason)?mapping[d.reason]:['FINAL_VALIDATION_FAILED'];
  const screen=reason==='FINAL_SCREEN_FINDING_INVALID',index=screen?d.screenFindingIndex:d.findingIndex,rows=screen?raw?.screenFindings:raw?.findings;
  return safeFailure({code:'UX_WRITER_RESPONSE_INVALID',reason,field:d.field||error?.editorialField||field,
    ...(ROW_REASONS.has(reason)&&safeInt(index)&&Array.isArray(rows)&&index<rows.length?{rowNumber:index+1}:{})});
}
function safeFailure(value) {
  const result={code:code(value?.code)||'EDITORIAL_RUN_FAILED'};
  if(result.code==='UX_WRITER_RESPONSE_INVALID'&&FINAL_REASONS.has(value?.reason)){
    result.reason=value.reason;
    if(ROW_REASONS.has(value.reason)&&safeInt(value.rowNumber)&&value.rowNumber>0)result.rowNumber=value.rowNumber;
    if(FIELDS.has(value.field))result.field=value.field;
  }
  if(result.code==='UX_WRITER_RESPONSE_INVALID'&&ROLE_REASONS.has(value?.reason))result.reason=value.reason;
  if(result.code===reviewer.RESPONSE_INVALID&&reviewer.isFailureReason(value?.reason))result.reason=value.reason;
  return result;
}
const jsonFailure=()=>({code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_JSON_INVALID'});
function finish(view,status,{error,failureCode,validation,outcome,reasonCodes=[]}={}) {
  if(!view||!STATUSES.has(status))return;
  view.status=status;
  if(['failed','cancelled'].includes(status)){
    const current=view.steps.find(v=>v.phase===view.phase);
    if(current?.status==='started')current.status=status;
    if(status==='failed'){
      if(validation||error?.editorialValidation)view.failure=safeFailure(validation||error.editorialValidation);
      else if(view.failure?.code===code(failureCode||error?.code))view.failure=safeFailure(view.failure);
      else if(ROLE_REASONS.has(error?.details?.reason))view.failure=safeFailure({code:error.code,reason:error.details.reason});
      // ponytail: old Codex JSON decoder exposes this exact built-in sentinel until it has a typed parse code.
      else if(error?.message==='Codex returned invalid JSON output.'&&error.status===502)view.failure=jsonFailure();
      else view.failure=safeFailure({code:failureCode||error?.code});
    }
  }else if(status==='completed')view.phase=['brief_insufficient','clarification_required','stopped'].includes(outcome)?'context_gate':'completed';
  if(OUTCOMES.has(outcome))view.outcome=outcome;
  const known=[...new Set((Array.isArray(reasonCodes)?reasonCodes:[]).filter(v=>CONTEXT_CODES.has(v)))];
  if(known.length)view.reasonCodes=known;
}
function checkObserver(counts,view) {
  return event=>{
    metadata(view,event);
    if(event?.status==='started'&&safeInt(event.inputTexts)&&safeInt(counts.inputTexts+event.inputTexts)&&safeInt(counts.attempts+1)){
      counts.attempts++;counts.inputTexts+=event.inputTexts;step(view,'primary_check');
    }else if(event?.status==='completed'&&counts.completed<counts.attempts){counts.completed++;step(view,'primary_check','completed');}
    else if(event?.status==='failed')step(view,'primary_check','failed',event.code);
    else if(event?.status==='cancelled')step(view,'primary_check','cancelled');
  };
}
function roleObserver(view) {
  let attempt;
  return event=>{
    if(event?.status==='prepared'){attempt=null;return metadata(view,event);}
    if(!view?.steps.some(row=>row.phase==='role_assignment'))return;
    if(event?.status==='response'&&event.attempt){
      view.roleAttempts??=[];
      const number=(view.roleAttempts.at(-1)?.attempt||view.roleAttemptsDropped||0)+1;
      attempt={attempt:number,...event.attempt};view.roleAttempts.push(attempt);
      if(view.roleAttempts.length>32){view.roleAttempts.shift();view.roleAttemptsDropped=(view.roleAttemptsDropped||0)+1;}
    }
    if(attempt&&['completed','failed'].includes(event?.status)){
      if(event.accepted){
        attempt.accepted={};attempt.acceptedCounts={};
        for(const [field,rows]of Object.entries(event.accepted)){
          attempt.accepted[field]=rows.slice(0,1000);attempt.acceptedCounts[field]=rows.length;
          if(rows.length>1000)attempt.truncated=true;
        }
      }
      if(event.rejected)attempt.rejected=event.rejected;
      if(safeInt(event.rejectedCount)){attempt.rejectedCount=event.rejectedCount;if(event.rejectedCount>(event.rejected?.length||0))attempt.truncated=true;}
      attempt.status=event.status;
    }
    if(event?.status==='completed')step(view,'role_assignment','completed');
    else if(event?.status==='failed'){
      step(view,'role_assignment','failed',event.code);
      if(ROLE_REASONS.has(event.reason))view.failure=safeFailure({code:event.code,reason:event.reason});
    }
  };
}
function finalNodeBinding(view,raw,request){
  if(!view||!request.original)return;
  const nodes=new Set(request.texts.map(row=>row.node)),rows=raw?.findings;
  const item={scopeNodeIds:request.scopes.map(row=>row.nodeId),inputNodeCount:nodes.size,responseState:!raw||!Object.hasOwn(raw,'findings')?'missing':Array.isArray(rows)?'array':'invalid',inScopeFindingCount:0,rejectedCount:0,rejected:[]};
  if(Array.isArray(rows)){
    item.receivedFindingCount=rows.length;
    for(const [index,row]of rows.entries()){
      if(nodes.has(row?.nodeId)){item.inScopeFindingCount++;continue;}
      const validId=typeof row?.nodeId==='string'&&row.nodeId.length<=2048&&/^I?\d+:\d+(?:;I?\d+:\d+)*$/.test(row.nodeId);
      item.rejectedCount++;
      if(item.rejected.length<1000)item.rejected.push({findingNumber:index+1,...(validId?{nodeId:row.nodeId}:{}),reason:validId?'not-in-current-screen-input':'invalid-node-id-format'});
    }
    if(item.rejectedCount>item.rejected.length)item.truncated=true;
  }
  view.finalNodeBindings??=[];view.finalNodeBindings.push(item);
  if(view.finalNodeBindings.length>32){view.finalNodeBindings.shift();view.finalNodeBindingsDropped=(view.finalNodeBindingsDropped||0)+1;}
}

module.exports={SCHEMA,create,metadata,step,finish,validationFailure,safeFailure,jsonFailure,checkObserver,roleObserver,finalNodeBinding};
