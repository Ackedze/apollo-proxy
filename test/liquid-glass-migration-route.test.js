'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {fixture,loadApollo}=require('./audit-data.test');
const {mountAuditDataRoutes}=require('../src/audit-data/service');
const {compileLegacyComponents}=require('../src/audit-data/policies/liquid-glass');
const {data}=require('../../../projects/Apollo/tests/fixtures/v3-audit-compact-index.cjs');
const p=require('../src/audit-data/protocol');

test('the bundled map is tried by default and incompatible maps preserve the audit registry',async t=>{
 const f=await fixture(t),index=structuredClone(data),key='d'.repeat(40),variant='a'.repeat(40);
 index.payload.sources.sources[0].fileKey='SyntheticLibrary';index.payload.components.rows[key].platforms=['iOS'];index.dataId=p.sha(JSON.stringify(index.payload));
 const bytes=Buffer.from(JSON.stringify(index));await f.write(f.designRoot,p.COMPACT_INDEX,bytes.toString());
 const policy={schemaVersion:1,platform:'iOS',families:[{key,name:'Fixture',fileKey:'SyntheticLibrary',allowLocalSupplement:false}]};
 await f.write(f.designRoot,'JSONS/apollo/policies/liquid-glass.json',policy);
 const built=await f.build(),base=compileLegacyComponents(bytes,policy),file=path.join(f.root,'migration.json');
 const family={id:'1:1',key,definitions:{Size:{type:'VARIANT',defaultValue:'40',variantOptions:['40']}},variants:[{key:variant,id:'1:2',fromCatalog:true}]};
 const scope={excludedFamilies:[],protectedFiles:[],nameRules:[],resultScreen:{familyKey:key,glassProperty:'Glass',presetProperty:'Preset',navigationBarKeys:[]}};
 const supplement={schemaVersion:'apollo.liquid-glass-migration.v1',catalog:{scope,targets:[family],sources:[],dependencies:[],legacyDependencies:[],resultScreen:structuredClone(family)}};
 const {readLiquidGlassRegistry,evaluateLiquidGlass}=loadApollo('liquid-glass.ts');
 async function call(overrideFile){
  const routes=new Map();mountAuditDataRoutes({get:(route,handler)=>routes.set(route,handler)},{knowledgeRoot:built.packageRoot,liquidGlassMigrationFile:overrideFile});
  const reply={status:200,body:null};await routes.get('/v1/audit-data/legacy-components')({query:{}},{set(){},status(value){reply.status=value;return this;},json(value){reply.body=value;}});return reply;
 }
 // The production map cannot match this synthetic catalog. That proves it was loaded
 // without any per-user setting while also exercising the compatibility guard.
 for(const overrideFile of [undefined,'']){
  const reply=await call(overrideFile);
  assert.equal(reply.status,200);
  assert.deepEqual(reply.body.families,base.families);
  assert.deepEqual(reply.body.migrationAvailability,{status:'unavailable',reason:'catalog-mismatch'});
  await readLiquidGlassRegistry(reply.body,index.dataId,()=>{});
 }
 const cases=[['missing',null],['invalid','{broken'],['invalid',JSON.stringify({schemaVersion:'apollo.liquid-glass-migration.v1'})],['catalog-mismatch',JSON.stringify(Object.assign({},supplement,{catalog:Object.assign({},supplement.catalog,{targets:[Object.assign({},family,{key:'9'.repeat(40)})]})}))],['catalog-mismatch',JSON.stringify(Object.assign({},supplement,{catalog:Object.assign({},supplement.catalog,{scope:null})}))]];
 for(const [reason,text] of cases){
  if(text!==null)await fs.writeFile(file,text);
  const reply=await call(file);assert.equal(reply.status,200);assert.deepEqual(reply.body.families,base.families);assert.equal(reply.body.sourceIndexDataId,index.dataId);
  assert.equal(reply.body.migration,undefined);assert.deepEqual(reply.body.migrationAvailability,{status:'unavailable',reason});assert(!JSON.stringify(reply.body).includes(f.root));
  const parsed=await readLiquidGlassRegistry(reply.body,index.dataId,()=>{});
  assert.equal((await evaluateLiquidGlass({type:'INSTANCE',name:'Renamed',variantProperties:{}},{key:variant,parent:{type:'COMPONENT_SET',key}},parsed,'iOS')).status,'violation');
  const tampered=structuredClone(reply.body);tampered.migrationAvailability.reason='unavailable';if(reason!=='unavailable')await assert.rejects(readLiquidGlassRegistry(tampered,index.dataId,()=>{}),/DATA_INVALID/);
 }
 await fs.writeFile(file,JSON.stringify(supplement));
 const valid=await call(file);assert.equal(valid.status,200);assert.deepEqual(valid.body.families,base.families);assert.equal(valid.body.migrationAvailability,undefined);assert.equal(valid.body.migration.catalog.targets[0].key,key);
 await readLiquidGlassRegistry(valid.body,index.dataId,()=>{});
 // Base package corruption must remain fatal, even with a configured map.
 await fs.appendFile(path.join(built.packageRoot,p.PACKAGED_COMPACT_INDEX),' ');
 assert.deepEqual(await call(file),{status:409,body:{error:'AUDIT_DATA_ASSET_MISMATCH'}});
});
