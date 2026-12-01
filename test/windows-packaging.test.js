'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { safe, readPin, portability, dataPathPortability } = require('../windows-app/build');
test('Windows data path overlays require the exact accepted callsites', () => {
  for (const file of ['artifacts', 'generation', 'npm']) {
    const target = 'proxy/src/data-packages/' + file + '.js';
    const body = fs.readFileSync(path.join(__dirname, '../src/data-packages', file + '.js'));
    const corrected = dataPathPortability(target, body);
    assert.deepEqual(portability(target, body), corrected);
    assert.notDeepEqual(corrected, body);
    assert.throws(() => dataPathPortability(target, Buffer.from('changed')), /PREIMAGE_CHANGED/);
    assert.throws(() => dataPathPortability(target, corrected), /PREIMAGE_CHANGED/);
  }
});
test('Windows overlay requires exactly one accepted callsite and preserves the rest', () => {
  const before = Buffer.from("prefix\nconst TAR_EXECUTABLE = '/usr/bin/tar';\nspawnSync(TAR_EXECUTABLE, a);spawnSync(TAR_EXECUTABLE, b);spawnSync(TAR_EXECUTABLE, c);\nsuffix");
  assert.equal(portability('proxy/src/knowledge-package/index.js', before).toString(), "prefix\nconst { spawnTar } = require('../archive-tool');\nspawnTar( a);spawnTar( b);spawnTar( c);\nsuffix");
  for (const bytes of [Buffer.from('changed'), Buffer.concat([before,before])]) assert.throws(() => portability('proxy/src/knowledge-package/index.js', bytes), /PREIMAGE_CHANGED/);
  assert.equal(portability('unchanged.js', before), before);
  const checker = Buffer.from("['-I', path.join(__dirname, 'checker.py')]");
  assert.equal(portability('proxy/src/skills/ux-writer/index.js', checker).toString(), "['-I', '-X', 'utf8', path.join(__dirname, 'checker.py')]");
});
test('packaging detects changed bytes and unsafe paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pins-'));
  try {
    const file = path.join(root, 'source'); fs.writeFileSync(file, 'accepted');
    const pin = { path: file, bytes: 8, sha256: crypto.createHash('sha256').update('accepted').digest('hex') };
    assert.equal(readPin(pin).toString(), 'accepted'); fs.writeFileSync(file, 'modified');
    assert.throws(() => readPin(pin), /INPUT_CHANGED/);
    for (const file of ['../bad', '/absolute', 'C:/bad', 'a\\b', 'a/./b']) assert.equal(safe(file), false);
    assert.equal(safe('proxy/src/accepted.js'), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
