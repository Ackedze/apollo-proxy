const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

test('Ask uses Proxy knowledge and a disposable directory without a user workspace or validator skill', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apollo-dialogue-portable-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const knowledge = path.join(root, 'proxy-knowledge', 'knowledge'), ds = path.join(knowledge, 'data/design-system_ab'), hub = path.join(knowledge, 'data/ds-ai-hub');
  function write(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); }
  write(path.join(ds, 'JSONS/apollo/indexes/componentContractIndex.json'), JSON.stringify({ schemaVersion: 2, packages: [{ componentKey: 'fixture', packagePath: 'fixture', artifacts: { contract: 'contract.json' } }] }));
  write(path.join(ds, 'JSONS/fixture/contract.json'), '{"name":"BackgroundPlate"}');
  write(path.join(ds, 'JSONS/apollo/designPatternRules.json'), '{"rules":[]}');
  write(path.join(ds, 'redpolrules/dictionary.json'), '{"rules":[]}');
  write(path.join(ds, 'patterns/fixture.md'), '# Fixture');
  for (const directory of ['products/ab/components', 'core/web/components']) fs.mkdirSync(path.join(hub, directory), { recursive: true });
  write(path.join(hub, 'products/ab/patterns/fixture.md'), '# Fixture');
  const artifacts = ['data/design-system_ab/patterns/fixture.md', 'data/ds-ai-hub/products/ab/patterns/fixture.md'].map(relative => {
    const bytes = fs.readFileSync(path.join(knowledge, relative));
    return { path: relative, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  });
  const canonical = artifacts.map(item => `${item.path}\0${item.size}\0${item.sha256}\n`).join('');
  const checksum = crypto.createHash('sha256').update(canonical).digest('hex');
  write(path.join(knowledge, 'manifest.json'), JSON.stringify({ schemaVersion: 'apollo.knowledge-package.v1', contentVersion: 'fixture', channel: 'stable',
    generatedAt: '2026-12-15T00:00:00.000Z', engineCompatibility: { min: '1.0.1', max: '1.0.1' },
    sourceCommits: { 'design-system_ab': '1'.repeat(40), 'ds-ai-hub': '2'.repeat(40) }, artifacts,
    artifactCount: artifacts.length, totalBytes: artifacts.reduce((sum, item) => sum + item.size, 0),
    checksum: { algorithm: 'sha256', value: checksum, integrity: 'sha256-' + Buffer.from(checksum, 'hex').toString('base64') } }));
  const binary = path.join(root, 'codex-stub'), record = path.join(root, 'record.json'), workspace = path.join(root, 'absent-user-workspace');
  const answer = 'Ответ по базе Proxy. [Fixture](patterns/fixture.md)';
  write(binary, '#!' + process.execPath + '\n' + `const fs=require('fs'),args=process.argv.slice(2);if(args.slice(-3).join(' ')==='mcp list --json'){console.log('[]');process.exit(0);}let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({args,cwd:process.cwd(),input}));fs.writeFileSync(args[args.indexOf('--output-last-message')+1],${JSON.stringify(answer)});});`);
  fs.chmodSync(binary, 0o700);
  const code = `const assert=require('node:assert/strict'),fs=require('fs');const {app}=require(${JSON.stringify(path.resolve(__dirname, '../server.js'))});
(async()=>{const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));try{const base='http://127.0.0.1:'+server.address().port;const response=await fetch(base+'/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'codex',text:'Расскажи про BackgroundPlate'})});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));assert.equal(body.result,${JSON.stringify(answer)});assert.equal(body.answerSources.length,1);assert.equal(body.answerSources[0].target,'patterns/fixture.md');const opened=await fetch(base+'/v1/ask/sources/'+encodeURIComponent(body.answerSources[0].token)),document=await opened.json();assert.equal(opened.status,200,JSON.stringify(document));assert.equal(document.source.markdown,'# Fixture');const rejected=await fetch(base+'/v1/ask/sources/'+encodeURIComponent(body.answerSources[0].token+'x'));assert.equal(rejected.status,400);const run=JSON.parse(fs.readFileSync(${JSON.stringify(record)}));assert.equal(fs.existsSync(run.cwd),false);assert.notEqual(run.cwd,${JSON.stringify(workspace)});assert.equal(run.args[run.args.indexOf('--cd')+1],run.cwd);assert.deepEqual(run.args.filter((a,i)=>run.args[i-1]==='--add-dir'),[${JSON.stringify(ds)}]);assert.equal(run.args[run.args.indexOf('--sandbox')+1],'read-only');assert.equal(run.args.includes('--output-schema'),false);assert(run.input.includes(${JSON.stringify(ds)}));assert.equal(fs.existsSync(${JSON.stringify(workspace)}),false);const recordBefore=fs.readFileSync(${JSON.stringify(record)},'utf8');for(const route of ['/generation/status','/agent/mcp/status']){const retired=await fetch(base+route);assert.equal(retired.status,410,route);assert.equal((await retired.json()).code,'GENERATION_RETIRED',route);}assert.equal(fs.readFileSync(${JSON.stringify(record)},'utf8'),recordBefore);assert.equal(fs.existsSync(${JSON.stringify(workspace)}),false);console.log('PASS');}finally{await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});`;
  const output = execFileSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, { APOLLO_CLI_PROVIDER: 'codex', CODEX_BIN: binary, CODEX_WORKSPACE: workspace, CODEX_DESIGN_SYSTEM: ds, CODEX_DS_AI_HUB: hub, APOLLO_CODEX_KNOWLEDGE_SOURCE: 'design-system_ab', APOLLO_PROXY_MANAGED: '0', APOLLO_STATE_ROOT: path.join(root, 'state'), APOLLO_CODEX_DEBUG_ROOT: path.join(root, 'validation') }), timeout: 15000 });
  assert.match(output, /PASS/);
});
