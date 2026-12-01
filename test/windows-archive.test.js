'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { archiveCommand, spawnTar } = require('../windows-app/archive-tool');
const python = process.env.APOLLO_TEST_PYTHON || '/usr/bin/python3';
const helper = path.resolve(__dirname, '../windows-app/archive-tool.py');
function fixture(t, entries) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'windows-archive-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'Каталог с пробелами'); fs.mkdirSync(folder);
  const archive = path.join(folder, 'данные.tgz'), output = path.join(folder, 'распаковка'); fs.mkdirSync(output);
  const source = `import io,json,sys,tarfile
with tarfile.open(sys.argv[1], 'w:gz', format=tarfile.PAX_FORMAT) as tf:
 for row in json.loads(sys.argv[2]):
  m=tarfile.TarInfo(row['name']);m.type={'file':tarfile.REGTYPE,'dir':tarfile.DIRTYPE,'symlink':tarfile.SYMTYPE,'hardlink':tarfile.LNKTYPE,'fifo':tarfile.FIFOTYPE,'device':tarfile.CHRTYPE}[row.get('type','file')]
  b=row.get('text','данные').encode('utf-8');m.linkname=row.get('link','');m.size=row.get('size',len(b) if m.isfile() else 0)
  tf.addfile(m,io.BytesIO(b) if m.isfile() and 'size' not in row else None)
`;
  const made = spawnSync(python, ['-I', '-X', 'utf8', '-c', source, archive, JSON.stringify(entries)], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return { root, archive, output, run: args => spawnSync(python, ['-I', '-X', 'utf8', helper, ...args], { encoding: 'utf8', timeout: 10000 }) };
}
test('Windows archive command uses only the owned bundled Python in isolated UTF-8 mode', () => {
  const cmd = archiveCommand(['-tf', 'input.tgz'], 'win32', '/bundle/proxy/src');
  assert.equal(cmd.binary, '/bundle/runtime/python/python.exe');
  assert.deepEqual(cmd.args, ['-I', '-X', 'utf8', '/bundle/proxy/src/archive-tool.py', '-tf', 'input.tgz']);
  assert.deepEqual(archiveCommand(['-tf','input'], 'darwin'), { binary: '/usr/bin/tar', args: ['-tf','input'] });
  let invocation;
  const result = spawnTar(['-tf', 'input'], { env: { SystemRoot: 'C:\\Windows', LC_ALL: 'C.UTF-8' } }, 'win32', (binary, args, settings) => {
    invocation = { binary, args, settings }; return { status: 0, stdout: 'package/file\n', stderr: '' };
  });
  assert.equal(invocation.settings.env.LC_ALL, undefined); assert.equal(invocation.settings.timeout, 120000);
  assert.equal(invocation.settings.maxBuffer, 16 * 1024 * 1024); assert.equal(result.status, 0);
});
test('Python backend lists, inspects and extracts Unicode PAX files independently of system tar', t => {
  const f = fixture(t, [{ name: 'package', type: 'dir' }, { name: 'package/Тексты', type: 'dir' }, { name: 'package/Тексты/правила.md', text: 'Заявка отправлена — ₽' }]);
  for (const mode of ['-tf', '-tzf']) { const r = f.run([mode, f.archive]); assert.equal(r.status, 0, r.stderr); assert.ok(r.stdout.includes('package/Тексты/правила.md')); }
  for (const mode of ['-tvf', '-tvzf']) { const r = f.run([mode, f.archive]); assert.equal(r.status, 0); assert.ok(r.stdout.split('\n').filter(Boolean).every(s => ['-', 'd'].includes(s[0]))); }
  const r = f.run(['-xzf', f.archive, '-C', f.output, '--no-same-owner', '--exclude=._*', '--no-mac-metadata']);
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.readFileSync(path.join(f.output, 'package/Тексты/правила.md'), 'utf8'), 'Заявка отправлена — ₽');
});
test('unsafe path forms are rejected before any member can be written', t => {
  for (const name of ['../escape', '/absolute', 'C:/escape', 'C:relative', '\\\\server\\share', 'package\\file', 'package/../escape', 'package//file', 'package/stream:ads', 'package/trailing.', 'package/CON.txt', 'package/COM¹.txt', 'package/new\nline']) {
    const f = fixture(t, [{ name: 'package/safe.txt' }, { name }]);
    const r = f.run(['-xzf', f.archive, '-C', f.output]); assert.equal(r.status, 66, name + ': ' + r.stderr);
    assert.deepEqual(fs.readdirSync(f.output), []); assert.equal(r.stderr.trim(), 'ARCHIVE_UNSAFE');
  }
});
test('symlinks, hardlinks, devices and FIFOs never reach extraction', t => {
  for (const type of ['symlink', 'hardlink', 'device', 'fifo']) {
    const f = fixture(t, [{ name: 'package/safe' }, { name: 'package/link', type, link: '../outside' }]);
    const r = f.run(['-xzf', f.archive, '-C', f.output]); assert.equal(r.status, 66, type);
    assert.deepEqual(fs.readdirSync(f.output), []);
  }
});
test('duplicate names, Windows case collisions and file-as-parent are rejected', t => {
  for (const entries of [[{ name: 'package/file' }, { name: 'package/file' }], [{ name: 'package/Name' }, { name: 'package/name' }], [{ name: 'package/file' }, { name: 'package/file/child' }]]) {
    const f = fixture(t, entries), r = f.run(['-xzf', f.archive, '-C', f.output]);
    assert.equal(r.status, 66); assert.deepEqual(fs.readdirSync(f.output), []);
  }
});
test('existing links and an aliased destination cannot redirect extraction', t => {
  const f = fixture(t, [{ name: 'package/outside' }]);
  const elsewhere = path.join(f.root, 'outside'); fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(f.output, 'package'));
  assert.equal(f.run(['-xzf', f.archive, '-C', f.output]).status, 66); assert.deepEqual(fs.readdirSync(elsewhere), []);
  const alias = path.join(f.root, 'alias'); fs.symlinkSync(f.output, alias);
  assert.equal(f.run(['-xzf', f.archive, '-C', alias]).status, 66);
});
test('corrupt/truncated archives and excessive sizes fail without exposing member names', t => {
  const f = fixture(t, [{ name: 'package/private-fixture-name', size: 128 * 1024 * 1024 + 1 }]);
  assert.equal(f.run(['-tf', f.archive]).status, 66);
  fs.writeFileSync(f.archive, 'not an archive'); const r = f.run(['-tf', f.archive]);
  assert.equal(r.status, 65); assert.equal(r.stderr.trim(), 'ARCHIVE_FORMAT_OR_IO_INVALID'); assert.equal(r.stdout, '');
});
test('archive runner retains typed failure status and suppresses arbitrary stderr', () => {
  assert.throws(() => spawnTar(['-tf', 'file'], {}, 'win32', () => ({ status: 66, stderr: 'ARCHIVE_UNSAFE' })), e => e.code === 'KNOWLEDGE_ARCHIVE_UNSAFE' && e.details.toolStatus === 66);
  assert.throws(() => spawnTar(['-tf', 'file'], {}, 'win32', () => ({ status: null, error: { code: 'ENOENT' }, stderr: 'private filename or key' })), e => e.code === 'WINDOWS_ARCHIVE_TOOL_UNAVAILABLE' && e.details.spawnCode === 'ENOENT' && !JSON.stringify(e).includes('private filename'));
});
