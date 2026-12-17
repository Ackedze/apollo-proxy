'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { message } = require('../skills/editorial/authorization');
const { issuers } = require('../skills/editorial/trusted-issuers.json');
const policy = require('./bundle-policy.json');

const SCHEMA = 'apollo.editorial-mvp-bundle.v1';
const PREFIX = 'editorial-mvp/';
const DESCRIPTOR = PREFIX + 'manifest.json';
const ISSUER = 'apollo-editorial-stable-20261205';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === keys.slice().sort().join(',');
const matches = (a, b) => a && b && a.bytes === b.bytes && a.sha256 === b.sha256;
const fail = () => { throw Object.assign(Error('EDITORIAL_MVP_ASSETS_CHANGED'), { code: 'EDITORIAL_MVP_ASSETS_CHANGED' }); };
const helperPins = new Map(policy.helper.map(pin => [pin.path, pin]));
const skillEntrypoints = new Set(policy.skillScripts);
const skillTest = /^skills\/(?:task-passport|text-reviewer|ux-writer)\/tests\/[A-Za-z0-9_./-]+\.(?:js|py|sh|json|md)$/;
const skills = ['task-passport', 'text-reviewer', 'ux-writer'];

function descriptorShape(value, runtime) {
  const auth = value?.authorization;
  if (!exact(value, ['schemaVersion', 'mvpRevision', 'skillsRevision', 'runtimeId', 'files', 'authorization'])
      || value.schemaVersion !== SCHEMA || value.mvpRevision !== policy.mvpRevision
      || !/^[a-f0-9]{40}$/.test(value.skillsRevision || '')
      || !/^[a-f0-9]{64}$/.test(value.runtimeId || '') || value.runtimeId !== runtime?.id
      || !exact(auth, ['issuer', 'signature']) || auth.issuer !== ISSUER || typeof auth.signature !== 'string'
      || !Array.isArray(value.files) || value.files.length === 0 || value.files.length > 1000) fail();
  const names = new Set();
  for (const pin of value.files) {
    const file = pin?.path;
    if (!exact(pin, ['path', 'bytes', 'sha256']) || typeof file !== 'string'
        || file.split('/').some(part => !part || part === '.' || part === '..')
        || names.has(file) || !Number.isSafeInteger(pin.bytes) || pin.bytes < 0 || pin.bytes > 128 * 1024 * 1024
        || !/^[a-f0-9]{64}$/.test(pin.sha256 || '')) fail();
    const permitted = helperPins.has(file) ? matches(pin, helperPins.get(file))
      : skillEntrypoints.has(file) || skillTest.test(file)
        || /^skills\/(?:task-passport|text-reviewer|ux-writer)\/(?:(?:SKILL|README)\.md|(?:references|roles|patterns)\/[A-Za-z0-9_./-]+\.md)$/.test(file);
    if (!permitted) fail();
    names.add(file);
  }
  const required = [...helperPins.keys(), ...skillEntrypoints, ...skills.map(skill => 'skills/' + skill + '/SKILL.md')];
  if (required.some(file => !names.has(file))) fail();
}

function verify(value, runtime) {
  descriptorShape(value, runtime);
  const signature = Buffer.from(value.authorization.signature, 'base64');
  const issuer = issuers.find(entry => entry.id === ISSUER);
  if (signature.length !== 64 || signature.toString('base64') !== value.authorization.signature
      || !issuer || !crypto.verify(null, message(value), issuer.publicKey, signature)) fail();
  return value;
}

function readFile(root, file, pin) {
  const target = path.join(root, file), stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(target) !== target || stat.size !== pin.bytes) fail();
  const bytes = fs.readFileSync(target);
  if (bytes.length !== pin.bytes || sha(bytes) !== pin.sha256) fail();
  return bytes;
}

function readBundle(root, runtime) {
  const descriptorPath = path.join(root, 'manifest.json');
  const stat = fs.lstatSync(descriptorPath);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(descriptorPath) !== descriptorPath || stat.size > 256 * 1024) fail();
  const descriptor = verify(JSON.parse(fs.readFileSync(descriptorPath, 'utf8')), runtime);
  for (const pin of descriptor.files) readFile(root, pin.path, pin);
  return descriptor;
}

function declaredBundlePins(root, manifest, runtime) {
  const pins = new Map(manifest.files.filter(pin => pin.file.startsWith(PREFIX)).map(pin => [pin.file, pin]));
  if (!pins.size) return new Set();
  const descriptorPin = pins.get(DESCRIPTOR);
  if (!descriptorPin || descriptorPin.bytes > 256 * 1024) fail();
  const descriptor = verify(JSON.parse(readFile(root, DESCRIPTOR, descriptorPin)), runtime);
  if (pins.size !== descriptor.files.length + 1
      || descriptor.files.some(pin => !matches(pin, pins.get(PREFIX + pin.path)))) fail();
  return new Set(pins.keys());
}

function load(releaseRoot, runtimeRoot) {
  if (!releaseRoot || !runtimeRoot) return null;
  const releases = require('../data-release');
  const manifest = releases.readReleaseFiles(releaseRoot, runtimeRoot);
  if (!manifest.files.some(pin => pin.file === DESCRIPTOR)) return null;
  const root = path.join(releaseRoot, PREFIX.slice(0, -1));
  const runtime = releases.readRuntime(runtimeRoot);
  const descriptorPin = manifest.files.find(pin => pin.file === DESCRIPTOR);
  const descriptor = verify(JSON.parse(readFile(releaseRoot, DESCRIPTOR, descriptorPin)), runtime);
  return {
    root, descriptor, releaseId: manifest.id,
    assertCurrent() {
      readFile(releaseRoot, DESCRIPTOR, descriptorPin);
      for (const pin of descriptor.files) readFile(root, pin.path, pin);
    },
  };
}

module.exports = { SCHEMA, ISSUER, PREFIX, descriptorShape, verify, readBundle, declaredBundlePins, load };
