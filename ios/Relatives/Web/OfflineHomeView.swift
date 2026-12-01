import UIKit

/// Shown instead of the web view when a page cannot load for lack of a network.
/// Port of the Android `offline_home` layout: date, title, clock, message, Try again and
/// Play Rumblejack.
final class OfflineHomeView: UIView {
    var onRetry: (() -> Void)?
    /// Opens Rumblejack, which plays without a network once the game has saved itself.
    var onPlayOffline: (() -> Void)?

    private let gradient = CAGradientLayer()
    private let dateLabel = UILabel()
    private let titleLabel = UILabel()
    private let clockLabel = UILabel()
    private let messageLabel = UILabel()
    private let retryButton = UIButton(type: .system)
    private let playButton = UIButton(type: .system)
    private var clockTimer: Timer?
    private(set) var showsNotSavedHint = false

    private let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("EEEEdMMMM")
        return formatter
    }()

    private let clockFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter
    }()

    override init(frame: CGRect) {
        super.init(frame: frame)
        // Same 45° gradient as offline_home_background.xml.
        gradient.colors = [UIColor(rgb: 0x18372A).cgColor, UIColor(rgb: 0x2D6040).cgColor]
        gradient.startPoint = CGPoint(x: 0, y: 1)
        gradient.endPoint = CGPoint(x: 1, y: 0)
        layer.insertSublayer(gradient, at: 0)

        style(dateLabel, size: 15, color: 0xD7E7CA)
        style(titleLabel, size: 38, color: 0xFFFDF2, design: .serif)
        style(clockLabel, size: 32, color: 0xDEF788)
        style(messageLabel, size: 16, color: 0xE0E9DC)
        titleLabel.text = String(localized: "Relatives Home")
        titleLabel.accessibilityTraits = .header
        clockLabel.accessibilityTraits = .updatesFrequently
        showNotSavedHint(false)

        var button = UIButton.Configuration.filled()
        button.title = String(localized: "Try again")
        button.baseBackgroundColor = UIColor(rgb: 0xDEF788)
        button.baseForegroundColor = UIColor(rgb: 0x182C21)
        button.cornerStyle = .capsule
        button.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 24, bottom: 12, trailing: 24)
        retryButton.configuration = button
        retryButton.addAction(UIAction { [weak self] _ in self?.onRetry?() }, for: .primaryActionTriggered)

        // Secondary to Try again: a light wash and outline instead of the lime fill.
        var play = UIButton.Configuration.plain()
        play.title = String(localized: "Play Rumblejack")
        play.baseForegroundColor = UIColor(rgb: 0xFFFDF2)
        play.background.backgroundColor = UIColor(rgb: 0xFFFDF2).withAlphaComponent(0.12)
        play.background.strokeColor = UIColor(rgb: 0xFFFDF2).withAlphaComponent(0.45)
        play.background.strokeWidth = 1
        play.cornerStyle = .capsule
        play.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 24, bottom: 12, trailing: 24)
        playButton.configuration = play
        playButton.addAction(UIAction { [weak self] _ in self?.onPlayOffline?() }, for: .primaryActionTriggered)

        let stack = UIStackView(arrangedSubviews: [dateLabel, titleLabel, clockLabel, messageLabel, retryButton,
                                                   playButton])
        stack.axis = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.setCustomSpacing(4, after: titleLabel)
        stack.setCustomSpacing(16, after: clockLabel)
        stack.setCustomSpacing(16, after: messageLabel)
        stack.translatesAutoresizingMaskIntoConstraints = false

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = false
        scroll.addSubview(stack)
        addSubview(scroll)

        let content = scroll.contentLayoutGuide
        let frameGuide = scroll.frameLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -32),
            stack.widthAnchor.constraint(equalTo: frameGuide.widthAnchor, constant: -64),
            // Centred when it fits; the content grows and scrolls when the text is very large.
            stack.topAnchor.constraint(greaterThanOrEqualTo: content.topAnchor, constant: 32),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: content.bottomAnchor, constant: -32),
            stack.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            content.heightAnchor.constraint(greaterThanOrEqualTo: frameGuide.heightAnchor),
            content.heightAnchor.constraint(equalTo: frameGuide.heightAnchor).withPriority(.defaultLow),
        ])
        updateClock()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    /// Swaps the offline message for how to save Rumblejack, after the game could not open
    /// without a network (Android `offline_rumblejack_not_saved`).
    func showNotSavedHint(_ show: Bool) {
        showsNotSavedHint = show
        messageLabel.text = show
            ? String(localized: "Open Rumblejack once while online to save it on this phone.")
            : String(localized: "You’re offline. Reconnect to see family activity and open apps.")
    }

    /// Where VoiceOver starts when the screen appears: the save hint when it shows, else the top.
    var voiceOverStart: Any { showsNotSavedHint ? messageLabel : self }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradient.frame = bounds
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateTimer()
    }

    override var isHidden: Bool {
        didSet { updateTimer() }
    }

    private func updateTimer() {
        clockTimer?.invalidate()
        clockTimer = nil
        guard window != nil, !isHidden else { return }
        updateClock()
        clockTimer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            self?.updateClock()
        }
    }

    private func updateClock() {
        let now = Date()
        dateLabel.text = dateFormatter.string(from: now)
        clockLabel.text = clockFormatter.string(from: now)
    }

    private func style(_ label: UILabel, size: CGFloat, color: Int, design: UIFontDescriptor.SystemDesign = .default) {
        var font = UIFont.systemFont(ofSize: size)
        if design != .default, let descriptor = font.fontDescriptor.withDesign(design) {
            font = UIFont(descriptor: descriptor, size: size)
        }
        label.font = UIFontMetrics.default.scaledFont(for: font)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = UIColor(rgb: color)
        label.numberOfLines = 0
    }
}

private extension NSLayoutConstraint {
    func withPriority(_ priority: UILayoutPriority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
