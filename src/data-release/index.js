'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const knowledge = require('../knowledge-package');

const RELEASE_SCHEMA = 'apollo.proxy-data-release.v1';
const CHANNEL_SCHEMA = 'apollo.proxy-data-channel.v1';
const STORE_SCHEMA = 'apollo.proxy-data-store.v1';
const RUNTIME_SCHEMA = 'apollo.proxy-portable-runtime.v1';
const MAX_RELEASE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const idOf = value => { const { id, ...body } = value; return sha(JSON.stringify(body)); };
const fail = code => { throw Object.assign(Error(code), { code }); };
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const safe = file => knowledge.isSafeRelativePath(file) && !file.split('/').includes('.');

function inventorySize(files) {
  if (!Array.isArray(files) || !files.length || files.length > 20000) fail('DATA_RELEASE_INVENTORY_INVALID');
  const seen = new Set();
  let total = 0;
  for (const pin of files) {
    if (!safe(pin.file) || seen.has(pin.file) || !/^[a-f0-9]{64}$/.test(pin.sha256 || '') || !Number.isSafeInteger(pin.bytes) || pin.bytes < 0 || pin.bytes > 128 * 1024 * 1024) fail('DATA_RELEASE_INVENTORY_INVALID');
    seen.add(pin.file); total += pin.bytes;
    if (total > MAX_RELEASE_BYTES) fail('DATA_RELEASE_TOO_LARGE');
  }
  return total;
}

function verifyFiles(root, files) {
  root = path.resolve(root);
  if (fs.realpathSync(root) !== root) fail('DATA_RELEASE_INVENTORY_INVALID');
  inventorySize(files);
  const seen = new Set();
  for (const pin of files) {
    seen.add(pin.file);
    const file = path.join(root, pin.file), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file || stat.size !== pin.bytes || sha(fs.readFileSync(file)) !== pin.sha256) fail('DATA_RELEASE_ARTIFACT_CHANGED');
  }
  return seen;
}

function readRuntime(root) {
  const runtime = json(path.join(root, 'portable-runtime.json'));
  if (runtime.schemaVersion !== RUNTIME_SCHEMA || runtime.id !== idOf(runtime) || !/^\d+\.\d+\.\d+$/.test(runtime.profileVersion || '') || !/^[a-f0-9]{64}$/.test(runtime.nativeSourceHash || '')) fail('DATA_RELEASE_RUNTIME_INVALID');
  verifyFiles(root, runtime.files);
  if (runtime.files.some(pin => pin.file === 'dist/agent-figma-provider-descriptor.json') &&
      json(path.join(root, 'dist/agent-figma-provider-descriptor.json')).sourceHash !== runtime.nativeSourceHash) fail('DATA_RELEASE_RUNTIME_INVALID');
  return runtime;
}

function readReleaseFiles(root, runtimeRoot) {
  const manifest = json(path.join(root, 'manifest.json'));
  if (manifest.schemaVersion !== RELEASE_SCHEMA || manifest.id !== idOf(manifest) || !Number.isFinite(Date.parse(manifest.generatedAt)) || !/^[a-f0-9]{64}$/.test(manifest.dataId || '') || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(manifest.knowledgeVersion || '')) fail('DATA_RELEASE_MANIFEST_INVALID');
  const runtime = readRuntime(runtimeRoot);
  if (manifest.runtimeId !== runtime.id || manifest.profileVersion !== runtime.profileVersion || manifest.nativeSourceHash !== runtime.nativeSourceHash) fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
  if(!Array.isArray(manifest.files))fail('DATA_RELEASE_INVENTORY_INVALID');
  for(const pin of manifest.files)if(!/^(knowledge|contracts|skills|editorial-mvp)\//.test(pin?.file||'')||!safe(pin.file))fail('DATA_RELEASE_EXECUTABLE_FORBIDDEN');
  inventorySize(manifest.files);
  const reviewerFiles = manifest.files.some(pin => pin.file.startsWith('editorial-mvp/'))
    ? require('../reviewer-mvp/bundle').declaredBundlePins(root, manifest, runtime)
    : new Set();
  const editorial=require('../skills/editorial'),authorized=editorial.authorizedScriptPins(root,manifest,runtime);
  for(const pin of manifest.files){
    if (reviewerFiles.has(pin.file)) continue;
    const extension=path.extname(pin.file||'').toLowerCase(),signed=authorized.get(pin.file);
    if(!/^(knowledge|contracts|skills)\//.test(pin.file||'')||!safe(pin.file)||
        !['.json','.md','.yaml','.yml','.txt','.zip','.ts','.csv'].includes(extension)&&!editorial.isPackagedScriptPin(pin)&&
          !(signed&&signed.bytes===pin.bytes&&signed.sha256===pin.sha256)||
        extension==='.ts'&&!/^contracts\/generation\/[a-f0-9]{64}\.ts$/.test(pin.file))fail('DATA_RELEASE_EXECUTABLE_FORBIDDEN');
  }
  verifyFiles(root, manifest.files);
  const skillFiles=new Set();
  const catalog=require('../skills/catalog');
  for(const entry of catalog.skillPackages(root,manifest)){
    if(entry.descriptor.executorId===catalog.AUDIT_EXECUTOR&&!catalog.auditSupportsRuntime(entry.descriptor,runtime))fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
    if(entry.descriptor.schemaVersion==='apollo.skill-package.v2'&&runtime.capabilities?.generationSkills!==catalog.GENERATION_CAPABILITY)fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
    if(entry.descriptor.generation?.workflow&&runtime.capabilities?.generationWorkflow!==entry.descriptor.generation.workflow)fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
    if(entry.descriptor.generation?.recipeOperations&&runtime.capabilities?.recipeOperations!==entry.descriptor.generation.recipeOperations)fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
    for(const file of ['manifest.json',...entry.files.map(pin=>pin.path)])skillFiles.add('skills/'+entry.id+'/'+file);
  }
  for (const pin of manifest.files || []) {
    const extension = path.extname(pin.file || '').toLowerCase();
    if (skillFiles.has(pin.file) || reviewerFiles.has(pin.file)) continue;
    if (['skills/figma-layer-name-hygiene/SKILL.md', 'skills/figma-layer-name-hygiene/profile.json', 'skills/figma-layer-name-hygiene-run/SKILL.md', 'skills/figma-layer-name-hygiene-run/profile.json'].includes(pin.file)) continue;
    if (!/^(knowledge|contracts)\//.test(pin.file || '') || !['.json', '.md', '.yaml', '.yml', '.txt', '.zip', '.ts'].includes(extension) || extension === '.ts' && !/^contracts\/generation\/[a-f0-9]{64}\.ts$/.test(pin.file)) fail('DATA_RELEASE_EXECUTABLE_FORBIDDEN');
  }
  return manifest;
}

async function validateRelease(root, { runtimeRoot, validateData = validateInstalledData } = {}) {
  const manifest = readReleaseFiles(root, runtimeRoot);
  const expected = new Set(['manifest.json', ...manifest.files.map(p => p.file)]);
  const actual = await knowledge.listPackageFiles(root);
  if (actual.length !== expected.size || actual.some(file => !expected.has(file))) fail('DATA_RELEASE_INVENTORY_INVALID');
  const legacy = await knowledge.validatePackageDirectory(path.join(root, 'knowledge'));
  if (legacy.contentVersion !== manifest.knowledgeVersion || JSON.stringify(legacy.sourceCommits) !== JSON.stringify(manifest.sourceCommits)) fail('DATA_RELEASE_KNOWLEDGE_MISMATCH');
  const data = await validateData(path.join(root, 'contracts'), runtimeRoot);
  if (data.index.id !== manifest.dataId || data.index.profileVersion !== manifest.profileVersion) fail('DATA_RELEASE_CONTRACT_MISMATCH');
  for (const key of ['deliveryProfile', 'parentDataId', 'capabilities']) if (JSON.stringify(manifest[key]) !== JSON.stringify(data.index[key])) fail('DATA_RELEASE_PROFILE_MISMATCH');
  data.assertCurrent();
  if (manifest.files.some(pin => pin.file.startsWith('skills/figma-layer-name-hygiene/'))) {
    require('../skills/layer-names').loadSkill(runtimeRoot, { releaseRoot: root }).assertCurrent();
  }
  if (manifest.files.some(pin => pin.file.startsWith('skills/figma-layer-name-hygiene-run/'))) {
    require('../skills/run-skill').loadRunSkill(runtimeRoot,{releaseRoot:root}).assertCurrent();
  }
  for(const entry of require('../skills/catalog').skillPackages(root,manifest)){
    if(require('../skills/editorial').isSchema(entry.descriptor.schemaVersion))require('../skills/editorial').load(root,runtimeRoot,entry.id,manifest).assertCurrent();
    else require('../landing/knowledge').readLandingSkill(root,entry.id,manifest).assertCurrent();
  }
  return manifest;
}

function validateInstalledData(root, runtimeRoot) {
  return require('../data-packages').readGenerationData({ root, apolloRoot: runtimeRoot });
}

function validateDescriptor(descriptor, runtime) {
  if (descriptor?.schemaVersion !== CHANNEL_SCHEMA || descriptor.channel !== 'stable' || !/^[a-f0-9]{64}$/.test(descriptor.contentVersion || '') || !/^sha256-[A-Za-z0-9+/]{43}=$/.test(descriptor.tarballIntegrity || '') || new URL(descriptor.tarballUrl).protocol !== 'https:') fail('DATA_RELEASE_DESCRIPTOR_INVALID');
  if (descriptor.runtimeId !== runtime.id) fail('DATA_RELEASE_RUNTIME_INCOMPATIBLE');
  return descriptor;
}

async function writeState(root, value) {
  await fsp.mkdir(root, { recursive: true });
  const temporary = path.join(root, 'state-' + crypto.randomUUID() + '.tmp');
  try {
    await fsp.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await fsp.rename(temporary, path.join(root, 'state.json'));
  } finally { await fsp.rm(temporary, { force: true }); }
}

async function readState(root) {
  try { const state = json(path.join(root, 'state.json')); return state.schemaVersion === STORE_SCHEMA ? state : null; }
  catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}

async function withLock(root, action) {
  await fsp.mkdir(root, { recursive: true });
  if (fs.realpathSync(root) !== path.resolve(root)) fail('DATA_RELEASE_STORE_UNSAFE');
  const file = path.join(root, '.update.lock');
  let lock;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      lock = await fsp.open(file, 'wx', 0o600);
      await lock.writeFile(JSON.stringify({ pid: process.pid }));
      break;
    } catch (error) {
      if (lock) { await lock.close(); await fsp.unlink(file); throw error; }
      if (error.code !== 'EEXIST') throw error;
      const stat = await fsp.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) fail('DATA_RELEASE_STORE_UNSAFE');
      let owner;
      try { owner = JSON.parse(await fsp.readFile(file, 'utf8')).pid; } catch {}
      if (Number.isInteger(owner) && owner > 0) {
        try { process.kill(owner, 0); fail('DATA_RELEASE_BUSY'); }
        catch (failure) { if (failure.code !== 'ESRCH') throw failure; }
      } else if (Date.now() - stat.mtimeMs < 60000) fail('DATA_RELEASE_BUSY');
      if ((await fsp.lstat(file)).ino !== stat.ino) fail('DATA_RELEASE_BUSY');
      await fsp.unlink(file);
    }
  }
  if (!lock) fail('DATA_RELEASE_BUSY');
  try { return await action(); }
  finally { await lock.close(); await fsp.unlink(file); }
}

function validPackageVersion(value) {
  return typeof value === 'string' && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(value);
}

function record(manifest, root, kind = 'downloaded', packageVersion) {
  return { contentVersion: manifest.id, path: path.resolve(root), kind, dataId: manifest.dataId, knowledgeVersion: manifest.knowledgeVersion, sourceCommits: manifest.sourceCommits, generatedAt: manifest.generatedAt, runtimeId: manifest.runtimeId,
    ...(validPackageVersion(packageVersion) ? { packageVersion } : {}) };
}

function ownedVersion(root, id) {
  if (!/^[a-f0-9]{64}$/.test(id || '')) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  const directory = path.join(root, 'versions', id);
  if (!fs.lstatSync(directory).isDirectory() || fs.realpathSync(directory) !== directory) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  const file = path.join(directory, 'manifest.json');
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  const manifest = json(file);
  if (manifest.schemaVersion !== RELEASE_SCHEMA || manifest.id !== id || idOf(manifest) !== id) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  return directory;
}

async function pruneVersions(root, state, protectedVersions = []) {
  root = path.resolve(root);
  const versions = path.join(root, 'versions'), readers = path.join(root, '.readers');
  const keep = new Set(protectedVersions), dead = [], remove = [], skipped = [];
  if (!state?.current || !Array.isArray(protectedVersions)) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  if (fs.realpathSync(versions) !== versions) fail('DATA_RELEASE_CLEANUP_UNSAFE');
  for (const entry of [state.current, state.previous].filter(Boolean)) {
    if (entry.path !== ownedVersion(root, entry.contentVersion)) fail('DATA_RELEASE_CLEANUP_UNSAFE');
    keep.add(entry.contentVersion);
  }
  for (const id of keep) ownedVersion(root, id);
  if (fs.existsSync(readers)) {
    if (fs.realpathSync(readers) !== readers) fail('DATA_RELEASE_CLEANUP_UNSAFE');
    for (const name of await fsp.readdir(readers)) {
      const file = path.join(readers, name), stat = await fsp.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 || !/^[0-9]+-[a-f0-9-]{36}\.json$/.test(name)) fail('DATA_RELEASE_CLEANUP_UNSAFE');
      const reader = json(file);
      if (!Number.isInteger(reader.pid) || reader.pid <= 0 || reader.pid > 2147483647 || !name.startsWith(reader.pid + '-') || !/^[a-f0-9]{64}$/.test(reader.contentVersion || '')) fail('DATA_RELEASE_CLEANUP_UNSAFE');
      try { process.kill(reader.pid, 0); keep.add(reader.contentVersion); }
      catch (error) {
        if (error.code === 'ESRCH') dead.push(file);
        else keep.add(reader.contentVersion); // Unknown process liveness must retain its data.
      }
    }
  }
  for (const name of await fsp.readdir(versions)) {
    if (keep.has(name)) continue;
    try { ownedVersion(root, name); remove.push(name); }
    catch { skipped.push(name); } // Foreign, incomplete or linked directories are never cleanup targets.
  }
  for (const id of remove) {
    const directory = path.join(versions, id);
    // Keep the ownership manifest until payload removal finishes so an interrupted cleanup can resume.
    for (const name of await fsp.readdir(directory)) if (name !== 'manifest.json') await fsp.rm(path.join(directory, name), { recursive: true, force: true });
    await fsp.unlink(path.join(directory, 'manifest.json'));
    await fsp.rmdir(directory);
  }
  for (const file of dead) await fsp.unlink(file);
  return { removed: remove, retained: [...keep], skipped };
}

async function pruneStore({ storeRoot, protectedVersions = [] }) {
  return withLock(storeRoot, async () => pruneVersions(storeRoot, await readState(storeRoot), protectedVersions));
}

async function pruneSafely(root, state) {
  try { return await pruneVersions(root, state); }
  catch (error) { console.error('[Apollo data] Cleanup deferred: ' + (error.code || 'DATA_RELEASE_CLEANUP_UNSAFE')); }
}

async function retainRelease(releaseRoot) {
  if (!releaseRoot) return () => {};
  const directory = path.resolve(releaseRoot), versions = path.dirname(directory), root = path.dirname(versions), id = path.basename(directory);
  if (path.basename(versions) !== 'versions' || !/^[a-f0-9]{64}$/.test(id)) return () => {};
  return withLock(root, async () => {
    ownedVersion(root, id);
    const readers = path.join(root, '.readers');
    await fsp.mkdir(readers, { recursive: true });
    if (fs.realpathSync(readers) !== readers) fail('DATA_RELEASE_CLEANUP_UNSAFE');
    const file = path.join(readers, process.pid + '-' + crypto.randomUUID() + '.json');
    await fsp.writeFile(file, JSON.stringify({ pid: process.pid, contentVersion: id }), { mode: 0o600, flag: 'wx' });
    const release = () => {
      try { fs.unlinkSync(file); } catch {}
      process.removeListener('exit', release);
    };
    process.once('exit', release);
    return release;
  });
}

async function validRecord(value, storeRoot, seedRoot, options) {
  if (!value || !/^[a-f0-9]{64}$/.test(value.contentVersion || '') || !path.isAbsolute(value.path || '') || value.path !== path.resolve(seedRoot) && value.path !== path.join(path.resolve(storeRoot), 'versions', value.contentVersion)) return null;
  try {
    const manifest = await validateRelease(value.path, options);
    if (manifest.id !== value.contentVersion) return null;
    return record(manifest, value.path, value.kind, value.packageVersion);
  } catch { return null; }
}

async function ensureStore({ storeRoot, seedRoot, ...options }) {
  return withLock(storeRoot, async () => {
    const state = await readState(storeRoot);
    const current = await validRecord(state?.current, storeRoot, seedRoot, options);
    if (current) {
      await pruneSafely(storeRoot, state);
      return { state: { ...state, current }, recovered: false };
    }
    const previous = await validRecord(state?.previous, storeRoot, seedRoot, options);
    let fallback = previous;
    if (!fallback) {
      const manifest = await validateRelease(seedRoot, options);
      const destination = path.join(storeRoot, 'versions', manifest.id);
      if (!fs.existsSync(destination)) {
        const staging = path.join(storeRoot, '.staging-seed-' + crypto.randomUUID());
        try {
          await fsp.cp(seedRoot, staging, { recursive: true, dereference: false });
          if ((await validateRelease(staging, options)).id !== manifest.id) fail('DATA_RELEASE_VERSION_CONFLICT');
          await fsp.mkdir(path.dirname(destination), { recursive: true });
          await fsp.rename(staging, destination);
        } finally { await fsp.rm(staging, { recursive: true, force: true }); }
      }
      if ((await validateRelease(destination, options)).id !== manifest.id) fail('DATA_RELEASE_VERSION_CONFLICT');
      fallback = record(manifest, destination, 'seed');
    }
    const next = { schemaVersion: STORE_SCHEMA, current: fallback, previous: state?.current || null };
    await writeState(storeRoot, next);
    await pruneSafely(storeRoot, next);
    return { state: next, recovered: true };
  });
}

async function activateDirectory({storeRoot,expectedContentVersion,expectedCurrentVersion,packageVersion,...options},unpacked) {
  const old = await readState(storeRoot);
  if (expectedCurrentVersion !== undefined && (old?.current?.contentVersion || null) !== expectedCurrentVersion) fail('DATA_RELEASE_STATE_CHANGED');
  const manifest = await validateRelease(unpacked, options);
  if (expectedContentVersion && manifest.id !== expectedContentVersion) fail('DATA_RELEASE_DESCRIPTOR_MISMATCH');
  const destination = path.join(storeRoot, 'versions', manifest.id);
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  if (fs.existsSync(destination)) {
    if ((await validateRelease(destination, options)).id !== manifest.id) fail('DATA_RELEASE_VERSION_CONFLICT');
  } else await fsp.rename(unpacked, destination);
  const current = record(manifest, destination, 'downloaded', packageVersion
    ?? (old?.current?.contentVersion === manifest.id ? old.current.packageVersion : undefined));
  const next = {schemaVersion:STORE_SCHEMA,current,previous:old?.current?.contentVersion === current.contentVersion ? old.previous || null : old?.current || null};
  await writeState(storeRoot, next);
  await pruneSafely(storeRoot, next);
  return next;
}

async function installDirectory({directory,...options}) {
  return withLock(options.storeRoot,()=>activateDirectory(options,directory));
}

async function installTarball({ storeRoot, seedRoot, tarballPath, expectedIntegrity, ...options }) {
  return withLock(storeRoot, async () => {
    if ('sha256-' + Buffer.from(await knowledge.sha256File(tarballPath), 'hex').toString('base64') !== expectedIntegrity) fail('DATA_RELEASE_INTEGRITY_INVALID');
    knowledge.validateArchiveEntries(tarballPath);
    const staging = path.join(storeRoot, '.staging-' + crypto.randomUUID());
    await fsp.mkdir(staging);
    try {
      const extraction = spawnSync('/usr/bin/tar', ['-xzf', tarballPath, '-C', staging, '--no-same-owner'], { encoding: 'utf8' });
      if (extraction.status !== 0) fail('DATA_RELEASE_ARCHIVE_INVALID');
      const unpacked = path.join(staging, 'package');
      return await activateDirectory({storeRoot,seedRoot,...options},unpacked);
    } finally { await fsp.rm(staging, { recursive: true, force: true }); }
  });
}

async function rememberPackageVersion({ storeRoot }, contentVersion, packageVersion) {
  if (!validPackageVersion(packageVersion)) fail('DATA_PACKAGE_VERSION_INVALID');
  return withLock(storeRoot, async () => {
    const state = await readState(storeRoot);
    if (state?.current?.contentVersion !== contentVersion) fail('DATA_RELEASE_STATE_CHANGED');
    if (validPackageVersion(state.current.packageVersion)) return state;
    const next = { ...state, current: { ...state.current, packageVersion } };
    await writeState(storeRoot, next);
    return next;
  });
}

async function rollbackStore({ storeRoot, seedRoot, ...options }) {
  return withLock(storeRoot, async () => {
    const state = await readState(storeRoot);
    const previous = await validRecord(state?.previous, storeRoot, seedRoot, options);
    if (!previous) fail('DATA_RELEASE_ROLLBACK_UNAVAILABLE');
    const next = { schemaVersion: STORE_SCHEMA, current: previous, previous: state?.current || null };
    await writeState(storeRoot, next);
    await pruneSafely(storeRoot, next);
    return next;
  });
}

function publicStatus(state, update = {}) {
  const current = state.current;
  return {
    current, previous: state.previous, releaseRoot: current.path,
    dataRoot: path.join(current.path, 'contracts'),
    designSystemRoot: path.join(current.path, 'knowledge/data/design-system_ab'),
    dsAiHubRoot: path.join(current.path, 'knowledge/data/ds-ai-hub'),
    ...update,
  };
}

module.exports = { RELEASE_SCHEMA, CHANNEL_SCHEMA, STORE_SCHEMA, RUNTIME_SCHEMA, MAX_RELEASE_BYTES, MAX_ARCHIVE_BYTES, inventorySize, sha, idOf, verifyFiles, readRuntime, readReleaseFiles, validateRelease, validateDescriptor, ensureStore, installTarball, installDirectory, withLock, rememberPackageVersion, rollbackStore, readState, publicStatus, pruneStore, retainRelease };
