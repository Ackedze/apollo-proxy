'use strict';
const crypto=require('node:crypto');
const trust=require('./trusted-issuers.json');
const SCHEMA='apollo.skill-package.v7';
const DOMAIN='Apollo editorial profile authorization v1\0';
const REPOSITORY='https://github.com/nkichigin/figma-skills';
// These are executor slots, never commands supplied by a package.
const PROFILES={
  'task-passport-original':{skill:'task-passport',executor:'apollo.task-passport',profile:'passport-v3',compatibleProfiles:['passport-v3','passport-v4'],code:['scripts/build_flow.py','scripts/collect_flow.js','scripts/render_passport.js']},
  'text-reviewer-original':{skill:'text-reviewer',executor:'apollo.text-reviewer',profile:'reviewer-v3',code:['scripts/check.py','scripts/collect_review.js','scripts/render_review.js']},
  'text-reviewer-visual':{skill:'text-reviewer',executor:'apollo.text-reviewer',profile:'reviewer-visual-v1',code:['scripts/check.py','scripts/collect_review.js','scripts/render_review.js','scripts/visual_review_input.js']},
  'ux-writer-v2':{skill:'ux-writer',executor:'apollo.ux-writer',profile:'ux-writer-standard',code:['scripts/build_data.py','scripts/build_patterns.py','scripts/check.py','scripts/collect_texts.js']},
};
const fail=()=>{throw Object.assign(Error('EDITORIAL_AUTHORIZATION_INVALID'),{code:'EDITORIAL_AUTHORIZATION_INVALID'});};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
function message(value){const {authorization,...body}=value;return Buffer.from(DOMAIN+canonical({...body,issuer:authorization?.issuer}));}
function shape(value,id){
  const p=Object.hasOwn(PROFILES,id)?PROFILES[id]:null,c=value?.compatibility;
  if(!p||!exact(value,['schemaVersion','id','version','name','description','executorId','upstream','files','compatibility','authorization'])||
      value.schemaVersion!==SCHEMA||value.id!==id||value.executorId!==p.executor||!/^\d+\.\d+\.\d+$/.test(value.version||'')||
      typeof value.name!=='string'||!value.name||value.name.length>120||typeof value.description!=='string'||value.description.length>1000||
      !exact(value.upstream,['repository','revision','skill'])||value.upstream.repository!==REPOSITORY||value.upstream.skill!==p.skill||!/^[a-f0-9]{40}$/.test(value.upstream.revision||'')||
      !exact(c,['profile','runtimeId','profileVersion','nativeSourceHash'])||!(p.compatibleProfiles||[p.profile]).includes(c.profile)||!hash(c.runtimeId)||!hash(c.nativeSourceHash)||!/^\d+\.\d+\.\d+$/.test(c.profileVersion||'')||
      !Array.isArray(value.files)||!value.files.length||value.files.length>1000)fail();
  const seen=new Set();
  for(const pin of value.files){
    if(!exact(pin,['path','sha256','bytes'])||typeof pin.path!=='string'||pin.path.split('/').some(s=>!s||s==='.'||s==='..')||
        !hash(pin.sha256)||!Number.isSafeInteger(pin.bytes)||pin.bytes<0||pin.bytes>128*1024*1024||seen.has(pin.path)||
        !(p.code.includes(pin.path)||/^(?:README|SKILL)\.md$/.test(pin.path)||/^(?:references|roles|patterns)\/[A-Za-z0-9_./-]+\.md$/.test(pin.path)||pin.path==='scripts/glossary.csv'))fail();
    seen.add(pin.path);
  }
  if(!['SKILL.md',...p.code].every(file=>seen.has(file)))fail();
  return p;
}
function verify(value,id,runtime){
  const p=shape(value,id),a=value.authorization;
  if(!exact(a,['issuer','signature'])||trust.schemaVersion!=='apollo.editorial-issuers.v1'||!Array.isArray(trust.issuers))fail();
  const issuer=trust.issuers.find(i=>i.id===a.issuer);
  if(!issuer||!Array.isArray(issuer.profiles)||!issuer.profiles.includes(id)||typeof a.signature!=='string'||
      Buffer.from(a.signature,'base64').length!==64||Buffer.from(a.signature,'base64').toString('base64')!==a.signature)fail();
  try{
    const key=crypto.createPublicKey(issuer.publicKey);
    if(key.asymmetricKeyType!=='ed25519'||!crypto.verify(null,message(value),key,Buffer.from(a.signature,'base64')))fail();
  }catch{fail();}
  if(runtime&&['runtimeId','profileVersion','nativeSourceHash'].some(k=>value.compatibility[k]!==runtime[k==='runtimeId'?'id':k]))fail();
  return {files:value.files,code:value.files.filter(pin=>p.code.includes(pin.path)),packagedCode:true,authorized:true};
}
module.exports={SCHEMA,PROFILES,shape,message,verify};
