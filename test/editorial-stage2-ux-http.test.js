'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {fork}=require('node:child_process'),{once}=require('node:events'),D=require('../src/data-release'),E=require('../src/skills/editorial');
const native=require('../src/skills/editorial/native-reads'),trust=require('../src/skills/editorial/trusted-issuers.json');
const source=process.env.APOLLO_EDITORIAL_PACKAGE_SOURCE;
for(const provider of ['codex','openrouter'])test(provider+' standard UX HTTP native PNG: consented scope/owned once ack, package checker, final result and pending cancellation',{timeout:30000},async t=>{
  assert(source,'Accepted data package source required.');const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-ux-native-http-')));let child,exited;
  t.after(async()=>{try{if(child){child.kill();await exited;}}finally{fs.rmSync(root,{recursive:true,force:true});}});
  const put=(file,body,mode)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body,{mode});return target;};
  const runtimeText='// synthetic',rt={schemaVersion:D.RUNTIME_SCHEMA,profileVersion:'0.4.1',nativeSourceHash:'a'.repeat(64),files:[{file:'runtime.cjs',bytes:runtimeText.length,sha256:D.sha(runtimeText)}]};rt.id=D.idOf(rt);put('runtime/runtime.cjs',runtimeText);put('runtime/portable-runtime.json',JSON.stringify(rt));
  const original=JSON.parse(fs.readFileSync(path.join(source,'skills/ux-writer-v2/manifest.json'),'utf8')),pins=original.files,files=[];
  assert.equal(original.compatibility.profile,'ux-writer-standard');
  for(const pin of pins){const input=path.join(source,'skills/ux-writer-v2',pin.path),bytes=fs.readFileSync(input);assert.equal(D.sha(bytes),pin.sha256);put('release/skills/ux-writer-v2/'+pin.path,bytes);files.push({file:'skills/ux-writer-v2/'+pin.path,bytes:bytes.length,sha256:D.sha(bytes)});}
  const keys=crypto.generateKeyPairSync('ed25519'),issuer={id:crypto.randomUUID(),profiles:['ux-writer-v2'],publicKey:keys.publicKey.export({type:'spki',format:'pem'})};trust.issuers.push(issuer);t.after(()=>trust.issuers.splice(trust.issuers.indexOf(issuer),1));
  const desc=require('../scripts/authorize-editorial-profile').authorize({root:path.join(root,'release/skills/ux-writer-v2'),issuer:issuer.id,privateKey:keys.privateKey.export({type:'pkcs8',format:'pem'}),descriptor:{schemaVersion:'apollo.skill-package.v7',id:'ux-writer-v2',version:original.version,name:'UX Writer',description:'Exact original fixture',executorId:original.executorId,upstream:original.upstream,files:pins,compatibility:{profile:'ux-writer-standard',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash}}});
  const bytes=Buffer.from(JSON.stringify(desc));put('release/skills/ux-writer-v2/manifest.json',bytes);files.push({file:'skills/ux-writer-v2/manifest.json',bytes:bytes.length,sha256:D.sha(bytes)});
  const m={schemaVersion:D.RELEASE_SCHEMA,generatedAt:'2026-12-04T21:00:00Z',dataId:'b'.repeat(64),knowledgeVersion:'fixture',runtimeId:rt.id,profileVersion:rt.profileVersion,nativeSourceHash:rt.nativeSourceHash,files};m.id=D.idOf(m);put('release/manifest.json',JSON.stringify(m));
  for(const [file,body]of Object.entries({'ds/JSONS/apollo/indexes/componentContractIndex.json':'{"schemaVersion":2,"packages":[{}]}','ds/JSONS/apollo/designPatternRules.json':'{"rules":[]}','ds/redpolrules/dictionary.json':'{"rules":[]}','ds/patterns/fixture.md':'# Synthetic','hub/core/web/components/fixture/figma-keys.json':'{}','hub/products/ab/components/fixture/figma-keys.json':'{}','hub/products/ab/patterns/fixture.md':'# Synthetic','workspace/.agents/skills/apollo-design-validator/SKILL.md':'Version: `1.3.0`\n','workspace/.agents/skills/apollo-design-validator/references/audit-response.schema.json':'{}','workspace/.agents/skills/apollo-design-validator/references/pattern-assessment-response.schema.json':'{}'}))put(file,body);
  put('hub/products/ab/components/fixture/meta.json','{"id":"fixture","keywords":["fixture"]}');
  const events=path.join(root,'events.jsonl'),agent=put('agent','#!'+process.execPath+'\n'+`
    const fs=require('node:fs'),assert=require('node:assert/strict'),args=process.argv.slice(2);
    if(args.includes('mcp')&&args.includes('list')){console.log('[]');process.exit(0);}
    let prompt='';process.stdin.on('data',x=>prompt+=x);process.stdin.on('end',()=>{
      const schema=JSON.parse(fs.readFileSync(args[args.indexOf('--output-schema')+1],'utf8')),marker='\\nDATA=',data=JSON.parse(prompt.slice(prompt.lastIndexOf(marker)+marker.length).split('\\n')[0]);
      let result;const roles=schema.required.includes('roles');fs.appendFileSync(${JSON.stringify(events)},JSON.stringify({stage:roles?'roles':'analysis'})+'\\n');
      if(roles){const hasImage=prompt.includes('SCREEN_IMAGES=');if(hasImage){const rows=JSON.parse(/SCREEN_IMAGES=(\\[[^\\n]+\\])/.exec(prompt)[1]);assert(fs.existsSync(rows[0].file));}
        if(data.contextTexts){assert(hasImage);assert.deepEqual(data.contextTexts.map(t=>[t.node,t.role]),[['31:9','caption']]);assert(!data.texts.some(t=>t.node==='31:9'));assert.equal(data.texts.length+data.contextTexts.length,2);}
        assert.deepEqual(schema.properties.roles.items.properties.nodeId.enum,data.texts.map(t=>t.node));
        result={roles:data.texts.map(t=>({nodeId:t.node,role:t.node==='31:9'?'caption':hasImage?'navigation':''})),platforms:data.scopes.map(s=>({scopeNodeId:s.nodeId,platform:'ab'})),imageRequests:hasImage?[]:data.texts.filter(t=>t.node!=='31:9').map(t=>t.node),positionRoles:hasImage?data.texts.map(t=>t.node):[],resources:data.scopes.map(s=>({scopeNodeId:s.nodeId,paths:['references/default.md']}))};
      }else{assert.deepEqual(schema.properties.findings.items.properties.nodeId.enum,data.texts.map(t=>t.node));assert.deepEqual(schema.properties.screenFindings.items.properties.scopeNodeId.enum,data.scopes.map(s=>s.nodeId));assert(args.includes('--image'));assert(fs.existsSync(args[args.indexOf('--image')+1]));assert(typeof data.instructions==='string'&&data.instructions.length);assert(!prompt.slice(0,prompt.lastIndexOf(marker)).includes(data.instructions));assert.equal(prompt.split(JSON.stringify(data.instructions)).length-1,1);const c=data.checks.findings[0];assert(c);result={findings:[{nodeId:c.node,priority:'warning',category:c.type,message:c.write,replacement:null,group:'Типографика',sources:[c.source]}],screenFindings:[]};}
      fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify(result));console.log(JSON.stringify({type:'thread.started',thread_id:require('node:crypto').randomUUID()}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:3,cached_input_tokens:0}}));
    });
  `,0o700);
  const project=path.resolve(__dirname,'..'),boot=put('boot.cjs',`require(${JSON.stringify(path.join(project,'src/skills/editorial/trusted-issuers.json'))}).issuers.push(${JSON.stringify(issuer)});
  if(process.env.APOLLO_UX_WRITER_OPENROUTER==='1'){
   const or=require(${JSON.stringify(path.join(project,'src/skills/ux-writer/openrouter'))});
   or.complete=async options=>{require('node:assert/strict').equal(options.timeout,null);require('node:assert/strict').equal(options.reviewerVisual,true);require('node:assert/strict').equal(options.key,'fake-approved-key');
    const fs=require('node:fs'),p=require('node:path'),tmp=fs.mkdtempSync(p.join(require('node:os').tmpdir(),'ux-fake-or-'));
    try{const schema=p.join(tmp,'schema.json'),out=p.join(tmp,'out.json'),captures=[];fs.writeFileSync(schema,JSON.stringify(options.schema));const args=['--output-schema',schema,'--output-last-message',out];
     for(const[index,image]of(options.images||[]).entries()){const file=p.join(tmp,index+'.png');fs.writeFileSync(file,Buffer.from(image.url.slice(22),'base64'));captures.push({scopeNodeId:image.id,file});args.push('--image',file);}
     require('node:child_process').execFileSync(${JSON.stringify(agent)},args,{input:options.prompt+(captures.length?'\\nSCREEN_IMAGES='+JSON.stringify(captures):'')});return JSON.parse(fs.readFileSync(out));
    }finally{fs.rmSync(tmp,{recursive:true,force:true});}
   };
  }
  const{app}=require(${JSON.stringify(path.join(project,'server.js'))});const s=app.listen(0,'127.0.0.1',()=>process.send(s.address().port));`);

  child=fork(boot,[],{cwd:root,env:{PATH:process.env.PATH,TMPDIR:os.tmpdir(),APOLLO_PROXY_MANAGED:'0',APOLLO_CLI_PROVIDER:'codex',APOLLO_UX_WRITER_OPENROUTER:provider==='openrouter'?'1':'0',APOLLO_CODE_UPDATE_KEY:'c'.repeat(64),CODEX_BIN:agent,CODEX_MODEL:'fake-native-model',CODEX_WORKSPACE:path.join(root,'workspace'),CODEX_DS_AI_HUB:path.join(root,'hub'),CODEX_DESIGN_SYSTEM:path.join(root,'ds'),APOLLO_CODEX_DEBUG_ENABLED:'0',APOLLO_RELEASE_ROOT:path.join(root,'release'),APOLLO_PROJECT_ROOT:path.join(root,'runtime'),APOLLO_STATE_ROOT:path.join(root,'state')},stdio:['ignore','ignore','inherit','ipc']});exited=once(child,'exit');
  const [port]=await Promise.race([once(child,'message'),exited.then(()=>{throw Error('fake Proxy exited');})]),base='http://127.0.0.1:'+port,headers={'Content-Type':'application/json','X-Apollo-Input-Key':'a'.repeat(64),[native.HEADER]:native.VERSION};
  const report={reportKind:'apollo-ux-writer-report',reportId:'synthetic-native',scan:{channel:'Desktop'},facts:{scopes:[{nodeId:'11:1',name:'Synthetic',width:800,overlay:false}],texts:[{node:{id:'31:1',name:'Label',path:'Screen/[D] SideMenu/ProductCell/Label'},scopeNodeId:'11:1',effectiveOpacity:1,text:'Для кого',ancestors:[{nodeId:'menu',name:'[D] SideMenu',componentName:'[D] SideMenu'}],owner:{name:'ProductCell',componentName:'ProductCell'}}]}};
  report.facts.texts.push({...structuredClone(report.facts.texts[0]),node:{id:'31:9',name:'Caption',path:'Screen/Caption'},text:'Материал'});
  const post=async(url,body,extra={})=>{const r=await fetch(base+url,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  const approved=new Set();
  const poll=async(id,predicate)=>{for(let i=0;i<300;i++){const{run}=await(await fetch(base+'/v1/analyze/codex/runs/'+id,{headers})).json();
   if(provider==='openrouter'&&run.stage==='awaiting_openrouter_approval'&&!approved.has(id)){const h=await(await fetch(base+'/health')).json();if(h.openRouterApproval){assert.equal(h.openRouterApproval.kind,'ux-writer');assert.equal(h.openRouterApproval.runId,id);const r=await fetch(base+'/ux-writer/openrouter/approval',{method:'POST',headers:{'Content-Type':'application/json','X-Apollo-Code-Key':'c'.repeat(64)},body:JSON.stringify({runId:id,key:'fake-approved-key'})});assert.equal(r.status,200);approved.add(id);}}
   if(predicate(run))return run;await new Promise(r=>setTimeout(r,10));}throw Error('not settled');};

  const health=await(await fetch(base+'/health')).json();assert.equal(health.editorialNativeReadVersion,native.VERSION);
  const first=await post('/v1/analyze/codex/runs',{report});assert.equal(first.status,202);let pending=await poll(first.body.run.id,r=>r.nativeRead||r.status==='failed');assert(pending.nativeRead,JSON.stringify(pending.error));
  assert.equal((await fetch(base+'/v1/analyze/codex/runs/'+pending.id)).status,404);
  const receipt={id:pending.nativeRead.id,kind:pending.nativeRead.kind,results:[{scopeNodeId:'11:1',status:'available',image:require('./fixtures/editorial-4cb3.json').passport.request.images[0].image}]};
  assert.equal((await post('/v1/analyze/codex/runs/'+pending.id,receipt,{'X-Apollo-Input-Key':'b'.repeat(64)})).status,404);
  assert.equal((await post('/v1/analyze/codex/runs/'+pending.id,receipt)).status,202);assert.equal((await post('/v1/analyze/codex/runs/'+pending.id,receipt)).status,409);
  const done=await poll(pending.id,r=>['completed','failed','cancelled'].includes(r.status));assert.equal(done.status,'completed',JSON.stringify(done.error));assert.equal(done.validation.findings.length,1);assert.deepEqual(done.editorialCheck,{attempts:1,completed:1,inputTexts:2});assert.equal(done.editorialDiagnostics.finalNodeBindings[0].inputNodeCount,2);assert.equal(done.editorialDiagnostics.finalNodeBindings[0].rejectedCount,0);
  const input=await(await fetch(base+'/v1/analyze/codex/runs/'+pending.id+'/input',{headers})).text();assert(!input.includes('data:image/png'));assert(input.includes('roleBasis'));assert(!input.includes('keyLayerReason'));assert(!JSON.stringify(done.editorialDiagnostics).includes('Для кого'));
  const pendingScopes=[{nodeId:'11:1',name:'Первый',width:800},{nodeId:'11:2',name:'Второй',width:390}];
  const discovery={...report,facts:{scopes:[],texts:[],pendingScopes}};
  assert.equal((await post('/v1/analyze/codex/runs',{report:discovery},{[native.HEADER]:'old'})).status,400);
  const eventOffset=fs.readFileSync(events,'utf8').trim().split('\n').length;
  const sequential=await post('/v1/analyze/codex/runs',{report:discovery});assert.equal(sequential.status,202);
  let sequence=await poll(sequential.body.run.id,r=>r.nativeRead||r.status==='failed'),screen=0;
  while(sequence.nativeRead){
    const ticket=sequence.nativeRead,id=ticket.screenIds[0];assert.deepEqual(ticket.screenIds,[pendingScopes[screen].nodeId]);
    let results;
    if(ticket.kind==='ux-screen-texts'){
      if(screen===1){const steps=fs.readFileSync(events,'utf8').trim().split('\n').slice(eventOffset).map(x=>JSON.parse(x).stage);assert.deepEqual(steps,['roles','roles','analysis']);}
      const own={...report,reportId:'screen-'+screen,facts:{scopes:[{...pendingScopes[screen],overlay:false}],texts:[{...report.facts.texts[0],node:{...report.facts.texts[0].node,id:'31:'+String(screen+1)},scopeNodeId:id}]}};
      results=[{scopeNodeId:id,status:'available',report:own}];
    }else{assert.equal(ticket.kind,'ux-screen-images');results=[{scopeNodeId:id,status:'available',image:receipt.results[0].image}];screen++;}
    assert.equal((await post('/v1/analyze/codex/runs/'+sequence.id,{id:ticket.id,kind:ticket.kind,results})).status,202);
    sequence=await poll(sequence.id,r=>r.nativeRead?.id!==ticket.id&&(r.nativeRead||['completed','failed','cancelled'].includes(r.status)));
  }
  assert.equal(sequence.status,'completed',JSON.stringify(sequence.error));assert.equal(screen,2);assert.equal(sequence.validation.findings.length,2);
  assert.deepEqual(sequence.editorialCheck,{attempts:2,completed:2,inputTexts:2});assert.equal(sequence.validation.coverage.screens,2);
  const combined=await(await fetch(base+'/v1/analyze/codex/runs/'+sequence.id+'/input',{headers})).json();assert.equal(combined.screens.length,2);
  const next=await post('/v1/analyze/codex/runs',{report});pending=await poll(next.body.run.id,r=>r.nativeRead||r.status==='failed');assert(pending.nativeRead);await post('/v1/analyze/codex/runs/'+pending.id,{status:'cancelled'});const cancelled=await poll(pending.id,r=>r.status==='cancelled');assert.equal(cancelled.editorialCheck.attempts,0);
});
