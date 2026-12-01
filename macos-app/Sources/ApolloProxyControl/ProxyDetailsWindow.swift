import AppKit

struct ProxyDetailsSnapshot {
    var version = ""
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
final class ProxyDetailsWindowController: NSWindowController, NSTextFieldDelegate {
    private final class DocumentView: NSView {
        override var isFlipped: Bool { true }
    }
    enum Action: Hashable { case login, checkAccess, installCLI, updates, connectFigma, checkFigma, cancelFigma,
                      editURL, resetURL, editModel, refreshModels, openConfiguration, openLogs, openFolder, activateData, checkOpenRouter }
    var onAction: ((Action) -> Void)?
    var onProviderChange: ((CLIProvider) -> Void)?
    var onModelChange: ((String) -> Void)?
    var onKnowledgeSourceChange: ((String) -> Void)?
    var onOpenRouterToggle: ((Bool) -> Void)?
    var onOpenRouterConnect: ((String) -> Void)?

    private let versionLabel = NSTextField(wrappingLabelWithString: "")
    private let statusLabel = NSTextField(wrappingLabelWithString: "")
    private let agentPicker = NSSegmentedControl(labels: CLIProvider.allCases.map(\.name), trackingMode: .selectOne, target: nil, action: nil)
    private let cliSettings = NSStackView()
    private let alfaGenSettings = NSStackView()
    private let modelPicker = NSPopUpButton(frame: .zero, pullsDown: false)
    private let modelMessage = NSTextField(wrappingLabelWithString: "")
    private var displayedModels: [AgentModelChoice] = []
    private let authorizationLabel = NSTextField(wrappingLabelWithString: "")
    private let authorizationHelp = NSTextField(wrappingLabelWithString: "")
    private let authorizationProgress = NSProgressIndicator()
    private let figmaSettings = NSStackView()
    private let figmaLabel = NSTextField(wrappingLabelWithString: "")
    private let figmaProgress = NSProgressIndicator()
    private let openRouterToggle = NSSwitch()
    private let openRouterSettings = NSStackView()
    private let openRouterKeyField = NSSecureTextField()
    private let openRouterConnect = NSButton()
    private let openRouterLabel = NSTextField(wrappingLabelWithString: "")
    private let openRouterProgress = NSProgressIndicator()
    private let knowledgePicker = NSPopUpButton(frame: .zero, pullsDown: false)
    private let knowledgeVersion = NSTextField(wrappingLabelWithString: "")
    private let urlField = NSTextField(wrappingLabelWithString: "")
    private var buttons: [Action: NSButton] = [:]

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 720),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "О прокси"
        window.minSize = NSSize(width: 520, height: 560)
        window.isReleasedWhenClosed = false
        super.init(window: window)
        buildContent()
        window.center()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func present() {
        showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func update(_ state: ProxyDetailsSnapshot) {
        versionLabel.stringValue = state.version
        statusLabel.stringValue = state.status
        agentPicker.selectedSegment = CLIProvider.allCases.firstIndex(of: state.provider) ?? 0
        agentPicker.isEnabled = state.canChangeAgent
        cliSettings.isHidden = !state.provider.usesCLI
        alfaGenSettings.isHidden = state.provider.usesCLI
        var choices = [AgentModelChoice(id: "", name: "По умолчанию (CLI)")] + state.modelChoices
        if !choices.contains(where: { $0.id == state.model }) {
            choices.append(AgentModelChoice(id: state.model, name: state.model))
        }
        if choices != displayedModels {
            displayedModels = choices
            modelPicker.removeAllItems()
            for choice in choices {
                let item = NSMenuItem(title: choice.name, action: nil, keyEquivalent: "")
                item.representedObject = choice.id
                item.toolTip = choice.id
                modelPicker.menu?.addItem(item)
            }
            modelPicker.menu?.addItem(.separator())
            modelPicker.addItem(withTitle: "Указать ID модели…")
        }
        modelPicker.select(modelPicker.itemArray.first { $0.representedObject as? String == state.model })
        modelPicker.isEnabled = state.canChangeAgent && !state.modelLoading
        modelPicker.toolTip = state.model.isEmpty ? "Модель по умолчанию в CLI" : state.model
        modelMessage.stringValue = state.modelMessage
        buttons[.refreshModels]?.isHidden = state.provider != .codex
        buttons[.refreshModels]?.isEnabled = state.canRefreshModels && !state.modelLoading
        figmaSettings.isHidden = state.provider != .codex
        figmaLabel.stringValue = state.figmaState.title
        if state.figmaBusy { figmaProgress.startAnimation(nil) } else { figmaProgress.stopAnimation(nil) }
        buttons[.connectFigma]?.title = [.connected, .reconnect].contains(state.figmaState) ? "Подключить повторно" : "Подключить Figma"
        buttons[.connectFigma]?.isEnabled = state.canConnectFigma && !state.figmaBusy
        buttons[.checkFigma]?.isEnabled = state.canConnectFigma && !state.figmaBusy
        buttons[.cancelFigma]?.isHidden = !state.figmaBusy
        buttons[.cancelFigma]?.isEnabled = state.figmaState != .cancelling
        openRouterToggle.state = state.openRouterEnabled ? .on : .off
        openRouterToggle.isEnabled = state.openRouterEditable
        openRouterSettings.isHidden = !state.openRouterEnabled
        openRouterKeyField.isEnabled = state.openRouterEditable
        if !state.openRouterEnabled && !openRouterKeyField.stringValue.isEmpty { clearOpenRouterKey() }
        openRouterKeyField.placeholderString = state.openRouterHasKey ? "Новый API-ключ" : "API-ключ OpenRouter"
        openRouterConnect.title = state.openRouterHasKey ? "Заменить ключ" : "Подключить"
        updateOpenRouterConnect()
        openRouterLabel.stringValue = state.openRouterStatus
        buttons[.checkOpenRouter]?.isHidden = !state.openRouterHasKey
        buttons[.checkOpenRouter]?.isEnabled = state.openRouterEditable && state.openRouterHasKey
        if state.openRouterChecking { openRouterProgress.startAnimation(nil) } else { openRouterProgress.stopAnimation(nil) }
        authorizationLabel.stringValue = state.authorization
        authorizationHelp.stringValue = state.authorizationHelp
        if state.authorizationBusy { authorizationProgress.startAnimation(nil) }
        else { authorizationProgress.stopAnimation(nil) }
        buttons[.login]?.title = state.loginTitle
        buttons[.login]?.isEnabled = state.canLogin
        buttons[.checkAccess]?.isEnabled = state.canCheckAccess
        buttons[.installCLI]?.isHidden = !state.cliMissing || state.provider == .codex
        knowledgePicker.selectItem(withTitle: state.knowledgeSource)
        knowledgePicker.isEnabled = state.canCheckUpdates && state.canChangeAgent
        knowledgeVersion.stringValue = "Версия: \(state.displayedKnowledgeVersion)"
        knowledgeVersion.toolTip = state.knowledgeVersion
        buttons[.activateData]?.isHidden = !state.activationRequired
        buttons[.activateData]?.isEnabled = state.canActivateData
        urlField.stringValue = state.apolloURL
        buttons[.editURL]?.isEnabled = state.canChangeAgent
        buttons[.resetURL]?.isEnabled = state.canChangeAgent && state.apolloURL != CLIProvider.defaultAlfaGenURL
    }

    private func buildContent() {
        guard let content = window?.contentView else { return }
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(scroll)
        NSLayoutConstraint.activate([scroll.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor), scroll.topAnchor.constraint(equalTo: content.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: content.bottomAnchor)])
        let document = DocumentView()
        document.translatesAutoresizingMaskIntoConstraints = false
        scroll.documentView = document
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 22
        stack.translatesAutoresizingMaskIntoConstraints = false
        document.addSubview(stack)
        NSLayoutConstraint.activate([document.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor),
            stack.leadingAnchor.constraint(equalTo: document.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: document.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: document.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: document.bottomAnchor, constant: -24)])
        func section(_ views: [NSView]) {
            let group = NSStackView(views: views)
            group.orientation = .vertical; group.alignment = .leading; group.spacing = 8
            stack.addArrangedSubview(group)
            group.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
            for label in views.compactMap({ $0 as? NSTextField }) {
                label.widthAnchor.constraint(equalTo: group.widthAnchor).isActive = true
            }
        }
        func heading(_ title: String, size: CGFloat = 13) -> NSTextField {
            let label = NSTextField(labelWithString: title)
            label.font = .systemFont(ofSize: size, weight: .semibold)
            return label
        }
        func style(_ label: NSTextField, secondary: Bool = false, selectable: Bool = false) {
            label.font = .systemFont(ofSize: secondary ? 12 : 13)
            label.textColor = secondary ? .secondaryLabelColor : .labelColor
            label.isSelectable = selectable
            label.maximumNumberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        }
        style(versionLabel, secondary: true, selectable: true)
        style(statusLabel)
        section([heading("Apollo Proxy", size: 22), versionLabel, statusLabel])
        agentPicker.target = self; agentPicker.action = #selector(providerChanged)
        agentPicker.setAccessibilityLabel("AI-агент")
        style(authorizationLabel); style(authorizationHelp, secondary: true)
        authorizationProgress.style = .spinning
        authorizationProgress.controlSize = .small
        authorizationProgress.isDisplayedWhenStopped = false
        authorizationProgress.setAccessibilityLabel("Подготовка AI-агента")
        let authorizationRow = row([authorizationProgress, authorizationLabel])
        modelPicker.target = self; modelPicker.action = #selector(modelChanged)
        modelPicker.setAccessibilityLabel("Модель AI-агента")
        modelPicker.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        modelPicker.setContentHuggingPriority(.defaultLow, for: .horizontal)
        style(modelMessage, secondary: true)
        let modelRow = row([modelPicker, button("Обновить список", .refreshModels)])
        for view in [heading("Модель"), modelRow, modelMessage, authorizationRow, authorizationHelp,
                     row([button("Войти", .login), button("Проверить вход", .checkAccess), button("Инструкция установки…", .installCLI)])] {
            cliSettings.addArrangedSubview(view)
        }
        style(figmaLabel)
        figmaProgress.style = .spinning
        figmaProgress.controlSize = .small
        figmaProgress.isDisplayedWhenStopped = false
        figmaProgress.setAccessibilityLabel("Подключение Figma")
        let figmaHelp = NSTextField(wrappingLabelWithString: "Нужно для генерации макетов. Проверка макета и «Спросить» работают без подключения. Доступ к конкретному файлу проверяется отдельно.")
        style(figmaHelp, secondary: true)
        figmaSettings.orientation = .vertical; figmaSettings.alignment = .leading; figmaSettings.spacing = 8
        let figmaStatusRow = row([figmaProgress, figmaLabel])
        for view in [heading("Figma"), figmaStatusRow, figmaHelp,
                     row([button("Подключить Figma", .connectFigma), button("Проверить подключение", .checkFigma), button("Отменить", .cancelFigma)])] {
            figmaSettings.addArrangedSubview(view)
        }
        figmaHelp.widthAnchor.constraint(equalTo: figmaSettings.widthAnchor).isActive = true
        figmaStatusRow.widthAnchor.constraint(equalTo: figmaSettings.widthAnchor).isActive = true
        figmaLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        style(urlField, selectable: true)
        urlField.isEditable = false
        urlField.isBezeled = true
        urlField.drawsBackground = true
        urlField.backgroundColor = .textBackgroundColor
        urlField.lineBreakMode = .byCharWrapping
        urlField.setAccessibilityLabel("Адрес AlfaGen")
        let alfaGenHelp = NSTextField(wrappingLabelWithString: "Корпоративный агент для «Спросить». Проверка макета и навыки с AI доступны через Codex или Claude.")
        style(alfaGenHelp, secondary: true)
        for view in [urlField, row([button("Изменить адрес…", .editURL), button("По умолчанию", .resetURL)]), alfaGenHelp] {
            alfaGenSettings.addArrangedSubview(view)
        }
        for group in [cliSettings, alfaGenSettings] {
            group.orientation = .vertical; group.alignment = .leading; group.spacing = 8
        }
        section([heading("AI-агент"), agentPicker, cliSettings, alfaGenSettings])
        section([figmaSettings])
        figmaSettings.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        for view in [cliSettings, alfaGenSettings, authorizationHelp, urlField, alfaGenHelp, modelRow, modelMessage] {
            view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        authorizationRow.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        openRouterToggle.target = self
        openRouterToggle.action = #selector(toggleOpenRouter)
        openRouterToggle.setAccessibilityLabel("Использовать OpenRouter")
        let openRouterTitle = NSTextField(labelWithString: "Использовать OpenRouter")
        openRouterTitle.setAccessibilityElement(false)
        let openRouterHelp = NSTextField(wrappingLabelWithString: "При выключении используется выбранный Codex или Claude. При включении подтверждайте каждую отправку данных редакторских навыков в OpenRouter.")
        style(openRouterHelp, secondary: true)
        style(openRouterLabel)
        openRouterProgress.style = .spinning
        openRouterProgress.controlSize = .small
        openRouterProgress.isDisplayedWhenStopped = false
        openRouterKeyField.setAccessibilityLabel("API-ключ OpenRouter")
        openRouterKeyField.delegate = self
        openRouterKeyField.target = self
        openRouterKeyField.action = #selector(connectOpenRouter)
        openRouterConnect.bezelStyle = .rounded
        openRouterConnect.target = self
        openRouterConnect.action = #selector(connectOpenRouter)
        openRouterSettings.orientation = .vertical
        openRouterSettings.alignment = .leading
        openRouterSettings.spacing = 8
        let openRouterStatusRow = row([openRouterProgress, openRouterLabel])
        for view in [openRouterHelp, openRouterKeyField, openRouterStatusRow,
                     row([openRouterConnect, button("Проверить подключение", .checkOpenRouter)])] {
            openRouterSettings.addArrangedSubview(view)
        }
        section([heading("Редакторские навыки"), row([openRouterToggle, openRouterTitle]), openRouterSettings])
        for view in [openRouterHelp, openRouterKeyField, openRouterStatusRow, openRouterSettings] {
            view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        openRouterSettings.isHidden = true
        knowledgePicker.addItems(withTitles: ["ds-ai-hub", "design-system_ab"])
        knowledgePicker.target = self; knowledgePicker.action = #selector(knowledgeSourceChanged)
        knowledgePicker.setAccessibilityLabel("Источник знаний")
        style(knowledgeVersion, secondary: true, selectable: true)
        knowledgeVersion.lineBreakMode = .byCharWrapping
        section([heading("Знания"), knowledgePicker, knowledgeVersion, button("Активировать Apollo…", .activateData)])
        section([button("Обновления…", .updates)])
        section([heading("Диагностика"), row([button("Конфигурация…", .openConfiguration), button("Журнал…", .openLogs), button("Папка прокси…", .openFolder)])])
    }

    private func row(_ views: [NSView]) -> NSStackView {
        let row = NSStackView(views: views)
        row.orientation = .horizontal; row.spacing = 8
        return row
    }

    private func button(_ title: String, _ action: Action) -> NSButton {
        let button = NSButton(title: title, target: self, action: #selector(performAction(_:)))
        button.bezelStyle = .rounded
        button.font = .systemFont(ofSize: 13)
        buttons[action] = button
        return button
    }

    @objc private func performAction(_ sender: NSButton) {
        if let action = buttons.first(where: { $0.value === sender })?.key { onAction?(action) }
    }
    @objc private func providerChanged() {
        guard CLIProvider.allCases.indices.contains(agentPicker.selectedSegment) else { return }
        onProviderChange?(CLIProvider.allCases[agentPicker.selectedSegment])
    }
    @objc private func modelChanged() {
        if let model = modelPicker.selectedItem?.representedObject as? String { onModelChange?(model) }
        else { onAction?(.editModel) }
    }
    func clearOpenRouterKey() {
        openRouterKeyField.stringValue = ""
        updateOpenRouterConnect()
    }
    func controlTextDidChange(_ notification: Notification) {
        if notification.object as? NSSecureTextField === openRouterKeyField { updateOpenRouterConnect() }
    }
    private func updateOpenRouterConnect() {
        openRouterConnect.isEnabled = openRouterKeyField.isEnabled &&
            !openRouterKeyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    @objc private func toggleOpenRouter() { onOpenRouterToggle?(openRouterToggle.state == .on) }
    @objc private func connectOpenRouter() {
        guard openRouterConnect.isEnabled else { return }
        onOpenRouterConnect?(openRouterKeyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines))
    }
    @objc private func knowledgeSourceChanged() { if let value = knowledgePicker.titleOfSelectedItem { onKnowledgeSourceChange?(value) } }
}
