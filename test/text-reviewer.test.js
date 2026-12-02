'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {once} = require('node:events');
const express = require('express');
const {mount,ROUTE,KEY} = require('../src/skills/text-reviewer');
const {load,WIRE} = require('../src/skills/text-reviewer/profile');
const {review,validateInput} = require('../src/skills/text-reviewer/result');
const {createApproval,completeStructured,MODEL} = require('../src/skills/ux-writer/openrouter');
const data = require('../src/data-release');

const source = path.resolve(__dirname,'../../../shared/design-system_ab/apollo/skills');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=';
const requirements = ['task_type','origin','goal','action','required_copy'];
const input = {schemaVersion:WIRE,name:'Оплата',platform:'ab',history:null,links:[],
  passport:requirements.map(field => ({id:field,field,text:field === 'required_copy' ? 'Комиссия 3 ₽' : 'Оплата счёта',hypothesis:false})),
  screens:[{id:'1:1',name:'Подтверждение',image:png,texts:[{id:'2:1',role:'button',text:'Далее'}]}]};
const raw = {screens:[{screenId:'1:1',status:'readable'}],coverage:[{requirementId:'required_copy',screenId:'1:1',status:'covered',evidence:'Комиссия 3 ₽'}],
  findings:[{screenId:'1:1',nodeId:'2:1',requirementId:null,ruleId:'clarity.action',signal:'red',how:'text',evidence:'Далее',
    issue:'Действие перед списанием неясно',variant:'оплатить 50000 ₽.',previousId:null}],previous:[]};

function packageFixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-editorial-review-')));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const runtimeRoot=path.join(root,'runtime'), releaseRoot=path.join(root,'release');
  fs.mkdirSync(runtimeRoot); fs.mkdirSync(releaseRoot);
  const runtimeBytes=Buffer.from('// Synthetic runtime fixture.\n');
  fs.writeFileSync(path.join(runtimeRoot,'runtime.cjs'),runtimeBytes);
  const runtime={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'1.0.0',nativeSourceHash:'a'.repeat(64),
    files:[{file:'runtime.cjs',bytes:runtimeBytes.length,sha256:data.sha(runtimeBytes)}]};
  runtime.id=data.idOf(runtime);
  fs.writeFileSync(path.join(runtimeRoot,'portable-runtime.json'),JSON.stringify(runtime));
  const manifest={schemaVersion:data.RELEASE_SCHEMA,profileVersion:runtime.profileVersion,runtimeId:runtime.id,nativeSourceHash:runtime.nativeSourceHash,
    generatedAt:'2026-11-30T12:00:00Z',knowledgeVersion:'synthetic',dataId:'a'.repeat(64),files:[]};
  for (const skill of ['text-reviewer','ux-writer-v2']) {
    const descriptor=JSON.parse(fs.readFileSync(path.join(source,skill,'manifest.json')));
    for (const entry of ['manifest.json',...descriptor.files.map(f => f.path)]) {
      const file='skills/'+skill+'/'+entry, bytes=skill === 'text-reviewer' && entry === 'manifest.json' ?
        Buffer.from(JSON.stringify({...descriptor,version:'0.2.0'})) : fs.readFileSync(path.join(source,skill,entry));
      const dest=path.join(releaseRoot,file);
      fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.writeFileSync(dest,bytes);
      manifest.files.push({file,bytes:bytes.length,sha256:data.sha(bytes)});
    }
  }
  manifest.id=data.idOf(manifest);
  fs.writeFileSync(path.join(releaseRoot,'manifest.json'),JSON.stringify(manifest));
  return {load:() => load(releaseRoot,runtimeRoot),releaseRoot};
}

test('packaged profile reads exact pins, cleans variants, and computes repeat transitions',async t => {
  const fixture=packageFixture(t), profile=fixture.load();
  assert.equal(profile.version,'0.2.0');
  assert.ok(profile.rules.includes('coverage.conflict'));
  const options={model:MODEL,date:'2026-11-30T12:00:00Z',cleanVariants:profile.cleanVariants};
  assert.equal(validateInput(input),true);
  assert.equal(validateInput({...input,passport:input.passport.slice(1)}),false);
  assert.equal(validateInput({...input,screens:[{...input.screens[0],image:'https://example.test/private'}]}),false);
  const first=await review(structuredClone(raw),input,profile,options);
  assert.equal(first.verdict,'fast-track',JSON.stringify(first.gaps));
  assert.match(first.findings[0].variant,/^Оплатить 50\s000\s₽$/u);
  assert.match(first.hub,/run=1 screens=1 red=1/);
  const retry={...input,history:first.history};
  assert.equal(validateInput(retry),true);
  const repeated=await review({...raw},retry,profile,options);
  assert.equal(repeated.findings[0].id,first.findings[0].id);
  assert.equal(repeated.comparison.counts.repeat,1);
  const fixed={...retry,screens:[{...input.screens[0],texts:[{...input.screens[0].texts[0],text:first.findings[0].variant}]}]};
  const fixedRaw={...raw,findings:[],previous:[{id:first.findings[0].id,status:'resolved',evidence:'Кнопка называет действие и сумму'}]};
  assert.equal((await review(fixedRaw,fixed,profile,options)).comparison.counts['as-recommended'],1);
  assert.equal((await review({...fixedRaw,previous:[]},fixed,profile,options)).verdict,'incomplete');
  const partial=await review({...raw,findings:[...raw.findings,{...raw.findings[0],nodeId:'bad'}]},input,profile,options);
  assert.equal(partial.findings.length,1);
  assert.equal(partial.verdict,'incomplete');
  const blockers=await review({...raw,findings:[{...raw.findings[0],ruleId:'flow.recovery',nodeId:null,how:'design',variant:null}]},input,profile,options);
  assert.equal(blockers.verdict,'classic');
  assert.equal(blockers.toFastTrack.length,1);
  fs.appendFileSync(path.join(fixture.releaseRoot,'skills/text-reviewer/references/rules.md'),'changed');
  assert.throws(() => profile.assertCurrent(),/Changed skill/);
  assert.throws(fixture.load,{code:'TEXT_REVIEWER_DATA_REQUIRED'});
});

test('HTTP sends multimodal data only after correlated approval and keeps runs private', async t => {
  const fixture=packageFixture(t), approval=createApproval('a'.repeat(64),4000), app=express();
  const headers={'Content-Type':'application/json',[KEY]:'b'.repeat(64),Origin:'null'};
  let calls=0;
  app.use(express.json());
  app.post('/approve',approval.respond);
  mount(app,{approval,approvalSupported:true,loadSkill:fixture.load,
    invoke:options => completeStructured({...options,transport(url,request) {
      calls++;
      assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
      const body=JSON.parse(request.body), parts=body.messages[0].content;
      assert.equal(body.model,MODEL);
      assert.equal(body.response_format.json_schema.strict,true);
      assert.deepEqual(body.provider,{require_parameters:true,data_collection:'deny',zdr:true});
      assert.equal(parts.at(-1).image_url.url,png);
      assert.ok(parts[0].text.includes('Комиссия 3 ₽'));
      assert.ok(!parts[0].text.includes(png));
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw)}}]});
    }})});
  const server=app.listen(0,'127.0.0.1');
  t.after(() => {server.closeAllConnections(); return new Promise(resolve => server.close(resolve));});
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const post=(route,body,other=headers) => fetch(base+route,{method:'POST',headers:other,body:JSON.stringify(body)});
  assert.equal((await (await fetch(base+ROUTE+'/status')).json()).version,'0.2.0');
  const invalid=await post(ROUTE+'/runs',{...input,passport:[]});
  assert.equal(invalid.status,400);
  const first=await (await post(ROUTE+'/runs',input)).json();
  assert.equal(first.status,'awaiting_approval');
  assert.equal((await post(ROUTE+'/runs/'+first.id+'/cancel',{})).status,200);
  assert.equal(calls,0);
  const next=await (await post(ROUTE+'/runs',input)).json();
  assert.deepEqual(approval.current,{runId:next.id,kind:'text-reviewer',reviewScreens:1,previous:0});
  assert.equal((await fetch(base+ROUTE+'/runs/'+next.id)).status,404);
  assert.equal(calls,0);
  assert.equal((await post('/approve',{runId:next.id,key:'test-key'},{'Content-Type':'application/json','X-Apollo-Code-Key':'a'.repeat(64)})).status,200);
  let response;
  for(let i=0;i<80;i++) {
    response=await (await fetch(base+ROUTE+'/runs/'+next.id,{headers})).json();
    if (['completed','failed'].includes(response.status)) break;
    await new Promise(resolve => setTimeout(resolve,20));
  }
  assert.equal(response.status,'completed',JSON.stringify(response));
  assert.equal(response.result.verdict,'fast-track');
  assert.equal(calls,1);
});
