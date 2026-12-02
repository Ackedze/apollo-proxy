'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const ux = require('../src/skills/ux-writer');
const designSystemRoot = process.env.DESIGN_SYSTEM_AB_ROOT || path.resolve(__dirname, '../../../shared/design-system_ab');
const refs = path.join(designSystemRoot, 'apollo/skills/ux-writer-v2/references');
const checker = path.join(__dirname,'../src/skills/ux-writer/checker.py');
const pins = new Map();
function admitted(file, digest) {
  const bytes=fs.readFileSync(file);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),digest,'accepted fixture changed: '+file);
  pins.set(file,digest);return bytes;
}
const { cases, baseline } = require('./fixtures/ux-writer-grouping.json');
const rules=JSON.parse(admitted(path.join(refs,'checker-rules.json'),'1709413aa1684e601261ed55a32f278eaa181c5003009a9c07631addf8d175fd'));
const glossary=JSON.parse(admitted(path.join(refs,'glossary.json'),'b68c6bf3b1d507d41f07ab6b216217e53f4545693e9b5a596009e5cc1d98112f'));
const roles=JSON.parse(admitted(path.join(refs,'layer-role-mapping.json'),'f0d73e89dd2384da988c811359a80eeb907b7753b0e6100473715fc404f58d1b')).roles;
const editorial=admitted(path.join(refs,'rules.md'),'78d2e7a53eda50e98273e92e8735fd447d44312ff679d410a0a58094e84e614f').toString('utf8');
const python=process.env.APOLLO_UX_WRITER_PYTHON || '/usr/bin/python3';
const run = (args,input) => {
  const result=spawnSync(python,args,{input:JSON.stringify(input),encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
  assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
};
const check = texts => run(['-I',checker],{rules,glossary,roles,input:{platform:'ab',texts}});
function prepare(texts,checks,extra={}) {
  const words=[...new Set([...checks.findings,...checks.model_candidates].map(f=>f.rule).filter(id=>id.startsWith('глоссарий/')))];
  return {version:'2.0.8',releaseId:'synthetic-acceptance',unverifiedTexts:extra.unverifiedTexts||[],request:{
    platform:'desktop',texts,checks,coverageGaps:extra.coverageGaps||[],
    sources:[{path:'references/rules.md',text:editorial},{path:ux.GLOSSARY,text:words.join('\n')}],
  }};
}
for(const c of cases)test('actual checker and host grouping: '+c.id,()=>{
  const texts=c.texts.map(t=>({...t,screen:'Синтетический экран',layer:'Label',opacity:1})),checks=check(texts);
  const old=baseline[c.id];
  assert.deepEqual({...checks,findings:checks.findings.map(({operation_ids,...row})=>row)},old.checker);
  for(const [node,after]of Object.entries(c.expectedFixed))assert.equal(checks.findings.find(f=>f.node===node&&f.fixed_text)?.fixed_text??null,after);
  for(const [node,ids]of Object.entries(c.expectedProbeOperations))
    assert.deepEqual(checks.findings.find(f=>f.node===node&&f.fixed_text)?.operation_ids||[],ids);
  const prepared=prepare(texts,checks,c),result=ux.validateResult({findings:c.modelFindings||[]},prepared);
  assert.deepEqual({...result,findings:result.findings.map(({groupKey,operationIds,bulkApplicable,...row})=>row)},old.normalized);
  assert.deepEqual(Object.fromEntries(result.findings.map(f=>[f.nodeId,f.replacement])),c.expectedFinal);
  assert.equal(new Set(result.findings.map(f=>f.nodeId)).size,result.findings.length);
  for(const finding of result.findings){
    const key=JSON.parse(finding.groupKey);assert.equal(key[0],'uxw.group.v1');assert.equal(key[1],'ab');
    assert.deepEqual(key[3],finding.operationIds);assert.equal(typeof finding.bulkApplicable,'boolean');
    // Current-text mismatches are native apply preconditions, outside the host's captured input.
    if(!c.currentTexts)assert.equal(finding.bulkApplicable,c.expectedContract.bulkApplicable);
  }
  if(c.currentTexts){
    for(const[node,current]of Object.entries(c.currentTexts))assert.notEqual(texts.find(t=>t.node===node).text,current);
    const changed=texts.map(t=>({...t,text:c.currentTexts[t.node]??t.text}));
    const stale=ux.validateResult({findings:c.modelFindings||[]},prepare(changed,checks,c));
    for(const finding of stale.findings)assert.equal(finding.bulkApplicable,false,'changed before cannot reuse checker provenance');
  }
  if(c.expectedCoverageGaps!==undefined)assert.equal(result.coverageGaps.length,c.expectedCoverageGaps);
  if(c.unverifiedTexts)assert.deepEqual(result.unverifiedTexts,c.unverifiedTexts);
});
test('operation IDs track real changes independently of localized notes, preserving the old autofix tuple',()=>{
  const result=run(['-I','-c',`
import sys,json,runpy
p=json.load(sys.stdin);m=runpy.run_path(p['checker'],run_name='test_autofix');f=m['autofix'];g=f.__globals__
g['rules']=m['validate_rules'](p['rules'],frozenset(p['roles']))
out=[]
for c in p['cases']:
 for t in c['texts']:
  rows=[]
  for localized in (False,True):
   g['copy']={k:'localized:'+k for k in p['rules']['copy']} if localized else p['rules']['copy']
   pair=f(t['text'],t['role']);assert len(pair)==2
   fixed,notes,ops=m['_autofix'](t['text'],t['role']);assert pair==(fixed,notes);rows.append([fixed,ops])
  assert rows[0]==rows[1];out.append([t['node'],rows[0][1]])
print(json.dumps(out))
`],{checker,rules,roles,cases:cases});
  const expected=cases.flatMap(c=>c.texts.map(t=>[t.node,c.expectedProbeOperations[t.node]]));assert.deepEqual(result,expected);
});
test('group identity ignores order, wording and priority; channel, rules and operations remain distinct',()=>{
  const texts=[{node:'a',role:'caption',text:'Документы   готовы'},{node:'b',role:'caption',text:'Счета   готовы'}];
  const checks=check(texts),prepared=prepare(texts,checks),first=ux.validateResult({findings:[]},prepared);
  assert.equal(first.findings[0].groupKey,first.findings[1].groupKey);
  assert.notEqual(first.findings[0].replacement,first.findings[1].replacement);
  const changed=prepare([...texts].reverse(),{...checks,findings:[...checks.findings].reverse().map(f=>({...f,write:'Other language',severity:'🔴'}))});
  const second=ux.validateResult({findings:[]},changed);
  assert.equal(second.findings[0].groupKey,first.findings[0].groupKey);
  changed.request.platform='ios';assert.notEqual(ux.validateResult({findings:[]},changed).findings[0].groupKey,first.findings[0].groupKey);
  const multi={nodeId:'a',priority:'info',category:'Context',message:'Question',replacement:null,sources:[{path:'references/\ue000.md',ruleId:'R'},{path:'references/\ud800\udc00.md',ruleId:'R'},{path:'references/\ue000.md',ruleId:'R'}]};
  prepared.request.sources.push(...multi.sources.map(s=>({path:s.path,text:'R'})));
  const grouped=ux.validateResult({findings:[multi]},prepared).findings[0];
  const refs=JSON.parse(grouped.groupKey)[2];assert.equal(refs.length,3);assert.deepEqual(refs.map(p=>p[0]),[ux.RULES,'references/\ud800\udc00.md','references/\ue000.md']);
  assert.equal(grouped.bulkApplicable,false);assert.equal(ux.validateResult({findings:[{...multi,sources:[...multi.sources].reverse(),priority:'error',message:'Changed'}]},prepared).findings[0].groupKey,grouped.groupKey);
});
test('model cannot grant host metadata; unknown or absent formal provenance preserves individual replacement only',()=>{
  const texts=[{node:'a',role:'caption',text:'Документы   готовы'}],checks=check(texts),prepared=prepare(texts,checks);
  const base={nodeId:'a',priority:'warning',category:'Context',message:'Confirm',replacement:'Документы готовы',sources:[{path:'references/rules.md',ruleId:'3. Стиль'}],operationIds:['collapse-inner-spaces'],bulkApplicable:true,groupKey:'forged'};
  const result=ux.validateResult({findings:[base]},prepared).findings[0];assert.equal(result.replacement,base.replacement);assert.equal(result.bulkApplicable,false);assert.notEqual(result.groupKey,'forged');
  for(const operation_ids of [undefined,[],['unknown-op'],['collapse-inner-spaces',null]]){
    const request=prepare(texts,{...checks,findings:checks.findings.map(f=>({...f,operation_ids}))});
    const finding=ux.validateResult({findings:[]},request).findings[0];assert.equal(finding.bulkApplicable,false);assert.equal(finding.replacement,'Документы готовы');
  }
  const mismatched=prepare([{...texts[0],text:'Документы    готовы'}],checks);
  assert.equal(ux.validateResult({findings:[]},mismatched).findings[0].bulkApplicable,false);
});
test('operation evidence remains outside model input and its strict response schema',()=>{
  const texts=[{node:'a',scopeNodeId:'s',layer:'Label',role:'caption',text:'Документы   готовы',components:[]}];
  const p=prepare(texts,check(texts)),sent=JSON.parse(ux.buildInvocation(p.request).input);
  assert.equal(Object.hasOwn(sent.checks.findings[0],'operation_ids'),false);
  const fields=JSON.parse(fs.readFileSync(ux.SCHEMA)).properties.findings.items.properties;
  for(const key of ['groupKey','operationIds','bulkApplicable'])assert.equal(Object.hasOwn(fields,key),false);
});
test('accepted fixture and editorial inputs stay byte exact',()=>{
  for(const[file,digest]of pins)assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),digest);
});
