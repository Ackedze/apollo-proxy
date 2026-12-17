const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const releases = require('../src/data-release');
const { createAskSourceReader, loadSourceInventory, markdownSourceTargets, normalizeSourcePath, MAX_SOURCE_BYTES } = require('../src/ask/source-reader');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-ask-source-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pins = new Map();
  const write = (relative, value, admitted = true) => {
    const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value);
    if (admitted) { const bytes = fs.readFileSync(file); pins.set(relative, { path: relative, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }); }
    return file;
  };
  return { root, write, reader: createAskSourceReader({ root: () => root, inventory: () => pins, secret: Buffer.alloc(32, 7) }) };
}

function managedFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-ask-managed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const releaseRoot = path.join(root, 'release'), runtimeRoot = path.join(root, 'runtime');
  const sourceRoot = path.join(releaseRoot, 'knowledge/data/design-system_ab');
  const put = (base, relative, value) => {
    const file = path.join(base, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file;
  };
  const pin = (base, relative) => { const bytes = fs.readFileSync(path.join(base, relative)); return { file: relative, bytes: bytes.length, sha256: releases.sha(bytes) }; };
  put(runtimeRoot, 'runtime.txt', 'fixture runtime');
  const runtime = { schemaVersion: releases.RUNTIME_SCHEMA, profileVersion: '0.4.1', nativeSourceHash: 'a'.repeat(64),
    files: [pin(runtimeRoot, 'runtime.txt')] };
  runtime.id = releases.idOf(runtime); put(runtimeRoot, 'portable-runtime.json', JSON.stringify(runtime));
  for (const [relative, body] of [['docs/source.md', '# Source'], ['docs/retained.md', '# Retained']]) put(sourceRoot, relative, body);
  const seal = admitted => {
    const artifacts = admitted.map(relative => { const bytes = fs.readFileSync(path.join(sourceRoot, relative));
      return { path: 'data/design-system_ab/' + relative, size: bytes.length, sha256: releases.sha(bytes) }; });
    const canonical = artifacts.map(item => `${item.path}\0${item.size}\0${item.sha256}\n`).join(''), checksum = releases.sha(canonical);
    const knowledge = { schemaVersion: 'apollo.knowledge-package.v1', contentVersion: 'fixture', channel: 'stable', generatedAt: '2026-12-15T00:00:00.000Z',
      engineCompatibility: { min: '1.0.1', max: '1.0.1' }, sourceCommits: { 'design-system_ab': '1'.repeat(40), 'ds-ai-hub': '2'.repeat(40) },
      artifacts, artifactCount: artifacts.length, totalBytes: artifacts.reduce((sum, item) => sum + item.size, 0),
      checksum: { algorithm: 'sha256', value: checksum, integrity: 'sha256-' + Buffer.from(checksum, 'hex').toString('base64') } };
    put(releaseRoot, 'knowledge/manifest.json', JSON.stringify(knowledge));
    const files = [pin(releaseRoot, 'knowledge/manifest.json'), ...admitted.map(relative => pin(releaseRoot, 'knowledge/data/design-system_ab/' + relative))];
    const release = { schemaVersion: releases.RELEASE_SCHEMA, generatedAt: '2026-12-15T00:00:00.000Z', dataId: 'b'.repeat(64), knowledgeVersion: 'fixture',
      runtimeId: runtime.id, profileVersion: runtime.profileVersion, nativeSourceHash: runtime.nativeSourceHash, files };
    release.id = releases.idOf(release); put(releaseRoot, 'manifest.json', JSON.stringify(release));
  };
  seal(['docs/source.md', 'docs/retained.md']);
  const inventory = () => loadSourceInventory({ root: sourceRoot, sourceKind: 'design-system_ab', managed: true, releaseRoot, runtimeRoot });
  return { sourceRoot, inventory, seal };
}

test('issues a signed handle only for cited Markdown and reads the pinned document', t => {
  const f = fixture(t); f.write('patterns/buttons.md', '---\nid: buttons\n---\n# Кнопки\n\nПравило.');
  const [source] = f.reader.issue('Источники: [Кнопки](patterns/buttons.md) и [Figma](https://www.figma.com/file/test).');
  assert.equal(source.kind, 'markdown'); assert.equal(source.target, 'patterns/buttons.md'); assert.equal(source.title, 'Кнопки');
  const document = f.reader.read(source.token);
  assert.equal(document.path, 'patterns/buttons.md'); assert.match(document.markdown, /Правило/); assert.match(document.sha256, /^[a-f0-9]{64}$/);
});

test('rejects traversal, absolute paths, other formats and tampered or stale handles', t => {
  const f = fixture(t), file = f.write('docs/source.md', '# Source');
  for (const value of ['../secret.md', '/tmp/secret.md', 'C:\\secret.md', 'docs/source.json', 'docs/../source.md'])
    assert.throws(() => normalizeSourcePath(value), { code: 'ASK_SOURCE_INVALID' });
  const token = f.reader.issue('[Source](docs/source.md)')[0].token;
  assert.throws(() => f.reader.read(token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a')), { code: 'ASK_SOURCE_INVALID' });
  fs.writeFileSync(file, '# Changed');
  assert.throws(() => f.reader.read(token), { code: 'ASK_SOURCE_STALE' });
});

test('rejects symlinks, invalid UTF-8 and oversized documents without issuing a handle', t => {
  const f = fixture(t), outside = f.write('outside.md', '# Outside');
  fs.mkdirSync(path.join(f.root, 'docs'), { recursive: true });
  fs.symlinkSync(outside, path.join(f.root, 'docs', 'linked.md'));
  fs.writeFileSync(path.join(f.root, 'docs', 'invalid.md'), Buffer.from([0xc3, 0x28]));
  fs.writeFileSync(path.join(f.root, 'docs', 'large.md'), Buffer.alloc(MAX_SOURCE_BYTES + 1, 65));
  assert.deepEqual(f.reader.issue('[Linked](docs/linked.md) [Invalid](docs/invalid.md) [Large](docs/large.md)'), []);
});

test('does not issue a handle for an existing Markdown file outside the admitted inventory', t => {
  const f = fixture(t); f.write('docs/unlisted.md', '# Unlisted', false);
  assert.deepEqual(f.reader.issue('[Unlisted](docs/unlisted.md)'), []);
});

test('managed reader rechecks the active release inventory and refuses a previously issued source after revocation', t => {
  const f = managedFixture(t), reader = createAskSourceReader({ root: () => f.sourceRoot, inventory: f.inventory, secret: Buffer.alloc(32, 9) });
  const [source] = reader.issue('[Source](docs/source.md)'); assert(source); assert.equal(reader.read(source.token).markdown, '# Source');
  f.seal(['docs/retained.md']);
  assert.throws(() => reader.read(source.token), { code: 'ASK_SOURCE_NOT_FOUND' });
  assert.deepEqual(reader.issue('[Source](docs/source.md)'), []);
});

test('finds only bounded relative Markdown targets and normalizes encoded spaces', () => {
  assert.deepEqual(markdownSourceTargets('[One](./docs/One%20file.md#part) [Web](https://example.test) [Bad](../bad.md)'),
    [{ path: 'docs/One file.md', target: './docs/One%20file.md#part' }]);
});
