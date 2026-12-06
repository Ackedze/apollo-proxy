const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
test('native code update presents versions and safe actions for current/update/offline/pending states',{skip:process.platform!=='darwin',timeout:30000},t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'code-ui-'));t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const source=path.resolve(__dirname,'../macos-app/Sources/ApolloProxyControl');
  const binary=path.join(temporary,'ui-test');
  execFileSync('/usr/bin/swiftc',['-module-cache-path',path.join(temporary,'module-cache'),path.join(source,'KnowledgeCommandRunner.swift'),path.join(source,'CodeReleaseCommand.swift'),path.join(__dirname,'fixtures/code-release/main.swift'),'-o',binary],{timeout:20000});
  assert.match(execFileSync(binary,{encoding:'utf8'}),/presentation PASS/);
});

test('native runtime channel migration updates former defaults while preserving custom channels and decoding pending data', { skip: process.platform !== 'darwin', timeout: 30000 }, t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'data-channel-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const source = path.resolve(__dirname, '../macos-app/Sources/ApolloProxyControl'), binary = path.join(temporary, 'channel-test');
  const main = path.join(temporary, 'main.swift');
  fs.writeFileSync(main, `import Foundation
let prefix="https://raw.githubusercontent.com/Ackedze/design-system_ab/main/"
let previous=String(repeating:"a",count:64)
let bundled=prefix+"apollo/proxy-releases/1.4.61/data-packages/current.json"
let priorChannels = ["1.4.23", "1.4.24", "1.4.25", "1.4.26", "1.4.27", "1.4.28", "1.4.29", "1.4.30", "1.4.31", "1.4.38", "1.4.38-ux-writer.1", "1.4.44", "1.4.45", "1.4.46", "1.4.47", "1.4.51", "1.4.52", "1.4.53", "1.4.55", "1.4.60"]
let defaults = [prefix+"apollo/data-packages/current.json", prefix+"apollo/channels/stable/data-packages/current.json",
                prefix+"apollo/runtimes/"+previous+"/data-packages/current.json"]
    + priorChannels.map { prefix+"apollo/proxy-releases/"+$0+"/data-packages/current.json" }
for old in defaults {
 precondition(DataChannelMigration.replacement(configured:old,bundled:bundled,previousRuntimeIDs:[previous]) == bundled)
}
for custom in ["https://example.test/own.json", prefix+"apollo/proxy-releases/1.4.38-custom/data-packages/current.json",
               prefix+"apollo/proxy-releases/1.4.47-custom/data-packages/current.json",
               prefix+"apollo/runtimes/"+String(repeating:"c",count:64)+"/data-packages/current.json", bundled] {
 precondition(DataChannelMigration.replacement(configured:custom,bundled:bundled,previousRuntimeIDs:[previous]) == nil)
}
precondition(DataChannelMigration.replacement(configured:nil,bundled:bundled,previousRuntimeIDs:[]) == bundled)
precondition(DataChannelMigration.replacement(configured:"",bundled:bundled,previousRuntimeIDs:[]) == bundled)
let testChannel=prefix+"apollo/channels/editorial-test/data-packages/current.json"
let release163=prefix+"apollo/proxy-releases/1.4.63/data-packages/current.json"
let release164=prefix+"apollo/proxy-releases/1.4.64/data-packages/current.json"
let release167=prefix+"apollo/proxy-releases/1.4.67/data-packages/current.json"
let release172=prefix+"apollo/proxy-releases/1.4.72/data-packages/current.json"
precondition(DataChannelMigration.replacement(configured:release167,bundled:release172,previousRuntimeIDs:[]) == release172)
precondition(DataChannelMigration.replacement(configured:release167,bundled:release167,previousRuntimeIDs:[]) == nil)
precondition(DataChannelMigration.replacement(configured:prefix+"apollo/proxy-releases/1.4.67-custom/data-packages/current.json",bundled:release172,previousRuntimeIDs:[]) == nil)
precondition(DataChannelMigration.replacement(configured:release163,bundled:release164,previousRuntimeIDs:[]) == release164)
precondition(DataChannelMigration.replacement(configured:release164,bundled:release164,previousRuntimeIDs:[]) == nil)
precondition(DataChannelMigration.replacement(configured:bundled,bundled:testChannel,previousRuntimeIDs:[]) == testChannel)
precondition(DataChannelMigration.replacement(configured:testChannel,bundled:bundled,previousRuntimeIDs:[]) == bundled)
precondition(DataChannelMigration.replacement(configured:testChannel,bundled:testChannel,previousRuntimeIDs:[]) == nil)
precondition(DataChannelMigration.replacement(configured:"https://example.test/own.json",bundled:testChannel,previousRuntimeIDs:[]) == nil)
precondition(DataChannelMigration.replacement(configured:nil,bundled:testChannel,previousRuntimeIDs:[]) == testChannel)
let status=try JSONDecoder().decode(KnowledgeCommandStatus.self,from:Data("{\\"current\\":null,\\"runtimeMigrationRequired\\":true,\\"activationRequired\\":false}".utf8))
precondition(status.runtimeMigrationRequired == true && status.activationRequired == false && status.current == nil)
print("channel migration PASS")
`);
  execFileSync('/usr/bin/swiftc', ['-module-cache-path', path.join(temporary, 'module-cache'), path.join(source, 'KnowledgeCommandRunner.swift'), path.join(source, 'DataChannelMigration.swift'), main, '-o', binary], { timeout: 20000 });
  assert.match(execFileSync(binary, { encoding: 'utf8' }), /channel migration PASS/);
});

test('native migration moves the actual previous default to the candidate bundled channel and preserves custom addresses', { skip: process.platform !== 'darwin', timeout: 30000 }, t => {
  const prefix = 'https://raw.githubusercontent.com/Ackedze/design-system_ab/main/apollo/proxy-releases/';
  const configured = process.env.APOLLO_NATIVE_CHANNEL_FROM || prefix + '1.4.64/data-packages/current.json';
  const bundled = process.env.APOLLO_NATIVE_CHANNEL_APP
    ? execFileSync('/usr/bin/plutil', ['-extract', 'ApolloDataDescriptorURL', 'raw', '-o', '-', path.join(process.env.APOLLO_NATIVE_CHANNEL_APP, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
    : prefix + '1.4.67/data-packages/current.json';
  assert(bundled.startsWith(prefix) && bundled.endsWith('/data-packages/current.json'));
  assert.notEqual(configured, bundled, 'the previous configured channel must differ from the candidate');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-channel-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const source = path.resolve(__dirname, '../macos-app/Sources/ApolloProxyControl/DataChannelMigration.swift');
  const main = path.join(temporary, 'main.swift'), binary = path.join(temporary, 'actual-channel-test');
  const cases = [configured, bundled, 'https://example.test/own.json', configured + '?pinned=true',
    configured.replace('Ackedze/design-system_ab', 'example/design-system_ab'), null, ''];
  fs.writeFileSync(main, `import Foundation
let bundled = ${JSON.stringify(bundled)}
let configured: [String?] = [${cases.map(value => value === null ? 'nil' : JSON.stringify(value)).join(', ')}]
let results = configured.map { DataChannelMigration.replacement(configured: $0, bundled: bundled, previousRuntimeIDs: []) ?? "NO_MIGRATION" }
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: results))
`);
  execFileSync('/usr/bin/swiftc', ['-module-cache-path', path.join(temporary, 'module-cache'), source, main, '-o', binary], { timeout: 20000 });
  assert.deepEqual(JSON.parse(execFileSync(binary, { encoding: 'utf8' })),
    [bundled, 'NO_MIGRATION', 'NO_MIGRATION', 'NO_MIGRATION', 'NO_MIGRATION', bundled, bundled]);
});
