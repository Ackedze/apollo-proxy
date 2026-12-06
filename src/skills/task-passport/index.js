'use strict';

const p = require('./profile');
const v05 = require('./v05');
const v3 = require('./v3');
const v07 = require('./v07');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const openRouter = require('../ux-writer/openrouter');
const WIRE = 'apollo.task-passport.v1';
const WIRE_V2 = p.WIRE_V2;
const ROUTE = '/skills/task-passport/runs';
const KEY = 'X-Apollo-Task-Passport-Key';
const MAX_BYTES = 160 * 1024;
const APPROVAL_TIMEOUT_MS = 5 * 60_000;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const array = (value, max, test) => Array.isArray(value) && value.length <= max && value.every(test);
const keyValid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const screenId = value => typeof value === 'string' && /^s[1-9]\d*$/.test(value);
const screenReference = value => text(value, 4) || screenId(value);
const clean = value => value.replace(/\s+/g, ' ').trim();
const error = code => Object.assign(new Error(code), { code });
const invalid = () => { throw error('TASK_PASSPORT_RESPONSE_INVALID'); };
const fieldIds = new Set(p.FIELDS.map(([id]) => id));

function validateInput(body) {
  if (!exact(body, ['schemaVersion','brief','snapshot']) || ![WIRE,WIRE_V2].includes(body.schemaVersion) ||
      typeof body.brief !== 'string' || body.brief.length > 8000 || body.brief.includes('\0') ||
      Buffer.byteLength(JSON.stringify(body)) > MAX_BYTES) return false;
  const facts = body.snapshot;
  if (!exact(facts, ['name','screens','links','notes']) || !text(facts.name, 240) ||
      !array(facts.notes, 40, note => text(note, 400)) ||
      !Array.isArray(facts.screens) || !facts.screens.every(screen => exact(screen, ['id','name','box','texts','buttons','components']) &&
        screenId(screen.id) && text(screen.name, 240) &&
        Array.isArray(screen.box) && screen.box.length === 4 && screen.box.every(n => Number.isFinite(n) && Math.abs(n) < 1e8) &&
        screen.box[2] > 0 && screen.box[3] > 0 && array(screen.texts, 160, t => text(t, 400)) &&
        array(screen.buttons, 40, t => text(t, 400)) && array(screen.components, 40, t => text(t, 120)))) return false;
  const ids = new Set(facts.screens.map(screen => screen.id));
  return ids.size > 0 && ids.size === facts.screens.length && array(facts.links, 160, link =>
    exact(link, ['from','to','signal']) && link.from !== link.to && ['connector','prototype'].includes(link.signal) &&
    (ids.has(link.from) && ids.has(link.to) ||
      link.signal === 'connector' && (link.from === null && ids.has(link.to) || link.to === null && ids.has(link.from))));
}

function validateResult(raw, { brief, snapshot, schemaVersion, originalProfile }) {
  const v2 = schemaVersion === WIRE_V2;
  const current = v2 && v05.active(originalProfile);
  if (!exact(raw,v2 ? ['status','items','links','questions','fields'].concat(current ? ['actionEvidence'] : []) : ['status','items','links','questions']) ||
      !(v2 ? ['draft','brief_insufficient'].includes(raw.status) : raw.status === 'draft') ||
      v2 && (!exact(raw.fields,p.CONTEXT_FIELDS) || !Object.values(raw.fields).every(state => p.FIELD_STATES.includes(state))) ||
      !array(raw.questions, 32, value => text(value, 500)) ||
      !array(raw.links, 80, link => current ? v05.validLink(link,screenId) : exact(link,['from','to','signal']) &&
        screenReference(link.from) && screenReference(link.to) && p.SIGNALS.includes(link.signal)) ||
      !array(raw.items, 100, item => exact(item,['field','value','source','screenId','quote']) &&
        fieldIds.has(item.field) && text(item.value, 1200) && ['brief','layout','hypothesis'].includes(item.source) &&
        (item.screenId === null || screenReference(item.screenId)) && (item.quote === null || text(item.quote, 400)))) invalid();
  const actionEvidence = current ? v05.evidence(raw,brief) : [];
  const questions = [...new Set(raw.questions.map(q => q.trim()))];
  if (v2 && raw.status === 'brief_insufficient') {
    if (!questions.length || raw.items.length || raw.links.length || actionEvidence.length || Object.values(raw.fields).some(state => state !== 'missing')) invalid();
    return {status:'brief_insufficient',questions};
  }
  const briefText = clean(brief);
  const screens = new Map(snapshot.screens.map(s => [s.id, s]));
  const items = new Map();
  let omitted = 0;
  for (const item of raw.items) {
    const screen = screens.get(item.screenId);
    const quotes = screen && [screen.name, ...screen.texts, ...screen.buttons, ...screen.components];
    const quote = item.quote === null ? '' : clean(item.quote);
    const literal = item.field==='required_copy' || !current && item.field==='action';
    let supported = item.screenId === null || !!screen;
    if (p.BRIEF_ONLY.has(item.field)) supported &&= item.source === 'brief';
    if (['job','mechanics'].includes(item.field)) supported &&= item.source === 'hypothesis';
    if (item.source === 'brief') {
      supported &&= item.screenId === null && !!quote && briefText.includes(quote);
      if (v2 && literal) supported &&= clean(item.value) === quote;
    }
    if (item.source === 'layout') {
      supported &&= !!quote && !!quotes?.some(s => clean(s).includes(quote));
      if (literal) supported &&= clean(item.value) === quote && quotes?.some(s => clean(s) === quote);
    }
    const proof = current && item.field==='action' ? actionEvidence.find(e=>e.itemIndex===raw.items.indexOf(item)) : null;
    if(proof && !supported) invalid();
    if(current && item.field==='action' && !v05.taskAction(proof,item,brief)) {
      if(proof?.question) questions.push(proof.question);
      else questions.push('Уточните целевое действие задачи по брифу и основному сценарию.');
      supported=false;
    }
    if (!supported) { omitted++; continue; }
    if (!items.has(item.field)) items.set(item.field, []);
    const row = { value:p.BRIEF_ONLY.has(item.field) ? quote : item.value.trim(), source:item.source, screen:screen?.name ?? null, quote:quote || null };
    if(current && item.field==='action' && row.source==='layout' && clean(row.value)!==quote) {
      row.source='hypothesis';questions.push(proof?.question || 'Подтвердите сформулированное целевое действие задачи.');
    }
    const existing = items.get(item.field);
    if (!existing.some(value => JSON.stringify(value) === JSON.stringify(row))) existing.push(row);
  }
  const fields = v2 ? Object.fromEntries(p.CONTEXT_FIELDS.map(field => {
    const rows=items.get(field), grounded = current && field==='action' ? rows?.length && rows.every(item=>['brief','layout'].includes(item.source) && item.quote) : rows?.some(item => ['brief','layout'].includes(item.source) && item.quote);
    return [field,grounded ? raw.fields[field] : 'missing'];
  })) : null;
  if (v2 && !['task_type','origin','goal'].some(field => (fields[field] === 'grounded' || originalProfile && fields[field] === 'vague'))) {
    return {status:'brief_insufficient',questions:questions.length ? questions : ['Уточните тип и предмет задачи, конкретную цель бизнеса или откуда приходит пользователь.']};
  }
  if (originalProfile && Object.values(fields).includes('vague') && !questions.length) invalid();
  const transition = current ? v05.transitions(snapshot,raw.links) : null;
  if(transition) questions.push(...transition.questions);
  const links = transition?.links || new Map();
  const observedLinks = snapshot.links.filter(link => screens.has(link.from) && screens.has(link.to));
  for (const link of current ? [] : observedLinks.concat(raw.links)) {
    const from = screens.get(link.from), to = screens.get(link.to);
    const observed = ['connector','prototype'].includes(link.signal);
    if (!from || !to || from === to || observed && !snapshot.links.some(e => e.from === link.from && e.to === link.to && e.signal === link.signal)) { omitted++; continue; }
    const key = link.from + '>' + link.to;
    const rank = p.SIGNALS.indexOf(link.signal);
    if (links.has(key) && links.get(key).rank <= rank) continue;
    links.set(key, { rank, from:link.from, to:link.to, signal:link.signal,
      confidence:rank <= 3 ? 'high' : rank <= 5 ? 'medium' : 'low', confirmation:observed ? 'observed' : 'unconfirmed', source:observed ? 'layout' : 'hypothesis',
      value:from.name + ' → ' + to.name + ' (' + p.SIGNAL_LABELS[rank] + (link.signal === 'geometry' ? ' — проверьте' : '') + ')' });
  }
  const paths = Array.from(links.values(), ({source,value}) => ({source,value,screen:null,quote:null}));
  const steps = items.get('scenario') || [];
  const includedSteps = steps.slice(0,Math.max(0,180-paths.length));
  if(!current) items.set('scenario', includedSteps.concat(paths.slice(0,180)));
  const row = (value, source = 'none') => ({ value, source, screen:null, quote:null });
  const observed = Array.from(links.values()).filter(link => link.source === 'layout').length;
  const coverage = [
    'Экранов в выделении: ' + snapshot.screens.length + '. Подтверждённых переходов: ' + observed + '. Предположений о переходах: ' + (links.size - observed) + '.',
    'Чувствительных мест в паспорте: ' + (items.get('sensitivity')?.length || 0) + '.',
  ];
  if (current) coverage.push('Неизвестных переходов: '+transition.unknown+'. Расположение экранов служит только для навигации.');
  if (!current && steps.length + paths.length > 180) coverage.push('Сценарий ограничен 180 пунктами. Все подтверждённые переходы сохранены.');
  if (omitted) coverage.push('Утверждений и переходов без подтверждённой ссылки: ' + omitted + '.');
  items.set('flow',[row(snapshot.name,'layout')]);
  items.set('status',[row('Черновик: дизайнер дополняет и подтверждает'),...(current && (Object.values(fields).some(s=>s!=='grounded') || transition.unknown) ? [row('Контекст требует подтверждения; использовать для fast-track-решения нельзя до уточнения')] : [])]);
  items.set('assessment',coverage.map(value => row(value)));
  const allQuestions=[...new Set(questions)];
  if(current && allQuestions.length>180) invalid();
  items.set('questions',allQuestions.map(value => row(value)));
  const sections = p.SECTIONS.map(([title, fields]) => ({ title, rows: fields.map(([id, label]) => ({
    label, items:items.get(id)?.length ? items.get(id) :
      p.OPTIONAL.has(id) || id === 'questions' ? [row('Не указано')] : [row('Нужно заполнить','missing')],
  })) }));
  return { status: 'draft', sections, ...(v2 ? {editorialContext:{
    readiness:p.CONTEXT_FIELDS.every(field => fields[field] === 'grounded') && (!current || transition.unknown===0) ? 'sufficient' : 'insufficient', fields,
    links:Array.from(links.values(),({from,to,signal,confidence,confirmation}) => ({from,to,signal,confidence,confirmation})),
  }} : {}) };
}

function mount(app, { loadSkill = () => p.load(process.env.APOLLO_RELEASE_ROOT,process.env.APOLLO_PROJECT_ROOT), loadOriginalSkill = v3.load, loadOriginalSkillV4 = v07.load, approval, invoke = openRouter.completeStructured, agent, journal, enter, onFailure = () => {} }) {
  const diagnostics=require('../editorial/run-diagnostics');
  const runs = new Map();
  function send(res, status, value) {
    res.set('Cache-Control','no-store').status(status).json(value);
  }
  function get(req) {
    const key = req.get(KEY), run = runs.get(req.params.id);
    return run && keyValid(key) && openRouter.allowsLocalRequest(req) &&
      timingSafeEqual(Buffer.from(key), Buffer.from(run.key)) ? run : null;
  }
  app.get('/skills/task-passport/status', (req,res) => {
    if (!openRouter.allowsLocalRequest(req)) return send(res,403,{error:'OPENROUTER_LOCAL_REQUEST_REQUIRED'});
    try { const profile=loadSkill(),originals=[];
      for(const [load,capability]of [[loadOriginalSkill,v3.capability],[loadOriginalSkillV4,v07.capability]])try{const cap=capability(load());if(cap)originals.push(cap);}catch{}
      return send(res,200,{schemaVersions:[WIRE,WIRE_V2,...originals.map(o=>o.schemaVersion)],...(profile ? {originalRevision:profile.revision,skillVersion:profile.version} : {}),...(originals.length?{originals}:{})}); }
    catch { return send(res,200,{schemaVersions:[WIRE,WIRE_V2],available:false,error:'EDITORIAL_SOURCE_INVALID'}); }
  });
  app.post(ROUTE, (req,res) => {
    const key = req.get(KEY);
    if (!openRouter.allowsLocalRequest(req)) return send(res,403,{error:'OPENROUTER_LOCAL_REQUEST_REQUIRED'});
    const latest = req.body?.schemaVersion === v07.WIRE,implementation=latest?v07:v3;
    const modern = latest || req.body?.schemaVersion === v3.WIRE;
    const v2 = req.body?.schemaVersion === WIRE_V2;
    let profile;
    if(latest)try{profile=loadOriginalSkillV4();}catch{return send(res,503,{error:'EDITORIAL_SOURCE_INVALID'});}
    if (v2 || modern) {
      const reason=!keyValid(key) ? 'INPUT_KEY' : modern ? implementation.inputError(req.body,profile) : !validateInput(req.body) ? 'INPUT_ENVELOPE' : null;
      if (reason) {
        if(modern)console.warn(JSON.stringify({event:'task_passport_v3_input_rejected',reason}));
        return send(res,400,{error:'TASK_PASSPORT_INPUT_INVALID'});
      }
      if (modern ? implementation.preflight(req.body) : p.briefRequired(req.body.brief)) {
        if(modern)console.warn(JSON.stringify({event:'task_passport_v3_input_rejected',reason:'BRIEF_REQUIRED'}));
        return send(res,400,{error:'TASK_PASSPORT_BRIEF_REQUIRED'});
      }
    }
    try { profile ||= modern ? loadOriginalSkill() : v2 ? loadSkill() : null; } catch { return send(res,503,{error:'EDITORIAL_SOURCE_INVALID'}); }
    if (!latest && profile && require('../editorial').briefRequired(req.body.brief)) return send(res,400,{error:'TASK_PASSPORT_BRIEF_REQUIRED'});
    if (!approval && typeof agent?.invoke !== 'function') return send(res,503,{error:'TASK_PASSPORT_AGENT_UNAVAILABLE'});
    if (!v2 && !modern && (!keyValid(key) || !validateInput(req.body))) return send(res,400,{error:'TASK_PASSPORT_INPUT_INVALID'});
    const leave = enter();
    if (!leave) return send(res,429,{error:'TASK_PASSPORT_BUSY'});
    if (runs.size >= 16) runs.delete(runs.keys().next().value);

    const input = req.body, controller = new AbortController();
    const id = 'run_' + randomUUID();
    const run = { key, controller, view:{ schemaVersion:input.schemaVersion, skillVersion:profile?.version || (v2 ? p.VERSION_V2 : p.VERSION), id,
      provider:approval ? 'openrouter' : agent.provider,
      status:approval ? 'awaiting_approval' : 'analyzing' } };
    const trace=run.view.editorialDiagnostics=diagnostics.create('task-passport',{skillVersion:run.view.skillVersion,releaseId:profile?.releaseId,dataId:profile?.dataId,skillRevision:profile?.revision,
      proxyVersion:process.env.APOLLO_CODE_VERSION||require('../../../package.json').version},run.view.status);
    diagnostics.step(trace,'preflight','completed');
    runs.set(id,run);
    send(res,202,run.view);
    const entry = journal?.begin('Паспорт задачи');
    const work = async () => {
      const signal = controller.signal;
      try {
        const stop=modern?implementation.stopped(input):null;
        if(stop){run.view.result=stop;run.view.status='completed';diagnostics.step(trace,'context_gate','stopped');diagnostics.finish(trace,'completed',{outcome:'stopped'});return;}
        if(approval)diagnostics.step(trace,'approval');
        const apiKey = approval ? await approval.wait({runId:id,kind:'task-passport',screens:(modern?input.capture:input.snapshot).screens.length}, signal, APPROVAL_TIMEOUT_MS) : undefined;
        signal.throwIfAborted();
        if(approval)diagnostics.step(trace,'approval','completed');
        run.view.status = 'analyzing';
        trace.status=run.view.status;
        // CLI execution records its own call in the current journal operation.
        const tracked = approval ? journal?.call({provider:'openrouter', model:openRouter.MODEL}) : null;
        try {
          if(profile){diagnostics.step(trace,'prepare');profile.assertCurrent();diagnostics.step(trace,'prepare','completed');}
          diagnostics.metadata(trace,{provider:approval?'openrouter':agent.provider,model:approval?openRouter.MODEL:agent.model!==agent.provider?agent.model:undefined});
          diagnostics.step(trace,'provider');
          const raw = await (approval ? invoke : agent.invoke)({
            key:apiKey, prompt:modern?implementation.promptFor(input,profile):p.promptFor(input,profile), cancellation:signal, timeout:p.EXECUTION_TIMEOUT_MS,
            ...(modern?{images:implementation.images(input)}:{}),
            format:{name:latest?'task_passport_v4':modern?'task_passport_v3':v2 ? 'task_passport_v2' : 'task_passport_v1',schema:modern?implementation.schema:v2 ? p.schemaFor(profile) : p.schema,invalidCode:'TASK_PASSPORT_RESPONSE_INVALID'},
            onUsage:usage => tracked?.event({type:'turn.completed',usage}),
          });
          diagnostics.step(trace,'provider','completed');
          diagnostics.step(trace,'validation');
          signal.throwIfAborted();
          profile?.assertCurrent();
          run.view.result = modern?implementation.validateResult(raw,input,profile):validateResult(raw,{...input,originalProfile:profile});
          diagnostics.step(trace,'validation','completed');
          run.view.status = 'completed';
          const stopped=['brief_insufficient','clarification_required'].includes(run.view.result.status);
          if(stopped)diagnostics.step(trace,'context_gate','stopped');
          diagnostics.finish(trace,run.view.status,{outcome:run.view.result.status,reasonCodes:run.view.result.status==='brief_insufficient'?['TASK_PASSPORT_BRIEF_INSUFFICIENT']:[]});
        } finally { tracked?.end(); }
      } catch (e) {
        if (signal.aborted) { run.view.status = 'cancelled';diagnostics.finish(trace,run.view.status);return; }
        const allowed = approval ? /^OPENROUTER_[A-Z_]+$/ : /^(CODEX|CLAUDE|CLI|AGENT)_[A-Z_]+$/;
        const code = ['TASK_PASSPORT_RESPONSE_INVALID','EDITORIAL_SOURCE_INVALID'].includes(e?.code) ||
          allowed.test(e?.code || '') && e.code.length <= 80 ? e.code
          : approval ? 'OPENROUTER_UNAVAILABLE' : 'TASK_PASSPORT_AGENT_UNAVAILABLE';
        run.view.status = 'failed';
        run.view.error = code;
        if(modern && code==='TASK_PASSPORT_RESPONSE_INVALID')console.warn(JSON.stringify({event:'task_passport_v3_output_rejected',reason:trace.phase==='validation'?v3.failureReason(e):'OUTPUT_PROVIDER_RESPONSE'}));
        if(modern && code==='CODEX_PROCESS_FAILED')console.warn(JSON.stringify({event:'task_passport_v3_provider_failed',
          ...(e.processExit?.event==='close' ? {processEvent:'close'} : {}),
          ...(Number.isSafeInteger(e.processExit?.exitCode) ? {exitCode:e.processExit.exitCode} : {}),
          ...(['SIGHUP','SIGINT','SIGQUIT','SIGILL','SIGTRAP','SIGABRT','SIGBUS','SIGFPE','SIGKILL','SIGSEGV','SIGPIPE','SIGALRM','SIGTERM'].includes(e.processExit?.signal) ? {signal:e.processExit.signal} : {})}));
        diagnostics.finish(trace,run.view.status,{error:e,failureCode:code});
        if (approval) onFailure({runId:id,code});
      } finally {
        leave();
        if (entry) journal.finish(entry,run.view.status);
        const timer = setTimeout(() => runs.delete(id), 5 * 60_000);
        timer.unref?.();
      }
    };
    void (entry ? journal.within(entry,work) : work());
  });
  app.get(ROUTE + '/:id', (req,res) => {
    const run = get(req);
    return run ? send(res,200,run.view) : send(res,404,{error:'TASK_PASSPORT_RUN_UNAVAILABLE'});
  });
  app.post(ROUTE + '/:id/cancel', (req,res) => {
    const run = get(req);
    if (!run) return send(res,404,{error:'TASK_PASSPORT_RUN_UNAVAILABLE'});
    if (['awaiting_approval','analyzing'].includes(run.view.status)) {
      run.controller.abort();
      run.view.status = 'cancelled';
      diagnostics.finish(run.view.editorialDiagnostics,run.view.status);
    }
    return send(res,200,run.view);
  });
}

module.exports = { WIRE, WIRE_V2, KEY, mount, validateInput, validateResult };
