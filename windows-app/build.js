'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error(code); };
function safe(file) { return typeof file === 'string' && !/[\\:\x00-\x1f]/.test(file) && file.split('/').every(p => p && p !== '.' && p !== '..'); }
function readPin(pin) {
  const stat = fs.lstatSync(pin.path), bytes = fs.readFileSync(pin.path);
  if (!stat.isFile() || stat.isSymbolicLink() || bytes.length !== pin.bytes || hash(bytes) !== pin.sha256) fail('WINDOWS_BUILD_INPUT_CHANGED');
  return bytes;
}
function walk(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const file = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) fail('WINDOWS_BUILD_LINK_FORBIDDEN');
    if (entry.isDirectory()) return walk(root, file);
    if (!entry.isFile()) fail('WINDOWS_BUILD_FILE_INVALID');
    return [file];
  });
}
function replaceExact(text, before, after, count = 1) {
  if (text.split(before).length !== count + 1) fail('WINDOWS_PORTABILITY_PREIMAGE_CHANGED');
  return text.split(before).join(after);
}
function portability(file, body, preview1 = false) {
  let before, after;
  if (file === 'proxy/src/knowledge-package/index.js') {
    before = preview1 ? "const TAR_EXECUTABLE = require('../archive-tool').tarExecutable();" : "const TAR_EXECUTABLE = '/usr/bin/tar';";
    after = "const { spawnTar } = require('../archive-tool');";
  } else if (file === 'proxy/src/data-release/index.js') {
    before = preview1 ? "spawnSync(require('../archive-tool').tarExecutable()," : "spawnSync('/usr/bin/tar',";
    after = "require('../archive-tool').spawnTar(";
  } else if (file === 'proxy/scripts/git-data-cli.js') {
    before = preview1 ? "spawnSync(require('../src/archive-tool').tarExecutable()," : "spawnSync('/usr/bin/tar',";
    after = "require('../src/archive-tool').spawnTar(";
  } else if (file === 'proxy/src/skills/ux-writer/index.js' && !preview1) {
    before = "['-I', path.join(__dirname, 'checker.py')]"; after = "['-I', '-X', 'utf8', path.join(__dirname, 'checker.py')]";
  } else return dataPathPortability(file, body);
  let text = replaceExact(body.toString('utf8'), before, after);
  if (file === 'proxy/src/knowledge-package/index.js') text = replaceExact(text, 'spawnSync(TAR_EXECUTABLE,', 'spawnTar(', 3);
  return Buffer.from(text);
}
function dataPathPortability(file, body) {
  const before = {
    'proxy/src/data-packages/artifacts.js': 'path.relative(root, file)',
    'proxy/src/data-packages/generation.js': 'path.relative(reader.root, value.path)',
    'proxy/src/data-packages/npm.js': 'path.relative(root, file)',
  }[file];
  if (!before) return body;
  if (body.toString('utf8').includes(before + '.split(')) fail('WINDOWS_PORTABILITY_PREIMAGE_CHANGED');
  // Manifest paths stay POSIX; only paths produced by the host filesystem change.
  return Buffer.from(replaceExact(body.toString('utf8'), before, before + ".split(path.sep).join('/')"));
}
function build(config) {
  if (process.platform !== 'darwin') fail('WINDOWS_BUILD_HOST_UNSUPPORTED');
  if (!/^[a-zA-Z0-9.-]+$/.test(config.version)) fail('WINDOWS_BUILD_CONFIG_INVALID');
  const output = path.resolve(config.output);
  if (fs.existsSync(output)) fail('WINDOWS_BUILD_OUTPUT_EXISTS');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'apollo-win-build-'));
  const root = path.join(work, 'ApolloProxy-Windows'); fs.mkdirSync(root);
  const overlays = [], sourcePins = [];
  try {
    const save = (file, bytes) => {
      if (!safe(file) || fs.existsSync(path.join(root, file))) fail('WINDOWS_BUILD_TARGET_CONFLICT');
      const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    };
    for (const pin of config.inputs) {
      if (!safe(pin.file) || /(^|\/)(?:\.env(?:\.|$)|credentials\.dpapi|history|debug-runs|\.git)(\/|$)/.test(pin.file)) fail('WINDOWS_BUILD_PRIVATE_INPUT');
      const before = readPin(pin), after = portability(pin.file, before);
      save(pin.file, after); sourcePins.push(pin);
      if (!before.equals(after)) overlays.push({ file: pin.file, before: hash(before), after: hash(after) });
    }
    for (const file of ['controller.js', 'frozen-data.js', 'ApolloProxy.ps1', 'Start.cmd']) {
      let body = fs.readFileSync(path.join(__dirname, file));
      if (file.endsWith('.ps1')) body = Buffer.concat([Buffer.from([0xef,0xbb,0xbf]), body]); // Windows PowerShell 5.1 otherwise treats UTF-8 Russian copy as ANSI.
      save(file, body);
    }
    save('README.txt', fs.readFileSync(path.join(__dirname, 'README.md')));
    save('proxy/src/archive-tool.js', fs.readFileSync(path.join(__dirname, 'archive-tool.js')));
    save('proxy/src/archive-tool.py', fs.readFileSync(path.join(__dirname, 'archive-tool.py')));
    save('proxy/scripts/data-release-cli.js', fs.readFileSync(path.join(root, 'proxy/scripts/git-data-cli.js')));
    save('proxy/runtime/seed/.activation-required', Buffer.alloc(0));
    const node = readPin(config.node);
    if (node.subarray(0,2).toString() !== 'MZ') fail('WINDOWS_NODE_BINARY_INVALID');
    save('runtime/node.exe', node);
    readPin(config.python);
    const extraction = spawnSync('/usr/bin/ditto', ['-x', '-k', config.python.path, path.join(root, 'runtime/python')], { encoding: 'utf8' });
    if (extraction.status !== 0 || !fs.existsSync(path.join(root, 'runtime/python/python.exe'))) fail('WINDOWS_PYTHON_UNPACK_FAILED');
    const files = walk(root).map(file => { const b = fs.readFileSync(path.join(root, file)); return { file, bytes: b.length, sha256: hash(b) }; });
    const manifest = { schemaVersion: 'apollo.windows-texts.v1', version: config.version, target: 'win32-x64',
      dataMode: 'bundled-protected', base: config.base, overlays, files };
    manifest.id = hash(JSON.stringify(manifest)); save('bundle.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
    // Refuse a source drift across copy, including the exact fixed preimages.
    for (const pin of sourcePins) readPin(pin);
    const archive = spawnSync('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', root, output], { encoding: 'utf8' });
    if (archive.status !== 0) fail('WINDOWS_ZIP_FAILED');
    return { version: config.version, id: manifest.id, files: files.length, overlays, archive: { path: output, bytes: fs.statSync(output).size, sha256: hash(fs.readFileSync(output)) },
      validation: { windowsExecuted: false, figma: false, modelCalls: 0 } };
  } catch (e) { fs.rmSync(output, { force: true }); throw e; }
  finally { fs.rmSync(work, { recursive: true, force: true }); }
}

async function buildCorrection({ archive: input, sha256: expected, version, output }) {
  if (process.platform !== 'darwin' || !/^[a-zA-Z0-9.-]+$/.test(version)) fail('WINDOWS_BUILD_CONFIG_INVALID');
  if (hash(fs.readFileSync(input)) !== expected) fail('WINDOWS_BUILD_INPUT_CHANGED');
  output = path.resolve(output);
  if (fs.existsSync(output)) fail('WINDOWS_BUILD_OUTPUT_EXISTS');
  const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'apollo-win-correction-'));
  try {
    const unpacked = spawnSync('/usr/bin/ditto', ['-x', '-k', input, work], { encoding: 'utf8' });
    if (unpacked.status !== 0) fail('WINDOWS_BASE_UNPACK_FAILED');
    const root = path.join(work, 'ApolloProxy-Windows'), previous = await require('./controller').verifyBundle(root);
    const readerCorrection = previous.version === '1.4.59-texts-preview.2';
    if ((!readerCorrection && previous.version !== '1.4.59-texts-preview.1') || previous.target !== 'win32-x64' ||
        version !== '1.4.59-texts-preview.' + (readerCorrection ? '3' : '2')) fail('WINDOWS_BASE_VERSION_INVALID');
    const { id: priorId, ...priorBody } = previous;
    if (hash(JSON.stringify(priorBody)) !== priorId || walk(root).length !== previous.files.length + 1) fail('WINDOWS_BASE_INVENTORY_INVALID');
    const overlayFiles = readerCorrection ? ['proxy/src/data-packages/artifacts.js', 'proxy/src/data-packages/generation.js', 'proxy/src/data-packages/npm.js'] :
      ['proxy/src/knowledge-package/index.js', 'proxy/src/data-release/index.js', 'proxy/scripts/git-data-cli.js'];
    for (const file of overlayFiles) {
      const target = path.join(root, file), body = fs.readFileSync(target);
      const pin = readerCorrection ? previous.files.find(p => p.file === file)?.sha256 : previous.overlays.find(p => p.file === file)?.after;
      if (pin !== hash(body)) fail('WINDOWS_BASE_OVERLAY_INVALID');
      fs.writeFileSync(target, readerCorrection ? dataPathPortability(file, body) : portability(file, body, true));
    }
    if (!readerCorrection) fs.copyFileSync(path.join(root, 'proxy/scripts/git-data-cli.js'), path.join(root, 'proxy/scripts/data-release-cli.js'));
    const copies = readerCorrection ? [['ApolloProxy.ps1','ApolloProxy.ps1'], ['README.md','README.txt']] :
      [['controller.js','controller.js'], ['ApolloProxy.ps1','ApolloProxy.ps1'], ['archive-tool.js','proxy/src/archive-tool.js'],
        ['archive-tool.py','proxy/src/archive-tool.py'], ['README.md','README.txt']];
    for (const [source, target] of copies) {
      let bytes = fs.readFileSync(path.join(__dirname, source));
      if (source.endsWith('.ps1')) bytes = Buffer.concat([Buffer.from([0xef,0xbb,0xbf]), bytes]);
      fs.writeFileSync(path.join(root, target), bytes);
    }
    const files = walk(root).filter(file => file !== 'bundle.json').map(file => {
      const bytes = fs.readFileSync(path.join(root, file)); return { file, bytes: bytes.length, sha256: hash(bytes) };
    });
    const prior = new Map(previous.files.map(p => [p.file, p]));
    const changes = files.filter(p => prior.get(p.file)?.sha256 !== p.sha256).map(p => ({ file: p.file, before: prior.get(p.file)?.sha256 || null, after: p.sha256 }));
    const allowed = new Set([...overlayFiles, ...copies.map(([, target]) => target), ...(readerCorrection ? [] : ['proxy/scripts/data-release-cli.js'])]);
    if (changes.some(p => !allowed.has(p.file)) || previous.files.some(p => !files.some(next => next.file === p.file))) fail('WINDOWS_CORRECTION_SCOPE_INVALID');
    const overlays = previous.overlays.map(p => ({ ...p, after: files.find(f => f.file === p.file).sha256 }));
    for (const file of overlayFiles) if (!overlays.some(p => p.file === file)) overlays.push({ file, before: prior.get(file).sha256, after: files.find(p => p.file === file).sha256 });
    const manifest = { ...priorBody, version, overlays, files,
      correction: { fromVersion: previous.version, fromId: priorId, archiveSha256: expected, backend: 'bundled-python-tarfile', changes } };
    manifest.id = hash(JSON.stringify(manifest));
    fs.writeFileSync(path.join(root, 'bundle.json'), JSON.stringify(manifest, null, 2) + '\n');
    await require('./controller').verifyBundle(root);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const zipped = spawnSync('/usr/bin/ditto', ['-c','-k','--norsrc','--noextattr','--keepParent',root,output], { encoding:'utf8' });
    if (zipped.status !== 0) fail('WINDOWS_ZIP_FAILED');
    return { version, id: manifest.id, files: files.length, changes,
      archive: { path: output, bytes: fs.statSync(output).size, sha256: hash(fs.readFileSync(output)) },
      preservedFiles: files.length - changes.length, base: previous.base, windowsExecuted: false };
  } catch (e) { fs.rmSync(output, { force: true }); throw e; }
  finally { fs.rmSync(work, { recursive: true, force: true }); }
}
if (require.main === module) {
  try { console.log(JSON.stringify(build(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))), null, 2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { safe, readPin, portability, dataPathPortability, build, buildCorrection };
