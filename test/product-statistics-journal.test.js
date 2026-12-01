'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createTokenJournal}=require('../src/token-journal');
test('journal observer keeps context for asynchronous finish without changing legacy records',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-stats-journal-'));let journal;const events=[],context={operation_id:'synthetic'};
 try{
  journal=createTokenJournal(root,{readOperationContext:()=>context,observe:(phase,value,metadata)=>events.push({phase,status:value.status,metadata}),onError:()=>{}});
  const entry=journal.begin('fixture');journal.finish(entry);assert.equal(events.length,2);assert.equal(events[1].metadata,context);
  const record=journal.read().records[0];assert.equal(record.status,'completed');assert.equal('telemetry' in record,false);
  journal.close();journal=createTokenJournal(root,{readOperationContext:()=>{throw Error();},observe:()=>{throw Error();},onError:()=>{}});
  const second=journal.begin('fixture');journal.finish(second);assert.equal(second.value.status,'completed');
 }finally{journal?.close();fs.rmSync(root,{recursive:true,force:true});}
});
