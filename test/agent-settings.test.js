const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
test('400px native popover keeps callbacks, model identity, statuses, error details and clears unsaved keys on dismissal',{skip:process.platform!=='darwin',timeout:60000},t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'apollo-settings-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const manager=fs.readFileSync(path.resolve(__dirname,'../macos-app/Sources/ApolloProxyControl/main.swift'),'utf8');
 const serviceGate=manager.slice(manager.indexOf('    private var canToggleService: Bool {'),manager.indexOf('    private func prepareAppUpdate('));
 assert.match(serviceGate,/healthSnapshot\?\.supervisorPID == Int\(process.processIdentifier\)/);
 const fixture=path.join(root,'main.swift');fs.writeFileSync(fixture,String.raw`
import AppKit
struct ServiceGateFixture {
 enum Status {case stopped,starting,running,error}
 struct Child {var isRunning=true;var processIdentifier=42}
 struct Health {var supervisorPID:Int?=42}
 struct StartRequest {var pending=false}
 struct AppUpdate {var hasSession=false}
 var appUpdater=AppUpdate()
 var canInstallAppUpdate=true,isStoppingIntentionally=false,pendingProxyStartAfterAuthorization=false
 var startRequest=StartRequest(),status=Status.stopped,process:Child?,healthSnapshot:Health?
 /* SERVICE_GATE */
 var allowed:Bool{canToggleService}
}
var gate=ServiceGateFixture();assert(gate.allowed)
gate.canInstallAppUpdate=false;assert(!gate.allowed);gate.canInstallAppUpdate=true
gate.appUpdater.hasSession=true;assert(!gate.allowed);gate.appUpdater.hasSession=false
gate.isStoppingIntentionally=true;assert(!gate.allowed);gate.isStoppingIntentionally=false
gate.startRequest.pending=true;assert(!gate.allowed);gate.startRequest.pending=false
gate.pendingProxyStartAfterAuthorization=true;assert(!gate.allowed);gate.pendingProxyStartAfterAuthorization=false
gate.status = .running;assert(!gate.allowed)
gate.process = .init();assert(!gate.allowed);gate.healthSnapshot = .init();assert(gate.allowed)
gate.healthSnapshot?.supervisorPID=99;assert(!gate.allowed);gate.healthSnapshot = .init()
gate.process?.isRunning=false;assert(!gate.allowed);gate.process?.isRunning=true
gate.status = .starting;assert(!gate.allowed);gate.status = .error;assert(!gate.allowed)
gate.process=nil;assert(gate.allowed)
let app=NSApplication.shared; app.setActivationPolicy(.prohibited)
let c=ProxyDetailsWindowController()
let host=NSWindow(contentRect:NSRect(x:0,y:0,width:400,height:740),styleMask:[.titled],backing:.buffered,defer:false)
host.contentView=c.contentView
@MainActor func views(_ v:NSView)->[NSView]{[v]+v.subviews.flatMap(views)}
@MainActor func controls()->[NSButton]{views(c.contentView).compactMap{$0 as? NSButton}}
@MainActor func named(_ title:String)->NSButton{controls().first{$0.title==title}!}
var s=ProxyDetailsSnapshot();s.version="1.4.76-local.settings.20261216.1";s.knowledgePackageVersion="1.4.76-data.20261214.2";s.provider = .codex;s.model="gpt-5.6-sol";s.authorization="Вход выполнен через ChatGPT";s.authorizationReady=true;s.serviceStatus="Работает";s.serviceTone = .success;s.canLogin=true;s.canCheckAccess=true;s.canRefreshModels=true;s.figmaState = .connected;s.openRouterEnabled=true;s.openRouterHasKey=true;s.openRouterConnected=true;s.openRouterModels=["anthropic/claude-sonnet-5.5"];s.openRouterModel=s.openRouterModels[0]
c.update(s);c.contentView.layoutSubtreeIfNeeded()
let all=views(c.contentView),segments=all.compactMap{$0 as? NSSegmentedControl}.first!,models=all.compactMap{$0 as? NSPopUpButton}.first{$0.accessibilityLabel()=="Модель AI-агента"}!
assert(c.popover.behavior == .transient && c.popover.contentSize.width==400)
assert(segments.segmentCount==2 && segments.label(forSegment:0)=="Codex" && segments.label(forSegment:1)=="Claude")
assert(!all.compactMap{$0 as? NSTextField}.contains{$0.stringValue=="AI-агент" || $0.stringValue=="Знания" || $0.stringValue=="Диагностика" || $0.stringValue.contains("Вход выполняется через официальный")})
let links=controls().filter{!$0.isBordered};assert(links.map(\.title)==["Проверить обновление","Конфиг","Логи","Папка прокси"])
var actions:[ProxyDetailsWindowController.Action]=[];c.onAction={actions.append($0)};for b in links{b.performClick(nil)};assert(actions==[.updates,.openConfiguration,.openLogs,.openFolder])
let service=all.compactMap{$0 as? NSSwitch}.first{$0.accessibilityLabel()=="Включить Apollo Proxy"}!
assert(!all.compactMap{$0 as? SettingsStatusBadge}.contains{$0.toolTip==s.status && $0.toolTip != nil})
for (running,enabled,status) in [(false,true,"Выключен"),(false,false,"Запускается"),(true,true,"Работает"),(true,false,"Останавливается"),(true,false,"Отдельный запуск"),(true,false,"Прокси занят"),(false,true,"Ошибка")]{
 s.serviceOn=running;s.canToggleService=enabled;s.serviceStatus=status;s.status=status;c.update(s)
 assert(service.state == (running ? .on : .off) && service.isEnabled==enabled && service.toolTip==status)
 let before=actions.count;service.performClick(nil);RunLoop.current.run(until:Date().addingTimeInterval(0.3))
 assert(actions.count==before+(enabled ? 1:0),status+": callback count "+String(actions.count-before));if enabled{assert(actions.last == .toggleService)}
 c.update(s);assert(service.state == (running ? .on : .off))
}
s.serviceOn=true;s.canToggleService=true;c.update(s)
let title=all.compactMap{$0 as? NSTextField}.first{$0.stringValue=="Apollo Proxy"}!
let titleRect=title.convert(title.bounds,to:c.contentView),switchRect=service.convert(service.bounds,to:c.contentView)
assert(switchRect.minX>titleRect.maxX && abs(switchRect.midY-titleRect.midY)<2)
var providers:[CLIProvider]=[];c.onProviderChange={providers.append($0)};segments.selectedSegment=1;segments.sendAction(segments.action!,to:segments.target);assert(providers==[.claude])
assert(models.selectedItem?.representedObject as? String==s.model)
var selected:[String]=[];c.onModelChange={selected.append($0)};models.selectItem(at:0);models.sendAction(models.action!,to:models.target);assert(selected==[""])
s.modelChoices=[AgentModelChoice(id:"a",name:"Same"),AgentModelChoice(id:"b",name:"Same")];s.model="custom";c.update(s);assert(models.itemArray.filter{$0.title=="Same"}.count==2 && models.selectedItem?.representedObject as? String=="custom")
s.modelLoading=true;c.update(s);assert(!models.isEnabled);s.modelLoading=false;s.canChangeAgent=false;c.update(s);assert(!models.isEnabled);s.canChangeAgent=true
s.appUpdateAvailable=true;c.update(s);assert(named("Обновить прокси").isBordered==false);s.appUpdateAvailable=false;s.knowledgeUpdateAvailable=true;c.update(s);assert(named("Обновить знания").isBordered==false)
s.knowledgeUpdateAvailable=false;s.authorizationReady=false;s.authorization="Не удалось проверить вход. Повторите проверку.";s.figmaState = .unknown("Проверьте сеть и повторите подключение.");s.openRouterConnected=false;s.openRouterStatus="Ошибка подключения: повторите проверку.";c.update(s)
let errors=views(c.contentView).compactMap{$0 as? NSTextField};for value in [s.authorization,s.figmaState.title,s.openRouterStatus]{assert(errors.contains{$0.stringValue==value})}
for theme in [NSAppearance.Name.aqua,.darkAqua]{host.appearance=NSAppearance(named:theme);c.contentView.layoutSubtreeIfNeeded();assert(abs(c.contentView.frame.width-400)<1);for b in controls() where !b.isHiddenOrHasHiddenAncestor{let r=b.convert(b.bounds,to:c.contentView);assert(r.minX>=0 && r.maxX<=401,"Control overflow: "+b.title)}}
app.setActivationPolicy(.accessory)
let anchorWindow=NSWindow(contentRect:NSRect(x:0,y:0,width:80,height:40),styleMask:[.titled],backing:.buffered,defer:false)
let anchor=NSButton(frame:NSRect(x:0,y:0,width:80,height:30));anchorWindow.contentView!.addSubview(anchor);anchorWindow.orderFront(nil)
c.present(relativeTo:anchor);RunLoop.current.run(until:Date().addingTimeInterval(0.3));assert(c.popover.isShown && c.popover.contentSize.width==400)
let key=views(c.contentView).compactMap{$0 as? NSSecureTextField}.first!;key.stringValue="synthetic-not-real";c.close()
for _ in 0..<20 {if !c.popover.isShown {break};RunLoop.current.run(until:Date().addingTimeInterval(0.05))}
assert(!c.popover.isShown && key.stringValue.isEmpty);anchorWindow.close()
for value in ["","sonnet[1m]","fixture-model","arn:aws:bedrock:region:model/version"]{assert(CLIProvider.validModel(value))};for value in ["--model","bad model","x\ny",String(repeating:"a",count:257)]{assert(!CLIProvider.validModel(value))}
host.close();print("native settings PASS")
`.replace('/* SERVICE_GATE */',serviceGate));
 const source=path.resolve(__dirname,'../macos-app/Sources/ApolloProxyControl'),binary=path.join(root,'fixture');execFileSync('/usr/bin/swiftc',['-swift-version','6','-module-cache-path',path.join(root,'cache'),...['AgentCLI.swift','ProxyProcessLifecycle.swift','FigmaConnection.swift','ProxyDetailsWindow.swift','SettingsAppearance.swift'].map(f=>path.join(source,f)),fixture,'-o',binary],{timeout:40000,stdio:['ignore','pipe','pipe']});assert.match(execFileSync(binary,{encoding:'utf8',timeout:15000}),/native settings PASS/);
});
