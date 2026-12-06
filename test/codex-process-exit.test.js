'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');

test('Codex close preserves safe exit metadata without changing public errors or timers',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/reports/process.js'),'utf8'),module={exports:{}};
  let close=[2,null];
  const fakeRequire=name=>{
    if(name==='node:child_process')return {spawn(){const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
      setImmediate(()=>{child.stderr.emit('data',Buffer.from('PRIVATE_OUTPUT'));child.emit('close',...close);});return child;}};
    if(name==='../cli-agent')return {assertLocalAgent(){},modelUnavailableError:()=>null};
    if(name==='../config')return {CLI_PROVIDER:'codex',CODEX_BIN:'fake',CODEX_WORKSPACE:__dirname,CODEX_IDLE_TIMEOUT_MS:60_000,CODEX_MAX_RUNTIME_MS:60_000};
    if(name==='../token-journal')return {trackCall:()=>null};
    return require(name);
  };
  vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(fakeRequire,module,module.exports);
  for(const [values,expected] of [[[2,null],{event:'close',exitCode:2}],[[null,'SIGKILL'],{event:'close',signal:'SIGKILL'}],[[null,'PRIVATE_SIGNAL'],{event:'close'}]]){
    close=values;await assert.rejects(module.exports.runCodexProcess([],'fixture','unused',null),e=>{
      assert.equal(e.code,'CODEX_PROCESS_FAILED');assert.equal(e.status,502);assert.equal(e.details.stderr,'PRIVATE_OUTPUT');assert.deepEqual(e.processExit,expected);return true;
    });
  }
  assert.equal(module.exports.buildCodexProcessExitError(1,'Not logged in.').code,'CODEX_AUTH_REQUIRED');
  assert.equal(module.exports.buildCodexProcessExitError(1,'invalid_json_schema').code,'CODEX_OUTPUT_SCHEMA_INVALID');
});
