'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { execFileSync } = require('node:child_process');

test('the actual appcast producer embeds mandatory release notes as plain text without changing archive identity', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'appcast-notes-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, 'App.app'), out = path.join(root, 'out'), name = 'app.zip';
  await fs.mkdir(path.join(app, 'Contents'), { recursive: true }); await fs.mkdir(out);
  execFileSync('python3', ['-c', 'import plistlib,sys;plistlib.dump({"CFBundleShortVersionString":"1.4.68","CFBundleVersion":"20261203010000","LSMinimumSystemVersion":"13.0","SUFeedURL":"https://github.com/example/proxy/releases/latest/download/appcast.xml","SUPublicEDKey":"accepted-public-key"},open(sys.argv[1],"wb"))', path.join(app, 'Contents/Info.plist')]);
  await fs.writeFile(path.join(out, name), Buffer.from([0, 42, 255]));
  const script = await fs.readFile(path.resolve(__dirname, '../macos-app/scripts/prepare-app-update.sh'), 'utf8');
  // Execute the producer's real XML/metadata program, without signing or publishing a fixture app.
  const program = script.split("<<'PY'\n").at(-1).split('\nPY')[0];
  const notes = 'Что нового\n• Обновления загружаются параллельно.\n• Текст <script> & «кавычки» остаётся текстом.';
  const generate = value => execFileSync('python3', ['-', app, out, 'https://github.com/example/proxy/releases/download/v1.4.68', name, 'accepted-signature'], {
    input: program, env: { ...process.env, APOLLO_APP_RELEASE_NOTES: value }, stdio: ['pipe', 'pipe', 'pipe']
  });
  generate(notes);
  const xml = await fs.readFile(path.join(out, 'appcast.xml'));
  const parsed = JSON.parse(execFileSync('python3', ['-c', 'import sys,json,xml.etree.ElementTree as E;r=E.fromstring(sys.stdin.buffer.read());d=r.find("./channel/item/description");print(json.dumps({"notes":None if d is None else d.text,"format":None if d is None else d.get("{http://www.andymatuschak.org/xml-namespaces/sparkle}format"),"archive":r.find("./channel/item/enclosure").attrib}))'], { input: xml, encoding: 'utf8' }));
  assert.equal(parsed.notes, notes);
  assert.equal(parsed.format, 'plain-text');
  assert.equal(parsed.archive.length, '3');
  assert.equal(parsed.archive['{http://www.andymatuschak.org/xml-namespaces/sparkle}edSignature'], 'accepted-signature');
  assert.equal((await fs.readFile(path.join(out, 'release.json'), 'utf8')).includes('accepted-public-key'), true);
  for (const empty of ['', ' \n\t ']) assert.throws(() => generate(empty));
});

test('direct local release preparation refuses missing notes before signing or creating output', async () => {
  assert.throws(() => execFileSync('bash', [path.resolve(__dirname, '../macos-app/scripts/prepare-app-update.sh'), '/missing/App.app', '/missing/out', 'https://github.com/example/proxy/releases/download/v1'], {
    env: { ...process.env, APOLLO_APP_RELEASE_NOTES: '' }, stdio: ['ignore', 'pipe', 'pipe']
  }), error => String(error.stderr).includes('APP_UPDATE_RELEASE_NOTES_REQUIRED'));
});
