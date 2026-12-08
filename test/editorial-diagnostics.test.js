'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const d=require('../src/skills/editorial/run-diagnostics');

test('ordinary diagnostics are optional host metadata without caller text, paths, PNG or secrets',()=>{
 assert.equal(d.metadata(undefined,{provider:'codex'}),undefined);d.step(undefined,'prepare');d.finish(undefined,'completed');
 const view=d.create('ux-writer-v2',{skillVersion:'2.0.10',releaseId:'a'.repeat(64),proxyVersion:'1.4.71',provider:'openrouter',model:'openai/gpt-4.1-mini',skillRevision:'b'.repeat(40),text:'private',png:'private',key:'private',sourcePath:'private'});
 assert.equal(view.schemaVersion,d.SCHEMA);assert.equal(view.provider,'openrouter');assert(!JSON.stringify(view).includes('private'));
 d.metadata(view,{model:'sk-private',releaseId:'private',provider:'private',proxyVersion:'private'});assert.equal(view.model,'openai/gpt-4.1-mini');assert.equal(view.releaseId,'a'.repeat(64));
 d.step(view,'private');assert.deepEqual(view.steps,[]);
});

test('role observer never invents a role attempt before consent and records validated mapping failure without IDs',()=>{
 const view=d.create('ux-writer-v2'),observe=d.roleObserver(view);observe({status:'prepared',skillVersion:'2.0.10',releaseId:'a'.repeat(64),text:'private'});assert.equal(view.skillVersion,'2.0.10');assert.equal(view.steps.length,0);d.step(view,'approval');observe({status:'failed',code:'OPENROUTER_APPROVAL_REQUIRED'});assert(!view.steps.some(v=>v.phase==='role_assignment'));
 d.step(view,'approval','completed');d.step(view,'role_assignment');observe({status:'failed',code:'UX_WRITER_RESPONSE_INVALID',reason:'role-assignment-count',nodeId:'private-node'});d.finish(view,'failed',{error:{code:'UX_WRITER_RESPONSE_INVALID'}});assert.deepEqual(view.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'role-assignment-count'});assert(!JSON.stringify(view).includes('private'));
});
test('role response history starts only after consent, retains retries and labels dropped attempts',()=>{
 const view=d.create('ux-writer-v2'),observe=d.roleObserver(view),attempt={scopeNodeIds:['s1'],inputTexts:1,contextTexts:0,imageCount:0,received:{roles:{state:'array',count:1,rows:[{nodeId:'n1',role:''}]}}};
 observe({status:'response',attempt});assert.equal(view.roleAttempts,undefined);
 d.step(view,'role_assignment');
 for(let i=0;i<33;i++){
  observe({status:'prepared'});observe({status:'response',attempt});observe({status:'completed',accepted:{roles:[{nodeId:'n1',role:''}]},rejected:[],rejectedCount:0});
 }
 assert.equal(view.roleAttempts.length,32);assert.equal(view.roleAttemptsDropped,1);assert.equal(view.roleAttempts[0].attempt,2);assert.equal(view.roleAttempts.at(-1).attempt,33);
 observe({status:'prepared'});observe({status:'failed',code:'OPENROUTER_APPROVAL_REQUIRED'});assert.equal(view.roleAttempts.at(-1).status,'completed');
});
test('final node membership is recorded before malformed output validation without copying arbitrary strings',()=>{
 const view=d.create('ux-writer-v2'),request={original:true,texts:[{node:'1:1'}],scopes:[{nodeId:'2:2'}]};
 for(const raw of [{},{findings:'private-value'},{findings:[{nodeId:'private-value'},{nodeId:'1:1'}]}])d.finalNodeBinding(view,raw,request);
 assert.deepEqual(view.finalNodeBindings.map(x=>x.responseState),['missing','invalid','array']);assert.equal(view.finalNodeBindings[2].inScopeFindingCount,1);
 assert.deepEqual(view.finalNodeBindings[2].rejected,[{findingNumber:1,reason:'invalid-node-id-format'}]);assert(!JSON.stringify(view).includes('private-value'));
});
test('one actual primary counts before/after and verification does not emit its observer',()=>{
 const view=d.create('ux-writer-v2'),counts={attempts:0,completed:0,inputTexts:0},observe=d.checkObserver(counts,view);
 for(const inputTexts of [-1,1.5,'15',Infinity,Number.MAX_SAFE_INTEGER+1])observe({status:'started',inputTexts});assert.deepEqual(counts,{attempts:0,completed:0,inputTexts:0});
 observe({status:'started',inputTexts:15});assert.deepEqual(counts,{attempts:1,completed:0,inputTexts:15});observe({status:'completed'});assert.deepEqual(counts,{attempts:1,completed:1,inputTexts:15});
 d.step(view,'validation');d.finish(view,'failed',{error:{code:'UX_WRITER_RESPONSE_INVALID',editorialValidation:{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:2,field:'replacement',arguments:'private'}}});assert.equal(view.phase,'validation');assert.deepEqual(view.failure,{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:2,field:'replacement'});assert.deepEqual(counts,{attempts:1,completed:1,inputTexts:15});
});
test('primary failure and cancellation do not invent a completion',()=>{
 const view=d.create('ux-writer-v2'),counts={attempts:0,completed:0,inputTexts:0},observe=d.checkObserver(counts,view);observe({status:'started',inputTexts:72});observe({status:'failed',code:'UX_WRITER_CHECKER_UNAVAILABLE'});d.finish(view,'cancelled');assert.deepEqual(counts,{attempts:1,completed:0,inputTexts:72});assert.deepEqual(view.steps,[{phase:'primary_check',status:'failed',code:'UX_WRITER_CHECKER_UNAVAILABLE'}]);assert.equal(view.status,'cancelled');
});
test('model finding positions are exact while aggregate/internal/formal failures omit row number',()=>{
 const raw={findings:[{},{}],screenFindings:[{}]};
 assert.deepEqual(d.validationFailure({details:{reason:'invalid-finding-fields',findingIndex:1,field:'replacement',text:'private'}},raw),{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_FINDING_FIELD_INVALID',rowNumber:2,field:'replacement'});
 assert.deepEqual(d.validationFailure({details:{reason:'invalid-screen-finding',screenFindingIndex:0,field:'priority'}},raw),{code:'UX_WRITER_RESPONSE_INVALID',reason:'FINAL_SCREEN_FINDING_INVALID',rowNumber:1,field:'priority'});
 for(const findingIndex of [2,3,-1,'1',Infinity])assert(!Object.hasOwn(d.validationFailure({details:{reason:'invalid-finding-fields',findingIndex}},raw),'rowNumber'));
 for(const reason of ['unverified-sources','missing-findings','private'])assert(!Object.hasOwn(d.validationFailure({details:{reason,findingIndex:0}},raw),'rowNumber'));
});
test('existing completed context refusals stay completed, with no invented model invocation',()=>{
 const view=d.create('text-reviewer',{},'analyzing');d.step(view,'preflight','completed');d.step(view,'context_gate','stopped');d.finish(view,'completed',{outcome:'stopped',reasonCodes:['passport_missing','private','passport_field_goal']});assert.equal(view.status,'completed');assert.equal(view.phase,'context_gate');assert.deepEqual(view.reasonCodes,['passport_missing','passport_field_goal']);assert.equal(view.provider,undefined);assert(!view.steps.some(s=>s.phase==='provider'));
});
test('safe reasons/fields/counts ignore model supplied arbitrary error context',()=>{
 const base={code:'UX_WRITER_RESPONSE_INVALID'};
 for(const rowNumber of [0,-1,1.5,'1',Number.MAX_SAFE_INTEGER+1])assert.deepEqual(d.safeFailure({...base,reason:'FINAL_FINDING_FIELD_INVALID',rowNumber,field:'private',arguments:'private'}),{...base,reason:'FINAL_FINDING_FIELD_INVALID'});
 assert.deepEqual(d.safeFailure({...base,reason:'private',rowNumber:1,field:'replacement'}),base);
 assert.deepEqual(d.safeFailure({code:'sk-private',reason:'FINAL_JSON_INVALID'}),{code:'EDITORIAL_RUN_FAILED'});
 const view=d.create('ux-writer-v2');d.step(view,'provider');d.finish(view,'failed',{error:{message:'Codex returned invalid JSON output.',status:502,details:{stdout:'private'}}});assert.deepEqual(view.failure,d.jsonFailure());assert(!JSON.stringify(view).includes('private'));
});
