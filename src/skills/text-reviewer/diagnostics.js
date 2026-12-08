'use strict';

const RESPONSE_INVALID = 'TEXT_REVIEWER_RESPONSE_INVALID';
const originalChecks = new Map([
  ['ожидался объект.','OUTPUT_ORIGINAL_REVIEW_OBJECT'],
  ['screenIds должен содержать уникальные ID экранов.','OUTPUT_ORIGINAL_SCREEN_IDS'],
  ['нужны flowName, date и положительный номер run.','OUTPUT_ORIGINAL_METADATA'],
  ['verdict, textOnlyReadiness или reason отсутствует либо недопустим.','OUTPUT_ORIGINAL_VERDICT'],
  ['screens должны соответствовать screenIds.','OUTPUT_ORIGINAL_SCREEN_COUNT'],
  ['у каждого экрана нужны id, name, status и массив recs.','OUTPUT_ORIGINAL_SCREEN_FIELDS'],
  ['ID экранов в screens должны совпадать с screenIds и не повторяться.','OUTPUT_ORIGINAL_SCREEN_IDENTITY'],
  ['экран «…» помечен checked-clean, но содержит замечания.','OUTPUT_ORIGINAL_CLEAN_HAS_RECS'],
  ['экран «…» помечен checked-issues без замечаний.','OUTPUT_ORIGINAL_ISSUES_WITHOUT_RECS'],
  ['экран «…» не проверен, но содержит замечания.','OUTPUT_ORIGINAL_UNCHECKED_HAS_RECS'],
  ['замечание экрана «…» имеет неполные или недопустимые поля.','OUTPUT_ORIGINAL_RECOMMENDATION_FIELDS'],
  ['исходный текст замечания экрана «…» должен быть строкой.','OUTPUT_ORIGINAL_RECOMMENDATION_ORIGINAL'],
  ['variant замечания экрана «…» должен быть строкой.','OUTPUT_ORIGINAL_RECOMMENDATION_VARIANT_TYPE'],
  ['для текстовой правки экрана «…» нужен вариант замены.','OUTPUT_ORIGINAL_TEXT_VARIANT_REQUIRED'],
  ['для замечания без текстовой правки экрана «…» variant должен быть пустым.','OUTPUT_ORIGINAL_NON_TEXT_VARIANT'],
  ['screenIds и screens должны содержать одинаковый порядок экранов.','OUTPUT_ORIGINAL_SCREEN_ORDER'],
  ['requirements должен быть массивом.','OUTPUT_ORIGINAL_REQUIREMENTS'],
  ['требование паспорта имеет неполные поля или неизвестный screenId.','OUTPUT_ORIGINAL_REQUIREMENT_FIELDS'],
  ['visualEvidence должен содержать общий снимок и запись каждого экрана.','OUTPUT_ORIGINAL_VISUAL_EVIDENCE_FIELDS'],
  ['visualEvidence не соответствует ID, порядку или состоянию снимков.','OUTPUT_ORIGINAL_VISUAL_EVIDENCE_SCOPE'],
  ['замечание экрана «…» должно быть связано с требованием паспорта и иметь доказательства.','OUTPUT_ORIGINAL_RECOMMENDATION_EVIDENCE'],
  ['evidenceState должен различать подтверждённый результат и недостаток данных.','OUTPUT_ORIGINAL_REQUIREMENT_EVIDENCE'],
  ['неизвестная важность требования паспорта.','OUTPUT_ORIGINAL_REQUIREMENT_IMPORTANCE'],
  ['screenIds требования содержат неизвестный экран.','OUTPUT_ORIGINAL_REQUIREMENT_SCOPE'],
  ['для неполного важного требования нужны конкретные gap и nextStep.','OUTPUT_ORIGINAL_REQUIREMENT_NEXT_STEP'],
  ['coverage должен содержать reviewed, total и limitations.','OUTPUT_ORIGINAL_COVERAGE_FIELDS'],
  ['счётчики или label coverage не соответствуют статусам экранов.','OUTPUT_ORIGINAL_COVERAGE_MISMATCH'],
  ['toFastTrack или history имеют неверную структуру.','OUTPUT_ORIGINAL_HISTORY_OR_FAST_TRACK'],
  ['agentStats должен содержать числовые счётчики.','OUTPUT_ORIGINAL_AGENT_STATS'],
  ['sinceLast должен быть null или содержать счётчики и notFixedList.','OUTPUT_ORIGINAL_SINCE_LAST'],
  ['flowRecs имеют неверную структуру.','OUTPUT_ORIGINAL_FLOW_RECOMMENDATIONS'],
  ['flowRecs должны быть связаны с требованием паспорта и иметь доказательства.','OUTPUT_ORIGINAL_FLOW_RECOMMENDATIONS'],
  ['confirmedFacts имеют неверную структуру.','OUTPUT_ORIGINAL_CONFIRMED_FACTS'],
  ['previousComparisons имеют неверную структуру.','OUTPUT_ORIGINAL_PREVIOUS_COMPARISONS'],
  ['state должен быть объектом для следующего запуска.','OUTPUT_ORIGINAL_STATE_OBJECT'],
  ['state не сериализуется в JSON.','OUTPUT_ORIGINAL_STATE_SERIALIZATION'],
]);
const reasons = new Set([
  'OUTPUT_PROVIDER_RESPONSE','OUTPUT_NATIVE_ENVELOPE','OUTPUT_NATIVE_REVIEW_ACTION','OUTPUT_NATIVE_TEXT_REQUEST',
  'OUTPUT_FIELDS','OUTPUT_BYTES','OUTPUT_SCREEN_SCOPE','OUTPUT_FAST_TRACK_COVERAGE','OUTPUT_REFERENCE_SCOPE',
  'OUTPUT_ORIGINAL_VALIDATION','OUTPUT_VALIDATION',...originalChecks.values(),
]);
const visualReasons=new Set([
  'DRAFT_FIELDS','SCREEN_SCOPE','PREVIOUS_SCOPE','REFERENCE_SCOPE','VISUAL_SCOPE','VISUAL_RECEIPT',
  'REPLACEMENT_ROLE_COUNT','REPLACEMENT_ROLE_SCOPE','CHECKER_SCOPE','ORIGINAL_REVIEW_INVALID',
]);
const isFailureReason = reason => reasons.has(reason) ||
  typeof reason==='string' && reason.startsWith('OUTPUT_VISUAL_') && visualReasons.has(reason.slice('OUTPUT_VISUAL_'.length));
const failureReason = error => isFailureReason(error?.details?.reason) ? error.details.reason :
  visualReasons.has(error?.visualReason) ? 'OUTPUT_VISUAL_'+error.visualReason : 'OUTPUT_VALIDATION';
const invalidOutput = reason => Object.assign(Error(RESPONSE_INVALID),{code:RESPONSE_INVALID,details:{reason}});

function originalFailureReason(error) {
  const prefix = 'Некорректный REVIEW: ';
  if (typeof error?.message !== 'string' || !error.message.startsWith(prefix)) return 'OUTPUT_ORIGINAL_VALIDATION';
  // The pinned renderer includes a screen name in some errors. Only the static check code leaves this function.
  let check = error.message.slice(prefix.length);
  const from = check.indexOf('«'),to = check.lastIndexOf('»');
  if (from >= 0 && to > from) check = check.slice(0,from)+'«…»'+check.slice(to+1);
  return originalChecks.get(check) || 'OUTPUT_ORIGINAL_VALIDATION';
}

module.exports = {RESPONSE_INVALID,isFailureReason,failureReason,invalidOutput,originalFailureReason};
