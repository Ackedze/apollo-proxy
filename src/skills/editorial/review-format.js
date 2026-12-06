'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const legacyPin=require('./originals-4cb3.json').skills['text-reviewer'].code.find(p=>p.path==='scripts/render_review.js');
const fail=()=>{throw Object.assign(Error('EDITORIAL_SOURCE_INVALID'),{code:'EDITORIAL_SOURCE_INVALID'});};
function forProfile(profile) {
  profile.assertCurrent();
  const pin=profile.codePins?.find(p=>p.path==='scripts/render_review.js')||legacyPin;
  const file=path.join(profile.codeRoot,pin.path),bytes=fs.readFileSync(file);
  if(bytes.length!==pin.bytes || crypto.createHash('sha256').update(bytes).digest('hex')!==pin.sha256)fail();
  const source=bytes.toString('utf8'),start=source.indexOf('const CSV_HEADER = '),end=source.indexOf('\nasync function pickFont',start);
  const labels=source.split('\n').find(line=>line.startsWith('const COVERAGE_LABEL = '));
  if(start<0 || end<=start || !labels)fail();
  // Only exact admitted pure declarations run; the Figma body is never evaluated in Node.
  const pure=new vm.Script(labels+'\n'+source.slice(start,end)+'\n({validateReview,reviewCsv})',
    {filename:'pinned-editorial-review-format.js'}).runInNewContext(Object.create(null),{timeout:1000});
  return Object.fromEntries(['validateReview','reviewCsv'].map(name=>[name,value=>{
    profile.assertCurrent();const result=pure[name](value);profile.assertCurrent();return result;
  }]));
}
module.exports={forProfile};
