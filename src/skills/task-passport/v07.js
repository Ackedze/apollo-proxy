'use strict';
const c=require('../editorial/capture'),editorial=require('../editorial'),v3=require('./v3');
const WIRE='apollo.task-passport.v4';
const sections=['Паспорт','Контекст','Задача','Флоу','Для редактора','Вопросы дизайнеру'];
const link=c.object({...v3.schema.properties.links.items.properties,source:c.string});
const schema=c.object({status:c.choice(['draft','clarification_required']),passport:v3.schema.properties.passport,questions:c.strings,links:c.list(link)});
function load(){
  const p=editorial.load(process.env.APOLLO_RELEASE_ROOT,process.env.APOLLO_PROJECT_ROOT,'task-passport-original');
  if(!p||p.version!=='0.7.0'||p.compatibilityProfile!=='passport-v4')throw Object.assign(Error('EDITORIAL_SOURCE_INVALID'),{code:'EDITORIAL_SOURCE_INVALID'});
  return p;
}
function capability(p){
  if(!p||p.version!=='0.7.0'||p.compatibilityProfile!=='passport-v4')return null;
  return {schemaVersion:WIRE,skillVersion:p.version,originalRevision:p.revision,
    collectorSha256:p.codePins.find(pin=>pin.path==='scripts/collect_flow.js').sha256,
    rendererSha256:p.codePins.find(pin=>pin.path==='scripts/render_passport.js').sha256};
}
const inputError=(b,p)=>b?.schemaVersion!==WIRE?'INPUT_ENVELOPE':!c.text(b.brief)?'INPUT_BRIEF':c.inputError(b,'task-passport',['schemaVersion','originalRevision','collectorSha256','brief','capture','images'],p);
function preflight(input){
  const clean=value=>value.replace(/\s+/gu,' ').trim();
  const templateLine=value=>clean(value).toLowerCase().replace(/[\s:.…]+$/gu,'');
  const template=new Set('Доработка: …\nЦель бизнеса: …\nПользователь приходит из…\nМожет потерять… / Ограничения…\nУсловия и исключения…'.split('\n').map(templateLine));
  const content=clean(input.brief.split(/\r?\n/u).filter(line=>!template.has(templateLine(line))).join(' ')).toLowerCase();
  const words=content.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[-’'][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu)||[];
  const supported=words.filter(word=>{const letters=word.match(/\p{L}/gu);return letters?.every(letter=>/[\p{Script=Cyrillic}\p{Script=Latin}]/u.test(letter));});
  const invalid=!words.length||!/\p{L}/u.test(content)||/^(?:нет|тест|test|asdf|qwerty)[.!…]*$/u.test(content)||/^(\p{L})\1{3,}$/u.test(content)||
    words.length>1&&words.every(word=>word===words[0])||supported.length*10<words.length*7;
  return invalid?'TASK_PASSPORT_BRIEF_REQUIRED':null;
}
const promptFor=(input,p)=>c.prompt(p,input)+'\nТехническая проекция PASSPORT 0.7: status=draft с исходным PASSPORT (flowIds/title/subtitle/status/sections). Разделы и пункты сохраняют исходный порядок, но отсутствующие/необязательные пропускаются: '+JSON.stringify(sections)+'. Не заполняй шаблон целиком, не оценивай пригодность или готовность, не добавляй primary/readiness/assessment. source=none разрешён для смешанного рассказа с явно названными источниками. Если предмет задачи совсем неясен, status=clarification_required, passport=null, links=[], questions содержит предметный вопрос. links — только технические сведения; полные исходные edges сохраняются отдельно, повторять каждую неизвестную строку не нужно. Предоставленные связи сохраняют привязку edgeIndex/from/to/source, только явный однозначный prototype может быть confirmed. Важные для сценария неизвестные сведения — конкретные вопросы в паспорте; вопросы не дублируй.';
function validateResult(raw,input){
  const fail=reason=>{throw Object.assign(Error('TASK_PASSPORT_RESPONSE_INVALID'),{code:'TASK_PASSPORT_RESPONSE_INVALID',details:{reason}});};
  if(!c.exact(raw,['status','passport','questions','links'])||!c.matches(raw,schema))fail('OUTPUT_SCHEMA');
  if(Buffer.byteLength(JSON.stringify(raw))>512*1024)fail('OUTPUT_BYTES');
  if(raw.questions.some(q=>!q.trim()))fail('OUTPUT_QUESTIONS');
  if(raw.status==='clarification_required'){
    if(raw.passport!==null||raw.links.length||raw.questions.length!==1)fail('OUTPUT_REFUSAL');
    return {...raw,csv:null,captureEvidence:c.evidence(input)};
  }
  if(!raw.passport)fail('OUTPUT_PASSPORT_FIELDS');
  if(JSON.stringify(raw.passport.flowIds)!==JSON.stringify(input.capture.flowIds))fail('OUTPUT_FLOW_IDS');
  let last=-1;
  for(const s of raw.passport.sections){const next=sections.indexOf(s.name);if(next<=last)fail('OUTPUT_SECTION_ORDER');last=next;}
  v3.validateLinks(raw.links,input,{requireCoverage:false,allowNativeSources:true});
  // Same empty-cell filtering as the unchanged original renderer.
  const passport={...raw.passport,sections:raw.passport.sections.map(s=>({...s,rows:s.rows.filter(r=>r.value.trim())})).filter(s=>s.rows.length)};
  return {...raw,passport,csv:v3.csv(passport),captureEvidence:c.evidence(input)};
}
module.exports={WIRE,schema,load,capability,inputError,validateInput:(b,p)=>inputError(b,p)===null,preflight,stopped:v3.stopped,promptFor,validateResult,failureReason:v3.failureReason,images:c.images};
