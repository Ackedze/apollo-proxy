'use strict';
const REVISION = '1d38b6b1113362206ca19d05015209a47d750136';
const active = profile => profile?.revision === REVISION;
const clean = s => s.replace(/\s+/g,' ').trim();
const text = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 1200;
const exact = (o,keys) => o && Object.keys(o).sort().join(',') === keys.slice().sort().join(',');
const fail = () => {throw Object.assign(Error('TASK_PASSPORT_RESPONSE_INVALID'),{code:'TASK_PASSPORT_RESPONSE_INVALID'});};
const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const choice = values => ({type:'string',enum:values});
const string = {type:'string'}, nullable = {type:['string','null']};
const signals = ['connector','prototype','numbering','stepper','button','screen_type','geometry'];
function schema(base) {
  return object({...base.properties,links:{type:'array',items:object({from:nullable,to:nullable,signal:choice(signals.filter(s=>s!=='geometry')),
    status:choice(['confirmed','hypothesis','unknown']),confidence:choice(['high','medium','low']),reason:nullable,question:nullable})},
    actionEvidence:{type:'array',items:object({itemIndex:{type:'integer',minimum:0,maximum:99},kind:choice(['task','local','unknown']),briefQuote:nullable,question:nullable})}});
}
function validLink(l,screenId) {
  return exact(l,['from','to','signal','status','confidence','reason','question']) &&
    [l.from,l.to].every(id=>id===null || screenId(id)) && signals.includes(l.signal) &&
    ['confirmed','hypothesis','unknown'].includes(l.status) && ['high','medium','low'].includes(l.confidence) &&
    [l.reason,l.question].every(v=>v===null || text(v) && v.length<=500) &&
    (l.status!=='unknown' || text(l.reason) && text(l.question));
}
function evidence(raw,brief) {
  const actions=raw.items.map((item,index)=>item.field==='action'?index:null).filter(index=>index!==null);
  if (!Array.isArray(raw.actionEvidence) || raw.actionEvidence.length!==actions.length || raw.actionEvidence.some(e=>
    !exact(e,['itemIndex','kind','briefQuote','question']) || !Number.isInteger(e.itemIndex) || !actions.includes(e.itemIndex) ||
    !['task','local','unknown'].includes(e.kind) || [e.briefQuote,e.question].some(v=>v!==null && (!text(v) || v.length>500))) ||
    new Set(raw.actionEvidence.map(e=>e.itemIndex)).size!==actions.length) fail();
  if(raw.actionEvidence.some(e=>e.kind==='task' && e.briefQuote===null))fail();
  if(raw.actionEvidence.some(e=>e.briefQuote!==null && !clean(brief).includes(clean(e.briefQuote))))fail();
  return raw.actionEvidence;
}
function taskAction(e,item,brief) {
  return e?.kind==='task' && ['brief','layout'].includes(item.source) && text(item.quote) &&
    text(e.briefQuote) && clean(brief).includes(clean(e.briefQuote));
}
function transitions(snapshot,raw) {
  const screens=new Map(snapshot.screens.map(s=>[s.id,s])), key=l=>l.from+'>'+l.to;
  const native=new Map(snapshot.links.filter(l=>l.signal==='prototype' && screens.has(l.from) && screens.has(l.to)).map(l=>[key(l),l]));
  const links=new Map(), unknown=new Set(), questions=[];
  const row=(l,observed=false)=>({...l,source:observed?'layout':'hypothesis',confidence:observed?'high':l.confidence||'low',confirmation:observed?'observed':'unconfirmed'});
  for(const l of snapshot.links) {
    if(!screens.has(l.from)||!screens.has(l.to)) {unknown.add(key(l));questions.push('Уточните переход: его начало или целевой экран отсутствует в прочитанных данных.');continue;}
    links.set(key(l),row(l));
  }
  for(const l of raw) {
    if(l.signal==='geometry')continue;
    const k=key(l), known=screens.has(l.from)&&screens.has(l.to)&&l.from!==l.to;
    if(l.status==='unknown' || !known || l.signal==='prototype'&&!native.has(k)) {
      unknown.add(k);if(l.reason)questions.push(l.reason);if(l.question)questions.push(l.question);
      if(!l.question)questions.push('Уточните переход: его целевой экран или основание связи не подтверждены.');
      if(!native.has(k))links.delete(k);
      else if(l.signal==='prototype')links.set(k,row({...l,confidence:'low'}));
      continue;
    }
    if(native.has(k)||unknown.has(k))continue;
    const prior=links.get(k), rank={low:0,medium:1,high:2};
    if(!prior || rank[l.confidence]>=rank[prior.confidence])links.set(k,row(l));
  }
  for(const [k,l] of native) {
    const unread=raw.some(r=>key(r)===k&&r.signal==='prototype'&&r.status==='unknown');
    if(!unread)links.set(k,row(l,true));
  }
  return {links,unknown:unknown.size,questions:[...new Set(questions)]};
}
const instructions = '\nТехническая проекция v0.5: links сохраняет вывод оригинала confirmed/hypothesis/unknown, confidence и дословные reason/question для неизвестного; nullable цель не заменяется выдуманным ID. Только переданная явная prototype-связь между прочитанными экранами может быть confirmed. Коннектор — косвенный сигнал. Геометрия не является связью. Сценарий — связный рассказ, технический список переходов к нему не добавляется. Для каждого items[field=action] передай ровно один actionEvidence с точным itemIndex исходного массива items: kind task/local/unknown — вывод оригинала о цели задачи или локальном/неизвестном действии; briefQuote — реальная дословная опора в предоставленном брифе (сгенерированный рассказ не является независимым фактом), question — исходное уточнение либо null. Самостоятельные равнозначные цели не объединяй. quote у item остаётся реальной цитатой источника; value может быть связным описанием цели. Для required_copy сохраняй дословное значение. Если основания нет, не подставляй CTA системного состояния вместо цели.';
module.exports={REVISION,active,schema,validLink,evidence,taskAction,transitions,instructions};
