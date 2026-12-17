'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
test('native editorial picker uses the original list, persists one model and fits the existing settings window', {skip:process.platform!=='darwin',timeout:40000},t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'mvp-native-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const sources=path.resolve(__dirname,'../macos-app/Sources/ApolloProxyControl');
 fs.writeFileSync(path.join(root,'main.swift'),String.raw`
import AppKit
@main @MainActor struct Fixture {
 static func views(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(views) }
 static func main() throws {
  let models = OpenRouterConnection.editorialModels
  assert(models == ["anthropic/claude-sonnet-5.5","anthropic/claude-opus-5.5","anthropic/claude-haiku-5.5"])
  let previous = UserDefaults.standard.object(forKey: OpenRouterConnection.modelPreference)
  defer { if let previous { UserDefaults.standard.set(previous, forKey: OpenRouterConnection.modelPreference) } else { UserDefaults.standard.removeObject(forKey: OpenRouterConnection.modelPreference) } }
  UserDefaults.standard.set(models[1],forKey: OpenRouterConnection.modelPreference)
  assert(OpenRouterConnection.editorialModel == models[1])
  UserDefaults.standard.set("unavailable-model", forKey: OpenRouterConnection.modelPreference)
  assert(OpenRouterConnection.editorialModel == models[0])
  let _ = NSApplication.shared, c = ProxyDetailsWindowController()
  var s = ProxyDetailsSnapshot(); s.openRouterModels = models; s.openRouterModel = models[1]; s.openRouterEnabled = true
  var picked = ""; c.onOpenRouterModelChange = { picked = $0 }; c.update(s)
  for width: CGFloat in [400] {
   c.contentView.setFrameSize(NSSize(width: width,height: 720)); c.contentView.layoutSubtreeIfNeeded()
   let picker = views(c.contentView).compactMap { $0 as? NSPopUpButton }.first { $0.itemTitles == models }!
   assert(picker.titleOfSelectedItem == models[1] && picker.isEnabled)
   assert(picker.fittingSize.width <= width - 100)
   picker.selectItem(withTitle: models[2])
   // Callback is driven through the same target/action as keyboard selection.
   if let action = picker.action { NSApp.sendAction(action,to: picker.target,from: picker) }
   assert(picked == models[2])
   s.openRouterChecking = true; c.update(s); assert(!picker.isEnabled)
   s.openRouterChecking = false; s.openRouterEnabled = false; c.update(s); assert(!picker.isEnabled)
   s.openRouterEnabled = true; c.update(s)
  }
  c.close(); print("MVP_NATIVE_MODEL_SELECTION_PASS")
 }
}
`);
 const binary=path.join(root,'fixture');execFileSync('/usr/bin/swiftc',['-swift-version','6','-module-cache-path',path.join(root,'cache'),...['AgentCLI.swift','ProxyProcessLifecycle.swift','FigmaConnection.swift','ProxyDetailsWindow.swift', 'SettingsAppearance.swift','OpenRouterConnection.swift'].map(p=>path.join(sources,p)),path.join(root,'main.swift'),'-parse-as-library','-o',binary],{timeout:25000,stdio:['ignore','pipe','pipe']});
 assert.match(execFileSync(binary,{cwd:root,encoding:'utf8',timeout:10000}),/MVP_NATIVE_MODEL_SELECTION_PASS/);
});
