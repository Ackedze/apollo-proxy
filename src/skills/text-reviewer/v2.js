'use strict';

const {createHash} = require('node:crypto');
const legacy = require('./result');
const p = require('./profile');
const WIRE = 'apollo.text-reviewer.v2';
const MODEL_INSTRUCTIONS = '\nВерни наблюдения criticalCopy отдельно для каждого экрана. Полноту complete отмечай, только если прочитаны все переданные текстовые слои и видимые критичные сведения (действие, сумма, условия, результат). В nodeIds перечисли ID прочитанных слоёв; визуальные сведения без читаемого слоя отмечай visual_only, неполный просмотр — partial, неопределённость — unknown. evidence поясняет наблюдение. Не вычисляй маршрут ревью или решение редактора.';
const ORIGINAL_MODEL_INSTRUCTIONS = MODEL_INSTRUCTIONS.replace('Не вычисляй маршрут ревью или решение редактора.','classicRequired содержит только установленные оригиналом содержательные основания Classic; окончательный маршрут с host gates вычислит приложение, решение редактора не устанавливай.');
const required = ['task_type','origin','goal','action','required_copy'];
const exact = (v,keys) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const text = (v,max=1000) => typeof v === 'string' && !!v.trim() && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
const id = v => typeof v === 'string' && /^[A-Za-z0-9:;_-]{1,160}$/.test(v);
const sha = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const count = v => Number.isSafeInteger(v) && v >= 0;
const list = (v,max,test) => Array.isArray(v) && v.length <= max && v.every(test);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const enumOf = (v,values) => values.includes(v);
const reason = (kind,message) => ({kind,message});
const gate = reasons => ({status:reasons.length ? 'blocked' : 'passed',reasons});
const readinessValid = v => exact(v,['status','basis']) && enumOf(v.status,['text_only','mixed','requires_design_product','unknown']) && enumOf(v.basis,['complete','partial','none']);
const reasonsValid = v => list(v,40,r => exact(r,['kind','message']) && /^[a-z][a-z_]{0,79}$/.test(r.kind) && text(r.message));
const recommendationValid = v => exact(v,['status','reasons']) && enumOf(v.status,['classic','fast_track_candidate']) && reasonsValid(v.reasons) && (v.status !== 'fast_track_candidate' || !v.reasons.length);

function scopeRevision(input) {
  const ids = input.screens.map(s => s.id).sort();
  const screens = new Map(input.screens.map(s => [s.id,s]));
  return hash([input.platform,ids,ids.flatMap(id => screens.get(id).texts.slice().sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(t => [id,t.id,t.text]))]);
}

function legacyHistory(history) {
  if (!history || history.version === 1) return history;
  return {...history,version:1,runs:history.runs.map(row => row.kind === 'legacy' ? row.value :
    {run:row.run,date:row.date,verdict:'incomplete',model:row.model,version:row.version})};
}

function historyValid(history) {
  if (history === null || history?.version === 1) return true; // The v1 validator checks its full shape below.
  if (!exact(history,['version','run','open','runs','stats']) || history.version !== 2 || !list(history.runs,10,row => {
    if (row?.kind === 'legacy') return exact(row,['kind','value','editorDecision']) && exact(row.value,['run','date','verdict','model','version']) &&
      exact(row.editorDecision,['status']) && row.editorDecision.status === 'legacy_unconfirmed';
    if (!exact(row,['kind','run','date','model','version','reviewRevision','readiness','recommendation','editorDecision']) || row.kind !== 'reviewed' ||
        !sha(row.reviewRevision) || !readinessValid(row.readiness) || !recommendationValid(row.recommendation)) return false;
    const d = row.editorDecision;
    return exact(d,['status']) && d.status === 'pending' || exact(d,['status','actorRef','reviewRevision','at']) &&
      enumOf(d.status,['confirmed_fast_track','classic_selected']) && text(d.actorRef,160) && d.reviewRevision === row.reviewRevision && text(d.at,32) &&
      (d.status !== 'confirmed_fast_track' || row.recommendation.status === 'fast_track_candidate');
  })) return false;
  const runs = legacyHistory(history).runs;
  return runs.every((row,i) => !i || row.run > runs[i-1].run);
}

function evidenceValid(e) {
  if (e === null) return true;
  if (!exact(e,['runState','runId','coverage','freshness','outcome','unresolvedRequiredCount','pin']) ||
      !enumOf(e.runState,['not_run','running','completed','failed','cancelled','unknown']) || !(e.runId === null || text(e.runId,160)) ||
      !enumOf(e.coverage,['complete','partial','unknown']) || !enumOf(e.freshness,['current','stale','mismatch','unknown']) ||
      !enumOf(e.outcome,['passed','corrections_required','unknown']) || !(e.unresolvedRequiredCount === null || count(e.unresolvedRequiredCount))) return false;
  const pin = e.pin;
  if (pin !== null && (!exact(pin,['fileKey','pageId','screenIds','scopeRevision','releaseId','skillVersion']) ||
      !id(pin.fileKey) || !id(pin.pageId) || !Array.isArray(pin.screenIds) || !pin.screenIds.length || !pin.screenIds.every(id) ||
      !same(pin.screenIds,[...new Set(pin.screenIds)].sort()) || !sha(pin.scopeRevision) || !sha(pin.releaseId) || !text(pin.skillVersion,35))) return false;
  if (e.runState !== 'completed' && (pin !== null || e.coverage !== 'unknown' || e.freshness !== 'unknown' || e.outcome !== 'unknown' || e.unresolvedRequiredCount !== null)) return false;
  return !(e.freshness === 'current' && !pin) && !(e.outcome === 'passed' && e.unresolvedRequiredCount !== 0) &&
    !(e.outcome === 'corrections_required' && !(e.unresolvedRequiredCount > 0)) && !(e.runState === 'completed' && !e.runId);
}

function passportValid(e,body) {
  if (e === null) return true;
  const screens = new Set(body.screens.map(s => s.id));
  return exact(e,['readiness','fields','links']) && enumOf(e.readiness,['sufficient','insufficient','unknown']) &&
    exact(e.fields,required) && required.every(k => enumOf(e.fields[k],['grounded','vague','missing','unknown'])) &&
    !(e.readiness === 'sufficient' && required.some(k => e.fields[k] !== 'grounded')) && list(e.links,240,l =>
      exact(l,['from','to','signal','confidence','confirmation']) && screens.has(l.from) && screens.has(l.to) && l.from !== l.to &&
      enumOf(l.signal,['connector','prototype','numbering','stepper','button','screen_type','geometry']) &&
      enumOf(l.confidence,['high','medium','low']) && enumOf(l.confirmation,['observed','unconfirmed']) &&
      (l.confirmation !== 'observed' || enumOf(l.signal,['connector','prototype']) && l.confidence === 'high' &&
        body.links.some(native => native.from === l.from && native.to === l.to && native.signal === l.signal))) &&
    new Set(e.links.map(l => JSON.stringify([l.from,l.to,l.signal]))).size === e.links.length;
}

function validateInput(body) {
  if (!exact(body,['schemaVersion','name','screens','links','passport','history','platform','scope','passportEvidence','uxWriterEvidence']) || body.schemaVersion !== WIRE ||
      !Array.isArray(body.passport) || !Array.isArray(body.screens) || !Array.isArray(body.links) || !historyValid(body.history)) return false;
  // Reuse all v1 size, image, node, field and history limits, allowing a partial v2 passport.
  if (body.passport.length > 75) return false;
  for (let start=0;start<Math.max(1,body.passport.length);start+=70) {
    const passport = body.passport.slice(start,start+70);
    for (const field of required) if (!passport.some(row => row?.field === field)) {
      let key = 'v2_missing_'+field;
      while (passport.some(row => row?.id === key)) key += '_';
      passport.push({id:key,field,text:'Не подтверждено',hypothesis:true});
    }
    if (!legacy.validateInput({schemaVersion:p.WIRE,name:body.name,screens:body.screens,links:body.links,
      passport,history:legacyHistory(body.history),platform:body.platform},{allowUnviewedHistory:true})) return false;
  }
  if (new Set(body.passport.map(row => row.id)).size !== body.passport.length) return false;
  const nodeIds = body.screens.flatMap(s => s.texts.map(t => t.id));
  if (new Set(nodeIds).size !== nodeIds.length) return false;
  const s = body.scope;
  return exact(s,['fileKey','pageId','screenIds','scopeRevision']) && (s.fileKey === null || id(s.fileKey)) && id(s.pageId) && sha(s.scopeRevision) &&
    same(s.screenIds,body.screens.map(row => row.id).sort()) && passportValid(body.passportEvidence,body) && evidenceValid(body.uxWriterEvidence);
}

function initialGates(input,profile) {
  const e = input.passportEvidence;
  const passport = gate(e?.readiness === 'sufficient' && required.every(k => e.fields[k] === 'grounded' && input.passport.some(row => row.field === k && !row.hypothesis)) ? [] :
    [reason('passport_unverified','Не все существенные поля паспорта подтверждены.')]);
  const native = input.links, links = e?.links || [], ids = input.scope.screenIds;
  const usable = l => l.confirmation === 'observed' || profile.original && ['high','medium'].includes(l.confidence) && l.signal !== 'geometry';
  const reached = new Set(ids.slice(0,1));
  for (let i=0;i<ids.length;i++) for (const l of links.filter(usable)) {
    if (reached.has(l.from) || reached.has(l.to)) { reached.add(l.from); reached.add(l.to); }
  }
  const flow = gate(reached.size === ids.length && links.every(usable) && native.every(l => l.from && l.to &&
    links.some(x => x.from === l.from && x.to === l.to && x.signal === l.signal && x.confirmation === 'observed')) ? [] :
    [reason('transition_unverified','Существенные переходы не подтверждены нативными связями текущего флоу.')]);
  const ux = input.uxWriterEvidence, problems = [];
  const add = (kind,message) => problems.push(reason(kind,message));
  if (!ux || ux.runState === 'unknown') add('ux_writer_unknown','Нет подтверждённого результата UX Writer.');
  else if (ux.runState !== 'completed') add('ux_writer_'+ux.runState,'Проверка UX Writer не завершена принятым результатом.');
  if (ux?.runState === 'completed') {
    if (ux.coverage !== 'complete') add(ux.coverage === 'partial' ? 'ux_writer_partial' : 'ux_writer_unknown','Полнота проверки UX Writer не подтверждена.');
    if (ux.freshness !== 'current') add('ux_writer_'+ux.freshness,'Актуальность проверки UX Writer не подтверждена.');
    if (ux.outcome === 'corrections_required') add('corrections_required','Остались обязательные правки UX Writer.');
    else if (ux.outcome !== 'passed' || ux.unresolvedRequiredCount !== 0) add('ux_writer_unknown','Результат UX Writer не подтверждает отсутствие обязательных правок.');
    const pin = ux.pin;
    let current;
    try { current = profile.uxWriterProfile(); } catch {}
    if (!current || !pin || !input.scope.fileKey) add('ux_writer_unknown','Недоступны профиль или идентичность области UX Writer.');
    else if (!same([pin.fileKey,pin.pageId,pin.screenIds,pin.scopeRevision,pin.releaseId,pin.skillVersion],
      [input.scope.fileKey,input.scope.pageId,ids,input.scope.scopeRevision,current.releaseId,current.version]) || scopeRevision(input) !== input.scope.scopeRevision) {
      add('ux_writer_mismatch','Область, исходный текст или профиль UX Writer изменились.');
    }
  }
  const unique = Array.from(new Map(problems.map(r => [r.kind,r])).values());
  return {passport,flow,uxWriter:gate(unique),criticalTexts:{status:'unknown',reasons:[reason('critical_texts_unverified','Критичные тексты ещё не проверены.')]}};
}

function stopped(input,profile,gates,semanticQuestions = null) {
  const missing = !input.passport.length;
  const missingFields = profile.original ? required.filter(field => {
    const rows=input.passport.filter(row => row.field===field && !/^Нужно заполнить(?:\s|$)/iu.test(row.text));
    return !rows.length || !rows.some(row => row.hypothesis) && ['missing','vague'].includes(input.passportEvidence?.fields[field]);
  }) : [];
  const insufficient = !profile.original && input.passportEvidence?.readiness === 'insufficient' && !['task_type','origin','goal'].some(field =>
    input.passportEvidence.fields[field] === 'grounded' && input.passport.some(row => row.field === field && !row.hypothesis));
  if (!missing && !insufficient && !missingFields.length && !semanticQuestions) return null;
  const stopGates={...(gates || initialGates(input,profile))};
  if(semanticQuestions) stopGates.passport=gate(semanticQuestions.map(q=>reason('brief_insufficient',q)));
  return {schemaVersion:WIRE,name:input.name,readiness:{status:'unknown',basis:'none'},
    recommendation:{status:'stopped',reasons:semanticQuestions ? semanticQuestions.map(q=>reason('brief_insufficient',q)) : missingFields.length ? missingFields.map(field=>reason('passport_field_'+field,'Нужно заполнить или уточнить: '+(require('../task-passport/profile').FIELDS.find(([id])=>id===field)?.[1] || field))) : [reason(missing ? 'passport_missing' : 'brief_insufficient',missing ? 'Нужен паспорт задачи.' : 'Нужно уточнить существенные поля паспорта.')]},
    gates:stopGates,editorDecision:{status:'pending'},findings:[],history:null,hub:null};
}

function modelFormat(rules,original = false) {
  const format = p.modelFormat(rules,original);
  format.name = 'text_reviewer_v2';
  format.schema.properties.criticalCopy = {type:'array',items:{type:'object',additionalProperties:false,
    required:['screenId','status','nodeIds','evidence'],properties:{screenId:{type:'string'},status:{type:'string',enum:['complete','partial','visual_only','unknown']},
      nodeIds:{type:'array',items:{type:'string'}},evidence:{type:'string'}}}};
  format.schema.required.push('criticalCopy');
  if (original) {
    format.schema.properties.expertUncertainty={type:'array',items:{type:'object',additionalProperties:false,required:['screenId','kind','requiresExpertDecision','evidence'],properties:{screenId:{type:'string'},kind:{type:'string',enum:['product','legal','financial']},requiresExpertDecision:{type:'boolean'},evidence:{type:'string'}}}};
    format.schema.required.push('expertUncertainty','passportCheck');
    format.schema.properties.passportCheck={type:'object',additionalProperties:false,required:['status','questions'],properties:{status:{type:'string',enum:['sufficient','insufficient']},questions:{type:'array',items:{type:'string'}}}};
  }
  return format;
}

function modelInput(input,previous,original = false) {
  const result = p.modelInput(input,previous);
  if (original) return result;
  return {...result,screens:result.screens.map(s => ({...s,texts:s.texts.map(t => ({...t,text:t.text.replace(/\s+/gu,' ').trim()}))}))};
}

async function review(raw,input,profile,options) {
  if (!raw || typeof raw !== 'object') throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
  const expertUncertainty = profile.original ? raw.expertUncertainty : [];
  if (profile.original && (!Array.isArray(expertUncertainty) || expertUncertainty.length > 60 || expertUncertainty.some(row => !exact(row,['screenId','kind','requiresExpertDecision','evidence']) || !input.screens.some(s => s.id===row.screenId) || !['product','legal','financial'].includes(row.kind) || typeof row.requiresExpertDecision !== 'boolean' || !text(row.evidence)))) throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
  if (!exact(raw,['screens','coverage','findings','previous','criticalCopy'].concat(profile.original ? ['expertUncertainty','passportCheck','classicRequired'] : [])) || !Array.isArray(raw.criticalCopy) || !raw.criticalCopy.every(row =>
    exact(row,['screenId','status','nodeIds','evidence']) && id(row.screenId) && enumOf(row.status,['complete','partial','visual_only','unknown']) &&
    list(row.nodeIds,140,id) && text(row.evidence))) throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
  if(profile.original) {
    p.validateClassic(raw.classicRequired,input.screens);
    if(!exact(raw.passportCheck,['status','questions']) || !['sufficient','insufficient'].includes(raw.passportCheck.status) || !list(raw.passportCheck.questions,32,q=>text(q,500))) throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
    if(raw.passportCheck.status==='insufficient') {
      if(raw.classicRequired.required || !raw.passportCheck.questions.length || ['screens','coverage','findings','previous','criticalCopy','expertUncertainty'].some(key=>!Array.isArray(raw[key]) || raw[key].length)) throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
      return stopped(input,profile,null,raw.passportCheck.questions);
    }
  }
  const {criticalCopy,expertUncertainty:ignoredExpert,passportCheck:ignoredPassport,...analysis} = raw;
  const {verdict,history,hub,...result} = await legacy.review(analysis,{...input,history:legacyHistory(input.history)},profile,options);
  const gates = initialGates(input,profile);
  const criticalByScreen = new Map(criticalCopy.map(row => [row.screenId,row]));
  const readable = new Set(raw.screens.filter(row => row?.status === 'readable').map(row => row.screenId));
  const criticalComplete = criticalCopy.length === input.screens.length && criticalByScreen.size === input.screens.length && input.screens.every(s => {
    const c = criticalByScreen.get(s.id);
    return c?.status === 'complete' && (profile.original ? c.nodeIds.every(id => s.texts.some(t => t.id===id)) : s.texts.length > 0 && same(c.nodeIds.slice().sort(),s.texts.map(t => t.id).sort())) &&
      readable.has(s.id);
  });
  gates.criticalTexts = gate(criticalComplete ? [] : [reason('critical_texts_unverified','Часть критичных текстов не подтверждена читаемыми слоями текущего снимка.')]);
  const significant = result.findings.filter(f => ['red','yellow'].includes(f.signal));
  const blocking = result.toFastTrack.length > 0;
  const designBlocker = significant.some(f => f.how === 'design' && result.toFastTrack.some(b => b.screenId === f.screenId && b.issue === f.issue));
  const basis = criticalComplete && !result.gaps.length && !result.comparison?.counts.unverified ? 'complete' :
    raw.screens.some(s => s.status === 'readable') || result.findings.length ? 'partial' : 'none';
  const readiness = {status:designBlocker ? 'requires_design_product' : significant.some(f => f.how === 'design') ? 'mixed' :
    significant.some(f => f.how === 'question') || basis === 'none' ? 'unknown' : 'text_only',basis};
  const reasons = Object.values(gates).flatMap(g => g.reasons);
  for (const row of expertUncertainty.filter(row => row.requiresExpertDecision)) reasons.push(reason('expert_'+row.kind,row.evidence));
  if (profile.original) for(const row of raw.classicRequired.reasons) reasons.push(reason('original_classic',row.issue));
  if (blocking && (!profile.original || !raw.classicRequired.reasons.length)) reasons.push(reason('flow_blocker','Есть блокирующий риск в сценарии или продукте.'));
  if (basis !== 'complete' && !reasons.some(r => r.kind === 'critical_texts_unverified')) reasons.push(reason('analysis_incomplete','Часть анализа или сравнения осталась неподтверждённой.'));
  if (readiness.status === 'unknown') reasons.push(reason('readiness_unknown','Способ устранения замечаний требует уточнения.'));
  const recommendation = {status:reasons.length ? 'classic' : 'fast_track_candidate',reasons};
  const editorDecision = {status:'pending'};
  const reviewRevision = hash([result.inputHash,result.run,result.date,readiness,recommendation,gates,result.findings]);
  const oldRuns = input.history?.version === 2 ? input.history.runs : (input.history?.runs || []).map(value =>
    ({kind:'legacy',value,editorDecision:{status:'legacy_unconfirmed'}}));
  const row = {kind:'reviewed',run:result.run,date:result.date,model:result.model,version:result.version,reviewRevision,readiness,recommendation,editorDecision};
  return {...result,schemaVersion:WIRE,readiness,recommendation,gates,editorDecision,reviewRevision,
    history:{...history,version:2,runs:[...oldRuns,row].slice(-10)},hub:null};
}

module.exports = {WIRE,MODEL_INSTRUCTIONS,ORIGINAL_MODEL_INSTRUCTIONS,validateInput,scopeRevision,legacyHistory,evidenceValid,initialGates,stopped,modelFormat,modelInput,review};
