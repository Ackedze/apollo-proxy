'use strict';

const {randomUUID, timingSafeEqual} = require('node:crypto');
const openRouter = require('../ux-writer/openrouter');
const p = require('./profile');
const { validateInput, review } = require('./result');
const v2 = require('./v2');
const ROUTE = '/skills/text-reviewer';
const KEY = 'X-Apollo-Text-Reviewer-Key';
const keyOk = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const send = (res,status,body) => res.set('Cache-Control','no-store').status(status).json(body);

function mount(app, {approval, approvalSupported, loadSkill, agent, journal, invoke = openRouter.completeStructured, onFailure = () => {}}) {
  let active = false;
  const runs = new Map();
  function skill() {
    if (approval && !approvalSupported) throw p.error('TEXT_REVIEWER_APPROVAL_INCOMPATIBLE');
    if (!approval) {
      if (typeof agent?.invoke !== 'function') throw p.error('TEXT_REVIEWER_AGENT_UNAVAILABLE');
      agent.assertAvailable?.();
    }
    return loadSkill();
  }
  function get(req) {
    const run = runs.get(req.params.id), key = req.get(KEY);
    return run && keyOk(key) && openRouter.allowsLocalRequest(req) && timingSafeEqual(Buffer.from(key),Buffer.from(run.key)) ? run : null;
  }
  app.get(ROUTE+'/status',(req,res) => {
    if (!openRouter.allowsLocalRequest(req)) return send(res,403,{error:'OPENROUTER_LOCAL_REQUEST_REQUIRED'});
    try {
      const {version,releaseId} = skill();
      return send(res,200,{schemaVersion:p.WIRE,schemaVersions:[p.WIRE,v2.WIRE],available:true,version,releaseId});
    } catch (error) { return send(res,200,{schemaVersion:p.WIRE,schemaVersions:[p.WIRE,v2.WIRE],available:false,error:error.code}); }
  });
  app.post(ROUTE+'/runs',(req,res) => {
    if (!openRouter.allowsLocalRequest(req)) return send(res,403,{error:'OPENROUTER_LOCAL_REQUEST_REQUIRED'});
    const key = req.get(KEY), input = req.body;
    const next = input?.schemaVersion === v2.WIRE;
    if (!keyOk(key) || !(next ? v2.validateInput(input) : validateInput(input))) return send(res,400,{error:'TEXT_REVIEWER_INPUT_INVALID'});
    if (active) return send(res,429,{error:'TEXT_REVIEWER_BUSY'});
    let profile;
    try { profile = skill(); } catch (error) { return send(res,503,{error:error.code}); }
    if (runs.size >= 16) runs.delete(runs.keys().next().value);
    const id = 'run_'+randomUUID(), controller = new AbortController();
    const view = {schemaVersion:next ? v2.WIRE : p.WIRE,id,status:approval ? 'awaiting_approval' : 'analyzing'};
    runs.set(id,{key,view,controller});
    const stop = next && v2.stopped(input,profile,v2.initialGates(input,profile));
    if (stop) {
      view.status = 'completed'; view.result = stop;
      const timer = setTimeout(() => runs.delete(id),5 * 60_000);
      timer.unref?.();
      return send(res,202,view);
    }
    active = true;
    send(res,202,view);
    const operation = journal?.begin('Редакторское ревью');
    const work = async () => {
      const signal = controller.signal;
      const previous = (input.history?.open || []).map(({id,screenId,nodeId,ruleId,issue,variant}) => ({id,screenId,nodeId,ruleId,issue,variant}));
      try {
        const apiKey = approval ? await approval.wait({runId:id,kind:'text-reviewer',reviewScreens:input.screens.length,previous:previous.length},signal) : undefined;
        signal.throwIfAborted();
        profile.assertCurrent();
        view.status = 'analyzing';
        const model = approval ? openRouter.MODEL : agent.model || agent.provider;
        // CLI execution records its own call in this journal operation.
        const tracked = approval ? journal?.call({provider:'openrouter',model}) : null;
        let raw;
        try {
          raw = await (approval ? invoke : agent.invoke)({key:apiKey, prompt:profile.instructions+(next ? v2.MODEL_INSTRUCTIONS : '')+'\n\nDATA='+JSON.stringify((next ? v2.modelInput : p.modelInput)(input,previous)),
            images:input.screens.map(screen => ({id:screen.id,url:screen.image})), cancellation:signal,
            format:next ? v2.modelFormat(profile.rules) : p.modelFormat(profile.rules), onUsage:usage => tracked?.event({type:'turn.completed',usage})});
        } finally { tracked?.end(); }
        signal.throwIfAborted();
        profile.assertCurrent();
        const result = await (next ? v2.review : review)(raw,input,profile,{model,date:new Date().toISOString(),cleanVariants:profile.cleanVariants});
        signal.throwIfAborted();
        profile.assertCurrent();
        view.result = result;
        view.status = 'completed';
      } catch (error) {
        if (signal.aborted) { view.status = 'cancelled'; return; }
        view.status = 'failed';
        view.error = /^(OPENROUTER|TEXT_REVIEWER|CODEX|CLAUDE|AGENT|CLI)_[A-Z_]+$/.test(error.code || '') ? error.code : 'TEXT_REVIEWER_DATA_CHANGED';
        if (view.error.startsWith('OPENROUTER_')) onFailure({runId:id,code:view.error});
      } finally {
        active = false;
        if (operation) journal.finish(operation,view.status);
        const timer = setTimeout(() => runs.delete(id),5 * 60_000);
        timer.unref?.();
      }
    };
    void (operation ? journal.within(operation,work) : work());
  });
  app.get(ROUTE+'/runs/:id',(req,res) => {
    const run = get(req);
    return run ? send(res,200,run.view) : send(res,404,{error:'TEXT_REVIEWER_RUN_UNAVAILABLE'});
  });
  app.post(ROUTE+'/runs/:id/cancel',(req,res) => {
    const run = get(req);
    if (!run) return send(res,404,{error:'TEXT_REVIEWER_RUN_UNAVAILABLE'});
    if (['awaiting_approval','analyzing'].includes(run.view.status)) {
      run.controller.abort();
      run.view.status = 'cancelled';
    }
    return send(res,200,run.view);
  });
  return {busy:() => active};
}

module.exports = { mount, ROUTE, KEY };
