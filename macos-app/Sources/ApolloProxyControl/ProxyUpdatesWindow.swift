import AppKit

@MainActor
final class ProxyUpdatesWindowController: NSWindowController, NSWindowDelegate {
    private final class DocumentView: NSView { override var isFlipped: Bool { true } }
    enum Action: Hashable { case check, updateApp, updateKnowledge, rollbackKnowledge }
    var onAction: ((Action) -> Void)?
    private let appVersion = SettingsAppearance.label(size: 12, secondary: true)
    private let knowledgeVersion = SettingsAppearance.label(size: 12, secondary: true)
    private let appStatus = SettingsAppearance.label()
    private let knowledgeStatus = SettingsAppearance.label()
    private let appBadge = SettingsStatusBadge(), knowledgeBadge = SettingsStatusBadge()
    private let progress = NSProgressIndicator()
    private var buttons: [Action: NSButton] = [:]

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 570),
            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Обновления Apollo Proxy"; window.isReleasedWhenClosed = false
        super.init(window: window); window.delegate = self; buildContent(); window.center()
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func present() { showWindow(nil); NSApp.activate(ignoringOtherApps: true); window?.makeKeyAndOrderFront(nil) }
    func windowShouldClose(_ sender: NSWindow) -> Bool { close(); return false }
    func update(_ state: ProxyDetailsSnapshot) {
        appVersion.stringValue = "Установлена \(state.version)"
        knowledgeVersion.stringValue = "Версия: \(state.displayedKnowledgeVersion)"
        knowledgeVersion.toolTip = state.knowledgeVersion
        appStatus.stringValue = state.appUpdateAvailable && !state.appAvailableVersion.isEmpty ? "Доступна \(state.appAvailableVersion)" : state.codeStatus
        knowledgeStatus.stringValue = state.knowledgeUpdateAvailable && !state.knowledgeAvailableVersion.isEmpty ? "Доступны \(state.knowledgeAvailableVersion)" : state.knowledgeStatus
        for (badge, available, current) in [(appBadge, state.appUpdateAvailable, state.appUpdateCurrent), (knowledgeBadge, state.knowledgeUpdateAvailable, state.knowledgeUpdateCurrent)] {
            badge.isHidden = !state.checkingUpdates && !available && !current
            badge.update(state.checkingUpdates ? "Проверяем…" : available ? "Новая версия" : "Актуально",
                         tone: state.checkingUpdates ? .neutral : available ? .warning : .success)
        }
        buttons[.check]?.isEnabled = state.canCheckUpdates
        buttons[.check]?.title = state.checkingUpdates ? "Проверяем…" : "Проверить обновления"
        buttons[.updateApp]?.isEnabled = state.canUpdateCode
        buttons[.updateKnowledge]?.isEnabled = state.canUpdate
        buttons[.rollbackKnowledge]?.isEnabled = state.canRollback
        if state.checkingUpdates { progress.startAnimation(nil) } else { progress.stopAnimation(nil) }
    }
    private func buildContent() {
        guard let content = window?.contentView else { return }
        let closeButton = SettingsAppearance.button("Закрыть", target: self, action: #selector(dismiss))
        closeButton.keyEquivalent = "\u{1b}"
        let spacer = NSView(); spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        progress.style = .spinning; progress.controlSize = .small; progress.isDisplayedWhenStopped = false
        progress.setAccessibilityLabel("Проверяем обновления приложения и знаний")
        let footer = SettingsAppearance.row([button("Проверить обновления", .check), progress, spacer, closeButton]); footer.translatesAutoresizingMaskIntoConstraints = false; content.addSubview(footer)
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true; scroll.drawsBackground = false; scroll.translatesAutoresizingMaskIntoConstraints = false; content.addSubview(scroll)
        NSLayoutConstraint.activate([footer.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24), footer.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24), footer.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -20), scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor), scroll.topAnchor.constraint(equalTo: content.topAnchor), scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -16)])
        let document = DocumentView(); document.translatesAutoresizingMaskIntoConstraints = false; scroll.documentView = document
        let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 22; stack.translatesAutoresizingMaskIntoConstraints = false; document.addSubview(stack)
        NSLayoutConstraint.activate([document.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor), stack.leadingAnchor.constraint(equalTo: document.leadingAnchor, constant: 24), stack.trailingAnchor.constraint(equalTo: document.trailingAnchor, constant: -24), stack.topAnchor.constraint(equalTo: document.topAnchor, constant: 24), stack.bottomAnchor.constraint(equalTo: document.bottomAnchor, constant: -20)])
        func append(_ view: NSView) { stack.addArrangedSubview(view); view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true }
        func separator() { let line = NSBox(); line.boxType = .separator; append(line) }
        func section(_ title: String, badge: SettingsStatusBadge, version: NSTextField, status: NSTextField, actions: [NSButton]) {
            let group = NSStackView(views: [SettingsAppearance.heading(title, badge: badge), version, status, SettingsAppearance.row(actions + [NSView()])])
            group.orientation = .vertical; group.alignment = .leading; group.spacing = 10; append(group)
            for view in group.arrangedSubviews { view.widthAnchor.constraint(equalTo: group.widthAnchor).isActive = true }
            version.isSelectable = true; status.isSelectable = true
        }
        append(SettingsAppearance.label("Обновления", size: 20, weight: .semibold))
        section("Proxy", badge: appBadge, version: appVersion, status: appStatus, actions: [button("Обновить прокси…", .updateApp)])
        separator()
        section("Знания", badge: knowledgeBadge, version: knowledgeVersion, status: knowledgeStatus, actions: [button("Обновить знания", .updateKnowledge), button("Откатить знания", .rollbackKnowledge)])
        separator()
        append(SettingsAppearance.label("Обновления устанавливаются по вашему нажатию. При обновлении приложения Proxy перезапустится; настройки и история сохранятся.", size: 12, secondary: true))
    }
    private func button(_ title: String, _ action: Action) -> NSButton {
        let button = SettingsAppearance.button(title, target: self, action: #selector(performAction(_:))); buttons[action] = button; return button
    }
    @objc private func dismiss() { close() }
    @objc private func performAction(_ sender: NSButton) { if let action = buttons.first(where: { $0.value === sender })?.key { onAction?(action) } }
}
