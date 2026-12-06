const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
test('disabled OpenRouter never reads Keychain; enabled reads cannot wait for a permission dialog',{skip:process.platform!=='darwin',timeout:30000},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-openrouter-keychain-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const binary=path.join(root,'verify');
  execFileSync('/usr/bin/swiftc',['-swift-version','6',path.resolve(__dirname,'../macos-app/Sources/ApolloProxyControl/OpenRouterConnection.swift'),path.join(__dirname,'fixtures/openrouter-keychain/main.swift'),'-o',binary],{timeout:20000});
  assert.match(execFileSync(binary,{encoding:'utf8',timeout:3000}),/disabled\/no-interaction\/success PASS/);
});
