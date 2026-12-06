'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const editorial=require('../src/skills/editorial'),authority=require('../src/skills/editorial/authorization');
const data=require('../src/data-release'),trust=require('../src/skills/editorial/trusted-issuers.json');
const {authorize}=require('../scripts/authorize-editorial-profile');
const source=process.env.APOLLO_EDITORIAL_PACKAGE_SOURCE;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function put(root,file,bytes){const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);}
function fixture(t){
  assert(source,'APOLLO_EDITORIAL_PACKAGE_SOURCE must name the accepted current data package.');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-editorial-auth-')));
  const keys=crypto.generateKeyPairSync('ed25519'),issuer={id:'fixture-'+crypto.randomUUID(),profiles:Object.keys(authority.PROFILES),publicKey:keys.publicKey.export({type:'spki',format:'pem'})};
  trust.issuers.push(issuer);
  t.after(()=>{trust.issuers.splice(trust.issuers.indexOf(issuer),1);fs.rmSync(root,{recursive:true,force:true});});
  const runtime=path.join(root,'runtime');put(runtime,'runtime.cjs','// fixture');
  const rt={schemaVersion:data.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:10,sha256:sha('// fixture')}]};
  rt.id=data.idOf(rt);put(runtime,'portable-runtime.json',JSON.stringify(rt));
  function make(name,revision){
    const release=path.join(root,name),files=[],descriptors=[];
    const add=(file,bytes)=>{put(release,file,bytes);files.push({file,bytes:bytes.length,sha256:sha(bytes)});};
    for(const [id,p]of Object.entries(authority.PROFILES)){
      const entry=id==='ux-writer-v2'?editorial.upstream.skills['ux-writer']:editorial.editions.skills[p.skill];
      const pins=[...entry.files,...entry.code],prefix='skills/'+id+'/';
      for(const pin of pins){
        const input=p.code.includes(pin.path)&&id==='ux-writer-v2'?path.join(__dirname,'../src/skills/editorial/upstream/ux-writer',pin.path):path.join(source,prefix,pin.path);
        const bytes=fs.readFileSync(input);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);add(prefix+pin.path,bytes);
      }
      const descriptor={schemaVersion:authority.SCHEMA,id,version:entry.version||(id==='ux-writer-v2'?'2.0.10':null),name:p.skill,description:'Pinned fixture',executorId:p.executor,
        upstream:{repository:'https://github.com/nkichigin/figma-skills',revision:revision||(entry.revision||(id==='ux-writer-v2'?editorial.upstream:editorial.editions).revision),skill:p.skill},
        files:pins,compatibility:{profile:p.profile,runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash}};
      const signed=authorize({descriptor,root:path.join(release,prefix),issuer:issuer.id,privateKey:keys.privateKey.export({type:'pkcs8',format:'pem'})});
      descriptors.push(signed);add(prefix+'manifest.json',Buffer.from(JSON.stringify(signed)));
    }
    const manifest={schemaVersion:data.RELEASE_SCHEMA,generatedAt:'2026-12-04T20:00:00Z',knowledgeVersion:name,dataId:'b'.repeat(64),runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash,files};
    manifest.id=data.idOf(manifest);put(release,'manifest.json',JSON.stringify(manifest));
    return {release,manifest,descriptors};
  }
  return {root,runtime,rt,issuer,keys,make,sign(v){v.authorization.signature=crypto.sign(null,authority.message(v),keys.privateKey).toString('base64');return v;}};
}
test('ordinary signed profiles: 78 original files, selected package checker and safe actual provenance',async t=>{
  const f=fixture(t),v=f.make('one'),m=data.readReleaseFiles(v.release,f.runtime);
  assert.equal(v.descriptors.reduce((n,d)=>n+d.files.length,0),78);
  for(const d of v.descriptors){const p=editorial.load(v.release,f.runtime,d.id);assert.equal(p.codeRoot,p.root);assert.equal(p.toolWorkflow,null);assert.equal(p.revision,d.upstream.revision);p.assertCurrent();}
  const p=editorial.load(v.release,f.runtime,'ux-writer-v2'),events=[];
  const checked=await editorial.check(p,{platform:'ab',texts:[{screen:'Fixture',node:'1:1',layer:'Label',role:'caption',text:'Для кого'}]},{onCheck:e=>events.push(e)});
  assert.equal(checked.findings[0].fixed_text,'Для\u00a0кого');
  const diag=require('../src/skills/editorial/run-diagnostics'),view=diag.create('ux-writer-v2'),counts={attempts:0,completed:0,inputTexts:0};
  const observe=diag.checkObserver(counts,view);events.forEach(observe);
  assert.deepEqual(counts,{attempts:1,completed:1,inputTexts:1});assert.equal(view.releaseId,m.id);assert.equal(view.dataId,m.dataId);
  assert.equal(view.scriptFile,'scripts/check.py');assert.equal(view.scriptSha256,p.codePins.find(x=>x.path===view.scriptFile).sha256);
  assert(!JSON.stringify(view).includes('Для'));assert(!JSON.stringify(view).includes('private'));
});
test('one unchanged reader executes another authorized script digest without a Proxy SHA update',async t=>{
  const f=fixture(t),a=f.make('one'),b=f.make('two','b'.repeat(40));
  const d=b.descriptors[2],prefix='skills/ux-writer-v2/',script=prefix+'scripts/check.py';
  fs.appendFileSync(path.join(b.release,script),'\n# Synthetic data-only revision control; original inputs remain unchanged.\n');
  const bytes=fs.readFileSync(path.join(b.release,script)),p=d.files.find(p=>p.path==='scripts/check.py');
  const before=p.sha256;p.bytes=bytes.length;p.sha256=sha(bytes);f.sign(d);
  const body=Buffer.from(JSON.stringify(d));put(b.release,prefix+'manifest.json',body);
  Object.assign(b.manifest.files.find(p=>p.file===script),{bytes:bytes.length,sha256:sha(bytes)});
  Object.assign(b.manifest.files.find(p=>p.file===prefix+'manifest.json'),{bytes:body.length,sha256:sha(body)});
  b.manifest.id=data.idOf(b.manifest);put(b.release,'manifest.json',JSON.stringify(b.manifest));
  for(const v of [a,b]){data.readReleaseFiles(v.release,f.runtime);editorial.load(v.release,f.runtime,'ux-writer-v2').assertCurrent();}
  assert.notEqual(a.manifest.id,b.manifest.id);assert.notEqual(a.descriptors[0].upstream.revision,b.descriptors[0].upstream.revision);
  const events=[],result=await editorial.check(editorial.load(b.release,f.runtime,'ux-writer-v2'),{platform:'ab',texts:[{screen:'Fixture',node:'1:1',layer:'Label',role:'caption',text:'Для кого'}]},{onCheck:e=>events.push(e)});
  assert.equal(result.findings[0].fixed_text,'Для\u00a0кого');assert.notEqual(events[0].scriptSha256,before);assert.equal(events[0].scriptSha256,p.sha256);
});
test('unsigned/self-signed and replay across skill, revision, file digest, executor, runtime and domain all fail',t=>{
  const f=fixture(t),v=f.make('one'),original=v.descriptors[0];
  for(const mutate of [d=>d.authorization.signature='',d=>d.authorization.issuer='package-owned',d=>d.id='text-reviewer-original',d=>d.upstream.revision='f'.repeat(40),
    d=>d.files[0].sha256='f'.repeat(64),d=>d.executorId='generic.exec',d=>d.compatibility.runtimeId='f'.repeat(64),d=>d.version='0.7.0']){
    const bad=structuredClone(original);mutate(bad);assert.throws(()=>editorial.descriptorFiles(bad,bad.id),{code:'EDITORIAL_AUTHORIZATION_INVALID'});
  }
  const wrongDomain=structuredClone(original);wrongDomain.authorization.signature=crypto.sign(null,Buffer.from('other-domain'),f.keys.privateKey).toString('base64');
  assert.throws(()=>authority.verify(wrongDomain,wrongDomain.id),{code:'EDITORIAL_AUTHORIZATION_INVALID'});
  const narrow=f.issuer.profiles;f.issuer.profiles=['ux-writer-v2'];assert.throws(()=>authority.verify(original,original.id),{code:'EDITORIAL_AUTHORIZATION_INVALID'});f.issuer.profiles=narrow;
  const incompatible=f.sign({...structuredClone(original),compatibility:{...original.compatibility,runtimeId:'f'.repeat(64)}});
  assert.throws(()=>authority.verify(incompatible,incompatible.id,f.rt),{code:'EDITORIAL_AUTHORIZATION_INVALID'});
});
test('valid signature never grants extra code paths, traversal, duplicate pins, symlinks or changed bytes',t=>{
  const f=fixture(t),v=f.make('one'),d=v.descriptors[2];
  for(const pin of [{path:'scripts/exec.py',bytes:1,sha256:'f'.repeat(64)},{...d.files[0],path:'references/../exec.md'},d.files[0]]){
    const bad=structuredClone(d);bad.files.push(pin);f.sign(bad);assert.throws(()=>authority.verify(bad,bad.id),{code:'EDITORIAL_AUTHORIZATION_INVALID'});
  }
  const profile=editorial.load(v.release,f.runtime,d.id),script=path.join(profile.root,'scripts/check.py'),bytes=fs.readFileSync(script);
  fs.appendFileSync(script,'\n');assert.throws(()=>profile.assertCurrent(),{code:'EDITORIAL_SOURCE_INVALID'});fs.writeFileSync(script,bytes);
  fs.renameSync(script,script+'.saved');fs.symlinkSync(script+'.saved',script);
  assert.throws(()=>profile.assertCurrent(),{code:'EDITORIAL_SOURCE_INVALID'});
});
test('self-consistent outer manifest does not authenticate an unsigned editorial profile',t=>{
  const f=fixture(t),v=f.make('one'),file='skills/ux-writer-v2/manifest.json',d=v.descriptors[2];
  d.authorization.issuer='untrusted';const bytes=Buffer.from(JSON.stringify(d));put(v.release,file,bytes);
  Object.assign(v.manifest.files.find(p=>p.file===file),{bytes:bytes.length,sha256:sha(bytes)});v.manifest.id=data.idOf(v.manifest);put(v.release,'manifest.json',JSON.stringify(v.manifest));
  assert.throws(()=>data.readReleaseFiles(v.release,f.runtime),{code:'EDITORIAL_AUTHORIZATION_INVALID'});
});
test('inventory and descriptor sizes are bounded before reading incoming profile bytes',t=>{
  const f=fixture(t),v=f.make('one'),pin=v.manifest.files.find(p=>p.file==='skills/ux-writer-v2/manifest.json');
  pin.bytes=128*1024*1024+1;v.manifest.id=data.idOf(v.manifest);put(v.release,'manifest.json',JSON.stringify(v.manifest));
  assert.throws(()=>data.readReleaseFiles(v.release,f.runtime),{code:'DATA_RELEASE_INVENTORY_INVALID'});
});
