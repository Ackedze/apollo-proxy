'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),native=require('../src/skills/editorial/native-reads');
const png=require('./fixtures/editorial-4cb3.json').passport.request.images[0].image;
function fixture(kind='reviewer-texts'){
  const controller=new AbortController(),requests=[],events=[],reader=native.create({kind,screenIds:['1:1','1:2'],signal:controller.signal,onRequest:v=>requests.push(v),onEvent:e=>events.push(e),onCancel:()=>controller.abort()});
  return {reader,controller,requests,events};
}
test('owned one-time request accepts exact original rows atomically and has no data in request metadata',async()=>{
  const f=fixture(),promise=f.reader.request(['1:1','1:2']),request=f.requests.at(-1);
  const body={id:request.id,kind:request.kind,results:[{screenId:'1:1',status:'available',texts:[{t:'Точный текст',size:16,layer:'Label',x:0,y:10}]},{screenId:'1:2',status:'unavailable',reason:'Не удалось прочитать экран'}]};
  const invalid=structuredClone(body);invalid.results[1].screenId='9:9';assert.throws(()=>f.reader.acknowledge(invalid),{code:'EDITORIAL_NATIVE_READ_INVALID'});assert(f.requests.at(-1));
  f.reader.acknowledge(body);const rows=await promise;assert.deepEqual(rows,body.results);body.results[0].texts[0].t='changed';assert.equal(rows[0].texts[0].t,'Точный текст');
  assert.throws(()=>f.reader.acknowledge(body),{code:'EDITORIAL_NATIVE_READ_UNAVAILABLE'});assert.equal(f.requests.at(-1),null);assert.equal(f.events.at(-1).unavailable,1);
});
test('foreign IDs, duplicates, changed kind and malformed rows never consume the pending request',async()=>{
  const f=fixture(),promise=f.reader.request(['1:1']),r=f.requests.at(-1),valid={id:r.id,kind:r.kind,results:[{screenId:'1:1',status:'available',texts:[]}]};
  for(const edit of [b=>b.kind='ux-screen-images',b=>b.results.push(b.results[0]),b=>b.results[0].texts=[{text:'wrong schema'}],b=>b.results[0].screenId='1:2']){const bad=structuredClone(valid);edit(bad);assert.throws(()=>f.reader.acknowledge(bad),{code:'EDITORIAL_NATIVE_READ_INVALID'});}
  f.reader.acknowledge(valid);await promise;
});
test('stale receipt rejects this run; cancellation aborts waiting work without an invented timeout',async()=>{
  const f=fixture(),promise=f.reader.request(['1:1']),r=f.requests.at(-1);f.reader.acknowledge({id:r.id,kind:r.kind,status:'stale'});await assert.rejects(promise,{code:'EDITORIAL_NATIVE_READ_STALE'});
  const g=fixture(),other=g.reader.request(['1:1']),q=g.requests.at(-1);g.reader.acknowledge({id:q.id,kind:q.kind,status:'cancelled'});await assert.rejects(other,{name:'AbortError'});assert(g.controller.signal.aborted);
});
test('UX screenshot stays scoped, PNG checked; unavailable is explicit and original signal cancels',async()=>{
  const f=fixture('ux-screen-images'),promise=f.reader.request(['1:1']),r=f.requests.at(-1);
  assert.throws(()=>f.reader.acknowledge({id:r.id,kind:r.kind,results:[{scopeNodeId:'1:1',status:'available',image:'data:image/png;base64,eA=='}]}),{code:'EDITORIAL_NATIVE_READ_INVALID'});
  f.reader.acknowledge({id:r.id,kind:r.kind,results:[{scopeNodeId:'1:1',status:'available',image:png}]});assert.equal((await promise)[0].image,png);
  const g=fixture('ux-screen-images'),other=g.reader.request(['1:1']);g.controller.abort();await assert.rejects(other,{name:'AbortError'});assert.equal(g.requests.at(-1),null);
});
test('real PNG above generic text limit uses PNG bounds without relaxing metadata strings',async()=>{
  const crypto=require('node:crypto'),zlib=require('node:zlib'),width=800,height=100,raw=Buffer.alloc((width*3+1)*height);
  for(let y=0;y<height;y++)crypto.randomFillSync(raw,y*(width*3+1)+1,width*3);
  const crc=b=>{let n=0xffffffff;for(const x of b){n^=x;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;};
  const chunk=(type,data)=>{const name=Buffer.from(type),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);name.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([name,data])),out.length-4);return out;};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
  const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
  const image='data:image/png;base64,'+bytes.toString('base64');assert(image.length>65536);assert.equal(zlib.inflateSync(bytes.subarray(41,bytes.length-16)).length,raw.length);
  const f=fixture('ux-screen-images'),promise=f.reader.request(['1:1']),r=f.requests.at(-1);f.reader.acknowledge({id:r.id,kind:r.kind,results:[{scopeNodeId:'1:1',status:'available',image}]});assert.equal((await promise)[0].image,image);
  assert.throws(()=>native.validateResults('ux-screen-images',['1:1'],[{scopeNodeId:'1:1',status:'unavailable',reason:'x'.repeat(65537)}]),{code:'EDITORIAL_NATIVE_READ_INVALID'});
  assert.throws(()=>native.validateResults('ux-screen-images',['1:1'],[{scopeNodeId:'1:1',status:'available',image:'data:image/png;base64,'+'A'.repeat(2800000)}]),{code:'EDITORIAL_NATIVE_READ_INVALID'});
});
