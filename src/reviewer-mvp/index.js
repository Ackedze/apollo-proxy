'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const bundleReader = require('./bundle');
const PREFIX = '/editorial-mvp';
const MODELS = ['anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5', 'anthropic/claude-haiku-5.5'];
const routes = new Set(['/v1/status', '/v1/ux-writer/plan', '/v1/ux-writer/run',
  '/v1/task-passport/plan', '/v1/task-passport/run', '/v1/text-reviewer/plan', '/v1/text-reviewer/run',
  '/v1/text-reviewer/check-variants']);

function loadHelper(root, model, readKey, fetchImpl, log) {
  const { loadConfig } = require(path.join(root, 'helper/lib/config.cjs'));
  const { createHelperApp } = require(path.join(root, 'helper/lib/app.cjs'));
  const { findPython } = require(path.join(root, 'helper/lib/skill-context.cjs'));
  const { KeychainError } = require(path.join(root, 'helper/lib/keychain.cjs'));
  const config = loadConfig(path.join(root, 'helper/config.json'));
  if (JSON.stringify(config.allowedModels) !== JSON.stringify(MODELS) || config.model !== MODELS[0]) {
    throw Error('EDITORIAL_MVP_MODEL_CONFIG_INVALID');
  }
  config.port = Number(process.env.PORT || 3001);
  config.skillDir = path.join(root, 'skills/ux-writer');
  config.passportSkillDir = path.join(root, 'skills/task-passport');
  config.textReviewerSkillDir = path.join(root, 'skills/text-reviewer');
  config.model = model;
  return { config, helper: createHelperApp({ config, python: findPython(), fetchImpl, log,
    keychain: {
      async readKey() {
        const key = readKey();
        if (!key) throw new KeychainError('KEY_NOT_FOUND', 'Подключите OpenRouter в настройках Apollo Proxy.');
        return key;
      },
      // Native owns the key. The helper's idle handler only clears its plans.
      forget() {},
    } }) };
}

function create({ releaseRoot = process.env.APOLLO_RELEASE_ROOT, runtimeRoot = process.env.APOLLO_PROJECT_ROOT,
  loadBundle = bundleReader.load, enabled = false, model = process.env.APOLLO_EDITORIAL_MVP_MODEL,
  controlKey, fetchImpl, log = () => {} } = {}) {
  let key = null, active = 0;
  if (!MODELS.includes(model)) model = MODELS[0];
  let bundle, engine;
  try {
    bundle = loadBundle(releaseRoot, runtimeRoot);
    if (bundle) {
      bundle.assertCurrent();
      engine = loadHelper(bundle.root, model, () => enabled ? key : null, fetchImpl, log);
    }
  } catch {
    log('EDITORIAL_MVP_DATA_INVALID');
  }
  const status = () => ({ model, allowedModels: MODELS, enabled, keyAvailable: Boolean(key), busy: active > 0,
    available: Boolean(engine), dataReleaseId: engine ? bundle.releaseId : null,
    mvpRevision: engine ? bundle.descriptor.mvpRevision : null, skillsRevision: engine ? bundle.descriptor.skillsRevision : null });

  function mount(app) {
    app.post(PREFIX + '/config', (req, res, next) => {
      const token = req.get('X-Apollo-Code-Key') || '';
      if (req.get('Origin') !== undefined || !/^[a-f0-9]{64}$/.test(controlKey || '') ||
          !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(controlKey))) {
        return res.status(403).json({ ok: false, code: 'CODE_UPDATE_UNAUTHORIZED' });
      }
      next();
    }, require('express').json(), (req, res) => {
      const v = req.body;
      if (!v || !MODELS.includes(v.model) || typeof v.enabled !== 'boolean' ||
          !(v.key === null || typeof v.key === 'string' && v.key.length > 0 && v.key.length <= 512 && !/\s/.test(v.key)) ||
          Object.keys(v).some(k => !['model', 'enabled', 'key'].includes(k))) {
        return res.status(400).json({ ok: false, code: 'INVALID_CONFIG' });
      }
      model = v.model; enabled = v.enabled; key = v.key;
      if (engine) engine.config.model = model;
      return res.json({ ok: true, ...status() });
    });
    app.use(PREFIX, async (req, res) => {
      if (!routes.has(req.url.split('?')[0])) return res.status(404).json({ ok: false, code: 'NOT_FOUND' });
      if (!engine) return res.status(503).json({ ok: false, code: 'EDITORIAL_MVP_DATA_REQUIRED',
        message: 'Обновите пакет знаний Apollo Proxy для редакторских навыков.' });
      active++;
      try { bundle.assertCurrent(); await engine.helper.handle(req, res); }
      catch { if (!res.headersSent) res.status(500).json({ ok: false, code: 'INTERNAL', message: 'Помощник недоступен.' }); }
      finally { active--; }
    });
  }
  return { mount, status, busy: () => active > 0, stop() { engine?.helper.stop(); key = null; } };
}

module.exports = { create, PREFIX };
