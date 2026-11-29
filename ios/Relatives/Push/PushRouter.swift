import Foundation

/// One push as the server sends it: the data keys read by `RelativesFirebaseService.kt`.
/// FCM puts each data key at the top level of the APNs payload, always as a string.
struct PushPayload: Equatable {
    /// Visible types; anything unknown is shown like `system`, as on Android.
    static let visibleTypes: Set<String> = ["message", "shopping", "calendar", "schedule", "tracking",
                                            "weather", "note", "system"]
    static let silentTypes: Set<String> = ["wake_tracking", "family_live_start"]

    let type: String
    let recipient: String?
    let actionURL: String?
    /// A delivery receipt (`[a-f0-9]{32}`), or nil when missing or malformed.
    let receipt: String?
    /// A chat message id, only on `message` pushes (Android: 1 to 19 digits).
    let messageId: String?
    /// A new chat message, as opposed to a reaction.
    let newMessage: Bool
    let locationAlert: Bool
    let notificationId: String?

    init(userInfo: [AnyHashable: Any]) {
        func value(_ key: String) -> String? { userInfo[key] as? String }
        func digits(_ text: String, upTo count: Int) -> Bool {
            (1...count).contains(text.count) && text.allSatisfy { "0123456789".contains($0) }
        }
        let kind = value("type") ?? "system"
        let message = value("message_id").flatMap { kind == "message" && digits($0, upTo: 19) ? $0 : nil }
        type = kind
        recipient = value("recipient_user_id")
        actionURL = value("action_url").flatMap { $0.isEmpty ? nil : $0 }
        receipt = value("receipt").flatMap { Self.isReceipt($0) ? $0 : nil }
        messageId = message
        newMessage = message != nil && value("new_message") == "1"
        locationAlert = kind == "tracking" && value("location_alert") == "1"
        notificationId = value("notification_id").flatMap { digits($0, upTo: 20) ? $0 : nil }
    }

    var isSilent: Bool { Self.silentTypes.contains(type) }

    static func isReceipt(_ value: String) -> Bool {
        value.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil
    }

    /// A chat message id the server accepts for "mark as read" (`[1-9][0-9]{0,18}`).
    static func isMessageId(_ value: String) -> Bool {
        value.range(of: "^[1-9][0-9]{0,18}$", options: .regularExpression) != nil
    }
}

/// What to do with an alert that arrives while the app is on screen.
enum ForegroundDecision: Equatable {
    /// Not for this sign-in, or a kind Android would not show.
    case drop
    /// The newest messages are already on screen: no banner; the page refreshes, the receipt is sent.
    case refreshOnly
    /// Show the banner, send the receipt, tell the page.
    case show
}

/// The rules of `RelativesFirebaseService.onMessageReceived` and
/// `NotificationHelper.showAlertNotification`, in the same order. Foundation only, so it is
/// unit-tested.
enum PushRouter {
    static func foregroundDecision(for push: PushPayload, isRecipient: Bool, viewingLatestMessages: Bool,
                                   recentlyRead: Bool) -> ForegroundDecision {
        guard isRecipient, !push.isSilent else { return .drop }
        if push.type == "tracking" && !push.locationAlert { return .drop }
        if push.newMessage && viewingLatestMessages { return .refreshOnly }
        if push.newMessage && recentlyRead { return .drop }
        return .show
    }
}
