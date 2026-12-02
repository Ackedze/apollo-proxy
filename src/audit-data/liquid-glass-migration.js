'use strict';
const fs=require('node:fs/promises');
const p=require('./protocol');
const properties=name=>Object.fromEntries(name.split(', ').filter(part=>part.includes('=')).map(part=>{const i=part.indexOf('=');return [part.slice(0,i).trim(),part.slice(i+1).trim()];}));
async function attachLiquidGlassMigration(registry,reader,file){
 const bytes=await fs.readFile(file);
 if(bytes.length>1024*1024)p.fail('AUDIT_LIQUID_GLASS_MIGRATION_INVALID');
 let supplement;try{supplement=JSON.parse(bytes);}catch{p.fail('AUDIT_LIQUID_GLASS_MIGRATION_INVALID');}
 return compileLiquidGlassMigration(registry,await reader.compactIndex(),supplement);
}
// An optional replacement map must not take the already validated audit registry down.
async function readLiquidGlassMigration(registry,reader,file){
 let reason='not-configured';
 if(file)try{return await attachLiquidGlassMigration(registry,reader,file);}catch(error){
  reason=error.code==='ENOENT'?'missing':error.code==='AUDIT_LIQUID_GLASS_MIGRATION_CATALOG_MISMATCH'?'catalog-mismatch':error.code==='AUDIT_LIQUID_GLASS_MIGRATION_INVALID'||error instanceof TypeError||error instanceof SyntaxError?'invalid':'unavailable';
 }
 const result=Object.assign({},registry,{migrationAvailability:{status:'unavailable',reason}});
 delete result.registryId;delete result.policySource;delete result.policySha256;
 result.registryId=p.sha(JSON.stringify(result));
 result.policySource=registry.policySource;result.policySha256=registry.policySha256;
 return result;
}
function compileLiquidGlassMigration(registry,indexBytes,supplement){
 p.validateCompactIndex(indexBytes);
 const index=JSON.parse(indexBytes);
 if(index.dataId!==registry.sourceIndexDataId)p.fail('AUDIT_DATA_PACKAGE_CHANGED');
 if(supplement?.schemaVersion!=='apollo.liquid-glass-migration.v1')p.fail('AUDIT_LIQUID_GLASS_MIGRATION_INVALID');
 const catalog=JSON.parse(JSON.stringify(supplement.catalog)),rows=index.payload.components.rows;
 const sources=new Map(index.payload.sources.sources.map(s=>[s.id,s]));
 const fail=()=>p.fail('AUDIT_LIQUID_GLASS_MIGRATION_CATALOG_MISMATCH');
 for(const group of ['targets','sources','dependencies','legacyDependencies']){
  if(!Array.isArray(catalog[group]))fail();
  for(const family of catalog[group])resolve(family,group==='targets');
 }
 resolve(catalog.resultScreen,true);
 function resolve(family,target){
  if(!family||!Array.isArray(family.variants))fail();
  const row=rows[family.key];
  if(target){
   if(row?.type!=='component'||row.conflicts?.length||!row.sources?.length)fail();
   const origins=row.sources.map(id=>sources.get(id));
   if(origins.some(s=>!s||s.fileKey!==origins[0].fileKey))fail();
   family.name=row.name;family.fileKey=origins[0].fileKey;family.catalogDefaultKey=row.defaultVariant;
  }
  for(const variant of family.variants){
   const entry=rows[variant.key];
   if(target&&!variant.fromCatalog)fail();
   if(variant.fromCatalog){
    if(entry?.type!=='variant'||entry.componentKey!==family.key||entry.conflicts?.length)fail();
    variant.name=entry.name;variant.properties=properties(entry.name);delete variant.fromCatalog;
   }else if(entry&&entry.componentKey&&entry.componentKey!==family.key)fail();
   for(const [name,value] of Object.entries(variant.properties||{})){
    const definition=family.definitions?.[name];
    if(target&&(!definition||definition.type!=='VARIANT'||!definition.variantOptions?.includes(value)))fail();
   }
  }
 }
 const key=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
 const scope=catalog.scope;
 if(!scope||!Array.isArray(scope.excludedFamilies)||!scope.excludedFamilies.every(key)||!Array.isArray(scope.protectedFiles)||!scope.protectedFiles.every(v=>typeof v==='string')||!scope.resultScreen||!key(scope.resultScreen.familyKey)||!['glassProperty','presetProperty'].every(k=>typeof scope.resultScreen[k]==='string')||!Array.isArray(scope.resultScreen.navigationBarKeys)||!scope.resultScreen.navigationBarKeys.every(key)||!Array.isArray(scope.nameRules))fail();
 for(const rule of scope.nameRules)if(!rule||!key(rule.sourceKey)||!['names','excludeInstanceNames'].every(k=>Array.isArray(rule[k])&&rule[k].every(v=>typeof v==='string'))||!['reason','sourceFamily'].every(k=>typeof rule[k]==='string'))fail();
 if(catalog.resultScreen.key!==scope.resultScreen.familyKey)fail();
  if(catalog.tabbarSignatures){
   const rules=catalog.tabbarRules,signatures=catalog.tabbarSignatures;
   if(!rules||!key(rules.legacyFamilyKey)||!key(rules.selectedTabFamilyKey)||!catalog.targets.some(f=>f.id===rules.targetFamilyId)||!rules.presets||!Object.keys(rules.presets).length||!Array.isArray(rules.defaults)||rules.defaults.length>32)fail();
   for(const preset of Object.values(rules.presets))if(typeof preset!=='string'||!Array.isArray(signatures[preset])||!signatures[preset].length)fail();
   for(const rule of rules.defaults)if(!rule||!key(rule.iconKey)||!key(rule.iconSetKey)||!['label','targetLabel'].every(k=>typeof rule[k]==='string'&&rule[k].trim().length&&rule[k].length<=200)||rule.preset!==undefined&&!Array.isArray(signatures[rule.preset]))fail();
  }
 if(catalog.patterns!==undefined){
  if(!Array.isArray(catalog.patterns)||catalog.patterns.length>1)fail();
  for(const rule of catalog.patterns){
   if(rule.kind!=='blur-footer'||rule.ruleId!=='apollo.liquid-glass.blur-footer'||rule.source?.key!=='glassy:legacy-footer'||rule.target?.key!=='glassy:blur-footer'||rule.target?.structural!==true||!rule.frameNames?.length||!rule.fills?.Light?.length||!rule.fills?.Dark?.length)fail();
   if(!catalog.targets.some(f=>f.id===rule.keyboardFamilyId))fail();
  }
 }
 const result=Object.assign({},registry,{scope:catalog.scope,migration:{schemaVersion:supplement.schemaVersion,catalog}});
 delete result.registryId;delete result.policySource;delete result.policySha256;
 result.registryId=p.sha(JSON.stringify(result));
 result.policySource=registry.policySource;result.policySha256=registry.policySha256;
 return result;
}
module.exports={attachLiquidGlassMigration,compileLiquidGlassMigration,readLiquidGlassMigration};
