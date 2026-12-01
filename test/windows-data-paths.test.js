'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire, isBuiltin } = require('node:module');
const { dataPathPortability } = require('../windows-app/build');
const { sha } = require('../src/data-packages/artifacts');
const SOURCE = path.resolve(__dirname, '..');
const WIN = 'C:\\Users\\Редактор\\Документы\\' + 'Длинная папка\\'.repeat(22) + 'Apollo Proxy';

// Run the actual CJS reader with Windows paths over read-only host files, without a Windows VM.
function windowsLoader(mounts, { transform = (_, bytes) => bytes, modules = {} } = {}) {
  mounts = mounts.map(([virtual, physical]) => [path.win32.resolve(virtual), fs.realpathSync(physical)]);
  function translate(file, toHost) {
    if (toHost && (typeof file !== 'string' || !path.win32.isAbsolute(file))) return file;
    const from = toHost ? path.win32 : path, to = toHost ? path : path.win32;
    for (const [win, host] of mounts) {
      const rel = from.relative(toHost ? win : host, file);
      if (rel !== '..' && !rel.startsWith('..' + from.sep) && !from.isAbsolute(rel))
        return to.join(toHost ? host : win, ...rel.split(from.sep));
    }
    throw Error('UNMOUNTED_PATH: ' + file);
  }
  const physical = file => translate(file, true), virtual = file => translate(file, false);
  const reads = new Set(['readFile','readFileSync','lstat','lstatSync','stat','statSync','readdir','readdirSync','access','accessSync','existsSync','createReadStream']);
  const wrapped = target => new Proxy(target, {
    get(source, key) {
      if (key === 'promises') return wrapped(source.promises);
      if (key === 'realpathSync') return file => virtual(fs.realpathSync(physical(file)));
      if (key === 'realpath') return async file => virtual(await fs.promises.realpath(physical(file)));
      if (reads.has(key)) return (file, ...args) => source[key](physical(file), ...args);
      if (typeof source[key] === 'function') return () => { throw Error('UNEXPECTED_FS_CALL: ' + String(key)); };
      return source[key];
    },
  });
  const winFS = wrapped(fs), cache = {};
  const winProcess = new Proxy(process, { get: (source, key) => key === 'platform' ? 'win32' : key === 'cwd' ? () => mounts[0][0] : source[key] });
  function load(file) {
    if (Object.hasOwn(modules, file)) return modules[file];
    const host = physical(file);
    if (cache[file]) return cache[file].exports;
    const m = { exports: {} }; cache[file] = m;
    if (host.endsWith('.json')) { m.exports = JSON.parse(fs.readFileSync(host, 'utf8')); return m.exports; }
    const nativeRequire = createRequire(host);
    const localRequire = name => {
      if (name === 'fs' || name === 'node:fs') return winFS;
      if (name === 'fs/promises' || name === 'node:fs/promises') return winFS.promises;
      if (name === 'path' || name === 'node:path') return path.win32;
      if (name === 'process' || name === 'node:process') return winProcess;
      if (isBuiltin(name)) return nativeRequire(name);
      return load(localRequire.resolve(name));
    };
    localRequire.resolve = name => Object.hasOwn(modules, name) ? name : virtual(nativeRequire.resolve(physical(name)));
    localRequire.cache = cache;
    const bytes = transform(host, fs.readFileSync(host));
    const execute = vm.runInThisContext('(function(exports, require, module, __filename, __dirname, process) {\n' + bytes + '\n})', { filename: file });
    execute(m.exports, localRequire, m, file, path.win32.dirname(file), winProcess);
    return m.exports;
  }
  return { load, physical, virtual };
}
const overlay = (host, bytes) => dataPathPortability('proxy/' + path.relative(SOURCE, host).split(path.sep).join('/'), bytes);
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-win-reader-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, bytes) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), bytes); return { file, sha256: sha(bytes), bytes: Buffer.byteLength(bytes) }; };
  return { root, write, mounts: [['C:\\Code', SOURCE], [WIN, root]] };
}
test('actual artifact reader reproduces Windows failure and retains stale/link/traversal guards after correction', t => {
  const f = fixture(t), pin = f.write('cache/fixture.json', '{}');
  const old = windowsLoader(f.mounts).load('C:\\Code\\src\\data-packages\\artifacts.js').artifactReader(WIN);
  old.read(pin); assert.throws(() => old.assertCurrent(), /DATA_PACKAGE_INVALID/);
  const reader = windowsLoader(f.mounts, { transform: overlay }).load('C:\\Code\\src\\data-packages\\artifacts.js').artifactReader(WIN);
  reader.read(pin); reader.assertCurrent();
  for (const file of ['cache\\fixture.json', '../outside.json', 'C:/outside.json', '/cache/fixture.json', 'cache/./fixture.json'])
    assert.throws(() => reader.read({ ...pin, file }), /DATA_PACKAGE_INVALID/);
  assert.throws(() => reader.read({ ...pin, bytes: 99 }), /DATA_PACKAGE_STALE/);
  fs.symlinkSync(path.join(f.root, pin.file), path.join(f.root, 'linked.json'));
  assert.throws(() => reader.read({ ...pin, file: 'linked.json' }), /DATA_PACKAGE_INVALID/);
  f.write(pin.file, 'modified'); assert.throws(() => reader.assertCurrent(), /DATA_PACKAGE_STALE/);
});
test('generation resolves an internal absolute reference but refuses an outside root', t => {
  const f = fixture(t), proof = f.write('shared/' + 'a'.repeat(64) + '.json', '{}');
  function read(reference) {
    const frontend = f.write('generation/frontend.json', JSON.stringify({ proof: { path: reference, sha256: proof.sha256, bytes: proof.bytes } }));
    const modules = {}, loader = windowsLoader(f.mounts, { transform: overlay, modules });
    const reader = loader.load('C:\\Code\\src\\data-packages\\artifacts.js').artifactReader(WIN);
    modules['C:\\Code\\src\\data-packages\\contracts.js'] = { readDataContracts: () => ({ index: { generation: { frontend } }, reader, runtime: {}, contracts: [], versions: [], assertCurrent: reader.assertCurrent }) };
    modules['C:\\Code\\dist\\agent-figma-postconditions.cjs'] = { SOURCE_HASH: 'unused' };
    return loader.load('C:\\Code\\src\\data-packages\\generation.js').readGenerationData({ root: WIN, apolloRoot: 'C:\\Code' });
  }
  const expected = path.win32.join(WIN, proof.file), data = read(expected);
  assert.equal(data.frontend.proof.path, expected); data.assertCurrent();
  assert.throws(() => read('C:\\Outside\\' + 'a'.repeat(64) + '.json'), /DATA_REFERENCE_OUTSIDE_ROOT/);
});
test('npm inventory compares POSIX manifest paths with internal Windows pins and rejects extra files', async t => {
  const f = fixture(t), pin = { name: 'test-data', version: '1.0.0', dataId: 'a'.repeat(64), bytes: 1, integrity: 'sha512-' + 'A'.repeat(86) + '==', tarballUrl: 'https://example.invalid/data.tgz' };
  f.write('package.json', JSON.stringify({ name: pin.name, version: pin.version })); f.write('data/manifest.json', '{}');
  const payload = f.write('data/cache/fixture.json', '{}'), modules = {}, loader = windowsLoader(f.mounts, { transform: overlay, modules });
  const reader = loader.load('C:\\Code\\src\\data-packages\\artifacts.js').artifactReader(path.win32.join(WIN, 'data'));
  reader.read({ ...payload, file: 'cache/fixture.json' });
  modules['C:\\Code\\src\\data-packages\\generation.js'] = { readGenerationData: () => ({ index: { id: pin.dataId, deliveryProfile: 'checking-ask-figma-mcp' }, reader, assertCurrent: reader.assertCurrent }) };
  modules['C:\\Code\\src\\data-release\\index.js'] = { MAX_ARCHIVE_BYTES: 100, MAX_RELEASE_BYTES: 1000 };
  let files = ['package.json', 'data/manifest.json', payload.file];
  modules['C:\\Code\\src\\knowledge-package\\index.js'] = { listPackageFiles: async () => files };
  const npm = loader.load('C:\\Code\\src\\data-packages\\npm.js');
  await npm.readPackage(WIN, pin, 'unused');
  files = [...files, 'extra.json']; await assert.rejects(npm.readPackage(WIN, pin, 'unused'), /NPM_DATA_EXTRA_FILE/);
});
if (process.env.APOLLO_WINDOWS_QA_PROXY && process.env.APOLLO_WINDOWS_QA_RELEASE) {
  test('packaged full data/knowledge/skills/profile loader passes Windows paths with late freshness checks', async () => {
    const loader = windowsLoader([[WIN, process.env.APOLLO_WINDOWS_QA_PROXY], ['D:\\Знания', process.env.APOLLO_WINDOWS_QA_RELEASE]]);
    const runtimeRoot = path.win32.join(WIN, 'runtime/apollo');
    const releases = loader.load(path.win32.join(WIN, 'src/data-release/index.js'));
    const manifest = await releases.validateRelease('D:\\Знания', { runtimeRoot });
    const data = loader.load(path.win32.join(WIN, 'src/data-packages/generation.js')).readGenerationData({ root: 'D:\\Знания\\contracts', apolloRoot: runtimeRoot });
    data.assertCurrent();
    assert.equal(manifest.runtimeId, 'e4fc1582f9d523fb2ff736d56e3edec786916f4b4969b2552d6819d3db1a8ae3');
    assert(data.reader.pins.size > 0); assert(manifest.files.length > 5000);
    console.log(JSON.stringify({ windowsSemantics: true, nativeWindows: false, releaseId: manifest.id, knowledgeVersion: manifest.knowledgeVersion, files: manifest.files.length, contractPins: data.reader.pins.size }));
  });
}
