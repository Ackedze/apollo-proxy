'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto'),
  express = require('express'),
  { once } = require('node:events');
const V = require('../src/skills/text-reviewer/visual'),
  E = require('../src/skills/editorial'),
  { matches } = require('../src/skills/editorial/capture'),
  { originalFailureReason } = require('../src/skills/text-reviewer/diagnostics'),
  D = require('../src/data-release'),
  reviewer = require('../src/skills/text-reviewer'),
  authority = require('../src/skills/editorial/authorization'),
  trust = require('../src/skills/editorial/trusted-issuers.json');
const cases = require('./fixtures/text-reviewer-visual.json'),
  old = require('./fixtures/editorial-4cb3.json').reviewer,
  clone = structuredClone;
const upstream = process.env.APOLLO_REVIEWER_UPSTREAM,
  runtime = process.env.APOLLO_PARITY_TEST_RUNTIME,
  baseline = process.env.APOLLO_EDITORIAL_PACKAGE_SOURCE;
function profile(t) {
  assert(upstream && runtime && baseline, 'Pinned upstream/runtime/baseline required');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reviewer-v4-test-'))),
    rt = D.readRuntime(runtime),
    keys = crypto.generateKeyPairSync('ed25519'),
    issuer = {
      id: 'reviewer-v4-test-' + crypto.randomUUID(),
      profiles: [V.PACKAGE],
      publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
    };
  trust.issuers.push(issuer);
  t.after(() => {
    trust.issuers.splice(trust.issuers.indexOf(issuer), 1);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const files = [],
    put = (file, b) => {
      const p = path.join(root, file);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, b);
      files.push({ file, bytes: b.length, sha256: D.sha(b) });
    };
  const pins = V.source.files.map((v) => ({ path: v.file, bytes: v.bytes, sha256: v.sha256 }));
  for (const pin of pins) {
    const b = fs.readFileSync(path.join(upstream, pin.path));
    assert.equal(D.sha(b), pin.sha256);
    put('skills/' + V.PACKAGE + '/' + pin.path, b);
  }
  const descriptor = {
    schemaVersion: authority.SCHEMA,
    id: V.PACKAGE,
    version: V.VERSION,
    name: 'Text Reviewer visual',
    description: 'Synthetic original fixture',
    executorId: 'apollo.text-reviewer',
    upstream: {
      repository: 'https://github.com/nkichigin/figma-skills',
      revision: V.source.revision,
      skill: 'text-reviewer',
    },
    files: pins,
    compatibility: {
      profile: 'reviewer-visual-v1',
      runtimeId: rt.id,
      profileVersion: rt.profileVersion,
      nativeSourceHash: rt.nativeSourceHash,
    },
    authorization: { issuer: issuer.id, signature: '' },
  };
  descriptor.authorization.signature = crypto
    .sign(null, authority.message(descriptor), keys.privateKey)
    .toString('base64');
  put('skills/' + V.PACKAGE + '/manifest.json', Buffer.from(JSON.stringify(descriptor)));
  const base = JSON.parse(fs.readFileSync(path.join(baseline, 'manifest.json'))),
    manifest = { ...base, files };
  delete manifest.id;
  manifest.id = D.idOf(manifest);
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest));
  D.readReleaseFiles(root, runtime);
  return E.load(root, runtime, V.PACKAGE);
}
async function host(t, invoke) {
  const visual = profile(t),
    legacy = E.load(baseline, runtime, 'text-reviewer-original'),
    app = express();
  app.use(express.json({ limit: '30mb' }));
  reviewer.mount(app, {
    now: () => new Date('2026-12-06T12:00:00Z'),
    loadVisualSkill: () => visual,
    loadOriginalSkill: () => legacy,
    loadSkill: () => legacy,
    agent: { provider: 'codex', model: 'synthetic', invoke },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port,
    headers = {
      'Content-Type': 'application/json',
      'X-Apollo-Text-Reviewer-Key': 'a'.repeat(64),
      'X-Apollo-Editorial-Native-Read': 'apollo.editorial-native-read.v1',
    };
  const post = async (p, b, key, contentType) => {
    const r = await fetch(base + p, {
      method: 'POST',
      headers: { ...headers, ...(key ? { 'X-Apollo-Text-Reviewer-Key': key } : {}),
        ...(contentType ? {'Content-Type':contentType} : {}) },
      body: JSON.stringify(b),
    });
    return { status: r.status, body: await r.json() };
  };
  const poll = async (
    id,
    until = (v) => ['completed', 'failed', 'cancelled'].includes(v.status),
  ) => {
    for (let i = 0; i < 300; i++) {
      const v = await (await fetch(base + '/skills/text-reviewer/runs/' + id, { headers })).json();
      if (until(v)) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error('run did not settle');
  };
  return { visual, legacy, post, poll, base };
}
for (const sample of cases)
  test(
    'original v4 ' +
      sample.name +
      ' through actual mount, images, real checker and deterministic renderer',
    async (t) => {
      let calls = 0;
      const h = await host(t, async (args) => {
        calls++;
        const expected =
          sample.name === 'no-section' ? [] : ['section:10:1', 'screen:11:1', 'screen:11:2'];
        assert.deepEqual(
          args.images.map((v) => v.id),
          expected,
        );
        assert(!args.prompt.includes('data:image/png;base64'));
        return clone(sample.reply);
      });
      const input = clone(sample.request);
      assert(V.validateInput(input));
      const r = await h.post('/skills/text-reviewer/runs', input);
      assert.equal(r.status, 202);
      const done = await h.poll(r.body.id);
      assert.equal(done.status, 'completed', JSON.stringify(done));
      if (sample.name === 'complete' && process.env.APOLLO_REVIEWER_FIXTURE_OUTPUT)
        fs.writeFileSync(
          process.env.APOLLO_REVIEWER_FIXTURE_OUTPUT,
          JSON.stringify(
            {
              request: input,
              completedRun: done,
              expectedResult: done.result,
              statusEntry: V.capability(h.visual),
            },
            null,
            2,
          ) + '\n',
        );
      assert.equal(calls, 1);
      assert.equal(done.result.review.verdict, sample.expectedReview.verdict);
      assert.equal(
        done.result.review.practicalDecision.key,
        sample.expectedReview.practicalDecision.key,
      );
      assert.deepEqual(
        done.result.review.screens.map((s) => s.status),
        sample.expectedReview.screens.map((s) => s.status),
      );
      assert.deepEqual(done.result.review.sinceLast, sample.expectedReview.sinceLast);
      assert.equal(done.result.csv, sample.expectedCsv);
      assert.equal(done.editorialCheck.completed, sample.name === 'no-section' ? 0 : 1);
      assert.equal(done.editorialCheck.inputTexts, sample.name === 'no-section' ? 0 : 2);
      assert.equal(done.result.editorDecision.status, 'pending');
      assert.equal(
        done.result.review.state.items.find((x) => x.id === 'prior-unseen').status,
        'open',
      );
      const api = V.prepare(input, h.visual).api,
        again = clone(done.result.renderInput);
      api.decideAndReconcile(again);
      api.validateReview(again);
      assert.equal(api.reviewCsv(again), done.result.csv);
      assert.deepEqual(JSON.parse(JSON.stringify(again)), done.result.review);
      assert.equal(
        done.result.review.screens.flatMap((s) => s.recs).length,
        sample.name === 'no-section' ? 0 : 2,
      );
    },
  );
test('v3 remains available and runs alongside advertised v4; preflight stopped calls no provider', async (t) => {
  let calls = 0;
  const h = await host(t, async () => {
    calls++;
    return clone(old.modelReply);
  });
  const status = await (await fetch(h.base + '/skills/text-reviewer/status')).json();
  assert.equal(status.reviewerBody,reviewer.VISUAL_BODY);
  assert.deepEqual(
    status.originals.map((v) => v.schemaVersion),
    ['apollo.text-reviewer.v3', V.WIRE],
  );
  const legacy = await h.post('/skills/text-reviewer/runs', clone(old.request)),
    done = await h.poll(legacy.body.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.schemaVersion, 'apollo.text-reviewer.v3');
  const input = clone(cases[0].request);
  input.capture.passport = null;
  const stop = await h.post('/skills/text-reviewer/runs', input);
  assert.equal(stop.body.result.status, 'stopped');
  assert.equal(calls, 1);
});
test('section foreign/duplicate/malformed receipt rejects before provider', async (t) => {
  let calls = 0;
  const h = await host(t, async () => {
    calls++;
  });
  for (const [reason,change] of [
    ['INPUT_SECTION_SCOPE',b=>{b.sectionImage.sectionId='99:9';}],
    ['INPUT_SECTION_PNG',b=>{b.sectionImage.image='data:image/png;base64,AAAA';}],
    ['INPUT_IMAGE_SCOPE',b=>{b.images[1]=b.images[0];}],
    ['INPUT_SOURCE',b=>{b.collectorSha256='0'.repeat(64);}],
  ]) {
    const input = clone(cases[0].request);
    change(input);
    const rejection=await h.post('/skills/text-reviewer/runs',input,undefined,reviewer.VISUAL_BODY);
    assert.equal(rejection.status,400);
    assert.deepEqual(rejection.body,{error:'TEXT_REVIEWER_INPUT_INVALID',reason});
  }
  assert.equal(calls, 0);
});
test('visual transport carries a long selection, full PNGs and history through original review',async t=>{
  const input=clone(cases[0].request), reply=clone(cases[0].reply);
  const prefix='data:image/png;base64,';
  const original=Buffer.from(input.sectionImage.image.slice(prefix.length),'base64');
  const ancillary=Buffer.alloc(2*1024**2+1-original.length);
  ancillary.writeUInt32BE(ancillary.length-12);
  ancillary.write('apOl',4);
  let crc=0xffffffff;
  for (const byte of ancillary.subarray(4,-4)) {
    crc^=byte;
    for (let bit=0;bit<8;bit++) crc=(crc>>>1)^((-(crc&1))&0xedb88320);
  }
  ancillary.writeUInt32BE((~crc)>>>0,ancillary.length-4);
  const png=prefix+Buffer.concat([original.subarray(0,-12),ancillary,original.subarray(-12)]).toString('base64');
  input.sectionImage.image=png;
  for(let number=3;number<=13;number++){
    const id='11:'+number, name='Экран '+number;
    input.capture.screens.push({...input.capture.screens[1],id,name});
    input.images.push({screenId:id,status:'available',image:png,reason:null});
    reply.draft.screens.push({id,name,recs:[]});
    reply.draft.visualOutcomes.push({screenId:id,viewed:true,readable:true,textReviewed:false});
  }
  input.capture.previous.state.archive='а'.repeat(2*1024**2);
  assert.ok(Buffer.byteLength(JSON.stringify(input.capture))>4*1024**2);
  assert.ok(Buffer.byteLength(JSON.stringify(input))>30*1024**2);
  const h=await host(t,async ({images})=>{
    assert.deepEqual(images.map(row=>row.id),['section:'+input.capture.section.id,
      ...input.capture.screens.map(row=>'screen:'+row.id)]);
    assert.equal(images[0].url,png);
    assert.equal(images.at(-1).url,png);
    return reply;
  });
  const start=await h.post('/skills/text-reviewer/runs',input,undefined,reviewer.VISUAL_BODY);
  assert.equal(start.status,202,JSON.stringify(start.body));
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'completed',JSON.stringify(done.editorialDiagnostics?.failure));
  assert.deepEqual(done.result.review.screenIds,input.capture.screens.map(row=>row.id));
  assert.equal(done.result.review.coverage.total,13);
});
test('the visual OpenRouter adapter reads a large result and reports a genuine HTTP 413',async()=>{
  const {completeStructured}=require('../src/skills/ux-writer/openrouter');
  const large='x'.repeat(1024**2);
  const args={key:'synthetic-key',prompt:'fixture',images:[],reviewerVisual:true,
    format:{name:'reviewer_test',schema:{type:'object'},invalidCode:'TEXT_REVIEWER_RESPONSE_INVALID'}};
  const result=await completeStructured({...args,transport:async()=>Response.json({
    choices:[{finish_reason:'stop',message:{content:JSON.stringify({value:large})}}],
  })});
  assert.equal(result.value.length,large.length);
  await assert.rejects(completeStructured({...args,transport:async()=>new Response(null,{status:413})}),
    {code:'OPENROUTER_REQUEST_TOO_LARGE',status:413});
});
test('v4 original TEXT_IDS stays on same run with ownership, match-once ack and current context', async (t) => {
  let calls = 0;
  const h = await host(t, async (args) => {
    if (++calls === 1) return { action: 'request_texts', draft: null, textIds: ['11:1'] };
    assert(args.prompt.includes('Дословно'));
    return clone(cases[0].reply);
  });
  const input = clone(cases[0].request);
  delete input.capture.screens[0].texts;
  const start = await h.post('/skills/text-reviewer/runs', input),
    pending = await h.poll(start.body.id, (v) => v.nativeRead);
  const receipt = {
    id: pending.nativeRead.id,
    kind: 'reviewer-texts',
    results: [
      {
        screenId: '11:1',
        status: 'available',
        texts: [{ t: 'Дословно', size: 16, layer: 'x'.repeat(65_537), x: 0, y: 0 }],
      },
    ],
  };
  assert.equal(
    (await h.post('/skills/text-reviewer/runs/' + start.body.id, receipt, 'b'.repeat(64))).status,
    404,
  );
  assert.equal((await h.post('/skills/text-reviewer/runs/' + start.body.id, receipt,undefined,reviewer.VISUAL_BODY)).status, 202);
  assert.equal((await h.post('/skills/text-reviewer/runs/' + start.body.id, receipt)).status, 409);
  assert.equal((await h.poll(start.body.id)).status, 'completed');
});
for (const mode of ['stale', 'cancelled'])
  test('v4 native ' + mode + ' halts without another provider call', async (t) => {
    let calls = 0;
    const h = await host(t, async () => {
      calls++;
      return { action: 'request_texts', draft: null, textIds: ['11:1'] };
    });
    const input = clone(cases[0].request);
    const start = await h.post('/skills/text-reviewer/runs', input),
      p = await h.poll(start.body.id, (v) => v.nativeRead);
    await h.post('/skills/text-reviewer/runs/' + start.body.id, {
      id: p.nativeRead.id,
      kind: p.nativeRead.kind,
      status: mode,
    });
    const done = await h.poll(start.body.id);
    assert.equal(done.status, mode === 'stale' ? 'failed' : 'cancelled');
    assert.equal(done.editorialCheck.attempts, 0);
    assert.equal(calls, 1);
  });
test('invalid visual claim rejects; primary checker stats survive original result failure', async (t) => {
  const reply = clone(cases[0].reply);
  reply.draft.requirements[0].evidence = '';
  const h = await host(t, async () => reply),
    start = await h.post('/skills/text-reviewer/runs', clone(cases[0].request)),
    done = await h.poll(start.body.id);
  assert.equal(done.status, 'failed');
  assert.equal(done.editorialCheck.completed, 1);
  assert.equal(done.visualFailureReason, 'ORIGINAL_REVIEW_INVALID');
  assert.equal(done.editorialDiagnostics.failure.reason,'OUTPUT_ORIGINAL_REQUIREMENT_FIELDS');
});
test('missing role hints still send every text variant to the original checker', async (t) => {
  const {request, reply}=clone(cases[0]);
  reply.draft.replacementRoles=[];
  reply.draft.screens[0].recs[0].variant='Альфа Банк';
  const h=await host(t,async()=>reply);
  const start=await h.post('/skills/text-reviewer/runs',request,undefined,reviewer.VISUAL_BODY);
  assert.equal(start.status,202);
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'completed',JSON.stringify(done.editorialDiagnostics?.failure));
  assert.deepEqual(done.editorialCheck,{attempts:1,completed:1,inputTexts:2});
  assert.equal(done.result.review.screens[0].recs[0].variant,'Альфа‑Банк');
});
test('visual Reviewer repairs only invalid action and variant pairs before the original checker', async (t) => {
  const {request,reply}=clone(cases[0]);
  const [first,unchanged]=reply.draft.screens[0].recs;
  first.variant='\u00a0';
  reply.draft.flowRecs.push({...first,screenId:'11:1',screenName:'Подключение карты',
    issue:'Нужно уточнить условие',how:'question',action:'задать вопрос',variant:'Лишний вариант'});
  const calls=[];
  const h=await host(t,async args=>{
    calls.push(args.format.name);
    if (calls.length===1) {
      const screen=args.format.schema.properties.draft.anyOf[0].properties.screens.items;
      const [text,design,question]=screen.properties.recs.items.anyOf;
      assert.deepEqual(text.properties.how.enum,['text']);
      assert.equal(text.properties.variant.type,'string');
      assert(!new RegExp(text.properties.variant.pattern).test(first.variant));
      assert.deepEqual(design.properties.variant.enum,['',null]);
      assert.deepEqual(question.properties.action.enum,['задать вопрос']);
      return reply;
    }
    const input=JSON.parse(args.prompt.split('\nDATA=').at(-1));
    assert.deepEqual(input.issues.map(row=>row.reason),[
      'OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED','OUTPUT_ORIGINAL_NON_TEXT_VARIANT',
    ]);
    assert(!input.issues.some(row=>row.observation.issue===unchanged.issue));
    assert.deepEqual(args.images.map(row=>row.id),['section:10:1','screen:11:1']);
    return {repairs:[
      {index:0,how:'text',action:'исправить текстом',variant:'Альфа Банк'},
      {index:1,how:'question',action:'задать вопрос',variant:null},
    ]};
  });
  const start=await h.post('/skills/text-reviewer/runs',request,undefined,reviewer.VISUAL_BODY);
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'completed',JSON.stringify(done.editorialDiagnostics?.failure));
  assert.deepEqual(calls,['text_reviewer_v4_visual','text_reviewer_v4_variant_repair']);
  assert.equal(done.editorialDiagnostics.steps.find(row=>row.phase==='provider').code,'TEXT_REVIEWER_VARIANT_REPAIR');
  assert.deepEqual(done.editorialCheck,{attempts:1,completed:1,inputTexts:2});
  assert.equal(done.result.review.screens[0].recs[0].variant,'Альфа‑Банк');
  assert.equal(done.result.review.screens[0].recs[1].issue,unchanged.issue);
  assert.equal(done.result.review.flowRecs[0].variant,null);
});
test('a failed visual variant repair preserves the original diagnostic and makes no third call', async (t) => {
  const {request,reply}=clone(cases[0]);
  reply.draft.screens[0].recs[0].variant=null;
  let count=0;
  const h=await host(t,async()=>{
    if (++count===1) return reply;
    return {repairs:[{index:24,how:'text',action:'исправить текстом',variant:'Лишний результат'}]};
  });
  const start=await h.post('/skills/text-reviewer/runs',request);
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'failed');
  assert.equal(done.editorialDiagnostics.failure.reason,'OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED');
  assert.equal(count,2);
  assert.equal(done.result,undefined);
});
test('variant repair rechecks only a replacement emptied by the original checker', async (t) => {
  const {request,reply}=clone(cases[0]);
  reply.draft.screens[0].recs[0].variant='.';
  reply.draft.replacementRoles=[{kind:'screen',screenId:'11:1',index:0,role:'button'}];
  const batches=[];
  let calls=0;
  const result=await V.finalize(reply.draft,request,profile(t),{
    onCheck:event=>{if(event.status==='started')batches.push(event.inputTexts);},
    async repair(args) {
      calls++;
      const input=JSON.parse(args.prompt.split('\nDATA=').at(-1));
      assert.equal(input.issues[0].reason,'OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED');
      assert.equal(input.issues[0].observation.variant,'');
      return {repairs:[{index:0,how:'text',action:'исправить текстом',variant:'Подключить'}]};
    },
  });
  assert.equal(calls,1);
  assert.deepEqual(batches,[2,1]);
  assert.equal(result.review.screens[0].recs[0].variant,'Подключить');
});
// The admission parser checks JSON shape. The provider also sees the nonblank patterns.
function matchesProvider(value, schema) {
  if (schema.anyOf) return schema.anyOf.some(option => matchesProvider(value, option));
  if (!matches(value, schema, false)) return false;
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) return false;
  if (schema.items) return value.every(item => matchesProvider(item, schema.items));
  return Object.entries(schema.properties || {}).every(([key, field]) => matchesProvider(value[key], field));
}

test('v4 provider evidence fields agree with the pinned original validator', async t => {
  const p=profile(t), {request,reply}=clone(cases[0]);
  const {api,prepared}=V.prepare(request,p);
  const {review}=await V.finalize(reply.draft,request,p);
  const providerFields=['codex','openrouter','claude'].map(provider=>({
    provider,fields:V.invocation(request,p,prepared,true,provider).format.schema.properties.draft.anyOf[0].properties,
  }));
  const check=(field,reviewFields,schema,where,{claudePattern=false}={})=>{
    let originalAccepts=true;
    try { api.validateReview({...review,...reviewFields}); }
    catch (error) {
      assert.notEqual(originalFailureReason(error),'OUTPUT_ORIGINAL_VALIDATION',error.message);
      originalAccepts=false;
    }
    for (const {provider,fields} of providerFields) {
      if (provider==='claude' && claudePattern) continue;
      assert.equal(matchesProvider(field,schema(fields)),originalAccepts,
        JSON.stringify({provider,where,field}));
    }
  };
  const requirement={screenIds:null,...review.requirements[0]};
  for (const status of ['выполнено','частично','не найдено','не проверено','unknown']) {
    for (const evidenceState of ['sufficient','insufficient','unknown']) {
      for (const importance of [null,'other','target-action','sensitive-condition','required-copy','unknown']) {
        for (const [gap,nextStep] of [[null,null],['Условие','Дочитать'],['\u00a0','Дочитать'],['Условие','']]) {
          const row={...requirement,status,evidenceState,importance,gap,nextStep};
          check(row,{requirements:[row]},fields=>fields.requirements.items,'requirement',
            {claudePattern:gap==='\u00a0' || nextStep===''});
        }
      }
    }
  }
  for (const field of ['requirement','evidence']) {
    const row={...requirement,[field]:'\u00a0'};
    check(row,{requirements:[row]},fields=>fields.requirements.items,field,{claudePattern:true});
  }
  const first=review.screens[0];
  const checkRec=(row,{claudePattern=false}={})=>{
    const flowRow={screenId:first.id,screenName:first.name,...row};
    check(row,{screens:[{...first,recs:[row]},...review.screens.slice(1)]},
      fields=>fields.screens.items.properties.recs.items,'screen recommendation',{claudePattern});
    check(flowRow,{flowRecs:[flowRow]},fields=>fields.flowRecs.items,'flow recommendation',{claudePattern});
  };
  const base=first.recs[0];
  for (const how of ['text','design','question','unknown']) {
    for (const action of ['исправить текстом','нужно решение команды/дизайнера',
      'нужно решение команды или дизайнера','задать вопрос','unknown']) {
      for (const variant of [null,'','\u00a0','Заменить текст'])
        checkRec({...base,how,action,variant},{claudePattern:how==='text' && (variant==='' || variant==='\u00a0')});
    }
  }
  for (const field of ['passportRequirement','check','criterion','issue','source','confidence'])
    checkRec({...base,[field]:'\u00a0'},{claudePattern:true});
  checkRec({...base,original:null});
  checkRec({...base,signal:'unknown'});
  checkRec({...base,repeat:null});

  for (const viewed of [true,false]) {
    for (const readable of [true,false]) {
      const original=review.visualEvidence.screens[0];
      const raw={screenId:original.id,textReviewed:true,viewed,readable};
      check(raw,{visualEvidence:{...review.visualEvidence,screens:[
        {...original,viewed,readable},...review.visualEvidence.screens.slice(1),
      ]}},fields=>fields.visualOutcomes.items,'visual evidence');
    }
  }
  const fact={type:'passport-mismatch',requirement:'Цель',evidence:'Виден другой сценарий',screenId:first.id};
  for (const row of [fact,{...fact,type:'entry-action-missing'},{...fact,type:'unknown'}])
    check(row,{confirmedFacts:[row]},fields=>fields.confirmedFacts.items,'fact');
  for (const field of ['requirement','evidence','screenId']) {
    const row={...fact,[field]:''};
    check(row,{confirmedFacts:[row]},fields=>fields.confirmedFacts.items,'fact '+field,{claudePattern:true});
  }
  const previous=reply.draft.previousComparisons[0];
  for (const row of [previous,{...previous,evidence:null,currentText:null},{...previous,elementPresent:null,problemPresent:null},
    {...previous,evidence:1},{...previous,previousId:''}])
    check(row,{previousComparisons:[row]},fields=>fields.previousComparisons.items,'history',
      {claudePattern:row.previousId===''});
});

test('v4 transports valid plural, nullable and omitted original fields through the real route', async t => {
  const {request,reply}=clone(cases[0]);
  const draft=reply.draft;
  draft.requirements[0].screenIds=['11:1','11:2'];
  delete draft.requirements[0].importance;
  delete draft.requirements[0].screenId;
  draft.previousComparisons[0].evidence=null;
  delete draft.previousComparisons[0].currentText;
  draft.flowRecs=null;
  delete draft.confirmedFacts;
  const h=await host(t,async()=>reply);
  const start=await h.post('/skills/text-reviewer/runs',request,undefined,reviewer.VISUAL_BODY);
  assert.equal(start.status,202);
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'completed',JSON.stringify(done.editorialDiagnostics?.failure));
  const {review,csv}=done.result;
  assert.deepEqual(review.requirements[0].screenIds,['11:1','11:2']);
  assert.equal(review.requirements[0].importance,null);
  assert.equal(review.previousComparisons[0].evidence,null);
  assert.equal(review.previousComparisons[0].currentText,null);
  assert.deepEqual(review.flowRecs,[]);
  assert.deepEqual(review.confirmedFacts,[]);
  assert.match(csv,/Подключение карты; Комиссия/);
});

test('the original validator owns reference scope and supplies specific diagnostic codes', async t => {
  const p=profile(t);
  for (const [change,reason] of [
    [draft=>{draft.requirements[0].screenIds=['22:9'];},'OUTPUT_ORIGINAL_REQUIREMENT_SCOPE'],
    [draft=>{draft.requirements[0].screenId='22:9';},'OUTPUT_ORIGINAL_REQUIREMENT_FIELDS'],
    [draft=>{draft.flowRecs=[{...draft.screens[0].recs[0],screenId:'22:9'}];},'OUTPUT_ORIGINAL_FLOW_RECOMMENDATIONS'],
    [draft=>{draft.confirmedFacts=[{type:'passport-mismatch',requirement:'Цель',evidence:'Условие',screenId:'22:9'}];},
      'OUTPUT_ORIGINAL_CONFIRMED_FACTS'],
    [draft=>{draft.requirements[0].status='не проверено';},'OUTPUT_ORIGINAL_REQUIREMENT_EVIDENCE'],
    [draft=>{draft.requirements[0].importance='target-action';},'OUTPUT_ORIGINAL_REQUIREMENT_NEXT_STEP'],
  ]) {
    const {request,reply}=clone(cases[0]);
    change(reply.draft);
    await assert.rejects(V.finalize(reply.draft,request,p),{details:{reason}});
  }
  const {request,reply}=clone(cases[0]);
  delete reply.draft.previousComparisons;
  const {review}=await V.finalize(reply.draft,request,p);
  assert.deepEqual(review.previousComparisons,[]);
  assert.equal(review.state.items.find(item=>item.id==='prior-cta').status,'open');
});

test('every check in the pinned original validator has a stable diagnostic code', t => {
  const {api}=V.prepare(cases[0].request,profile(t));
  const source=api.validateReview.toString();
  const checks=[...source.matchAll(/\bfail\(("[^"]+"|`[^`]+`)\)/g)];
  assert.equal(checks.length,[...source.matchAll(/\bfail\(/g)].length);
  assert(checks.length>=30);
  for (const [,literal] of checks) {
    const message=literal.slice(1,-1).replace(/\$\{s\.name\}/g,'Название «экрана»');
    assert.notEqual(originalFailureReason(Error('Некорректный REVIEW: '+message)),
      'OUTPUT_ORIGINAL_VALIDATION',message);
  }
});
test('review uses captured screen order and names with findings bound by ID', async (t) => {
  const {request,reply}=clone(cases[0]);
  reply.draft.screens.reverse();
  delete reply.draft.screens[0].name;
  reply.draft.screens[1].name='Пересказ названия';
  reply.draft.requirements[0].screenName='Пересказ названия';
  const h=await host(t,async args=>{
    const fields=args.format.schema.properties.draft.anyOf[0].properties.screens.items.required;
    assert.deepEqual(fields,['id','recs']);
    return reply;
  });
  const start=await h.post('/skills/text-reviewer/runs',request,undefined,reviewer.VISUAL_BODY);
  const done=await h.poll(start.body.id);
  assert.equal(done.status,'completed',JSON.stringify(done.editorialDiagnostics?.failure));
  assert.deepEqual(done.result.review.screens.map(({id,name})=>({id,name})),request.capture.screens.map(({id,name})=>({id,name})));
  assert.deepEqual(done.result.review.screens.map(screen=>screen.recs.length),[2,0]);
  assert.equal(done.result.review.requirements[0].screenName,request.capture.screens[0].name);
});
test('ambiguous, absent and unsupported screen evidence cannot create a clean result', async (t) => {
  const p=profile(t);
  for(const mode of ['omitted','duplicate','duplicate-visual','missing-image']){
    const {request,reply}=clone(cases[0]);
    const first=reply.draft.screens[0], second=reply.draft.screens[1];
    if(mode==='omitted')reply.draft.screens=[first,{...first,id:'999:1'}];
    if(mode==='duplicate')reply.draft.screens=[first,second,structuredClone(second)];
    if(mode==='duplicate-visual')reply.draft.visualOutcomes.push(structuredClone(reply.draft.visualOutcomes[1]));
    if(mode==='missing-image')request.images[1]={screenId:second.id,status:'unavailable',image:null,reason:'Figma export failed'};
    if(mode!=='missing-image'){
      const prior=reply.draft.previousComparisons.find(row=>row.previousId==='prior-unseen');
      Object.assign(prior,{elementPresent:false,problemPresent:null,currentText:null});
    }
    const result=await V.finalize(reply.draft,request,p);
    assert.equal(result.review.coverage.label,'partial');
    assert.equal(result.review.screens[0].recs.length,2);
    assert.equal(result.review.screens[1].status,mode==='missing-image'?'checked-partial':'not-checked',mode);
    assert.equal(result.review.visualEvidence.screens[1].viewed,false);
    assert.equal(result.review.state.items.find(item=>item.id==='prior-unseen').status,'open');
    assert(result.review.screens.every(screen=>screen.id!=='999:1'));
  }
});
test('changed script bytes fail before pure function or Python execution', (t) => {
  const p = profile(t);
  fs.appendFileSync(path.join(p.codeRoot, 'scripts/visual_review_input.js'), '\n//tamper');
  assert.throws(() => V.prepare(clone(cases[0].request), p));
});
test('all unconditional glossary groups normalize variants; contextual candidates never become replacements', async (t) => {
  const p = profile(t),
    sample = clone(cases[0]),
    variants = ['Альфа Банк', 'Осуществлять проверку', 'Далее'];
  sample.reply.draft.screens[0].recs = variants.map((variant, i) => ({
    ...sample.reply.draft.screens[0].recs[0],
    id: null,
    issue: 'Synthetic ' + i,
    variant,
  }));
  const hint=(index,role)=>({kind:'screen',screenId:'11:1',index,role});
  sample.reply.draft.replacementRoles=[
    hint(2,'caption'),hint(2,'button'),hint(7,'caption'),hint(8,'caption'),hint(9,'caption'),
  ];
  const result = await V.finalize(sample.reply.draft, sample.request, p, { date: '06.12.2026' });
  assert.deepEqual(
    result.review.screens[0].recs.map((r) => r.variant),
    ['Альфа‑Банк', 'Проверять', 'Далее'],
  );
  assert.equal(result.review.screens[0].recs.length, 3);
  sample.reply.draft.screens[0].recs[0].variant=null;
  await assert.rejects(V.finalize(sample.reply.draft,sample.request,p),{
    code:'TEXT_REVIEWER_RESPONSE_INVALID',details:{reason:'OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED'},
  });
});
test('selection is not full inventory; old unselected recommendation stays open', async (t) => {
  const p = profile(t),
    sample = clone(cases[0]);
  sample.request.capture.previous.state.items.push({
    id: 'unselected',
    screenId: '99:1',
    issue: 'Still unviewed',
    how: 'text',
    variant: 'Example',
    status: 'open',
    firstRun: 1,
    lastRun: 1,
    evidence: 'Saved evidence',
  });
  const result = await V.finalize(sample.reply.draft, sample.request, p, { date: '06.12.2026' });
  assert.equal(Object.hasOwn(result.review, 'screenInventoryIds'), false);
  assert.equal(result.review.state.items.find((r) => r.id === 'unselected').status, 'open');
  sample.reply.draft.previousComparisons.push({
    previousId: 'unselected',
    screenId: '99:1',
    elementPresent: false,
    problemPresent: null,
    currentText: null,
    evidence: 'Not captured',
  });
  await assert.rejects(
    V.finalize(sample.reply.draft, sample.request, p),
    (e) => e.visualReason === 'PREVIOUS_SCOPE',
  );
});
