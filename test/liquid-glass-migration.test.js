'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileLiquidGlassMigration}=require('../src/audit-data/liquid-glass-migration');
const p=require('../src/audit-data/protocol');
const {data}=require('../../../projects/Apollo/tests/fixtures/v3-audit-compact-index.cjs');
function fixture(){
 const index=structuredClone(data),key='d'.repeat(40),variant='a'.repeat(40);
 index.payload.sources.sources[0].fileKey='SyntheticLibrary';index.dataId=p.sha(JSON.stringify(index.payload));
 const family={id:'1:1',key,definitions:{Size:{type:'VARIANT',defaultValue:'40',variantOptions:['40']}},variants:[{key:variant,id:'1:2',fromCatalog:true}]};
 const scope={excludedFamilies:[],protectedFiles:[],nameRules:[],resultScreen:{familyKey:key,glassProperty:'Glass',presetProperty:'Preset',navigationBarKeys:[]}};
 const supplement={schemaVersion:'apollo.liquid-glass-migration.v1',catalog:{scope,targets:[family],sources:[],dependencies:[],legacyDependencies:[],resultScreen:structuredClone(family)}};
 const registry={schemaVersion:'apollo.legacy-components.v1',sourceIndexDataId:index.dataId,platform:'iOS',families:[{key,name:'Fixture',variantKeys:[variant]}],registryId:'old',policySource:'package'};
 const compile=()=>compileLiquidGlassMigration(registry,Buffer.from(JSON.stringify(index)),supplement);
 return {index,registry,supplement,compile,variant,key};
}
test('migration reuses catalog names, properties and file identity and pins exceptions in the same registry hash',()=>{
 const f=fixture(),value=f.compile(),family=value.migration.catalog.targets[0];
 assert.equal(family.fileKey,'SyntheticLibrary');assert.equal(family.name,'[D][Corporate] Button');assert.deepEqual(family.variants[0].properties,{Size:'40'});
 assert.deepEqual(value.scope,value.migration.catalog.scope);
 const body=Object.assign({},value);delete body.registryId;delete body.policySource;delete body.policySha256;assert.equal(value.registryId,p.sha(JSON.stringify(body)));
 f.supplement.catalog.scope.excludedFamilies.push('9'.repeat(40));assert.notEqual(f.compile().registryId,value.registryId);
});
test('migration refuses a different data revision, missing or reassigned target, and incompatible definitions',()=>{
 for(const change of [f=>f.registry.sourceIndexDataId='0'.repeat(64),f=>delete f.index.payload.components.rows[f.variant],f=>f.index.payload.components.rows[f.variant].componentKey='e'.repeat(40),f=>f.supplement.catalog.targets[0].definitions.Size.variantOptions=['50']]){
  const f=fixture();change(f);f.index.dataId=p.sha(JSON.stringify(f.index.payload));
  assert.throws(f.compile,/AUDIT_/);
 }
});

test('Proxy ships a structural footer pattern separately from component families and pins its Dark appearance',()=>{
 const f=fixture(),pattern=structuredClone(require('../src/audit-data/policies/liquid-glass-migration.json').catalog.patterns[0]);pattern.keyboardFamilyId='1:1';f.supplement.catalog.patterns=[pattern];
 const before=f.compile();assert.equal(before.migration.catalog.patterns[0].source.family,'blur-footers');assert.equal(before.migration.catalog.patterns[0].target.structural,true);assert.equal(before.migration.catalog.targets.length,1);assert.equal(before.families.length,f.registry.families.length);
 pattern.fills.Dark[0].opacity=.8;assert.notEqual(f.compile().registryId,before.registryId);pattern.keyboardFamilyId='missing';assert.throws(f.compile,/CATALOG_MISMATCH/);
});

test('TabBar exceptions come from Proxy and participate in the registry hash',()=>{
 const f=fixture(),rules=structuredClone(require('../src/audit-data/policies/liquid-glass-migration.json').catalog.tabbarRules);
 rules.targetFamilyId='1:1';f.supplement.catalog.tabbarRules=rules;f.supplement.catalog.tabbarSignatures={Default:[{label:'One'}],LPR:[{label:'One'}],Holding:[{label:'One'}]};
 const before=f.compile();assert.deepEqual(before.migration.catalog.tabbarRules,rules);
 rules.defaults[0].targetLabel='Changed';assert.notEqual(f.compile().registryId,before.registryId);
 rules.defaults[0].iconKey='invalid';assert.throws(f.compile,/CATALOG_MISMATCH/);
 delete f.supplement.catalog.tabbarRules;assert.throws(f.compile,/CATALOG_MISMATCH/);
});
