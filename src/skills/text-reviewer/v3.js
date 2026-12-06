'use strict';
const c=require('../editorial/capture');
const {RESPONSE_INVALID,failureReason,invalidOutput,originalFailureReason}=require('./diagnostics');
const WIRE='apollo.text-reviewer.v3',ID='text-reviewer';
const clarification={"url": "https://github.com/nkichigin/figma-skills/pull/2#issuecomment-7409642557", "updatedAt": "2026-12-04T11:07:12Z", "body": "@Ackedze \u042f \u0441\u0432\u0435\u0440\u0438\u043b \u044d\u0442\u043e \u0441 \u0442\u0435\u043a\u0443\u0449\u0438\u043c \u043a\u043e\u0434\u043e\u043c Text Reviewer \u043d\u0430 4cb3f68: explicit-links \u0441\u0435\u0439\u0447\u0430\u0441 \u043e\u0437\u043d\u0430\u0447\u0430\u0435\u0442, \u0447\u0442\u043e \u0432\u0441\u0435 \u0432\u044b\u0431\u0440\u0430\u043d\u043d\u044b\u0435 \u044d\u043a\u0440\u0430\u043d\u044b \u043f\u043e\u043a\u0440\u044b\u0442\u044b \u0441\u0432\u044f\u0437\u044f\u043c\u0438 \u0438 \u0434\u043b\u044f \u043d\u0438\u0445 \u043f\u043e\u043b\u0443\u0447\u0430\u0435\u0442\u0441\u044f \u0435\u0434\u0438\u043d\u0441\u0442\u0432\u0435\u043d\u043d\u044b\u0439 \u043b\u0438\u043d\u0435\u0439\u043d\u044b\u0439 \u043f\u043e\u0440\u044f\u0434\u043e\u043a. \u0412 \u0440\u0430\u0441\u0447\u0451\u0442 \u0432\u0445\u043e\u0434\u044f\u0442 \u0438 \u043f\u0440\u043e\u0442\u043e\u0442\u0438\u043f\u043d\u044b\u0435 \u0441\u0432\u044f\u0437\u0438, \u0438 \u043a\u043e\u043d\u043d\u0435\u043a\u0442\u043e\u0440\u044b \u043d\u0430 \u043a\u0430\u043d\u0432\u0435. \u041f\u043e\u044d\u0442\u043e\u043c\u0443 \u0432 \u043f\u0440\u0438\u043c\u0435\u0440\u0435 \u0441 \u0434\u0432\u0443\u043c\u044f \u044d\u043a\u0440\u0430\u043d\u0430\u043c\u0438 \u0438 \u043e\u0434\u043d\u0438\u043c \u043a\u043e\u043d\u043d\u0435\u043a\u0442\u043e\u0440\u043e\u043c A \u2192 B \u0441\u0431\u043e\u0440\u0449\u0438\u043a \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0442\u0435\u043b\u044c\u043d\u043e \u043c\u043e\u0436\u0435\u0442 \u0432\u044b\u0441\u0442\u0430\u0432\u0438\u0442\u044c explicit-links.\r\n\r\n\u042f \u0431\u044b \u0440\u0430\u0437\u0434\u0435\u043b\u044f\u043b \u043f\u043e\u0440\u044f\u0434\u043e\u043a \u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0438 \u044d\u043a\u0440\u0430\u043d\u043e\u0432 \u0438 \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u0435 \u043f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u0442\u0435\u043b\u044c\u0441\u043a\u043e\u0433\u043e \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0430. \u041a\u043e\u043d\u043d\u0435\u043a\u0442\u043e\u0440 \u043c\u043e\u0436\u0435\u0442 \u043f\u043e\u043c\u043e\u0447\u044c \u0443\u043f\u043e\u0440\u044f\u0434\u043e\u0447\u0438\u0442\u044c \u044d\u043a\u0440\u0430\u043d\u044b \u0434\u043b\u044f \u0440\u0435\u0432\u044c\u044e, \u043d\u043e \u0441\u0430\u043c \u043f\u043e \u0441\u0435\u0431\u0435 \u043d\u0435 \u0434\u043e\u043a\u0430\u0437\u044b\u0432\u0430\u0435\u0442, \u0447\u0442\u043e \u043f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u0442\u0435\u043b\u044c \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0442\u0435\u043b\u044c\u043d\u043e \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0438\u0442 \u0438\u0437 A \u0432 B. \u041f\u0440\u0435\u0434\u043b\u0430\u0433\u0430\u044e \u0441\u0447\u0438\u0442\u0430\u0442\u044c \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u0435\u043c \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0430 \u0442\u043e\u043b\u044c\u043a\u043e \u043f\u0440\u043e\u0442\u043e\u0442\u0438\u043f\u043d\u0443\u044e \u0441\u0432\u044f\u0437\u044c; \u043a\u043e\u043d\u043d\u0435\u043a\u0442\u043e\u0440 \u043d\u0430 \u043a\u0430\u043d\u0432\u0435 \u2014 \u0433\u0438\u043f\u043e\u0442\u0435\u0437\u043e\u0439. \u0422\u043e\u0433\u0434\u0430 \u043e\u0434\u0438\u043d \u043a\u043e\u043d\u043d\u0435\u043a\u0442\u043e\u0440 \u043d\u0435 \u0441\u043d\u0438\u043c\u0430\u0435\u0442 \u043e\u0433\u0440\u0430\u043d\u0438\u0447\u0435\u043d\u0438\u0435 \u043f\u043e \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0435\u043d\u043d\u043e\u043c\u0443 \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0443 \u0434\u043b\u044f fast-track, \u0445\u043e\u0442\u044f \u043e\u0441\u0442\u0430\u043b\u044c\u043d\u044b\u0435 \u0443\u0441\u043b\u043e\u0432\u0438\u044f \u043e\u0446\u0435\u043d\u0438\u0432\u0430\u044e\u0442\u0441\u044f \u043e\u0442\u0434\u0435\u043b\u044c\u043d\u043e."};
const {object:o,list,choice,string,nullable,strings}=c;
const count={type:'integer',minimum:0},positive={type:'integer',minimum:1};
const rec={signal:choice(['red','yellow','green','info']),check:string,criterion:string,original:nullable,issue:string,
  source:string,confidence:string,action:choice(['исправить текстом','нужно решение команды/дизайнера','задать вопрос']),
  how:choice(['text','design','question']),variant:nullable,repeat:{type:'boolean'}};
const stats={asRecommended:count,ownWay:count,notFixed:count};
const screen=o({id:string,name:string,recs:list(o(rec)),status:choice(['checked-issues','checked-clean','checked-partial','not-checked'])});
const reviewSchema=o({screenIds:strings,flowName:string,date:string,run:positive,
  verdict:choice(['fast-track','classic','stopped']),reason:string,textOnlyReadiness:choice(['text-only','mixed','requires-design/product']),
  coverage:o({reviewed:count,total:count,label:choice(['complete','partial','none']),limitations:strings}),
  requirements:list(o({requirement:string,status:choice(['выполнено','частично','не найдено','не проверено']),screenId:nullable,screenName:nullable,evidence:string})),
  screens:list(screen),
  flowRecs:list(o({screenId:nullable,screenName:nullable,...rec})),toFastTrack:strings,
  sinceLast:{anyOf:[o({...stats,newItems:count,notFixedList:strings}),{type:'null'}]},agentStats:o({given:count,...stats}),
  history:list(o({run:positive,date:string,verdict:choice(['fast-track','classic','stopped']),red:count,yellow:count,nonText:count})),
  // State is returned by the original renderer; the model has no authority to certify an editor.
  state:o({})});
// Match the renderer's String.trim(), including non-ASCII whitespace.
const filledText={...string,pattern:'[^\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]'};
const emptyVariant={type:['string','null'],enum:['',null]};
const optionalScreenId={anyOf:[filledText,{type:'null'}]};
const findingActions=[
  ['исправить текстом','text',filledText],
  ['нужно решение команды/дизайнера','design',emptyVariant],
  ['задать вопрос','question',emptyVariant],
];
function modelFinding(fields,supportsBounds) {
  const evidence={...fields,check:filledText,criterion:filledText,issue:filledText,source:filledText,confidence:filledText};
  const groups=supportsBounds?findingActions.map(action=>[action]):[findingActions.slice(0,1),findingActions.slice(1)];
  return {anyOf:groups.map(group=>{
    const [[,,variant]]=group;
    return o({...evidence,action:choice(group.map(([action])=>action)),how:choice(group.map(([,how])=>how)),variant});
  })};
}

function modelReview(supportsBounds) {
  const minimum=(schema,description)=>supportsBounds?schema:{type:'integer',description};
  const nonNegative=minimum(count,'Целое число от 0.');
  const positiveRun=minimum(positive,'Положительное целое число.');
  const statsFields={asRecommended:nonNegative,ownWay:nonNegative,notFixed:nonNegative};
  const recommendations=list(modelFinding(rec,supportsBounds));
  const screenWithStatus=(statuses,cardinality)=>o({
    id:filledText,name:filledText,recs:{...recommendations,...cardinality},status:choice(statuses),
  });
  const outcomes=reviewSchema.properties;
  const requirement=outcomes.requirements.items.properties;
  const history=outcomes.history.items.properties;
  return o({...outcomes,
    screenIds:{...list(filledText),minItems:1},flowName:filledText,date:filledText,run:positiveRun,reason:filledText,
    coverage:o({...outcomes.coverage.properties,reviewed:nonNegative,total:nonNegative}),
    requirements:list(o({...requirement,requirement:filledText,evidence:filledText,screenId:optionalScreenId})),
    // Claude limits union-typed parameters, so the prompt and renderer also cover screen status and non-text action pairing.
    screens:list(supportsBounds?{anyOf:[
      screenWithStatus(['checked-clean','not-checked'],{maxItems:0}),
      screenWithStatus(['checked-issues'],{minItems:1}),
      screenWithStatus(['checked-partial'],{}),
    ]}:o({...screen.properties,id:filledText,name:filledText,recs:recommendations})),
    flowRecs:list(modelFinding({screenId:optionalScreenId,screenName:nullable,...rec},supportsBounds)),toFastTrack:list(filledText),
    sinceLast:{anyOf:[o({...statsFields,newItems:nonNegative,notFixedList:list(filledText)}),{type:'null'}]},
    agentStats:o({given:nonNegative,...statsFields}),
    history:list(o({...history,run:positiveRun,date:filledText,red:nonNegative,yellow:nonNegative,nonText:nonNegative})),
  });
}
const constrainedReviewSchema=modelReview(true),claudeReviewSchema=modelReview(false);
const screenStatusInstructions='\nДля каждого экрана сначала заполни recs замечаниями по правилам оригинала, затем укажи status. Проверь каждую пару status и recs перед отправкой REVIEW.\n'
  +'checked-clean — экран проверен полностью и замечаний нет, recs = [].\n'
  +'checked-issues — экран проверен полностью и есть хотя бы одно замечание в recs.\n'
  +'checked-partial — экран проверен частично, сохрани в recs все замечания, которые удалось установить.\n'
  +'not-checked — экран не проверен, recs = []. Сохраняй замечания даже если они требуют решения команды или уточняющего вопроса.';
const reviewContractInstructions='\nСверь recs и flowRecs с оригинальным render_review.js. '
  +'Для how="text" используй action="исправить текстом" и непустой текст замены в variant. Если для замены не хватает фактов, применяй исходные правила выбора действия и не выдумывай формулировку. '
  +'Для how="design" используй action="нужно решение команды/дизайнера", для how="question" — action="задать вопрос". В обоих случаях variant равен null или пустой строке.\n'
  +'screenIds — непустой список уникальных ID в том же порядке, что и screens. screenId в requirements и flowRecs равен null либо входит в screenIds. '
  +'В coverage total равен числу экранов, reviewed — числу экранов со статусом, отличным от not-checked. '
  +'label = none при reviewed = 0, partial при неполном списке просмотренных экранов или наличии checked-partial, иначе complete.';
const load=()=>c.profile(ID);
const capability=p=>c.capability(ID,p);
const validateInput=b=>b?.schemaVersion===WIRE && ['unknown','not-run','passed','issues','partial','failed'].includes(b.uxWriterStatus) &&
  c.valid(b,ID,['schemaVersion','originalRevision','collectorSha256','capture','images','uxWriterStatus']);
function stopped(input) {
  const p=input.capture;
  const questions=p.passportAmbiguous ? [p.passportQuestion || 'Какой паспорт относится к выбранному флоу?'] :
    !p.passport ? ['Какой паспорт относится к выбранному флоу?'] : !p.screens.length ? ['Какие экраны нужно проверить?'] : null;
  return questions ? {status:'stopped',questions,review:null,csv:null,captureEvidence:c.evidence(input)} : null;
}
const promptFor=(b,p)=>c.prompt(p,b)+'\n'+clarification.url+' ('+clarification.updatedAt+')\n'+clarification.body+'\nВерни один канонический REVIEW. Названия, ID и порядок screens/screenIds совпадают с capture; новые правила, прежние Apollo gates и роли финального редактора не добавляются. Метаданные предыдущей истории — только сохранённые данные, не подтверждение редактора. state={} в модельном ответе; Proxy сохраняет исходный state и добавляет в apolloReviewV3 этот проверенный REVIEW для следующего original capture.previous. Готовность textOnlyReadiness и маршрут verdict — два самостоятельных вывода оригинала. Неизвестный uxWriterStatus не означает passed.'+screenStatusInstructions+reviewContractInstructions;
function validateResult(raw,input,profile) {
  const fail=reason=>{throw invalidOutput(reason);};
  // These cells are optional in the pinned original renderer; null is their wire representation.
  const rec=row=>row && typeof row==='object' && !Array.isArray(row) ? {...row,original:row.original??null,variant:row.variant??null} : row;
  const reference=row=>row && typeof row==='object' && !Array.isArray(row) ? {...row,screenId:row.screenId??null,screenName:row.screenName??null} : row;
  if(raw && typeof raw==='object' && !Array.isArray(raw)) raw={...raw,
    flowRecs:raw.flowRecs==null?[]:Array.isArray(raw.flowRecs)?raw.flowRecs.map(row=>rec(reference(row))):raw.flowRecs,
    requirements:Array.isArray(raw.requirements)?raw.requirements.map(reference):raw.requirements,
    screens:Array.isArray(raw.screens)?raw.screens.map(screen=>screen && typeof screen==='object' && !Array.isArray(screen) ?
      {...screen,recs:Array.isArray(screen.recs)?screen.recs.map(rec):screen.recs}:screen):raw.screens};
  if (!c.matches(raw,reviewSchema)) fail('OUTPUT_FIELDS');
  if (Buffer.byteLength(JSON.stringify(raw))>512*1024) fail('OUTPUT_BYTES');
  const {validateReview,reviewCsv}=require('../editorial/review-format').forProfile(profile);
  try {validateReview(raw);} catch(error) {fail(originalFailureReason(error));}
  if (!c.exact(raw,Object.keys(reviewSchema.properties)) || !c.text(JSON.stringify(raw),512*1024)) fail('OUTPUT_FIELDS');
  if (JSON.stringify(raw.screenIds)!==JSON.stringify(input.capture.screens.map(s=>s.id)) ||
      raw.screens.some((s,i)=>s.name!==input.capture.screens[i].name)) fail('OUTPUT_SCREEN_SCOPE');
  if (raw.verdict==='fast-track' && raw.coverage.label!=='complete') fail('OUTPUT_FAST_TRACK_COVERAGE');
  if ([...raw.requirements,...raw.flowRecs].some(r=>r.screenId!==null && r.screenName!==null &&
      r.screenName!==input.capture.screens.find(s=>s.id===r.screenId)?.name)) fail('OUTPUT_REFERENCE_SCOPE');
  // A namespaced snapshot preserves pre-existing state, including unviewed screens, without certifying it.
  const state=input.capture.previous?.state;
  const review={...raw,state:{...(state && typeof state==='object' && !Array.isArray(state)?state:{}),apolloReviewV3:{...raw,state:{}}}};
  return {status:'reviewed',review,csv:reviewCsv(review),captureEvidence:c.evidence(input),
    previous:input.capture.previous??null,editorDecision:{status:'pending'}};
}
const nativeEnvelope=schema=>o({action:choice(['review','request_texts']),review:{anyOf:[schema,{type:'null'}]},textIds:strings});
const nativeSchema=nativeEnvelope(reviewSchema);
function previousRun(input){
  const state=input.capture.previous?.state;
  const current=state?.apolloReviewV3?.run,legacy=state?.run;
  return Number.isSafeInteger(current)&&current>0?current:Number.isSafeInteger(legacy)&&legacy>0?legacy:0;
}
const nativePrompt=(input,p)=>promptFor(input,p)+'\nТехнический readonly обмен: если для точной цитаты или нечитаемого фрагмента нужны слои, верни {action:"request_texts",review:null,textIds:[точные ID ещё не прочитанных экранов]}. Это исходный TEXT_IDS collect_review.js. Не запрашивай повторно уже предоставленные или явно недоступные данные. Когда фактов достаточно, верни {action:"review",review:канонический REVIEW,textIds:[]}. Native не меняет макет; недоступные rows — ограничения покрытия по исходному навыку. Предыдущий номер запуска из сохранённого состояния: '+previousRun(input)+'. Новый номер отражает новый запуск, повторное сохранение REVIEW его не меняет.';
function modelFormat(native,provider) {
  const schema=provider==='claude'?claudeReviewSchema:constrainedReviewSchema;
  return {name:native?'text_reviewer_v3_native':'text_reviewer_v3',invalidCode:RESPONSE_INVALID,schema:native?nativeEnvelope(schema):schema};
}
module.exports={WIRE,ID,load,capability,validateInput,stopped,promptFor,nativePrompt,nativeSchema,previousRun,validateResult,modelFormat,failureReason,images:c.images};
