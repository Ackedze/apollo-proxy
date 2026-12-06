'use strict';
const {readFileSync}=require('node:fs');
const {compileLegacyComponents}=require('../src/audit-data/policies/liquid-glass');

const args=process.argv.slice(2);
const updateMigration=args[0]==='--migration';
const [pagesPath]=updateMigration?args.splice(0,2).slice(1):[];
const [policyPath,...indexPaths]=args;
if(!policyPath||!indexPaths.length||updateMigration&&(!pagesPath||indexPaths.length!==1)){
 console.error('Usage: node scripts/build-liquid-glass-pages-registry.js [--migration EXISTING-PAGES.json] POLICY.json ATHENA-INDEX.json [ATHENA-INDEX.json ...]');
 process.exit(1);
}
const schemaVersion='apollo.liquid-glass-pages.v1';
const policy=JSON.parse(readFileSync(policyPath,'utf8'));
const registries=new Map();
let migrationIndexDataId;
if(updateMigration){
 const existing=JSON.parse(readFileSync(pagesPath,'utf8'));
 if(existing?.schemaVersion!==schemaVersion||!existing.registries||typeof existing.registries!=='object'||Array.isArray(existing.registries))throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');
 for(const [id,registry] of Object.entries(existing.registries)){
  if(!/^[a-f0-9]{64}$/.test(id)||registry?.sourceIndexDataId!==id)throw Error('AUDIT_LIQUID_GLASS_DATA_INVALID');
  registries.set(id,registry);
 }
}
for(const file of indexPaths){
 const bytes=readFileSync(file);
 let registry=compileLegacyComponents(bytes,policy);
 if(updateMigration){
  const {compileLiquidGlassMigration}=require('../src/audit-data/liquid-glass-migration');
  registry=compileLiquidGlassMigration(registry,bytes,require('../src/audit-data/policies/liquid-glass-migration.json'));
  migrationIndexDataId=registry.sourceIndexDataId;
 }
 registries.set(registry.sourceIndexDataId,registry);
}
const snapshot={schemaVersion,registries:Object.fromEntries(Array.from(registries).sort(([a],[b])=>a.localeCompare(b)))};
if(migrationIndexDataId)snapshot.migrationIndexDataId=migrationIndexDataId;
const output=JSON.stringify(snapshot,null,2)+'\n';
if(Buffer.byteLength(output)>1024*1024)throw Error('AUDIT_LIQUID_GLASS_REGISTRY_TOO_LARGE');
process.stdout.write(output);
