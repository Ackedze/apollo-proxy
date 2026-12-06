'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readReleaseFiles, sha } = require('../../data-release');

const ID = 'text-reviewer';
const EXECUTOR = 'apollo.text-reviewer';
const FILES = ['SKILL.md', 'references/rules.md'];
const WIRE = 'apollo.text-reviewer.v1';
const error = code => Object.assign(Error(code), { code });

function load(releaseRoot, runtimeRoot) {
  if (!releaseRoot || !runtimeRoot) throw error('TEXT_REVIEWER_DATA_REQUIRED');
  try {
    const root = path.resolve(releaseRoot);
    const manifest = readReleaseFiles(root, runtimeRoot);
    const original = require('../editorial').load(root,runtimeRoot,ID,manifest);
    if (original) {
      let consumedUx;
      const rules = [...new Set([...original.documents].filter(([file]) => /^references\/.+\.md$/.test(file)).flatMap(([,body]) => [...body.matchAll(/^#{1,6} (.+)$/gm)].map(match => match[1])))];
      return {...original,rules,
        assertCurrent() { original.assertCurrent();consumedUx?.assertCurrent(); },
        cleanVariants:async (findings,screens,platform) => {
          const texts=findings.map(f => ({node:f.id,text:f.variant,opacity:1,role:screens.get(f.screenId)?.texts.find(t => t.id===f.nodeId)?.role || ''}));
          const checked=await require('../editorial').check(original,{platform,texts});
          for (const row of checked.findings) {
            const t=texts.find(t => t.node===row.node);
            if(t && row.rule.startsWith('глоссарий/') && row.found && row.write) {
              const literal=row.found.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
              t.text=t.text.replace(new RegExp('(?<![\\p{L}\\p{N}_\u2011-])'+literal+'(?![\\p{L}\\p{N}_\u2011-])','gu'),()=>row.write);
            }
          }
          const final=await require('../editorial').check(original,{platform,texts});
          for(const row of final.findings) if(row.fixed_text) { const t=texts.find(t => t.node===row.node);if(t) t.text=row.fixed_text; }
          for(const f of findings) f.variant=texts.find(t => t.node===f.id).text;
        },
        uxWriterProfile() {
          const ux=require('../editorial').load(root,runtimeRoot,'ux-writer-v2',manifest);
          if(!ux) throw error('TEXT_REVIEWER_DATA_REQUIRED');
          ux.assertCurrent();consumedUx=ux;return {releaseId:ux.releaseId,version:ux.version};
        },
      };
    }
    const pins = new Map(manifest.files.map(pin => [pin.file, pin]));
    const prefix = 'skills/' + ID + '/';
    const descriptorPath = prefix + 'manifest.json';
    const read = file => {
      const target = path.join(root, file);
      const pin = pins.get(file);
      if (!pin || fs.realpathSync(target) !== target || !fs.lstatSync(target).isFile()) throw Error('Invalid skill file');
      const bytes = fs.readFileSync(target);
      if (bytes.length !== pin.bytes || sha(bytes) !== pin.sha256) throw Error('Changed skill file');
      return bytes.toString('utf8');
    };
    const descriptor = JSON.parse(read(descriptorPath));
    const documents = FILES.map(file => {
      const declared = descriptor.files.find(row => row.path === file);
      const pinned = pins.get(prefix + file);
      if (!declared || declared.sha256 !== pinned?.sha256 || declared.bytes !== pinned.bytes) throw Error('Invalid skill pin');
      return read(prefix + file);
    });
    const rules = Array.from(documents[1].matchAll(/^### ([a-z]+\.[a-z]+)$/gm), match => match[1]);
    if (!rules.length || new Set(rules).size !== rules.length) throw Error('Invalid rule IDs');
    const manifestHash = sha(fs.readFileSync(path.join(root, 'manifest.json')));
    let uxUsed = false;
    return { version:descriptor.version, releaseId:manifest.id, rules, instructions:documents.join('\n\n'),
      cleanVariants:require('../ux-writer').replacementChecker(root,manifest),
      uxWriterProfile() {
        uxUsed = true;
        const ux = JSON.parse(read('skills/ux-writer-v2/manifest.json'));
        if (ux.id !== 'ux-writer-v2' || typeof ux.version !== 'string') throw Error('Invalid UX Writer profile');
        return {releaseId:manifest.id,version:ux.version};
      },
      assertCurrent() {
        if (sha(fs.readFileSync(path.join(root, 'manifest.json'))) !== manifestHash) throw Error('Changed release');
        read(descriptorPath);
        for (const file of FILES) read(prefix + file);
        if (uxUsed) read('skills/ux-writer-v2/manifest.json');
      } };
  } catch { throw error('TEXT_REVIEWER_DATA_REQUIRED'); }
}

const object = properties => ({ type:'object', properties, required:Object.keys(properties), additionalProperties:false });
const array = items => ({ type:'array', items });
const choice = values => ({ type:'string', enum:values });
const string = {type:'string'};
const nullable = {type:['string','null']};
const coverageStates = ['covered','late','missing','unknown'];
const signals = ['red','yellow','green','info'];
const resolutions = ['text','design','question','none'];
const observations = ['present','resolved','removed','unknown'];

function modelFormat(rules,original = false) {
  const format = {name:'text_reviewer_v1',invalidCode:'TEXT_REVIEWER_RESPONSE_INVALID',schema:object({
    screens:array(object({screenId:string,status:choice(['readable','unclear'])})),
    coverage:array(object({requirementId:string,screenId:nullable,status:choice(coverageStates),evidence:string})),
    findings:array(object({ruleId:choice(rules),screenId:string,nodeId:nullable,requirementId:nullable,
      signal:choice(signals),how:choice(resolutions),evidence:string,issue:string,variant:nullable,previousId:nullable})),
    previous:array(object({id:string,status:choice(observations),evidence:string})),
  })};
  if(original) {
    format.schema.properties.classicRequired=object({required:{type:'boolean'},reasons:array(object({screenId:string,issue:string}))});
    format.schema.properties.classicRequired.description='Уже установленные содержательные основания Classic по исходному references/fast-track.md; не финальное решение редактора и не доказательства скрытых host gates. true требует точных причин на реальных экранах, false — пустого массива.';
    format.schema.required.push('classicRequired');
  }
  return format;
}
function validateClassic(value,screens) {
  const known=new Set(screens.map(s=>s.id));
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).sort().join(',')!=='reasons,required' || typeof value.required!=='boolean' ||
    !Array.isArray(value.reasons) || value.reasons.length>5 || value.required!==(value.reasons.length>0) || value.reasons.some(row=>
      !row || typeof row!=='object' || Object.keys(row).sort().join(',')!=='issue,screenId' || !known.has(row.screenId) ||
      typeof row.issue!=='string' || !row.issue.trim() || row.issue.length>1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(row.issue))) throw error('TEXT_REVIEWER_RESPONSE_INVALID');
  return value;
}

function modelInput(input, previous) {
  const {name, passport, links, screens} = input;
  return { name, passport, links, previous, screens:screens.map(({id,name,texts}) => ({id,name,texts})) };
}

module.exports = { ID, EXECUTOR, FILES, WIRE, load, modelFormat, validateClassic, modelInput, coverageStates, signals, resolutions, observations, error };
