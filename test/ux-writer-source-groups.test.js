'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ux = require('../src/skills/ux-writer');

// Synthetic prepared checker data; no user reports, real providers or installed stores.
function prepared() {
  return {version:'2.0.10',releaseId:'synthetic-release',originalRevision:'synthetic-revision',unverifiedTexts:[],
    request:{original:true,instructions:'Synthetic original instructions',platform:'desktop',codeStatus:'run',
      checkerSource:'scripts/check.py',glossarySource:'scripts/glossary.csv',coverageGaps:[],
      scopes:[{nodeId:'scope',name:'Синтетический экран',width:800,overlay:false}],
      texts:[{node:'a',scopeNodeId:'scope',screen:'Синтетический экран',layer:'Label',role:'caption',text:'Для кого',documentOrder:0}],
      checks:{findings:[{node:'a',rule:'гайд/автоисправления',severity:'🟡',type:'Типографика',text:'Для кого',
        write:'Неразрывный пробел после «Для»',fixed_text:'Для\u00a0кого',operation_ids:['nbsp-after-short-word']}],model_candidates:[],hygiene:[],stats:{checked:1}},
      sources:[{path:'references/guide.md',text:'## Переносы\nОписанное правило переноса.'},
        {path:'references/layer-roles.md',text:'## Роли\nОписание ролей.'},
        {path:'references/rules.md',text:'## Контекст\nКонтекстное правило.'}]}};
}
function model(p,extra={}) {
  const check=p.request.checks.findings[0];
  return {nodeId:'a',priority:'warning',category:'Типографика',message:check.write,replacement:check.fixed_text,
    group:'Неразрывные пробелы',sources:[{path:'scripts/check.py',ruleId:check.rule}],...extra};
}
function result(p,findings) {return ux.validateResult({findings,screenFindings:[]},p);}

function amountConflict(p,extra={}) {
  Object.assign(p.request.texts[0],{text:'25 000',role:'amount'});
  Object.assign(p.request.checks.findings[0],{text:'25 000',fixed_text:'25\u202f000',write:'Узкий неразрывный пробел между разрядами',operation_ids:['other-autofix']});
  p.request.sources.push({path:'patterns/ab/p_amount_component.md',text:'## Разделители\n- ruleId: rule:components.amount.math-space\nПример: 1\u205f234.'});
  return model(p,{priority:'info',category:'Паттерн; Типографика',message:'Источники требуют разных разделителей. Уточните приоритет.',replacement:null,group:'Конфликт правил',
    sources:[{path:'scripts/check.py',ruleId:'гайд/автоисправления'},{path:'patterns/ab/p_amount_component.md',ruleId:'rule:components.amount.math-space'}],...extra});
}

test('original Amount conflict preserves executor info/null decision instead of reapplying a formal fix',()=>{
  for(const group of ['Конфликт правил','Needs clarification']){
    const p=prepared(),row=amountConflict(p,{group}),before=structuredClone(p.request),out=result(p,[row]),finding=out.findings[0];
    for(const k of ['priority','category','message','replacement','group'])assert.equal(finding[k],row[k]);
    assert.deepEqual(finding.sources,row.sources);assert.equal(finding.bulkApplicable,false);assert.equal(finding.primaryGroup.label,group);
    assert.equal(out.coverage.status,'complete');assert.deepEqual(out.coverageGaps,[]);assert.deepEqual(p.request,before);
    assert(out.editorialCsv.includes('ℹ️'));assert(!out.editorialCsv.includes('25\u202f000'));
  }
});
test('a deferred original conflict keeps independent formal findings available',()=>{
  const p=prepared(),row=amountConflict(p);
  p.request.texts.push({...p.request.texts[0],node:'b',text:'Для кого',role:'caption',documentOrder:1});
  p.request.checks.findings.push({...p.request.checks.findings[0],node:'b',text:'Для кого',fixed_text:'Для\u00a0кого',write:'Неразрывный пробел',operation_ids:['nbsp-after-short-word']});
  const out=result(p,[row]);assert.equal(out.findings.length,2);
  assert.equal(out.findings.find(f=>f.nodeId==='a').replacement,null);
  const independent=out.findings.find(f=>f.nodeId==='b');assert.equal(independent.priority,'warning');assert.equal(independent.replacement,'Для\u00a0кого');
});
test('an ungrounded conflict cannot suppress a formal finding',()=>{
  const p=prepared(),row=amountConflict(p);row.sources[1].ruleId='invented-rule';
  const out=result(p,[row]);assert.equal(out.findings[0].priority,'warning');assert.equal(out.findings[0].replacement,'25\u202f000');
  assert.equal(out.coverage.status,'partial');assert.equal(out.findings[0].primaryGroup,null);
});
test('a pure code echo cannot turn a confirmed autofix into informational no-op',()=>{
  const p=prepared(),out=result(p,[model(p,{priority:'info',replacement:null})]);
  assert.equal(out.findings[0].priority,'warning');assert.equal(out.findings[0].replacement,'Для\u00a0кого');
});
test('a duplicate informational row cannot override an already accepted executor decision',()=>{
  const p=prepared(),conflict=amountConflict(p),first=model(p),out=result(p,[first,conflict]);
  assert.equal(out.findings[0].priority,'warning');assert.equal(out.findings[0].replacement,'25\u202f000');
  assert(out.coverageGaps.some(g=>g.includes('повторных')));
});
test('legacy contextual info still uses its existing formal merge',()=>{
  const p=prepared(),row=amountConflict(p);delete p.request.original;
  const out=result(p,[row]);assert.equal(out.findings[0].priority,'warning');assert.equal(out.findings[0].replacement,'25\u202f000');
});

test('original transport supplies exact checker refs in all buckets without mutating checker output',()=>{
  const p=prepared();
  p.request.checks.hygiene.push({node:'a',rule:'гигиена/роль',severity:'ℹ️',type:'Гигиена макета',text:'Для кого',write:'Уточнить роль'});
  p.request.checks.model_candidates.push({node:'a',rule:'глоссарий/кнопки',context:'онбординг',write:'Дальше'});
  const before=structuredClone(p.request),sent=JSON.parse(ux.buildInvocation(p.request).input);
  for(const kind of ['findings','model_candidates','hygiene'])for(const [i,check]of sent.checks[kind].entries()){
    assert.deepEqual(check.source,{path:check.rule.startsWith('глоссарий/')?'scripts/glossary.csv':'scripts/check.py',ruleId:check.rule});
    const {source,...raw}=check;assert.deepEqual(raw,before.checks[kind][i]);
  }
  assert.deepEqual(sent.checks.stats,before.checks.stats);
  assert.deepEqual(p.request,before);
});
test('copying supplied source retains the original primary group and full Unicode replacement',()=>{
  const p=prepared(),sent=JSON.parse(ux.buildInvocation(p.request).input);
  const out=result(p,[model(p,{sources:[sent.checks.findings[0].source]})]);
  assert.equal(out.findings.length,1);assert.equal(out.findings[0].primaryGroup.label,'Неразрывные пробелы');
  assert.equal(out.findings[0].replacement,'Для\u00a0кого');assert.equal(out.coverage.status,'complete');
  assert.deepEqual(out.coverageGaps,[]);
});
test('a verified pure checker echo keeps the group chosen by the original executor',()=>{
  const p=prepared(),out=result(p,[model(p)]);
  assert.equal(out.findings[0].group,'Неразрывные пробелы');assert.equal(out.findings[0].primaryGroup.label,'Неразрывные пробелы');
  assert.equal(out.findings[0].replacement,p.request.checks.findings[0].fixed_text);
  assert.equal(out.findings[0].bulkApplicable,true);
});
test('narrow no-break spaces and all monetary digits survive a full checker proposal',()=>{
  const p=prepared();p.request.texts[0].text='10000 ₽';p.request.texts[0].role='amount';
  Object.assign(p.request.checks.findings[0],{text:'10000 ₽',fixed_text:'10\u202f000\u202f₽',write:'Узкие неразрывные пробелы в сумме',operation_ids:['other-autofix']});
  const out=result(p,[model(p,{group:'Знаки валют'})]);
  assert.equal(out.findings[0].replacement,'10\u202f000\u202f₽');
  assert.equal(out.findings[0].replacement.replace(/\u202f/g,''),'10000₽');
  assert.equal(out.findings[0].primaryGroup.label,'Знаки валют');assert.equal(out.findings[0].bulkApplicable,false);
});
test('additional mechanical operation does not split a supplied primary group or reuse another layer text',()=>{
  const p=prepared();
  p.request.texts.push({...p.request.texts[0],node:'b',text:'Для  клиента',documentOrder:1});
  p.request.checks.findings.push({...p.request.checks.findings[0],node:'b',text:'Для  клиента',fixed_text:'Для\u00a0клиента',operation_ids:['collapse-inner-spaces','nbsp-after-short-word']});
  const out=result(p,[model(p),model(p,{nodeId:'b',replacement:'Для\u00a0клиента'})]);
  assert.equal(out.findings.length,2);assert.equal(out.findings[0].groupKey,out.findings[1].groupKey);
  assert.deepEqual(out.findings.map(row=>row.replacement),['Для\u00a0кого','Для\u00a0клиента']);
  assert.deepEqual(out.coverageGaps,[]);
});
test('merging hygiene preserves the full proposal, highest priority, primary group and both sources',()=>{
  const p=prepared();p.request.checks.hygiene.push({node:'a',rule:'гигиена/роль',severity:'ℹ️',type:'Гигиена макета',text:'Для кого',write:'Уточнить роль'});
  const out=result(p,[model(p,{sources:[{path:'scripts/check.py',ruleId:'гайд/автоисправления'},{path:'scripts/check.py',ruleId:'гигиена/роль'}]})]);
  const row=out.findings[0];assert.equal(out.findings.length,1);assert.equal(row.priority,'warning');
  assert.equal(row.primaryGroup.label,'Неразрывные пробелы');assert.equal(row.replacement,'Для\u00a0кого');
  assert(row.message.includes('Уточнить роль'));assert.equal(row.sources.length,2);
});
test('rejected Markdown citation does not become accepted provenance or a fabricated group',()=>{
  const p=prepared(),out=result(p,[model(p,{sources:[{path:'references/guide.md',ruleId:'гайд/автоисправления'}]})]);
  assert.equal(out.findings.length,1);assert.equal(out.findings[0].primaryGroup,null);
  assert.deepEqual(out.findings[0].sources,[{path:'scripts/check.py',ruleId:'гайд/автоисправления'}]);
  assert.equal(out.coverage.status,'partial');assert(out.coverageGaps.includes('Замечаний без подтверждённой ссылки на правило: 1.'));
  assert(out.coverageGaps.includes('Группа для слоя a не подтверждена: строка с источником правила отклонена.'));
  assert(!out.coverageGaps.some(text=>text.includes('Исполнитель не передал')));
});
test('no model row keeps the formal finding but reports an actually missing primary group',()=>{
  const out=result(prepared(),[]);
  assert.equal(out.findings.length,1);assert.equal(out.findings[0].replacement,'Для\u00a0кого');
  assert.equal(out.findings[0].primaryGroup,null);assert.equal(out.coverage.status,'partial');
  assert(out.coverageGaps.includes('Не получена основная группа для формального замечания слоя a.'));
  assert(!out.coverageGaps.some(text=>text.includes('источником правила отклонена')));
});
test('unknown rules, paths and wrong-node references remain untrusted',()=>{
  for(const change of [{sources:[{path:'scripts/check.py',ruleId:'invented'}]},
    {sources:[{path:'unknown.md',ruleId:'гайд/автоисправления'}]},
    {nodeId:'b'}]){
    const p=prepared();p.request.texts.push({...p.request.texts[0],node:'b',text:'Готово'});
    const out=result(p,[model(p,{replacement:'Недоказанный вариант',...change})]);
    assert.equal(out.findings.length,1);assert.equal(out.findings[0].nodeId,'a');
    assert.equal(out.findings[0].replacement,'Для\u00a0кого');assert.equal(out.findings[0].primaryGroup,null);
    assert.equal(out.coverage.status,'partial');
  }
});
test('a contextual finding without any grounded source still fails when no formal fallback exists',()=>{
  const p=prepared(),row=model(p,{sources:[{path:'unknown.md',ruleId:'Unknown'}]});p.request.checks.findings=[];
  assert.throws(()=>result(p,[row]),e=>e.code==='UX_WRITER_RESPONSE_INVALID'&&e.details.reason==='unverified-sources');
});
test('a genuinely missing group on a model row is not invented by the adapter',()=>{
  const p=prepared(),row=model(p);delete row.group;
  assert.throws(()=>result(p,[row]),e=>e.code==='UX_WRITER_RESPONSE_INVALID'&&e.details.reason==='missing-primary-group');
});
test('contextual contribution remains individual even when the final text matches a mechanical fix',()=>{
  const p=prepared(),out=result(p,[model(p,{sources:[{path:'references/rules.md',ruleId:'Контекст'}]})]);
  assert.equal(out.findings[0].replacement,'Для\u00a0кого');assert.equal(out.findings[0].bulkApplicable,false);
});
test('legacy result shape and mechanical evidence are unaffected',()=>{
  const p=prepared();delete p.request.original;delete p.request.checkerSource;delete p.request.glossarySource;
  const out=result(p,[]);assert.equal(out.findings.length,1);assert.equal(out.findings[0].replacement,'Для\u00a0кого');
  assert.equal(out.findings[0].bulkApplicable,true);assert(!Object.hasOwn(out.findings[0],'primaryGroup'));
  assert(!Object.hasOwn(out,'screenFindings'));assert(!Object.hasOwn(out,'coverage'));
});
