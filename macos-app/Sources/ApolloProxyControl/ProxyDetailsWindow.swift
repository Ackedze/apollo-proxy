import AppKit

struct ProxyDetailsSnapshot {
    var version = ""
    var serviceStatus = "Выключен"
    var serviceTone: SettingsStatusTone = .neutral
    var serviceOn = false
    var canToggleService = false
    var authorizationReady = false
    var openRouterConnected = false
    var appUpdateAvailable = false
    var knowledgeUpdateAvailable = false
    var appAvailableVersion = ""
    var knowledgeAvailableVersion = ""
    var appUpdateCurrent = false
    var knowledgeUpdateCurrent = false
    var status = ""
    var provider: CLIProvider = .codex
    var authorization = ""
    var authorizationHelp = ""
    var loginTitle = "Войти"
    var canLogin = false
    var canCheckAccess = false
    var canChangeAgent = true
    var cliMissing = false
    var authorizationBusy = false
    var figmaState: FigmaConnectionState = .notChecked
    var figmaBusy = false
    var canConnectFigma = false
    var openRouterModel = ""
    var openRouterModels: [String] = []
    var openRouterEnabled = false
    var openRouterHasKey = false
    var openRouterEditable = true
    var openRouterChecking = false
    var openRouterStatus = ""
    var model = ""
    var modelChoices: [AgentModelChoice] = []
    var modelMessage = "Модель применяется к новым запросам."
    var modelLoading = false
    var canRefreshModels = false
    var knowledgeSource = "ds-ai-hub"
    var knowledgeStatus = ""
    var knowledgeVersion = ""
    var knowledgePackageVersion = ""
    var canUpdate = false
    var canRollback = false
    var canCheckUpdates = true
    var checkingUpdates = false
    var codeStatus = "Проверка ещё не выполнена"
    var canUpdateCode = false
    var apolloURL = ""
    var activationRequired = false
    var canActivateData = false
    var displayedKnowledgeVersion: String {
        if !knowledgePackageVersion.isEmpty { return knowledgePackageVersion }
        return knowledgeVersion.count == 64 && knowledgeVersion.allSatisfy(\.isHexDigit)
            ? "Не определена" : knowledgeVersion
    }
}

@MainActor
final class ProxyDetailsWindowController: NSObject, NSTextFieldDelegate, NSPopoverDelegate {
    private final class DocumentView: NSView { override var isFlipped: Bool { true } }
    enum Action: Hashable { case toggleService, login, checkAccess, installCLI, updates, connectFigma, checkFigma, cancelFigma,
        editURL, resetURL, editModel, refreshModels, openConfiguration, openLogs, openFolder, activateData, checkOpenRouter }
    var onAction: ((Action) -> Void)?
    var onProviderChange: ((CLIProvider) -> Void)?
    var onModelChange: ((String) -> Void)?
    var onKnowledgeSourceChange: ((String) -> Void)?
    var onOpenRouterModelChange: ((String) -> Void)?
    var onOpenRouterToggle: ((Bool) -> Void)?
    var onOpenRouterConnect: ((String) -> Void)?

    let popover = NSPopover()
    let contentView = NSView(frame: NSRect(x: 0, y: 0, width: 400, height: 740))
    let documentView: NSView = DocumentView()
    private let providers: [CLIProvider] = [.codex, .claude]
    private let versionLabel = SettingsAppearance.label(size: 11.5, secondary: true)
    private let serviceNotice = SettingsAppearance.label(size: 12)
    private let serviceToggle = NSSwitch()
    private let agentBadge = SettingsStatusBadge()
    private let editorialBadge = SettingsStatusBadge(), figmaBadge = SettingsStatusBadge()
    private let agentPicker = NSSegmentedControl(labels: ["Codex", "Claude"], trackingMode: .selectOne, target: nil, action: nil)
    private let modelPicker = NSPopUpButton(frame: .zero, pullsDown: false)
    private let modelNotice = SettingsAppearance.label(size: 12, secondary: true)
    private let authorizationNotice = SettingsAppearance.label(size: 12, secondary: true)
    private var displayedModels: [AgentModelChoice] = []
    private let openRouterToggle = NSSwitch()
    private let openRouterSettings = NSStackView()
    private let openRouterModelPicker = NSPopUpButton(frame: .zero, pullsDown: false)
    private let openRouterKeyField = NSSecureTextField()
    private let openRouterNotice = SettingsAppearance.label(size: 12, secondary: true)
    private let figmaSettings = NSStackView()
    private let figmaNotice = SettingsAppearance.label(size: 12, secondary: true)
    private var buttons: [Action: NSButton] = [:]

    override init() {
        super.init()
        let controller = NSViewController(); controller.view = contentView
        popover.contentViewController = controller
        popover.behavior = .transient; popover.delegate = self
        popover.contentSize = contentView.frame.size
        buildContent()
    }
    func present(relativeTo anchor: NSView) {
        if popover.isShown { return }
        let screenHeight = anchor.window?.screen?.visibleFrame.height ?? 900
        popover.contentSize = NSSize(width: 400, height: min(780, max(400, screenHeight - 70)))
        popover.show(relativeTo: anchor.bounds, of: anchor, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
        popover.contentViewController?.view.window?.makeKey()
    }
    func close() { popover.performClose(nil); clearOpenRouterKey() }
    func popoverDidClose(_ notification: Notification) { clearOpenRouterKey() }

    func update(_ state: ProxyDetailsSnapshot) {
        let rawVersion = state.version.components(separatedBy: " · ")[0].components(separatedBy: "-")[0]
        let version = rawVersion.hasPrefix("v") ? String(rawVersion.dropFirst()) : rawVersion
        versionLabel.stringValue = "Версия \(version) · Знания \(state.displayedKnowledgeVersion)"
        versionLabel.toolTip = "Proxy: \(state.version)\nЗнания: \(state.displayedKnowledgeVersion)"
        let attributed = NSMutableAttributedString(string: versionLabel.stringValue,
            attributes: [.font: NSFont.systemFont(ofSize: 11.5), .foregroundColor: NSColor.secondaryLabelColor])
        let appRange = NSRange(location: "Версия ".utf16.count, length: version.utf16.count)
        let knowledgeRange = (attributed.string as NSString).range(of: state.displayedKnowledgeVersion, options: .backwards)
        for (available, range) in [(state.appUpdateAvailable, appRange), (state.knowledgeUpdateAvailable, knowledgeRange)] where available && range.length > 0 && range.location != NSNotFound {
            attributed.addAttribute(.foregroundColor, value: NSColor.systemOrange, range: range)
        }
        versionLabel.attributedStringValue = attributed
        serviceToggle.state = state.serviceOn ? .on : .off
        serviceToggle.isEnabled = state.canToggleService
        serviceToggle.toolTip = state.status
        serviceToggle.setAccessibilityHelp(state.serviceStatus + ". " + state.status)
        serviceNotice.stringValue = state.status; serviceNotice.textColor = .systemRed
        serviceNotice.isHidden = state.serviceTone != .error
        buttons[.updates]?.title = state.checkingUpdates ? "Проверяем…" : state.appUpdateAvailable ? "Обновить прокси" : state.knowledgeUpdateAvailable ? "Обновить знания" : "Проверить обновление"
        buttons[.updates]?.toolTip = state.appUpdateAvailable || state.knowledgeUpdateAvailable ? "Доступно обновление. Открыть обновления." : "Проверить обновления Proxy и знаний"
        buttons[.activateData]?.isHidden = !state.activationRequired
        buttons[.activateData]?.isEnabled = state.canActivateData
        agentPicker.selectedSegment = providers.firstIndex(of: state.provider) ?? -1
        agentPicker.isEnabled = state.canChangeAgent
        agentBadge.update(state.authorizationReady ? "Вход выполнен" : state.authorizationBusy ? "Входим…" : "Нет входа", tone: state.authorizationReady ? .success : .neutral)
        agentBadge.toolTip = state.authorization
        authorizationNotice.stringValue = state.authorization
        authorizationNotice.isHidden = state.authorizationReady || state.authorization.isEmpty
        var choices = [AgentModelChoice(id: "", name: "По умолчанию (CLI)")] + state.modelChoices
        if !choices.contains(where: { $0.id == state.model }) { choices.append(AgentModelChoice(id: state.model, name: state.model)) }
        if choices != displayedModels {
            displayedModels = choices; modelPicker.removeAllItems()
            for choice in choices { let item = NSMenuItem(title: choice.name, action: nil, keyEquivalent: ""); item.representedObject = choice.id; item.toolTip = choice.id; modelPicker.menu?.addItem(item) }
            modelPicker.menu?.addItem(.separator()); modelPicker.addItem(withTitle: "Указать ID модели…")
        }
        modelPicker.select(modelPicker.itemArray.first { $0.representedObject as? String == state.model })
        modelPicker.isEnabled = state.canChangeAgent && state.provider.usesCLI && !state.modelLoading
        modelPicker.toolTip = state.model.isEmpty ? "Модель по умолчанию в CLI" : state.model
        modelNotice.stringValue = state.modelMessage
        modelNotice.isHidden = !state.modelLoading && (state.modelMessage.isEmpty || state.modelMessage == "Модель применяется к новым запросам.")
        buttons[.refreshModels]?.isHidden = state.provider != .codex
        buttons[.refreshModels]?.isEnabled = state.canRefreshModels && !state.modelLoading
        buttons[.login]?.title = state.loginTitle; buttons[.login]?.isEnabled = state.canLogin
        buttons[.checkAccess]?.isEnabled = state.canCheckAccess
        buttons[.installCLI]?.isHidden = !state.cliMissing || state.provider == .codex
        if openRouterModelPicker.itemTitles != state.openRouterModels { openRouterModelPicker.removeAllItems(); openRouterModelPicker.addItems(withTitles: state.openRouterModels) }
        openRouterModelPicker.selectItem(withTitle: state.openRouterModel)
        openRouterModelPicker.isEnabled = state.openRouterEnabled && !state.openRouterChecking
        openRouterToggle.state = state.openRouterEnabled ? .on : .off; openRouterToggle.isEnabled = state.openRouterEditable
        openRouterSettings.isHidden = !state.openRouterEnabled
        openRouterKeyField.isEnabled = state.openRouterEditable
        if !state.openRouterEnabled { clearOpenRouterKey() }
        openRouterKeyField.placeholderString = state.openRouterHasKey ? "Новый API-ключ" : "API-ключ OpenRouter"
        buttons[.checkOpenRouter]?.isHidden = !state.openRouterHasKey
        buttons[.checkOpenRouter]?.isEnabled = state.openRouterEditable && state.openRouterHasKey
        buttons[.checkOpenRouter]?.title = state.openRouterChecking ? "Проверяем…" : "Проверить подключение"
        buttons[.checkOpenRouter]?.toolTip = "Проверить подключение OpenRouter"
        openRouterNotice.stringValue = state.openRouterStatus
        openRouterNotice.isHidden = state.openRouterConnected || state.openRouterStatus.isEmpty || !state.openRouterEnabled
        editorialBadge.update(!state.openRouterEnabled ? "Выключено" : state.openRouterChecking ? "Проверяем…" : state.openRouterConnected ? "Подключён" : "Не подключён", tone: state.openRouterConnected && state.openRouterEnabled ? .success : .neutral)
        connectKeyButton.title = state.openRouterHasKey ? "Заменить ключ" : "Подключить"
        updateOpenRouterConnect()
        figmaSettings.isHidden = state.provider != .codex
        figmaNotice.stringValue = state.figmaState.title
        figmaNotice.isHidden = state.figmaState == .connected
        figmaBadge.update(state.figmaState == .connected ? "Подключено" : state.figmaBusy ? "Подключаем…" : "Не подключено", tone: state.figmaState == .connected ? .success : .neutral)
        buttons[.connectFigma]?.title = [.connected, .reconnect].contains(state.figmaState) ? "Подключить повторно" : "Подключить Figma"
        buttons[.connectFigma]?.isEnabled = state.canConnectFigma && !state.figmaBusy
        buttons[.checkFigma]?.isEnabled = state.canConnectFigma && !state.figmaBusy
        buttons[.cancelFigma]?.isHidden = !state.figmaBusy
        buttons[.cancelFigma]?.isEnabled = state.figmaState != .cancelling
    }
    private let connectKeyButton = SettingsAppearance.button("Подключить", target: nil, action: nil)
    private func buildContent() {
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true; scroll.drawsBackground = false
        scroll.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview(scroll)
        NSLayoutConstraint.activate([scroll.leadingAnchor.constraint(equalTo: contentView.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: contentView.trailingAnchor), scroll.topAnchor.constraint(equalTo: contentView.topAnchor), scroll.bottomAnchor.constraint(equalTo: contentView.bottomAnchor)])
        documentView.translatesAutoresizingMaskIntoConstraints = false; scroll.documentView = documentView
        let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 16; stack.translatesAutoresizingMaskIntoConstraints = false; documentView.addSubview(stack)
        NSLayoutConstraint.activate([documentView.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor), stack.leadingAnchor.constraint(equalTo: documentView.leadingAnchor, constant: 20), stack.trailingAnchor.constraint(equalTo: documentView.trailingAnchor, constant: -20), stack.topAnchor.constraint(equalTo: documentView.topAnchor, constant: 20), stack.bottomAnchor.constraint(equalTo: documentView.bottomAnchor, constant: -20)])
        func section(_ views: [NSView]) {
            let group = NSStackView(views: views); group.orientation = .vertical; group.alignment = .leading; group.spacing = 10
            stack.addArrangedSubview(group); group.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
            for view in views { view.widthAnchor.constraint(equalTo: group.widthAnchor).isActive = true }
        }
        func separator() { let line = NSBox(); line.boxType = .separator; stack.addArrangedSubview(line); line.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true }
        let name = SettingsAppearance.label("Apollo Proxy", size: 21, weight: .semibold)
        serviceToggle.target = self; serviceToggle.action = #selector(toggleService)
        serviceToggle.setAccessibilityLabel("Включить Apollo Proxy")
        let header = SettingsAppearance.row([name, NSView(), serviceToggle]); name.setContentCompressionResistancePriority(.required, for: .horizontal)
        versionLabel.isSelectable = true
        let links = SettingsAppearance.row([link("Проверить обновление", .updates), link("Конфиг", .openConfiguration), link("Логи", .openLogs), link("Папка прокси", .openFolder)], spacing: 12)
        section([header, versionLabel, links, serviceNotice, button("Активировать Apollo…", .activateData)])
        separator()
        agentPicker.controlSize = .large; agentPicker.font = .systemFont(ofSize: 13); agentPicker.target = self; agentPicker.action = #selector(providerChanged); agentPicker.setAccessibilityLabel("Мой агент")
        modelPicker.controlSize = .large; modelPicker.font = .systemFont(ofSize: 13); modelPicker.target = self; modelPicker.action = #selector(modelChanged); modelPicker.setAccessibilityLabel("Модель AI-агента")
        modelPicker.setContentHuggingPriority(.defaultLow, for: .horizontal); modelPicker.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let refresh = button("", .refreshModels); refresh.image = NSImage(systemSymbolName: "arrow.triangle.2.circlepath", accessibilityDescription: "Обновить список моделей"); refresh.imagePosition = .imageOnly; refresh.toolTip = "Обновить список моделей"; refresh.setAccessibilityLabel("Обновить список моделей"); refresh.widthAnchor.constraint(equalToConstant: 30).isActive = true
        let modelRow = SettingsAppearance.row([modelPicker, refresh])
        modelPicker.widthAnchor.constraint(equalTo: modelRow.widthAnchor, constant: -38).isActive = true
        section([SettingsAppearance.heading("Мой агент", badge: agentBadge), SettingsAppearance.row([agentPicker, NSView()]), SettingsAppearance.label("Модель", size: 13, weight: .semibold), modelRow, modelNotice, authorizationNotice, SettingsAppearance.row([button("Войти", .login), button("Проверить вход", .checkAccess), NSView()]), button("Инструкция установки…", .installCLI)])
        separator()
        openRouterToggle.target = self; openRouterToggle.action = #selector(toggleOpenRouter); openRouterToggle.setAccessibilityLabel("Использовать OpenRouter")
        openRouterSettings.orientation = .vertical; openRouterSettings.alignment = .leading; openRouterSettings.spacing = 10
        openRouterModelPicker.controlSize = .large; openRouterModelPicker.font = .systemFont(ofSize: 12.5); openRouterModelPicker.target = self; openRouterModelPicker.action = #selector(openRouterModelChanged); openRouterModelPicker.setAccessibilityLabel("Модель OpenRouter для редакторских навыков")
        openRouterKeyField.controlSize = .large; openRouterKeyField.font = .systemFont(ofSize: 13); openRouterKeyField.delegate = self; openRouterKeyField.target = self; openRouterKeyField.action = #selector(connectOpenRouter); openRouterKeyField.setAccessibilityLabel("API-ключ OpenRouter"); openRouterKeyField.heightAnchor.constraint(equalToConstant: 32).isActive = true
        connectKeyButton.target = self; connectKeyButton.action = #selector(connectOpenRouter)
        let openRouterViews: [NSView] = [SettingsAppearance.label("При выключении используется выбранный Codex или Claude. При включении подтверждайте каждую отправку данных редакторских навыков в OpenRouter.", size: 12, secondary: true), SettingsAppearance.label("Модель", size: 13, weight: .semibold), openRouterModelPicker, openRouterKeyField, openRouterNotice, SettingsAppearance.row([connectKeyButton, button("Проверить подключение", .checkOpenRouter), NSView()])]
        for view in openRouterViews { openRouterSettings.addArrangedSubview(view); view.widthAnchor.constraint(equalTo: openRouterSettings.widthAnchor).isActive = true }
        section([SettingsAppearance.heading("Редакторские навыки", badge: editorialBadge), SettingsAppearance.row([openRouterToggle, SettingsAppearance.label("Использовать OpenRouter"), NSView()]), openRouterSettings])
        separator()
        figmaSettings.orientation = .vertical; figmaSettings.alignment = .leading; figmaSettings.spacing = 10
        let figmaViews: [NSView] = [SettingsAppearance.heading("Генерация", badge: figmaBadge), SettingsAppearance.label("Figma", size: 13, weight: .semibold), figmaNotice, SettingsAppearance.label("Нужно для генерации макетов. Проверка макета и «Спросить» работают без подключения. Доступ к конкретному файлу проверяется отдельно.", size: 12, secondary: true), SettingsAppearance.row([button("Подключить Figma", .connectFigma), button("Проверить подключение", .checkFigma)]), SettingsAppearance.row([button("Отменить", .cancelFigma), NSView()])]
        for view in figmaViews { figmaSettings.addArrangedSubview(view); view.widthAnchor.constraint(equalTo: figmaSettings.widthAnchor).isActive = true }
        section([figmaSettings])
    }
    @objc private func toggleService() {
        guard serviceToggle.isEnabled else { return }
        onAction?(.toggleService)
    }
    private func button(_ title: String, _ action: Action) -> NSButton {
        let button = SettingsAppearance.button(title, target: self, action: #selector(performAction(_:))); buttons[action] = button; return button
    }
    private func link(_ title: String, _ action: Action) -> NSButton {
        let button = button(title, action); button.isBordered = false; button.font = .systemFont(ofSize: 12); button.contentTintColor = .linkColor; button.alignment = .left; button.setContentCompressionResistancePriority(.required, for: .horizontal); return button
    }
    @objc private func performAction(_ sender: NSButton) { if let action = buttons.first(where: { $0.value === sender })?.key { onAction?(action) } }
    @objc private func providerChanged() { guard providers.indices.contains(agentPicker.selectedSegment) else { return }; onProviderChange?(providers[agentPicker.selectedSegment]) }
    @objc private func modelChanged() { if let model = modelPicker.selectedItem?.representedObject as? String { onModelChange?(model) } else { onAction?(.editModel) } }
    func clearOpenRouterKey() { openRouterKeyField.stringValue = ""; updateOpenRouterConnect() }
    func controlTextDidChange(_ notification: Notification) { if notification.object as? NSSecureTextField === openRouterKeyField { updateOpenRouterConnect() } }
    private func updateOpenRouterConnect() { connectKeyButton.isEnabled = openRouterKeyField.isEnabled && !openRouterKeyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    @objc private func toggleOpenRouter() { onOpenRouterToggle?(openRouterToggle.state == .on) }
    @objc private func openRouterModelChanged() { if let model = openRouterModelPicker.titleOfSelectedItem { onOpenRouterModelChange?(model) } }
    @objc private func connectOpenRouter() { guard connectKeyButton.isEnabled else { return }; onOpenRouterConnect?(openRouterKeyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)) }
}
