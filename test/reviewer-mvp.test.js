'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), express = require('express');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create, PREFIX } = require('../src/reviewer-mvp');
const bundle = require('../src/reviewer-mvp/bundle');
const home = path.resolve(__dirname, '..');
const local = path.join(home, 'editorial-mvp');
const releaseRoot = process.env.APOLLO_TEST_REVIEWER_RELEASE_ROOT;
const runtimeRoot = process.env.APOLLO_TEST_REVIEWER_RUNTIME_ROOT;
const hasOriginals = Boolean(releaseRoot && runtimeRoot || fs.existsSync(path.join(local, 'helper/config.json')));
const models = create({ loadBundle: () => null }).status().allowedModels;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const ux = model => ({platform:'abm',model,sensitiveConfirmed:true,split:true,screens:[1,2].map(n=>({key:'S'+n,name:'Экран '+n,width:390,overlay:false,image:null,texts:[{key:'T'+n,layer:'Label',component:'ButtonView',instance:'Button',text:'Для клиента',opacity:1,x:16,y:40}]}))});
const passport = model => ({model,op:{kind:'screens',screens:[1]},page:'Синтетика',flow:'Флоу',total:2,screens:[{n:1,id:'1:1',name:'Экран 1',width:390,height:844,texts:[{t:'Далее'}],buttons:['Далее'],components:[]}],links:[]});
const reviewer = (model,n) => ({model,imagesConfirmed:true,screensInOrder:[1,2].map(n=>({key:'S'+n,name:'Экран '+n,position:n})),screen:{key:'S'+n,name:'Экран '+n,position:n,image:PNG,texts:[{key:'T'+n,text:'Для клиента'}]},section:{kind:'composed',name:'',image:PNG},passport:{title:'Синтетика',story:'Клиент подключает уведомления.',requirements:[{id:'R1',title:'Новое поведение',text:'Уведомления подключаются в одно касание',importance:'target-action',passportStatus:'fact'}],notJudged:[]},links:[],previous:[]});
async function fixture(t, forceUnavailable = false) {
 const sent=[], logs=[], key='fake-mvp-key', controlKey='a'.repeat(64);
 const bundleOptions = forceUnavailable ? { loadBundle: () => null } : releaseRoot && runtimeRoot ? { releaseRoot, runtimeRoot } : {
  loadBundle: () => ({ root: local, releaseId: 'process-fixture', descriptor: {}, assertCurrent() {} })
 };
 const mvp=create({...bundleOptions,enabled:true,controlKey,log:c=>logs.push(c),fetchImpl:async(url,init)=>{
  sent.push({url,body:JSON.parse(init.body),headers:init.headers});
  return {ok:true,status:200,json:async()=>({model:JSON.parse(init.body).model,choices:[{finish_reason:'stop',message:{content:'Замечаний нет: Экран.\n{"end":true}'}}],usage:{prompt_tokens:1,completion_tokens:1}})};
 }});
 const app=express();mvp.mount(app);app.get('/unaffected',(q,r)=>r.json({legacy:true}));
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{mvp.stop();await new Promise(resolve=>server.close(resolve));});
 const req=(method,url,body,{origin='null',token,marker='1',host='localhost:3001'}={})=>new Promise((resolve,reject)=>{
  const headers={Host:host};if(origin!==null)headers.Origin=origin;if(marker!==null)headers['X-Figma-Reviewer']=marker;if(token)headers['X-Apollo-Code-Key']=token;
  if(body!==undefined)headers['Content-Type']='application/json';
  const q=http.request({host:'127.0.0.1',port:server.address().port,method,path:url,headers},r=>{let s='';r.on('data',c=>s+=c);r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:s?JSON.parse(s):null}));});q.on('error',reject);q.end(body===undefined?undefined:JSON.stringify(body));
 });
 const configure=async model=>{const r=await req('POST',PREFIX+'/config',{model,enabled:true,key},{origin:null,token:controlKey});assert.equal(r.status,200);return r;};
 const plan=async(kind,body)=>{const r=await req('POST',`${PREFIX}/v1/${kind}/plan`,body);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.ok,true);return r.body;};
 const run=async(kind,p,part=0)=>{const r=await req('POST',`${PREFIX}/v1/${kind}/run`,{planId:p.planId,part});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.ok,true);return r.body;};
 return {req,configure,plan,run,sent,logs,key,mvp};
}
test('original helper on the main mount: all three plans, actual OpenRouter POSTs and workflow model snapshots',{skip:!hasOriginals},async t=>{
 const f=await fixture(t);let s=await f.req('GET',PREFIX+'/v1/status');assert.deepEqual(s.body.allowedModels,models);assert.equal(s.body.model,models[0]);assert(s.body.skillFound&&s.body.passportSkillFound&&s.body.textReviewerSkillFound&&s.body.checkPyAvailable);
 await f.configure(models[0]);const u=await f.plan('ux-writer',ux(models[0]));assert.equal(u.checkPy,'run');assert.equal(f.sent.length,0);
 const p1=await f.plan('task-passport',passport(models[0]));const tr1=await f.plan('text-reviewer',reviewer(models[0],1));assert.equal(tr1.images,2);
 await f.configure(models[1]);s=await f.req('GET',PREFIX+'/v1/status');assert.equal(s.body.model,models[1]);
 await f.run('ux-writer',u,0);await f.run('task-passport',p1);await f.run('text-reviewer',tr1);
 // Already-started Passport/Reviewer retain their input snapshot for subsequent part/screen plans.
 const p2=await f.plan('task-passport',passport(models[0]));const tr2=await f.plan('text-reviewer',reviewer(models[0],2));
 await f.run('task-passport',p2);await f.run('text-reviewer',tr2);await f.run('ux-writer',u,1);
 const fresh=await f.plan('ux-writer',ux(s.body.model));await f.run('ux-writer',fresh);
 assert.deepEqual(f.sent.map(x=>x.body.model),[...Array(6).fill(models[0]),models[1]]);
 for(const p of f.sent){assert.equal(p.url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(p.headers.Authorization,'Bearer '+f.key);assert.deepEqual(p.body.provider,{data_collection:'deny'});assert.equal(p.body.max_tokens,16000);assert.equal(p.body.temperature,0);}
 assert(!f.sent[0].body.messages[1].content.some(x=>x.type==='image_url'));assert.equal(f.sent[2].body.messages[1].content.filter(x=>x.type==='image_url').length,2);
 assert(!JSON.stringify(f.logs).includes(f.key));assert.equal((await f.req('GET','/unaffected')).body.legacy,true);
 assert.equal((await f.req('POST',PREFIX+'/v1/ux-writer/run',{planId:u.planId,part:0})).status,409);
});
test('original origin, host, one-time plans, local checker and native-only settings guards remain',{skip:!hasOriginals},async t=>{
 const f=await fixture(t);
 assert.equal((await f.req('OPTIONS',PREFIX+'/v1/status',undefined,{origin:'https://example.com'})).status,403);
 assert.equal((await f.req('GET',PREFIX+'/v1/status',undefined,{host:'evil.example:3001'})).status,403);
 assert.equal((await f.req('GET',PREFIX+'/v1/status',undefined,{marker:null})).status,403);
 assert.equal((await f.req('POST',PREFIX+'/config',{model:models[1],enabled:true,key:f.key})).status,403);
 assert.equal((await f.req('POST',PREFIX+'/v1/shutdown',{})).status,404);
 const v=await f.req('POST',PREFIX+'/v1/text-reviewer/check-variants',{platform:'ab',variants:[{key:'V1',text:'Для клиента',layer:'title',component:null}]});assert.equal(v.body.checkPy,'run');assert.equal(f.sent.length,0);
});
test('without an installed reviewer bundle the editorial route fails locally and the rest of Proxy remains usable', async t => {
 const f = await fixture(t, true);
 const status = await f.req('GET', PREFIX + '/v1/status');
 assert.equal(status.status, 503);
 assert.equal(status.body.code, 'EDITORIAL_MVP_DATA_REQUIRED');
 assert.equal(f.mvp.status().available, false);
 assert.equal(f.mvp.status().dataReleaseId, null);
 assert.equal((await f.req('GET', '/unaffected')).body.legacy, true);
 assert.equal(f.sent.length, 0);
});
test('the protected release pins the real signed bundle and rejects a changed checker', {skip:!releaseRoot || !runtimeRoot}, t => {
 const selected = bundle.load(releaseRoot,runtimeRoot);
 assert.equal(selected.descriptor.files.length,102);
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'mvp-package-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.cpSync(selected.root,dir,{recursive:true});
 const runtime = require('../src/data-release').readRuntime(runtimeRoot);
 assert.equal(bundle.readBundle(dir,runtime).skillsRevision,selected.descriptor.skillsRevision);
 const checker=path.join(dir,'skills/ux-writer/scripts/check.py');
 fs.chmodSync(checker,0o600);fs.appendFileSync(checker,'\n# changed\n');
 assert.throws(()=>bundle.readBundle(dir,runtime),/ASSETS_CHANGED/);
});
