'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {once} = require('node:events');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const v2 = require('../src/skills/text-reviewer/v2');
const p = require('../src/skills/text-reviewer/profile');
const legacy = require('../src/skills/text-reviewer/result');
const {mount,ROUTE,KEY} = require('../src/skills/text-reviewer');
const {completeStructured,createApproval} = require('../src/skills/ux-writer/openrouter');
const data = require('../src/data-release');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
const fields = ['task_type','origin','goal','action','required_copy'];
const profile = {version:'0.2.1',releaseId:'b'.repeat(64),rules:['clarity.action','flow.recovery'],instructions:'Проверь тексты.',
  assertCurrent(){},cleanVariants:async () => {},uxWriterProfile:() => ({releaseId:'b'.repeat(64),version:'2.0.9'})};
function input() {
  const body = {schemaVersion:v2.WIRE,name:'Оплата счёта',platform:'ab',history:null,
    passport:fields.map((field,i) => ({id:'41:'+i,field,text:'Оплата счёта поставщика',hypothesis:false})),
    screens:[{id:'11:80',name:'Подтверждение',image:png,texts:[{id:'31:1',text:'Оплатить\u00a010\u202f000 ₽',role:'button'}]},
      {id:'11:24',name:'Результат',image:png,texts:[{id:'31:2',text:'Счёт оплачен',role:'title'}]}],
    links:[{from:'11:80',to:'11:24',signal:'prototype'}],
    scope:{fileKey:'fixtureEditorial01',pageId:'11:0',screenIds:['11:24','11:80'],scopeRevision:''},
    passportEvidence:{readiness:'sufficient',fields:Object.fromEntries(fields.map(k => [k,'grounded'])),
      links:[{from:'11:80',to:'11:24',signal:'prototype',confidence:'high',confirmation:'observed'}]},uxWriterEvidence:null};
  body.scope.scopeRevision = v2.scopeRevision(body);
  body.uxWriterEvidence = {runState:'completed',runId:'synthetic-ux-run-1',coverage:'complete',freshness:'current',outcome:'passed',unresolvedRequiredCount:0,
    pin:{...structuredClone(body.scope),releaseId:profile.releaseId,skillVersion:'2.0.9'}};
  return body;
}
function raw(body=input()) {
  return {screens:body.screens.map(s => ({screenId:s.id,status:'readable'})),
    coverage:[{requirementId:'41:4',screenId:'11:80',status:'covered',evidence:'Оплата счёта поставщика'}],
    findings:[{ruleId:'clarity.action',screenId:'11:80',nodeId:'31:1',requirementId:null,signal:'yellow',how:'text',
      evidence:'Оплатить\u00a010\u202f000 ₽',issue:'Уточнить действие',variant:'Оплатить счёт',previousId:null}],previous:[],
    criticalCopy:body.screens.map(s => ({screenId:s.id,status:'complete',nodeIds:s.texts.map(t => t.id),evidence:'Весь видимый текст прочитан.'}))};
}
const options = {model:'synthetic-model',date:'2026-12-01T10:00:00Z',cleanVariants:profile.cleanVariants};
const kinds = g => g.reasons.map(r => r.kind);
const unfinished = (b,state) => {b.uxWriterEvidence={runState:state,runId:state === 'not_run' ? null : 'synthetic-run',coverage:'unknown',freshness:'unknown',outcome:'unknown',unresolvedRequiredCount:null,pin:null};};

test('native fingerprint preserves raw Unicode and ignores selection order',() => {
  const b = input();
  assert.equal(b.scope.scopeRevision,'fdf24e1ade23aee0e448e39bb7f215a7e9eff4409206d3df73eda4ab7a450210');
  assert.equal(v2.validateInput(b),true);
  assert.equal(v2.scopeRevision({...b,screens:b.screens.slice().reverse()}),b.scope.scopeRevision);
  assert.equal(v2.modelInput(b,[]).screens[0].texts[0].text,'Оплатить 10 000 ₽');
  assert.equal(b.screens[0].texts[0].text,'Оплатить\u00a010\u202f000 ₽');
  for (const space of ['\u00a0','\u202f']) {
    const changed = structuredClone(b); changed.screens[0].texts[0].text = changed.screens[0].texts[0].text.replace(space,' ');
    assert.notEqual(v2.scopeRevision(changed),b.scope.scopeRevision);
    assert.ok(kinds(v2.initialGates(changed,profile).uxWriter).includes('ux_writer_mismatch'));
  }
});

for (const [name,edit,expected] of [
  ['not run',b => unfinished(b,'not_run'),'ux_writer_not_run'],
  ['running',b => unfinished(b,'running'),'ux_writer_running'],
  ['failed',b => unfinished(b,'failed'),'ux_writer_failed'],
  ['cancelled',b => unfinished(b,'cancelled'),'ux_writer_cancelled'],
  ['unknown',b => {b.uxWriterEvidence=null;},'ux_writer_unknown'],
  ['partial',b => Object.assign(b.uxWriterEvidence,{coverage:'partial',outcome:'unknown'}),'ux_writer_partial'],
  ['stale',b => {b.uxWriterEvidence.freshness='stale';},'ux_writer_stale'],
  ['declared mismatch',b => {b.uxWriterEvidence.freshness='mismatch';},'ux_writer_mismatch'],
  ['corrections',b => Object.assign(b.uxWriterEvidence,{outcome:'corrections_required',unresolvedRequiredCount:2}),'corrections_required'],
  ['profile change',b => {b.uxWriterEvidence.pin.releaseId='c'.repeat(64);},'ux_writer_mismatch'],
  ['version change',b => {b.uxWriterEvidence.pin.skillVersion='2.0.8';},'ux_writer_mismatch'],
  ['file change',b => {b.scope.fileKey='other';},'ux_writer_mismatch'],
  ['unknown file',b => {b.scope.fileKey=null;},'ux_writer_unknown'],
  ['page change',b => {b.scope.pageId='12:0';},'ux_writer_mismatch'],
  ['platform change',b => {b.platform='abm';},'ux_writer_mismatch'],
  ['subset',b => {b.screens.pop();b.links=[];b.scope.screenIds=b.screens.map(s => s.id).sort();b.passportEvidence.links=[];},'ux_writer_mismatch'],
]) test('UX evidence blocks '+name,() => {
  const b=input();edit(b);assert.equal(v2.validateInput(b),true);
  assert.ok(kinds(v2.initialGates(b,profile).uxWriter).includes(expected));
});

test('contradictory, foreign and spoofed inputs fail validation',() => {
  for (const edit of [b => {b.uxWriterEvidence.pin=null;},b => {b.uxWriterEvidence.unresolvedRequiredCount=1;},
    b => {b.editorDecision={status:'confirmed_fast_track'};},b => {b.passportEvidence.links[0].from='11:24';},
    b => {b.uxWriterEvidence.pin.actorRef='editor';},b => {b.screens[0].image='https://example.test/private';},
    b => {b.screens[1].texts[0].id=b.screens[0].texts[0].id;},
    b => {b.scope.screenIds.reverse();}]) {
    const b=input();edit(b);assert.equal(v2.validateInput(b),false);
  }
});

test('partial v2 passport keeps the full 75-row boundary and duplicate checks',() => {
  const b=input();b.passport=Array.from({length:75},(_,i) => ({id:'field_'+i,field:'goal',text:'Увеличить долю оплаченных счетов',hypothesis:false}));
  b.passportEvidence=null;assert.equal(v2.validateInput(b),true);
  b.passport[74].id=b.passport[0].id;assert.equal(v2.validateInput(b),false);
  b.passport[74].id='field_74';b.passport.push({...b.passport[0],id:'field_75'});assert.equal(v2.validateInput(b),false);
});

test('separate readiness and route retain partial findings and exact gate reasons',async () => {
  const b=input(), observation=raw(b);
  const candidate=await v2.review(observation,b,profile,options);
  assert.deepEqual(candidate.readiness,{status:'text_only',basis:'complete'});
  assert.deepEqual(candidate.recommendation,{status:'fast_track_candidate',reasons:[]});
  assert.deepEqual(candidate.editorDecision,{status:'pending'});assert.equal(candidate.hub,null);assert.equal(candidate.verdict,undefined);
  const partial=input();Object.assign(partial.passportEvidence.links[0],{signal:'stepper',confirmation:'unconfirmed'});
  const incomplete=raw(partial);incomplete.criticalCopy[0].status='visual_only';incomplete.criticalCopy[0].nodeIds=[];
  const classic=await v2.review(incomplete,partial,profile,options);
  assert.deepEqual(classic.readiness,{status:'text_only',basis:'partial'});
  assert.equal(classic.recommendation.status,'classic');assert.equal(classic.findings.length,1);
  assert.deepEqual(kinds(classic.recommendation),['transition_unverified','critical_texts_unverified']);
  const blocked=raw(b);Object.assign(blocked.findings[0],{ruleId:'flow.recovery',signal:'red',how:'design',variant:null});
  const blocker=await v2.review(blocked,b,profile,options);
  assert.equal(blocker.readiness.status,'requires_design_product');assert.ok(kinds(blocker.recommendation).includes('flow_blocker'));
  blocked.findings[0].signal='yellow';
  const mixed=await v2.review(blocked,{...b,uxWriterEvidence:null},profile,options);
  assert.equal(mixed.readiness.status,'mixed');assert.equal(mixed.recommendation.status,'classic');
  assert.ok(kinds(mixed.recommendation).includes('ux_writer_unknown'));
  const textRisk=raw(b);textRisk.findings[0].ruleId='intent.promise';
  const textResult=await v2.review(textRisk,b,{...profile,rules:[...profile.rules,'intent.promise']},options);
  assert.equal(textResult.readiness.status,'text_only');assert.equal(textResult.recommendation.status,'classic');
});

test('v1 history migrates without relabeling legacy decisions and v2 comparison preserves IDs/counts',async () => {
  const b=input(), first=await v2.review(raw(b),b,profile,options), f=first.history.open[0];
  const oldRow={run:1,date:'2026-11-30T15:00:00Z',verdict:'fast-track',model:'fixture-model',version:'0.2.0'};
  b.history={...first.history,version:1,runs:[oldRow]};
  assert.equal(v2.validateInput(b),true);
  const next=await v2.review(raw(b),b,profile,options);
  assert.deepEqual(next.history.runs[0],{kind:'legacy',value:oldRow,editorDecision:{status:'legacy_unconfirmed'}});
  assert.equal(next.history.run,2);assert.equal(next.history.open[0].id,f.id);assert.equal(next.history.stats.given,1);
  b.history=next.history;assert.equal(v2.validateInput(b),true);
  const repeated=await v2.review(raw(b),b,profile,options);
  assert.equal(repeated.history.run,3);assert.equal(repeated.comparison.counts.repeat,1);
  assert.deepEqual(repeated.history.runs.slice(0,2),next.history.runs);
  const fixed=structuredClone(b);fixed.screens[0].texts[0].text=f.variant;
  const resolved=raw(fixed);resolved.findings=[];resolved.previous=[{id:f.id,status:'resolved',evidence:'Текст исправлен'}];
  const result=await v2.review(resolved,fixed,profile,options);
  assert.equal(result.comparison.counts['as-recommended'],1);assert.equal(result.history.stats.asRecommended,1);
  const bad=structuredClone(b);bad.history.runs[1].editorDecision={status:'confirmed_fast_track'};
  assert.equal(v2.validateInput(bad),false);
});

test('incomplete critical inventory and invalid observations never create a candidate',async () => {
  const b=input();
  for (const edit of [r => {r.criticalCopy.pop();},r => {r.criticalCopy[0].nodeIds=[];},
    r => {r.criticalCopy[0].nodeIds=['foreign'];},r => {r.screens[0].status='unclear';},
    r => {r.findings[0].nodeId='foreign';}]) {
    const r=raw(b);edit(r);const result=await v2.review(r,b,profile,options);
    assert.equal(result.recommendation.status,'classic');
  }
  await assert.rejects(v2.review({...raw(b),editorDecision:{status:'confirmed_fast_track'}},b,profile,options),{code:'TEXT_REVIEWER_RESPONSE_INVALID'});
  const missing={...profile,uxWriterProfile(){throw Error('Missing profile');}};
  assert.ok(kinds(v2.initialGates(b,missing).uxWriter).includes('ux_writer_unknown'));
});

async function host(t,overrides={},reviewInput=input(),approvalTimeoutMs=4000) {
  const app=express(),approval=createApproval('a'.repeat(64),approvalTimeoutMs),headers={'Content-Type':'application/json',[KEY]:'d'.repeat(64)};
  app.use(express.json());app.post('/approve',approval.respond);
  let calls=0,begin=0;
  const instance=mount(app,{approval,approvalSupported:true,loadSkill:() => profile,
    journal:{begin(){begin++;},call(){return {end(){}};}},
    invoke:opts => completeStructured({...opts,transport:async (url,request) => {
      assert.equal(request.signal,opts.cancellation);
      assert.equal(request.disableResponseTimeouts,true);
      calls++;const body=JSON.parse(request.body),parts=body.messages[0].content;
      const prompt=parts[0].text;
      assert.ok(!/uxWriterEvidence|actorRef|editorDecision|synthetic-ux-run/.test(prompt));
      assert.equal(body.response_format.json_schema.name,'text_reviewer_v2');
      assert.equal(parts.filter(p => p.type==='image_url').length,reviewInput.screens.length);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw(reviewInput))}}]});
    }}),...overrides});
  const server=app.listen(0,'127.0.0.1');t.after(() => {server.closeAllConnections();return new Promise(r => server.close(r));});
  await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
  const post=(route,body,h=headers) => fetch(base+route,{method:'POST',headers:h,body:JSON.stringify(body)});
  return {base,headers,post,approval,instance,calls:() => calls,begin:() => begin};
}

async function terminal(h,view) {
  for(let n=0;n<100;n++) {
    const state=await (await fetch(h.base+ROUTE+'/runs/'+view.id,{headers:h.headers})).json();
    if(['completed','failed','cancelled'].includes(state.status)) return state;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('Reviewer did not finish');
}

for(const provider of ['codex','claude']) test('OpenRouter OFF reviews screenshots through selected '+provider,async t=>{
  let calls=0,journalCalls=0;
  const h=await host(t,{approval:null,approvalSupported:false,
    journal:{begin(){return 'owned';},within(id,work){return work();},finish(){},call(){journalCalls++;}},
    agent:{provider,model:provider+'-selected',invoke:async options=>{
      calls++;assert.equal(options.key,undefined);assert.equal(options.images.length,2);
      assert.equal(options.images[0].url,png);assert(options.cancellation instanceof AbortSignal);
      assert.equal(options.format.name,'text_reviewer_v2');assert(!options.prompt.includes(png));return raw();
    }}});
  assert.equal((await (await fetch(h.base+ROUTE+'/status')).json()).available,true);
  const started=await (await h.post(ROUTE+'/runs',input())).json();assert.equal(started.status,'analyzing');
  const result=await terminal(h,started);assert.equal(result.status,'completed');assert.equal(result.result.model,provider+'-selected');assert.equal(result.editorialDiagnostics.provider,provider);assert.equal(result.editorialDiagnostics.model,provider+'-selected');assert.equal(result.editorialDiagnostics.status,'completed');assert.equal(result.editorialDiagnostics.outcome,result.result.recommendation.status);assert(!Object.hasOwn(result,'editorialCheck'));assert(!JSON.stringify(result.editorialDiagnostics).includes(png));
  assert.equal(result.result.editorDecision.status,'pending');assert.equal(calls,1);assert.equal(h.calls(),0);assert.equal(journalCalls,0);
});

test('selected agent failures remain typed and never fall back to OpenRouter',async t=>{
  for(const code of ['CODEX_AUTH_REQUIRED','CLAUDE_AUTH_REQUIRED','AGENT_MODEL_UNAVAILABLE']) {
    const h=await host(t,{approval:null,agent:{provider:'codex',model:'selected',invoke:async()=>{throw Object.assign(Error('fixture'),{code});}}});
    const view=await (await h.post(ROUTE+'/runs',input())).json(),state=await terminal(h,view);
    assert.equal(state.status,'failed');assert.equal(state.error,code);assert.equal(state.editorialDiagnostics.status,'failed');assert.equal(state.editorialDiagnostics.failure.code,code);assert.equal(state.editorialDiagnostics.phase,'provider');assert.equal(state.result,undefined);assert.equal(h.calls(),0);
  }
});

test('OpenRouter ON keeps consent and never falls back to a selected agent',async t=>{
  let agentCalls=0;
  const h=await host(t,{approval:{wait:async()=>{throw Object.assign(Error('denied'),{code:'OPENROUTER_APPROVAL_REQUIRED'});}},
    agent:{provider:'codex',invoke:async()=>{agentCalls++;return raw();}}});
  const view=await (await h.post(ROUTE+'/runs',input())).json();assert.equal(view.status,'awaiting_approval');
  const state=await terminal(h,view);assert.equal(state.error,'OPENROUTER_APPROVAL_REQUIRED');assert.equal(agentCalls,0);assert.equal(h.calls(),0);
});

test('agent cancellation and stopped preflight publish no partial result',async t=>{
  let entered,release;const ready=new Promise(resolve=>{entered=resolve;});
  const h=await host(t,{approval:null,agent:{provider:'codex',model:'selected',invoke:async({cancellation})=>{entered();await new Promise(resolve=>{release=resolve;});cancellation.throwIfAborted();return raw();}}});
  const view=await (await h.post(ROUTE+'/runs',input())).json();await ready;
  const stopped=await (await h.post(ROUTE+'/runs/'+view.id+'/cancel',{})).json();release();
  assert.equal(stopped.status,'cancelled');assert.equal(stopped.editorialDiagnostics.status,'cancelled');assert(stopped.editorialDiagnostics.steps.some(s=>s.phase==='provider'&&s.status==='cancelled'));assert.equal(stopped.result,undefined);
  const body=input();body.passport=[];
  const preflight=await host(t,{approval:null,agent:{provider:'codex',invoke:async()=>{assert.fail('Stopped review invoked agent');}}});
  const result=await (await preflight.post(ROUTE+'/runs',body)).json();assert.equal(result.status,'completed');assert.equal(result.result.recommendation.status,'stopped');
});

test('legacy v1 also uses the selected agent without OpenRouter',async t=>{
  const body=input();delete body.scope;delete body.passportEvidence;delete body.uxWriterEvidence;body.schemaVersion=p.WIRE;
  const observation=raw();delete observation.criticalCopy;
  const h=await host(t,{approval:null,agent:{provider:'codex',model:'selected-v1',invoke:async()=>observation}});
  const view=await (await h.post(ROUTE+'/runs',body)).json(),state=await terminal(h,view);
  assert.equal(state.status,'completed');assert.equal(state.result.model,'selected-v1');assert.equal(state.result.history.version,1);
});

test('OFF status reports unavailable or unsupported agent without invoking another provider',async t=>{
  const missing=await host(t,{approval:null});assert.equal((await (await fetch(missing.base+ROUTE+'/status')).json()).error,'TEXT_REVIEWER_AGENT_UNAVAILABLE');
  const unsupported=await host(t,{approval:null,agent:{provider:'alfagen',assertAvailable(){throw Object.assign(Error('unsupported'),{code:'AGENT_PROVIDER_CAPABILITY_UNAVAILABLE'});},invoke(){assert.fail('Must not run');}}});
  assert.equal((await (await fetch(unsupported.base+ROUTE+'/status')).json()).error,'AGENT_PROVIDER_CAPABILITY_UNAVAILABLE');
});

test('HTTP status and stopped preflight need no approval, slot, journal or provider',async t => {
  const h=await host(t);
  const status=await (await fetch(h.base+ROUTE+'/status')).json();
  assert.equal(status.schemaVersion,p.WIRE);assert.deepEqual(status.schemaVersions,[p.WIRE,v2.WIRE]);
  for (const insufficient of [false,true]) {
    const b=input();
    if (insufficient) {b.passportEvidence.readiness='insufficient';for (const k of fields) b.passportEvidence.fields[k]='missing';}
    else {b.passport=[];b.passportEvidence=null;}
    const result=await (await h.post(ROUTE+'/runs',b)).json();
    assert.equal(result.status,'completed');assert.equal(result.schemaVersion,v2.WIRE);
    assert.equal(result.result.recommendation.status,'stopped');assert.equal(result.result.history,null);assert.equal(result.editorialDiagnostics.status,'completed');assert.equal(result.editorialDiagnostics.phase,'context_gate');assert.equal(result.editorialDiagnostics.outcome,'stopped');assert(!result.editorialDiagnostics.steps.some(s=>s.phase==='provider'));assert.equal(result.editorialDiagnostics.provider,undefined);assert(result.editorialDiagnostics.reasonCodes.length);assert(!JSON.stringify(result.editorialDiagnostics).includes(png));
    if(process.env.APOLLO_DIAGNOSTIC_FIXTURES==='1')t.diagnostic('EDITORIAL_RUN_DTO '+JSON.stringify({name:'reviewer-pre-provider-stop',status:result.status,editorialDiagnostics:result.editorialDiagnostics}));
    assert.equal(h.instance.busy(),false);assert.equal(h.approval.current,null);
    const polled=await (await fetch(h.base+ROUTE+'/runs/'+result.id,{headers:h.headers})).json();
    assert.deepEqual(polled,result);
  }
  assert.equal(h.calls(),0);assert.equal(h.begin(),0);
});

test('HTTP fake OpenRouter waits beyond the default approval timer and supports cancellation',async t => {
  const h=await host(t,{},input(),10);
  const first=await (await h.post(ROUTE+'/runs',input())).json();
  assert.equal(first.status,'awaiting_approval');assert.equal(h.calls(),0);
  const cancelled=await (await h.post(ROUTE+'/runs/'+first.id+'/cancel',{})).json();
  assert.equal(cancelled.status,'cancelled');assert.equal(h.approval.current,null);
  const next=await (await h.post(ROUTE+'/runs',input())).json();
  assert.equal((await fetch(h.base+ROUTE+'/runs/'+next.id)).status,404);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(h.approval.current?.runId,next.id);
  await h.post('/approve',{runId:next.id,key:'synthetic-key'},{'Content-Type':'application/json','X-Apollo-Code-Key':'a'.repeat(64)});
  let result;
  for (let n=0;n<80;n++) {
    result=await (await fetch(h.base+ROUTE+'/runs/'+next.id,{headers:h.headers})).json();
    if (['completed','failed'].includes(result.status)) break;
    await new Promise(r => setTimeout(r,10));
  }
  assert.equal(result.status,'completed',JSON.stringify(result));
  assert.equal(result.result.recommendation.status,'fast_track_candidate');assert.equal(h.calls(),1);
});

test('25 screens reach OpenRouter approval, complete v2 evidence and remain valid in v1',async t => {
  const b=input();
  for (let i=3;i<=25;i++) {
    const from=b.screens.at(-1).id, to='12:'+i;
    b.screens.push({id:to,name:'Экран '+i,image:png,texts:[{id:'32:'+i,text:'Текст '+i,role:'title'}]});
    b.links.push({from,to,signal:'prototype'});
    b.passportEvidence.links.push({from,to,signal:'prototype',confidence:'high',confirmation:'observed'});
  }
  b.scope.screenIds=b.screens.map(s=>s.id).sort();
  b.scope.scopeRevision=v2.scopeRevision(b);
  Object.assign(b.uxWriterEvidence.pin,b.scope);
  assert.equal(v2.validateInput(b),true);
  const {scope,passportEvidence,uxWriterEvidence,...classicInput}=b;
  classicInput.schemaVersion=p.WIRE;
  assert.equal(legacy.validateInput(classicInput),true);
  const {criticalCopy,...classicOutput}=raw(b);
  assert.equal((await legacy.review(classicOutput,classicInput,profile,options)).screens.length,25);

  const h=await host(t,{},b);
  const started=await (await h.post(ROUTE+'/runs',b)).json();
  assert.equal(started.status,'awaiting_approval');
  assert.equal(h.calls(),0);
  assert.deepEqual(h.approval.current,{runId:started.id,kind:'text-reviewer',reviewScreens:25,previous:0});
  await h.post('/approve',{runId:started.id,key:'synthetic-key'},{'Content-Type':'application/json','X-Apollo-Code-Key':'a'.repeat(64)});
  const done=await terminal(h,started);
  assert.equal(done.status,'completed',JSON.stringify(done));
  assert.equal(done.result.screens.length,25);
  assert.equal(done.result.gates.criticalTexts.status,'passed');
  assert.equal(done.result.gates.uxWriter.status,'passed');
  assert.equal(done.result.recommendation.status,'fast_track_candidate');
});

test('HTTP usable legacy evidence runs classic without leaking host gates into model',async t => {
  const h=await host(t),b=input();b.passportEvidence=null;b.uxWriterEvidence=null;
  const view=await (await h.post(ROUTE+'/runs',b)).json();
  await h.post('/approve',{runId:view.id,key:'synthetic-key'},{'Content-Type':'application/json','X-Apollo-Code-Key':'a'.repeat(64)});
  let state;
  for (let n=0;n<80;n++) {
    state=await (await fetch(h.base+ROUTE+'/runs/'+view.id,{headers:h.headers})).json();
    if (['completed','failed'].includes(state.status)) break;
    await new Promise(r => setTimeout(r,10));
  }
  assert.equal(state.status,'completed');assert.equal(state.result.recommendation.status,'classic');
  assert.equal(state.result.findings.length,1);assert.ok(kinds(state.result.recommendation).includes('ux_writer_unknown'));
});

test('HTTP cancellation during provider and freshness failure leave no accepted result',async t => {
  let invoked,finish;
  const entered=new Promise(r => {invoked=r;});
  const h=await host(t,{approval:{wait:async () => 'synthetic-key'},invoke:async () => {invoked();return new Promise(r => {finish=r;});}});
  const view=await (await h.post(ROUTE+'/runs',input())).json();await entered;
  const cancelled=await (await h.post(ROUTE+'/runs/'+view.id+'/cancel',{})).json();
  finish(raw());assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.result,undefined);
  let checks=0;
  const stale=await host(t,{approval:{wait:async () => 'synthetic-key'},loadSkill:() => ({...profile,assertCurrent(){if (++checks>1) throw Error('Changed skill');}}),invoke:async () => raw()});
  const failed=await (await stale.post(ROUTE+'/runs',input())).json();
  let state;
  for (let n=0;n<80;n++) {
    state=await (await fetch(stale.base+ROUTE+'/runs/'+failed.id,{headers:stale.headers})).json();
    if (state.status==='failed') break;
    await new Promise(r => setTimeout(r,10));
  }
  assert.equal(state.status,'failed');assert.equal(state.result,undefined);assert.equal(state.error,'TEXT_REVIEWER_DATA_CHANGED');
});

test('actual packaged profile reads UX descriptor from its release and guards later changes',t => {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-review-profile-')));t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const runtime=path.join(root,'runtime'),release=path.join(root,'release');fs.mkdirSync(runtime);fs.mkdirSync(release);
  const bytes=Buffer.from('// synthetic runtime');fs.writeFileSync(path.join(runtime,'runtime.cjs'),bytes);
  const rt={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'1.0.0',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:bytes.length,sha256:data.sha(bytes)}]};
  rt.id=data.idOf(rt);fs.writeFileSync(path.join(runtime,'portable-runtime.json'),JSON.stringify(rt));
  const manifest={schemaVersion:data.RELEASE_SCHEMA,profileVersion:rt.profileVersion,runtimeId:rt.id,nativeSourceHash:rt.nativeSourceHash,
    generatedAt:'2026-12-01T10:00:00Z',knowledgeVersion:'synthetic',dataId:'a'.repeat(64),files:[]};
  const source=process.env.APOLLO_REVIEWER_TEST_SKILLS || path.resolve(__dirname,'../../../shared/design-system_ab/apollo/skills');
  for (const skill of ['text-reviewer','ux-writer-v2']) {
    const descriptor=JSON.parse(fs.readFileSync(path.join(source,skill,'manifest.json')));
    for (const name of ['manifest.json',...descriptor.files.map(f => f.path)]) {
      const file='skills/'+skill+'/'+name,b=fs.readFileSync(path.join(source,skill,name)),dest=path.join(release,file);
      fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b);manifest.files.push({file,bytes:b.length,sha256:data.sha(b)});
    }
  }
  manifest.id=data.idOf(manifest);fs.writeFileSync(path.join(release,'manifest.json'),JSON.stringify(manifest));
  const loaded=p.load(release,runtime),ux=loaded.uxWriterProfile();
  assert.equal(ux.releaseId,manifest.id);assert.equal(ux.version,JSON.parse(fs.readFileSync(path.join(source,'ux-writer-v2/manifest.json'))).version);
  loaded.assertCurrent();fs.appendFileSync(path.join(release,'skills/ux-writer-v2/manifest.json'),' ');
  assert.throws(() => loaded.assertCurrent(),loaded.original ? {code:'EDITORIAL_SOURCE_INVALID'} : /Changed skill file/);
});
