'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{16,4096}\.[A-Za-z0-9_-]{43}$/;

function sourceError(code, status) {
  const messages = {
    ASK_SOURCE_INVALID: 'Ссылка на источник некорректна.',
    ASK_SOURCE_NOT_FOUND: 'Документ источника недоступен. Задай вопрос ещё раз, чтобы обновить ссылки.',
    ASK_SOURCE_STALE: 'Документ изменился после ответа. Задай вопрос ещё раз, чтобы получить актуальный источник.',
    ASK_SOURCE_TOO_LARGE: 'Документ слишком большой для просмотра в Apollo.',
  };
  return Object.assign(new Error(messages[code] || messages.ASK_SOURCE_NOT_FOUND), { code, status });
}

function normalizeSourcePath(target) {
  if (typeof target !== 'string' || !target || target.length > 1000 || /[\u0000-\u001f\u007f\\?]/u.test(target))
    throw sourceError('ASK_SOURCE_INVALID', 400);
  let value = target.split('#', 1)[0];
  try { value = decodeURIComponent(value); }
  catch { throw sourceError('ASK_SOURCE_INVALID', 400); }
  value = value.replace(/^\.\/+/, '');
  if (!value || path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || !/\.md$/iu.test(value))
    throw sourceError('ASK_SOURCE_INVALID', 400);
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw sourceError('ASK_SOURCE_INVALID', 400);
  return parts.join('/');
}

function titleFromMarkdown(markdown, relative) {
  const withoutFrontmatter = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '');
  const heading = /^#\s+(.+)$/mu.exec(withoutFrontmatter)?.[1]?.trim();
  const title = (heading || path.posix.basename(relative, path.posix.extname(relative)))
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1').replace(/[*_`]/gu, '').trim();
  return title.slice(0, 240) || 'Источник';
}

function readDocument(root, target, pin) {
  const relative = normalizeSourcePath(target);
  if (!pin || pin.path !== relative || !Number.isSafeInteger(pin.bytes) || pin.bytes < 0
    || !/^[a-f0-9]{64}$/u.test(pin.sha256 || '')) throw sourceError('ASK_SOURCE_NOT_FOUND', 404);
  let resolvedRoot;
  try { resolvedRoot = fs.realpathSync(root); }
  catch { throw sourceError('ASK_SOURCE_NOT_FOUND', 404); }
  let file = resolvedRoot;
  try {
    for (const part of relative.split('/')) {
      file = path.join(file, part);
      if (fs.lstatSync(file).isSymbolicLink()) throw sourceError('ASK_SOURCE_INVALID', 400);
    }
    const before = fs.statSync(file);
    if (!before.isFile()) throw sourceError('ASK_SOURCE_NOT_FOUND', 404);
    if (before.size !== pin.bytes) throw sourceError('ASK_SOURCE_STALE', 409);
    if (before.size > MAX_SOURCE_BYTES) throw sourceError('ASK_SOURCE_TOO_LARGE', 413);
    const bytes = fs.readFileSync(file), after = fs.statSync(file);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || fs.realpathSync(file) !== file) throw sourceError('ASK_SOURCE_STALE', 409);
    const markdown = bytes.toString('utf8');
    if (!Buffer.from(markdown, 'utf8').equals(bytes)) throw sourceError('ASK_SOURCE_INVALID', 400);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== pin.sha256) throw sourceError('ASK_SOURCE_STALE', 409);
    return { path: relative, title: titleFromMarkdown(markdown, relative), markdown, sha256 };
  } catch (error) {
    if (error?.code?.startsWith('ASK_SOURCE_')) throw error;
    throw sourceError('ASK_SOURCE_NOT_FOUND', 404);
  }
}

function markdownSourceTargets(markdown) {
  const found = new Map(), pattern = /\[[^\]\n]{1,240}\]\(([^)\n]{1,1000})\)/gu;
  let match;
  while ((match = pattern.exec(String(markdown || '')))) {
    const target = match[1].trim();
    if (/^https?:\/\//iu.test(target)) continue;
    try {
      const relative = normalizeSourcePath(target);
      if (!found.has(relative)) found.set(relative, target);
    } catch (_) {}
  }
  return [...found.entries()].slice(0, 32).map(([sourcePath, target]) => ({ path: sourcePath, target }));
}

function loadSourceInventory({ root, sourceKind, managed = false, releaseRoot, runtimeRoot }) {
  if (!['design-system_ab', 'ds-ai-hub'].includes(sourceKind)) throw sourceError('ASK_SOURCE_NOT_FOUND', 404);
  let resolvedRoot, knowledgeRoot;
  try {
    resolvedRoot = fs.realpathSync(root);
    knowledgeRoot = fs.realpathSync(path.resolve(resolvedRoot, '..', '..'));
    if (fs.realpathSync(path.join(knowledgeRoot, 'data', sourceKind)) !== resolvedRoot) throw new Error('root mismatch');
  } catch { throw sourceError('ASK_SOURCE_NOT_FOUND', 404); }
  const manifestPath = path.join(knowledgeRoot, 'manifest.json');
  let bytes, manifest;
  try {
    const stat = fs.lstatSync(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(manifestPath) !== manifestPath || stat.size > 16 * 1024 * 1024)
      throw new Error('unsafe manifest');
    bytes = fs.readFileSync(manifestPath);
    manifest = require('../knowledge-package').validateManifest(JSON.parse(bytes.toString('utf8')));
  } catch { throw sourceError('ASK_SOURCE_NOT_FOUND', 404); }
  let releasePins = null;
  if (managed) {
    try {
      const resolvedRelease = fs.realpathSync(releaseRoot), resolvedRuntime = fs.realpathSync(runtimeRoot);
      if (path.join(resolvedRelease, 'knowledge') !== knowledgeRoot) throw new Error('release mismatch');
      const release = require('../data-release').readReleaseFiles(resolvedRelease, resolvedRuntime);
      releasePins = new Map(release.files.map(pin => [pin.file, pin]));
      const manifestPin = releasePins.get('knowledge/manifest.json');
      if (!manifestPin || manifestPin.bytes !== bytes.length
        || manifestPin.sha256 !== crypto.createHash('sha256').update(bytes).digest('hex')) throw new Error('manifest not pinned');
    } catch { throw sourceError('ASK_SOURCE_NOT_FOUND', 404); }
  }
  const prefix = `data/${sourceKind}/`, inventory = new Map();
  for (const artifact of manifest.artifacts) {
    if (!artifact.path.startsWith(prefix) || !artifact.path.toLowerCase().endsWith('.md')) continue;
    const relative = artifact.path.slice(prefix.length);
    const releasePin = releasePins?.get('knowledge/' + artifact.path);
    if (managed && (!releasePin || releasePin.bytes !== artifact.size || releasePin.sha256 !== artifact.sha256))
      throw sourceError('ASK_SOURCE_NOT_FOUND', 404);
    inventory.set(relative, { path: relative, bytes: artifact.size, sha256: artifact.sha256 });
  }
  return inventory;
}

function createAskSourceReader({ root, inventory, secret = crypto.randomBytes(32) }) {
  if (typeof root !== 'function' || typeof inventory !== 'function' || !Buffer.isBuffer(secret) || secret.length < 32)
    throw new TypeError('Ask source reader requires a root, inventory and secret.');
  const sign = value => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  function tokenFor(document) {
    const payload = Buffer.from(JSON.stringify({ v: 1, path: document.path, sha256: document.sha256 })).toString('base64url');
    return payload + '.' + sign(payload);
  }
  function verifyToken(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) throw sourceError('ASK_SOURCE_INVALID', 400);
    const [payload, signature] = token.split('.'), expected = sign(payload);
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
      throw sourceError('ASK_SOURCE_INVALID', 400);
    let value;
    try { value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
    catch { throw sourceError('ASK_SOURCE_INVALID', 400); }
    if (!value || value.v !== 1 || typeof value.path !== 'string' || !/^[a-f0-9]{64}$/u.test(value.sha256 || ''))
      throw sourceError('ASK_SOURCE_INVALID', 400);
    return value;
  }
  return {
    issue(markdown) {
      const sources = [];
      let pins;
      try { pins = inventory(); }
      catch { return sources; }
      for (const source of markdownSourceTargets(markdown)) {
        try {
          const document = readDocument(root(), source.path, pins.get(source.path));
          sources.push({ kind: 'markdown', target: source.target, title: document.title, token: tokenFor(document) });
        } catch (_) {}
      }
      return sources;
    },
    read(token) {
      const expected = verifyToken(token), pins = inventory(), document = readDocument(root(), expected.path, pins.get(expected.path));
      if (document.sha256 !== expected.sha256) throw sourceError('ASK_SOURCE_STALE', 409);
      return document;
    },
  };
}

module.exports = { createAskSourceReader, loadSourceInventory, markdownSourceTargets, normalizeSourcePath, MAX_SOURCE_BYTES };
