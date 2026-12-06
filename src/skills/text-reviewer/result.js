'use strict';

const { createHash } = require('node:crypto');
const p = require('./profile');
const MAX_FINDINGS = 60, MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const required = ['task_type','origin','goal','action','required_copy'];
const fields = [...required,'entry','scenario','job','sensitivity','states','mechanics','out_of_scope','substitutions'];
const id = value => typeof value === 'string' && /^[A-Za-z0-9:;_-]{1,160}$/.test(value);
const string = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const list = (value,max,test) => Array.isArray(value) && value.length <= max && value.every(test);
const nullable = (value,test) => value === null || test(value);
const exact = (value,keys) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const clean = value => value.replace(/\s+/gu,' ').trim();
const normalize = value => clean(value).toLowerCase();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const findingId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const verdicts = ['fast-track','classic','incomplete'];
const transitions = ['as-recommended','own-way','repeat','dropped','unverified'];
const count = number => Number.isSafeInteger(number) && number >= 0;

function validHistory(value, screens, allowUnviewed = false) {
  return value === null || (exact(value,['version','run','open','runs','stats']) && value.version === 1 && count(value.run) && value.run > 0 &&
    list(value.open,MAX_FINDINGS,f => exact(f,['id','screenId','nodeId','ruleId','issue','variant','firstRun','repeat']) &&
      findingId(f.id) && (screens.has(f.screenId) || allowUnviewed && id(f.screenId)) && nullable(f.nodeId,id) && string(f.ruleId,80) && string(f.issue,1000) &&
      nullable(f.variant,v => string(v,1200)) && count(f.firstRun) && f.firstRun > 0 && f.firstRun <= value.run && typeof f.repeat === 'boolean') &&
    new Set(value.open.map(f => f.id)).size === value.open.length &&
    list(value.runs,10,r => exact(r,['run','date','verdict','model','version']) && count(r.run) && string(r.date,32) && verdicts.includes(r.verdict) && string(r.model,140) && string(r.version,35)) &&
    value.runs.length > 0 && value.runs[value.runs.length-1].run === value.run &&
    exact(value.stats,['given','asRecommended','ownWay','dropped']) && Object.values(value.stats).every(count));
}

function imageSize(value) {
  if (typeof value !== 'string' || !value.startsWith('data:image/png;base64,') || value.length > 2_800_000) return 0;
  const encoded = value.slice(22);
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return 0;
  const bytes = Buffer.from(encoded,'base64');
  if (bytes.length < 33 || bytes.length > 2 * 1024 * 1024 || bytes.toString('hex',0,8) !== '89504e470d0a1a0a' ||
      bytes.toString('ascii',12,16) !== 'IHDR') return 0;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && width <= 1600 && height <= 1600 ? bytes.length : 0;
}

function validateInput(body, {allowUnviewedHistory = false} = {}) {
  if (!exact(body,['schemaVersion','name','screens','links','passport','history','platform']) || body.schemaVersion !== p.WIRE ||
      !string(body.name,240) || !['ab','abm'].includes(body.platform) || !list(body.passport,75,item =>
        exact(item,['id','field','text','hypothesis']) && id(item.id) && fields.includes(item.field) && string(item.text,1200) && typeof item.hypothesis === 'boolean' && !/^Нужно заполнить(\s|$)/iu.test(item.text)) ||
      new Set(body.passport.map(item => item.id)).size !== body.passport.length || !required.every(field => body.passport.some(item => item.field === field))) return false;
  let bytes = 0, chars = 0;
  if (!Array.isArray(body.screens) || !body.screens.length || !body.screens.every(screen => {
    if (!exact(screen,['id','name','texts','image']) || !id(screen.id) || !string(screen.name,240) ||
        !list(screen.texts,140,t => exact(t,['id','text','role']) && id(t.id) && string(t.text,1200) &&
          ['button','title','description','label','placeholder','error',''].includes(t.role))) return false;
    const size = imageSize(screen.image);
    if (!size || new Set(screen.texts.map(t => t.id)).size !== screen.texts.length) return false;
    bytes += size;
    chars += screen.texts.reduce((sum,t) => sum + t.text.length,0);
    return bytes <= MAX_IMAGE_BYTES && chars <= 36_000;
  })) return false;
  const screens = new Set(body.screens.map(screen => screen.id));
  return screens.size === body.screens.length && validHistory(body.history,screens,allowUnviewedHistory) && list(body.links,160,link =>
    exact(link,['from','to','signal']) && link.from !== link.to && ['prototype','connector'].includes(link.signal) &&
    (screens.has(link.from) && screens.has(link.to) || link.signal === 'connector' &&
      (link.from === null && screens.has(link.to) || link.to === null && screens.has(link.from))));
}

async function review(raw, input, skill, {model, date, cleanVariants}) {
  if (!exact(raw,['screens','coverage','findings','previous'].concat(skill.original ? ['classicRequired'] : [])) || !Array.isArray(raw.screens) ||
      !list(raw.coverage,75,()=>true) || !list(raw.findings,MAX_FINDINGS,()=>true) || !list(raw.previous,MAX_FINDINGS,()=>true)) throw p.error('TEXT_REVIEWER_RESPONSE_INVALID');
  const screens = new Map(input.screens.map(s => [s.id,s]));
  if(skill.original) p.validateClassic(raw.classicRequired,input.screens);
  const requirements = new Map(input.passport.filter(f => f.field === 'required_copy').map(f => [f.id,f]));
  const old = new Map((input.history?.open || []).map(f => [f.id,f]));
  const accepted = new Map(), status = new Map(), coverageMap = new Map(), issues = new Set();
  const run = (input.history?.run || 0) + 1;
  const gap = message => issues.add(message);
  for (const row of raw.screens) {
    if (!exact(row,['screenId','status']) || !screens.has(row.screenId) || !['readable','unclear'].includes(row.status) || status.has(row.screenId)) {
      gap('Некоторые статусы экранов не подтверждены.'); continue;
    }
    status.set(row.screenId,row.status);
  }
  for (const s of screens.values()) if (status.get(s.id) !== 'readable') gap('Не удалось полностью прочитать экран «' + s.name + '».');
  for (const row of raw.coverage) {
    if (!exact(row,['requirementId','screenId','status','evidence']) || !requirements.has(row.requirementId) ||
        !p.coverageStates.includes(row.status) || !nullable(row.screenId,x => screens.has(x)) ||
        (['covered','late'].includes(row.status) && (!row.screenId || status.get(row.screenId) !== 'readable')) ||
        !string(row.evidence,1000) || coverageMap.has(row.requirementId)) { gap('Часть строк покрытия не подтверждена.'); continue; }
    coverageMap.set(row.requirementId,row);
  }
  const coverage = Array.from(requirements, ([requirementId,f]) => {
    const row = coverageMap.get(requirementId) || {requirementId,screenId:null,status:'unknown',evidence:'Требование не было подтверждено.'};
    if (row.status === 'unknown') gap('Покрытие требований паспорта проверено частично.');
    return {...row,text:f.text};
  });
  for (const f of raw.findings) {
    if (!exact(f,['ruleId','screenId','nodeId','requirementId','signal','how','evidence','issue','variant','previousId']) ||
        !p.signals.includes(f.signal) || !p.resolutions.includes(f.how) || !skill.rules.includes(f.ruleId) || !screens.has(f.screenId) ||
        !nullable(f.requirementId,x => requirements.has(x)) || !string(f.evidence,1000) || !string(f.issue,1000) ||
        !nullable(f.nodeId,id) || !nullable(f.previousId,findingId) ||
        (f.how === 'text' ? !string(f.variant,1200) : f.variant !== null) ||
        (f.signal === 'green' ? f.how !== 'none' : f.signal === 'info' ? f.how !== 'question' : !['text','design','question'].includes(f.how)) ||
        (f.how === 'question' && f.signal !== 'info' && !skill.original && !['coverage.conflict','intent.promise'].includes(f.ruleId))) {
      gap('Часть замечаний не прошла проверку.'); continue;
    }
    const screen = screens.get(f.screenId), node = f.nodeId === null ? null : screen.texts.find(t => t.id === f.nodeId);
    if ((f.nodeId !== null && (!node || !clean(node.text).includes(clean(f.evidence)))) ||
        (f.how === 'text' && !node && status.get(f.screenId) !== 'readable')) { gap('Часть замечаний не привязана к видимому тексту.'); continue; }
    if (f.requirementId && requirements.get(f.requirementId).hypothesis && f.signal === 'red') {
      f.signal = 'info'; f.how = 'question'; f.variant = null;
    }
    const previous = old.get(f.previousId);
    const match = previous?.screenId === f.screenId && previous.ruleId === f.ruleId && previous.nodeId === f.nodeId ? previous : null;
    const key = hash([f.ruleId,f.screenId,f.nodeId,f.requirementId,normalize(f.evidence)]).slice(0,24);
    const same = match || old.get(key);
    const finding = {id:same?.id || key, ruleId:f.ruleId, screenId:f.screenId, nodeId:f.nodeId, requirementId:f.requirementId,
      signal:f.signal, how:f.how, evidence:f.evidence, issue:f.issue, variant:f.variant, firstRun:same?.firstRun || run, repeat:!!same};
    if (!accepted.has(finding.id) && (f.signal !== 'green' || Array.from(accepted.values()).filter(row => row.signal === 'green').length < 2)) accepted.set(finding.id,finding);
  }
  const findings = Array.from(accepted.values());
  for (const row of coverage) if (['late','missing'].includes(row.status) && !findings.some(f => f.requirementId === row.requirementId && (skill.original || f.ruleId === 'coverage.timing'))) {
    gap('Для части требований не получены рекомендации.');
  }
  if (findings.some(f => f.variant)) {
    try { await cleanVariants(findings.filter(f => f.variant),screens,input.platform); }
    catch { gap('Варианты замены не прошли формальную проверку.'); }
  }
  const compared = new Map(), changes = [], continuing = [];
  for (const entry of raw.previous) {
    if (exact(entry,['id','status','evidence']) && old.has(entry.id) && p.observations.includes(entry.status) && string(entry.evidence,1000)) {
      compared.set(entry.id,compared.has(entry.id) ? null : entry);
    }
  }
  const stats = {...(input.history?.stats || {given:0,asRecommended:0,ownWay:0,dropped:0})};
  const countable = f => ['red','yellow'].includes(f.signal);
  for (const previous of old.values()) {
    if (!screens.has(previous.screenId)) { continuing.push(previous); continue; }
    const entry = compared.get(previous.id), current = accepted.get(previous.id);
    const text = screens.get(previous.screenId)?.texts.find(t => t.id === previous.nodeId)?.text;
    let next = 'unverified';
    if (current && countable(current)) next = 'repeat';
    else if (status.get(previous.screenId) === 'readable' && entry?.status === 'resolved' && (!previous.nodeId || text)) {
      next = previous.variant && text && normalize(previous.variant) === normalize(text) ? 'as-recommended' : 'own-way';
    } else if (status.get(previous.screenId) === 'readable' && entry?.status === 'removed' && previous.nodeId && !text) next = 'dropped';
    if (next === 'as-recommended') stats.asRecommended++;
    if (next === 'own-way') stats.ownWay++;
    if (next === 'dropped') stats.dropped++;
    if (next === 'unverified') continuing.push(previous);
    changes.push({id:previous.id,screenId:previous.screenId,issue:previous.issue,status:next});
  }
  const open = findings.filter(countable).map(({id,screenId,nodeId,ruleId,issue,variant,firstRun,repeat}) =>
    ({id,screenId,nodeId,ruleId,issue,variant,firstRun,repeat}));
  const newCount = open.filter(f => !old.has(f.id)).length;
  stats.given += newCount;
  const remaining = continuing.filter(f => !open.some(current => current.id === f.id));
  if (open.length + remaining.length > MAX_FINDINGS) throw p.error('TEXT_REVIEWER_HISTORY_LIMIT');
  const nonText = findings.filter(f => countable(f) && f.how !== 'text');
  const blockers = nonText.filter(f => f.signal === 'red');
  if(skill.original) {
    for(const row of raw.classicRequired.reasons) if(!blockers.some(b=>b.screenId===row.screenId && b.issue===row.issue)) blockers.push(row);
  } else {
  blockers.push(...findings.filter(f => countable(f) && ['coverage.conflict','intent.promise'].includes(f.ruleId) && !blockers.includes(f)));
  const yellow = nonText.filter(f => f.signal === 'yellow');
  if (yellow.length >= 3) for (const f of yellow) {
    if (yellow.length - blockers.filter(blocker => yellow.includes(blocker)).length < 3) break;
    if (!blockers.includes(f)) blockers.push(f);
  }
  }
  const legacyOriginal = skill.original && input.schemaVersion===p.WIRE;
  if(legacyOriginal) gap('Клиент v1 не передаёт авторитетные v2-доказательства флоу, UX Writer и критичных текстов. Рекомендация ограничена классическим процессом; решение редактора не подтверждено.');
  const verdict = blockers.length || legacyOriginal ? 'classic' : issues.size || changes.some(row => row.status === 'unverified') ? 'incomplete' : 'fast-track';
  const counts = {red:findings.filter(f => f.signal === 'red').length,yellow:findings.filter(f => f.signal === 'yellow').length,nonText:nonText.length};
  const version = skill.version;
  const runs = [...(input.history?.runs || []),{run,date,verdict,model,version}].slice(-10);
  const history = {version:1,run,open:[...open,...remaining],runs,stats};
  const toFastTrack = blockers.slice(0,5).map(f => ({screenId:f.screenId,issue:f.issue}));
  const comparison = input.history ? {newCount,changes,counts:Object.fromEntries(transitions.map(s => [s,changes.filter(f => f.status === s).length]))} : null;
  const hub = verdict === 'incomplete' || legacyOriginal ? null : `#text-review verdict=${verdict} run=${run} screens=${screens.size} red=${counts.red} yellow=${counts.yellow} non_text=${counts.nonText}`;
  return {schemaVersion:p.WIRE, name:input.name, verdict, run, date, version, model, releaseId:skill.releaseId,
    inputHash:hash([input,skill.releaseId,model]), screens:input.screens.map(({id,name}) => ({id,name})),
    coverage, findings, toFastTrack, counts, comparison, history, gaps:Array.from(issues), hub};
}

module.exports = { MAX_FINDINGS, MAX_IMAGE_BYTES, validateInput, review };
