'use strict';
const c=require('../editorial/capture');
const WIRE='apollo.task-passport.v3',ID='task-passport';
const {object:o,list,choice,string,nullable,strings}=c;
const passport=o({flowIds:strings,title:string,subtitle:string,status:string,
  sections:list(o({name:string,rows:list(o({label:string,source:choice(['brief','layout','hypothesis','missing','none']),value:string}))}))});
const linkSources=['prototype','connector','numbering','stepper','cta','content','screen_type','combined'];
const link=o({edgeIndex:{type:['integer','null']},from:nullable,to:nullable,source:choice(linkSources),
  status:choice(['confirmed','hypothesis','unknown']),confidence:choice(['high','medium','low','unknown']),reason:string,question:nullable});
const schema=o({status:choice(['draft','brief_insufficient']),passport:{anyOf:[passport,{type:'null'}]},questions:strings,links:list(link)});
const layout=[
  ['Паспорт',['Флоу','Платформа','Статус']],
  ['Контекст',['Тип задачи','Откуда приходит пользователь','Другие решения']],
  ['Задача',['Цель бизнеса','Джоба пользователя','Как работает фича']],
  ['Флоу',['Точка входа','Целевое действие','Сценарий по экранам','Корнер-кейсы']],
  ['Для редактора',['Что тексты обязаны донести','Чувствительные места','Подстановки','Новые названия','Не входит в эту итерацию']],
  ['Для оценки задачи',['Факты для решения fast-track или нет']],
];
const load=()=>c.profile(ID);
const capability=p=>c.capability(ID,p);
const inputError=b=>b?.schemaVersion!==WIRE ? 'INPUT_ENVELOPE' : !c.text(b.brief) ? 'INPUT_BRIEF' :
  c.inputError(b,ID,['schemaVersion','originalRevision','collectorSha256','brief','capture','images']);
const validateInput=b=>inputError(b)===null;
const preflight=b=>require('../editorial').briefRequired(b.brief) ? 'TASK_PASSPORT_BRIEF_REQUIRED' : null;
const stopped=b=>b.capture.screens.length ? null : {status:'flow_not_found',passport:null,csv:null,links:[],
  questions:['Не нашёл флоу. Выделите в Figma секцию или экраны и запустите ещё раз.'],captureEvidence:c.evidence(b)};
const promptFor=(b,p)=>c.prompt(p,b)+'\nPASSPORT должен иметь точные flowIds из capture и исходные sections/name/rows/label/source/value. Состав и порядок разделов/пунктов из оригинала: '+JSON.stringify(layout)+'. Завершающий раздел «Вопросы дизайнеру» содержит по отдельной строке на вопрос со своим label; фиксированная строка «Что уточнить» не требуется. Если вопросов нет, rows этого раздела может быть пустым. links — технические доказательства: каждой capture.edges соответствует ровно одна строка с edgeIndex; сохраняй source/from/to. Для новых гипотез edgeIndex=null. Неразрешённая/непрочитанная цель не подтверждена. Если неизвестная связь важна для сценария, целевого действия или критического условия, задай вопрос в questions или разделе «Вопросы дизайнеру»; в самой технической строке links вопрос может быть null. В draft вопросы и связи остаются рядом с PASSPORT, CSV строится из самого PASSPORT. При brief_insufficient passport=null, links=[], questions содержит уточнения.';
const reasons=new Set(['OUTPUT_ENVELOPE','OUTPUT_BYTES','OUTPUT_QUESTIONS','OUTPUT_REFUSAL','OUTPUT_PASSPORT_FIELDS','OUTPUT_FLOW_IDS','OUTPUT_PASSPORT_METADATA','OUTPUT_SECTIONS','OUTPUT_SECTION_FIELDS','OUTPUT_ROW_FIELDS','OUTPUT_ROW_SOURCE','OUTPUT_SECTION_ORDER','OUTPUT_SECTION_ROWS','OUTPUT_LINKS','OUTPUT_LINK_FIELDS','OUTPUT_LINK_SOURCE','OUTPUT_LINK_EVIDENCE','OUTPUT_LINK_CONFIRMATION','OUTPUT_LINK_HYPOTHESIS','OUTPUT_LINK_COVERAGE','OUTPUT_SCHEMA']);
const fail=reason=>{throw Object.assign(Error('TASK_PASSPORT_RESPONSE_INVALID'),{code:'TASK_PASSPORT_RESPONSE_INVALID',details:{reason}});};
const failureReason=error=>reasons.has(error?.details?.reason)?error.details.reason:'OUTPUT_VALIDATION';
const stringsOk=a=>Array.isArray(a) && a.every(v=>c.text(v) && v.trim());
const csvCell=v=>'"'+(/^[\t\r\n]|^\s*[=+\-@]/u.test(v)?"'":'')+v.replace(/"/g,'""')+'"';
function csv(p) {
  const labels={brief:'из брифа',layout:'из макета',hypothesis:'гипотеза — подтвердите',missing:'нужно заполнить'};
  return [['Раздел','Информация'],...p.sections.flatMap(s=>s.rows.map(r=>[s.name,r.label+(labels[r.source]?' ['+labels[r.source]+']':'')+': '+r.value]))]
    .map(row=>row.map(csvCell).join(',')).join('\r\n');
}
function validateResult(raw,input) {
  if (raw && typeof raw==='object' && Array.isArray(raw.links)) raw={...raw,links:raw.links.map(link=>
    link && typeof link==='object' && !Array.isArray(link) ? {...link,reason:link.reason??'',question:link.question==null || typeof link.question==='string' && !link.question.trim()?null:link.question}:link)};
  if (!c.exact(raw,['status','passport','questions','links']) || !['draft','brief_insufficient'].includes(raw.status)) fail('OUTPUT_ENVELOPE');
  if (Buffer.byteLength(JSON.stringify(raw))>512*1024) fail('OUTPUT_BYTES');
  if (!stringsOk(raw.questions)) fail('OUTPUT_QUESTIONS');
  if (!Array.isArray(raw.links)) fail('OUTPUT_LINKS');
  const proof=c.evidence(input);
  if (raw.status==='brief_insufficient') {
    if (raw.passport!==null || raw.links.length || !raw.questions.length) fail('OUTPUT_REFUSAL');
    return {...raw,csv:null,captureEvidence:proof};
  }
  const p=raw.passport;
  if (!c.exact(p,['flowIds','title','subtitle','status','sections'])) fail('OUTPUT_PASSPORT_FIELDS');
  if (JSON.stringify(p.flowIds)!==JSON.stringify(input.capture.flowIds)) fail('OUTPUT_FLOW_IDS');
  if (![p.title,p.subtitle,p.status].every(v=>c.text(v)&&v.trim())) fail('OUTPUT_PASSPORT_METADATA');
  if (!Array.isArray(p.sections) || !p.sections.length) fail('OUTPUT_SECTIONS');
  for (const section of p.sections) {
    if (!c.exact(section,['name','rows']) || !c.text(section.name) || !section.name.trim() ||
        !Array.isArray(section.rows) || section.name!=='Вопросы дизайнеру' && !section.rows.length) fail('OUTPUT_SECTION_FIELDS');
    for (const row of section.rows) {
      if (!c.exact(row,['label','source','value']) || !c.text(row.label) || section.name!=='Вопросы дизайнеру' && !row.label.trim() ||
          !c.text(row.value) || !row.value.trim()) fail('OUTPUT_ROW_FIELDS');
      if (!['brief','layout','hypothesis','missing','none'].includes(row.source)) fail('OUTPUT_ROW_SOURCE');
    }
  }
  if (JSON.stringify(p.sections.map(s=>s.name))!==JSON.stringify([...layout.map(([name])=>name),'Вопросы дизайнеру'])) fail('OUTPUT_SECTION_ORDER');
  if (p.sections.slice(0,-1).some((section,i)=>section.rows.length!==layout[i][1].length)) fail('OUTPUT_SECTION_ROWS');
  validateLinks(raw.links,input);
  if (!c.matches(raw,schema)) fail('OUTPUT_SCHEMA');
  return {...raw,csv:csv(p),captureEvidence:proof};
}
function validateLinks(links,input,{requireCoverage=true,allowNativeSources=false}={}) {
  const screens=new Set(input.capture.screens.map(s=>s.id)),seen=new Set();
  const readable=id=>screens.has(id) && !input.capture.unreadable?.some(s=>s.id===id);
  for (const l of links) {
    if (!c.exact(l,['edgeIndex','from','to','source','status','confidence','reason','question']) ||
        !(l.from===null || c.id(l.from)) || !(l.to===null || c.id(l.to)) ||
        !['confirmed','hypothesis','unknown'].includes(l.status) || !['high','medium','low','unknown'].includes(l.confidence) ||
        !c.text(l.reason) || !(l.question===null || c.text(l.question)&&l.question.trim())) fail('OUTPUT_LINK_FIELDS');
    if (!allowNativeSources && !linkSources.includes(l.source)) fail('OUTPUT_LINK_SOURCE');
    let native;
    if (l.edgeIndex!==null) {
      if (!Number.isSafeInteger(l.edgeIndex) || l.edgeIndex<0 || seen.has(l.edgeIndex) || !(native=input.capture.edges[l.edgeIndex]) ||
          native.from!==l.from || native.to!==l.to || native.source!==l.source) fail('OUTPUT_LINK_EVIDENCE');
      seen.add(l.edgeIndex);
    }
    if (allowNativeSources && !(native || linkSources.includes(l.source))) fail('OUTPUT_LINK_SOURCE');
    if (l.status==='confirmed' && (!native || native.source!=='prototype' || native.status!=='confirmed' ||
        l.from===l.to || !readable(l.from) || !readable(l.to))) fail('OUTPUT_LINK_CONFIRMATION');
    if (l.status==='hypothesis' && (!screens.has(l.from) || !screens.has(l.to) || l.from===l.to || allowNativeSources && native?.source==='connector-broken')) fail('OUTPUT_LINK_HYPOTHESIS');
  }
  if (requireCoverage && seen.size!==input.capture.edges.length) fail('OUTPUT_LINK_COVERAGE');
}
module.exports={WIRE,ID,schema,load,capability,validateInput,inputError,preflight,stopped,promptFor,validateResult,failureReason,images:c.images,csv,validateLinks};
