'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const upstream = require('./original-manifest.json');
const editions = require('./originals-4cb3.json');
const authorization = require('./authorization');
const SCHEMA = 'apollo.skill-package.v5';
const TOOL_SCHEMA = 'apollo.skill-package.v6';
const WORKFLOW_FILE = 'technical/figma-use/SKILL.md';
const WORKFLOW_SOURCE = 'instructions/landing/figma-workflow.md';
const WORKFLOW_SECTION = 'figma-use/SKILL.md';
const isSchema = value => value === SCHEMA || value === TOOL_SCHEMA || value === authorization.SCHEMA;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = () => { throw Object.assign(Error('EDITORIAL_SOURCE_INVALID'), {code:'EDITORIAL_SOURCE_INVALID'}); };
const exact = (value,keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === keys.slice().sort().join(',');

function descriptorSource(value,id) {
  if(value?.schemaVersion===authorization.SCHEMA)return authorization.verify(value,id);
  const modern = Object.values(editions.skills).some(entry => entry.packageId === id);
  const authority = modern ? editions : upstream;
  const skill = Object.entries(authority.skills).find(([,entry]) => entry.packageId === id);
  const tools = value?.schemaVersion === TOOL_SCHEMA;
  if (!skill || !exact(value,['schemaVersion','id','version','name','description','executorId','upstream','files',...(tools ? ['workflow'] : [])]) ||
      !isSchema(value.schemaVersion) || tools && id !== 'ux-writer-v2' || value.id !== id || value.executorId !== skill[1].executorId ||
      !/^\d+\.\d+\.\d+$/.test(value.version || '') || typeof value.name !== 'string' || !value.name || value.name.length > 120 ||
      typeof value.description !== 'string' || value.description.length > 1000 ||
      !exact(value.upstream,['repository','revision','skill']) || value.upstream.repository !== authority.repository ||
      value.upstream.skill !== skill[0] || !Array.isArray(value.files)) fail();
  if(modern && value.version!==skill[1].version) fail();
  const current=skill[1], revision=current.revision || authority.revision;
  let source=value.upstream.revision===revision ? current : value.upstream.revision===current.previous?.revision ? {...current,files:current.previous.files} : null;
  if (tools) {
    const workflow = value.workflow, pin = value.files.find(pin => pin?.path === WORKFLOW_FILE);
    if (!source || !exact(workflow,['path','source']) || workflow.path !== WORKFLOW_FILE ||
        !exact(workflow.source,['file','sha256','section']) || workflow.source.file !== WORKFLOW_SOURCE ||
        workflow.source.section !== WORKFLOW_SECTION || !/^[a-f0-9]{64}$/.test(workflow.source.sha256 || '') ||
        !exact(pin,['path','sha256','bytes']) || !/^[a-f0-9]{64}$/.test(pin.sha256 || '') ||
        !Number.isSafeInteger(pin.bytes) || pin.bytes < 1 || pin.bytes > 65536) fail();
    source = {...source,files:[...source.files,...source.code,pin],workflow};
  }
  if(modern && source) source={...source,files:[...source.files,...source.code],packagedCode:true};
  if(!source || value.files.length!==source.files.length) fail();
  const expected = new Map(source.files.map(pin => [pin.path,pin]));
  for (const pin of value.files) {
    const original = expected.get(pin?.path);
    if (!exact(pin,['path','sha256','bytes']) || !original || original.sha256 !== pin.sha256 || original.bytes !== pin.bytes) fail();
    expected.delete(pin.path);
  }
  return source;
}
const descriptorFiles = (value,id) => {descriptorSource(value,id);return value.files;};

function isPackagedScriptPin(pin) {
  return [[{packageId:'ux-writer-v2',code:upstream.skills['ux-writer'].code}],Object.values(editions.skills)].flat().some(entry =>
    entry.code.some(original => pin.file === 'skills/'+entry.packageId+'/'+original.path && pin.bytes === original.bytes && pin.sha256 === original.sha256));
}

function authorizedScriptPins(root,manifest,runtime) {
  const result=new Map();
  for(const pin of manifest.files||[]) {
    if(!/^skills\/[a-z0-9-]+\/manifest\.json$/.test(pin.file||''))continue;
    const value=JSON.parse(readPinned(root,pin.file,pin));
    if(value.schemaVersion!==authorization.SCHEMA)continue;
    const id=pin.file.split('/')[1],source=authorization.verify(value,id,runtime);
    for(const code of source.code)result.set('skills/'+id+'/'+code.path,code);
  }
  return result;
}

function workflowFromRuntime(runtimeRoot) {
  const runtime = require('../../data-release').readRuntime(runtimeRoot);
  const pin = runtime.files.find(pin => pin.file === WORKFLOW_SOURCE);
  if (!pin) fail();
  const bytes = readPinned(runtimeRoot,WORKFLOW_SOURCE,pin);
  const parts = bytes.toString('utf8').split(/^# Loaded workflow file: (.+)$/m);
  const selected = [];
  for (let i=1;i<parts.length;i+=2) if (parts[i].trim() === WORKFLOW_SECTION) selected.push(parts[i+1].trim());
  if (selected.length !== 1 || !selected[0]) fail();
  return {sourceSha256:sha(bytes),text:selected[0]};
}

function readPinned(root,file,pin) {
  const target = path.join(root,file), stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(target) !== target ||
      stat.size!==pin.bytes || !Number.isSafeInteger(pin.bytes) || pin.bytes<0 || pin.bytes>128*1024*1024) fail();
  const bytes = fs.readFileSync(target);
  if (bytes.length !== pin.bytes || sha(bytes) !== pin.sha256) fail();
  return bytes;
}

function load(releaseRoot,runtimeRoot,id,acceptedManifest) {
  if (!releaseRoot || !runtimeRoot) return null;
  const root = path.resolve(releaseRoot);
  const manifest = acceptedManifest || require('../../data-release').readReleaseFiles(root,runtimeRoot);
  const pins = new Map(manifest.files.map(pin => [pin.file,pin]));
  const prefix = 'skills/'+id+'/', descriptorPath = prefix+'manifest.json';
  if (!pins.has(descriptorPath)) return null;
  const descriptor = JSON.parse(readPinned(root,descriptorPath,pins.get(descriptorPath)));
  if (!isSchema(descriptor.schemaVersion)) return null;
  const source = descriptor.schemaVersion===authorization.SCHEMA
    ? authorization.verify(descriptor,id,require('../../data-release').readRuntime(runtimeRoot)) : descriptorSource(descriptor,id);
  const codeRoot = source.workflow || source.packagedCode ? path.join(root,prefix) : path.join(__dirname,'upstream',source.codeDirectory || descriptor.upstream.skill);
  const manifestBytes = fs.readFileSync(path.join(root,'manifest.json'));
  const documents = new Map();
  function assertCurrent() {
    if (!fs.readFileSync(path.join(root,'manifest.json')).equals(manifestBytes)) fail();
    readPinned(root,descriptorPath,pins.get(descriptorPath));
    if(source.authorized)authorization.verify(descriptor,id,require('../../data-release').readRuntime(runtimeRoot));
    for (const pin of source.files) {
      const declared = pins.get(prefix+pin.path);
      if (!declared || declared.sha256 !== pin.sha256 || declared.bytes !== pin.bytes) fail();
      readPinned(root,prefix+pin.path,pin);
    }
    for (const pin of source.code) readPinned(codeRoot,pin.path,pin);
    if (source.workflow) {
      const workflow = workflowFromRuntime(runtimeRoot);
      if (workflow.sourceSha256 !== source.workflow.source.sha256 ||
          !readPinned(root,prefix+WORKFLOW_FILE,source.files.find(pin => pin.path === WORKFLOW_FILE)).equals(Buffer.from(workflow.text))) fail();
    }
  }
  assertCurrent();
  for (const pin of source.files) documents.set(pin.path,readPinned(root,prefix+pin.path,pin).toString('utf8'));
  return {original:true,version:descriptor.version,releaseId:manifest.id,dataId:manifest.dataId,revision:descriptor.upstream.revision,documents,codePins:source.code,
    ...(source.authorized?{compatibilityProfile:descriptor.compatibility.profile}:{}),
    root:path.join(root,prefix),codeRoot,assertCurrent,
    toolWorkflow:source.workflow ? {...source.workflow,text:documents.get(WORKFLOW_FILE)} : null,
    instructions:source.files.filter(pin => pin.path === 'SKILL.md' || /^references\/.+\.md$/.test(pin.path))
      .map(pin => documents.get(pin.path)).join('\n\n'),
  };
}

// HERE locates the pinned CSV; modern profiles execute only the admitted package script.
const CHECK_WRAPPER = `import json,runpy,sys,re
from pathlib import Path
ns=runpy.run_path(sys.argv[1])
run=ns['run']
run.__globals__['HERE']=Path(sys.argv[2]).parent
payload=json.load(sys.stdin)
result=run(payload)
texts={t['node']:t['text'] for t in payload.get('texts',[])}
for row in result.get('findings',[]):
    before=texts.get(row.get('node')); after=row.get('fixed_text')
    if not isinstance(before,str) or not isinstance(after,str): continue
    current=re.sub(r'(?<=\\S) {2,}(?=\\S)',' ',before); ops=[]
    if current!=before: ops.append('collapse-inner-spaces')
    glued=ns['GLUE_RX'].sub(lambda m: m.group(1)+'\\u00a0' if m.group(1).lower() in ns['GLUE_WORDS'] else m.group(0),current)
    if glued!=current: ops.append('nbsp-after-short-word')
    row['operation_ids']=ops if glued==after and ops else ['other-autofix']
print(json.dumps(result,ensure_ascii=False))`;

async function check(profile,payload,{signal,onCheck}={}) {
  signal?.throwIfAborted();
  profile.assertCurrent();
  const pin=profile.codePins?.find(pin=>pin.path==='scripts/check.py');
  onCheck?.({status:'started',inputTexts:payload?.texts?.length,releaseId:profile.releaseId,dataId:profile.dataId,skillRevision:profile.revision,
    ...(pin?{scriptFile:pin.path,scriptSha256:pin.sha256}:{})});
  const result = await new Promise((resolve,reject) => {
    const child = execFile(process.env.APOLLO_UX_WRITER_PYTHON || '/usr/bin/python3',
      ['-B','-I','-c',CHECK_WRAPPER,path.join(profile.codeRoot,'scripts/check.py'),path.join(profile.root,'scripts/glossary.csv')],
      {timeout:30000,maxBuffer:16*1024*1024,signal},(error,stdout) => {
        if (signal?.aborted) {onCheck?.({status:'cancelled'});return reject(signal.reason);}
        if (error) {onCheck?.({status:'failed',code:'UX_WRITER_CHECKER_UNAVAILABLE'});return reject(Object.assign(Error('UX_WRITER_CHECKER_UNAVAILABLE'),{code:'UX_WRITER_CHECKER_UNAVAILABLE'}));}
        let parsed;
        try {parsed=JSON.parse(stdout);} catch {onCheck?.({status:'failed',code:'UX_WRITER_RESPONSE_INVALID'});return reject(Object.assign(Error('UX_WRITER_RESPONSE_INVALID'),{code:'UX_WRITER_RESPONSE_INVALID'}));}
        onCheck?.({status:'completed'});resolve(parsed);
      });
    child.stdin.on('error',() => {}); child.stdin.end(JSON.stringify(payload));
  });
  signal?.throwIfAborted();
  profile.assertCurrent();
  return result;
}

function briefRequired(brief) {
  if (typeof brief !== 'string') return true;
  const lines = brief.split(/\r?\n/u).filter(line => !/^(?:Доработка:|Цель бизнеса:|Пользователь приходит из|Может потерять|Условия и исключения)[\s.…/:—-]*$/iu.test(line.trim()));
  const content = lines.map(line => line.replace(/^(?:Тип задачи|Цель бизнеса|Откуда приходит пользователь|Риски и ограничения|Условия и исключения):[ \t]*/iu,'')).join(' ').trim();
  const words = content.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[-’'][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu) || [];
  if (words.length < 15 || words.every(word => word === words[0])) return true;
  return words.filter(word => /^[\p{Script=Cyrillic}\p{Script=Latin}\p{M}]+(?:[-’'][\p{Script=Cyrillic}\p{Script=Latin}\p{M}]+)*$/u.test(word)).length / words.length < 0.7;
}

module.exports = {SCHEMA,TOOL_SCHEMA,WORKFLOW_FILE,WORKFLOW_SOURCE,WORKFLOW_SECTION,isSchema,isPackagedScriptPin,authorizedScriptPins,workflowFromRuntime,upstream,editions,descriptorFiles,load,check,briefRequired};
