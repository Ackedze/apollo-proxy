import AppKit

enum SettingsStatusTone { case neutral, success, warning, error }

@MainActor
final class SettingsStatusBadge: NSView {
    private let label = NSTextField(labelWithString: "")
    override var intrinsicContentSize: NSSize {
        NSSize(width: min(150, label.intrinsicContentSize.width + 18), height: 24)
    }
    init() {
        super.init(frame: .zero)
        wantsLayer = true; layer?.cornerRadius = 12
        label.font = .systemFont(ofSize: 11.5, weight: .semibold)
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 9),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -9), label.centerYAnchor.constraint(equalTo: centerYAnchor)])
        setContentHuggingPriority(.required, for: .horizontal)
        setContentCompressionResistancePriority(.required, for: .horizontal)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func update(_ text: String, tone: SettingsStatusTone = .neutral) {
        label.stringValue = text; toolTip = text
        let color: NSColor
        switch tone {
        case .neutral: color = .secondaryLabelColor
        case .success: color = NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
                ? NSColor(calibratedRed: 0.47, green: 0.86, blue: 0.59, alpha: 1)
                : NSColor(calibratedRed: 0.13, green: 0.43, blue: 0.23, alpha: 1)
        }
        case .warning: color = .systemOrange
        case .error: color = .systemRed
        }
        label.textColor = color
        layer?.backgroundColor = color.withAlphaComponent(0.12).cgColor
        setAccessibilityLabel(text); invalidateIntrinsicContentSize()
    }
    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        layer?.backgroundColor = label.textColor?.withAlphaComponent(0.12).cgColor
    }
}

@MainActor
enum SettingsAppearance {
    static func label(_ text: String = "", size: CGFloat = 13, weight: NSFont.Weight = .regular, secondary: Bool = false) -> NSTextField {
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: size, weight: weight)
        label.textColor = secondary ? .secondaryLabelColor : .labelColor
        label.maximumNumberOfLines = 0
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return label
    }
    static func button(_ title: String, target: AnyObject?, action: Selector?) -> NSButton {
        let button = NSButton(title: title, target: target, action: action)
        button.bezelStyle = .rounded; button.controlSize = .large
        button.font = .systemFont(ofSize: 12)
        return button
    }
    static func row(_ views: [NSView], spacing: CGFloat = 8) -> NSStackView {
        let row = NSStackView(views: views); row.orientation = .horizontal; row.spacing = spacing
        row.alignment = .centerY
        return row
    }
    static func heading(_ title: String, badge: SettingsStatusBadge) -> NSStackView {
        let label = self.label(title, size: 17, weight: .semibold), spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        label.setContentCompressionResistancePriority(.required, for: .horizontal)
        return row([label, spacer, badge])
    }
}
