import Foundation
import UserNotifications

/// The screen that shows the site, as the notification code needs it.
protocol PushScreen: AnyObject {
    /// Opens a notification's `action_url` (Android `loadDeepLink`).
    func open(actionURL: String)
    /// A push arrived or alerts changed: tells a trusted page on screen (`relativesnotification`).
    func notificationsChanged()
}

/// Alerts while the app is on screen, taps, "Mark as read", and removing chat alerts.
/// Port of the presentation half of `NotificationHelper.kt` and of `RelativesFirebaseService`'s
/// visible-message handling.
///
/// iOS draws alerts itself while the app is in the background or closed. App code sees an
/// alert only when it arrives with the app on screen (`willPresent`) and when it is tapped
/// or its action is chosen (`didReceive`). Call from the main thread.
final class NotificationPresenter: NSObject {
    static let chatCategory = "CHAT_MESSAGE"
    static let markReadAction = "MARK_READ"
    /// The server's `thread-id` for chat alerts: the push type.
    static let chatThread = "message"
    private static let recentReadLimit = 400

    weak var screen: PushScreen?

    private let preferences: Preferences
    private let sessionStore: SessionStore
    private let receipts: PushReceipts
    private let viewingLatestMessages: () -> Bool
    /// Messages read in this run of the app, so a late alert for one is not shown
    /// (Android `recentReads`).
    private var recentReads: [String] = []
    /// A tapped alert's link that arrived before the screen existed.
    private var pendingActionURL: String?

    init(preferences: Preferences, sessionStore: SessionStore, receipts: PushReceipts,
         viewingLatestMessages: @escaping () -> Bool) {
        self.preferences = preferences
        self.sessionStore = sessionStore
        self.receipts = receipts
        self.viewingLatestMessages = viewingLatestMessages
        super.init()
    }

    /// Becomes the notification centre's delegate and registers the chat action. Must run
    /// before launch finishes, so a tap that launched the app is delivered here.
    func install() {
        let center = UNUserNotificationCenter.current()
        let markRead = UNNotificationAction(identifier: Self.markReadAction,
                                            title: String(localized: "Mark as read"),
                                            options: [])
        let chat = UNNotificationCategory(identifier: Self.chatCategory, actions: [markRead],
                                          intentIdentifiers: [], options: [])
        center.setNotificationCategories([chat])
        center.delegate = self
    }

    /// The link of an alert tapped before the screen was built; read once.
    func takePendingActionURL() -> String? {
        defer { pendingActionURL = nil }
        return pendingActionURL
    }

    /// Clears the app icon badge when the app opens.
    func clearBadge() {
        UNUserNotificationCenter.current().setBadgeCount(0) { _ in }
    }

    // MARK: Chat alerts

    /// Removes the alerts for messages the page reports as read (Android `markMessagesRead`).
    func markMessagesRead(_ ids: Set<String>) {
        guard sessionStore.sessionToken != nil, !ids.isEmpty else { return }
        rememberRead(ids)
        removeDelivered { content in
            guard let id = content.userInfo["message_id"] as? String else { return false }
            return ids.contains(id)
        }
    }

    /// Removes every chat alert, at sign-out (Android `clearChatAlerts`).
    func clearChatAlerts() {
        recentReads.removeAll()
        removeDelivered(where: Self.isChatAlert)
    }

    static func isChatAlert(_ content: UNNotificationContent) -> Bool {
        content.threadIdentifier == chatThread || content.categoryIdentifier == chatCategory
            || content.userInfo["message_id"] != nil
    }

    private func rememberRead(_ ids: Set<String>) {
        for id in ids where !recentReads.contains(id) {
            recentReads.append(id)
        }
        if recentReads.count > Self.recentReadLimit {
            recentReads.removeFirst(recentReads.count - Self.recentReadLimit)
        }
    }

    private func removeDelivered(where matches: @escaping (UNNotificationContent) -> Bool) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { notifications in
            let ids = notifications.filter { matches($0.request.content) }.map(\.request.identifier)
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    // MARK: Handling

    private func presentation(for notification: UNNotification) -> UNNotificationPresentationOptions {
        let shown: UNNotificationPresentationOptions = [.banner, .list, .sound]
        guard notification.request.trigger is UNPushNotificationTrigger else {
            // The app's own notifications (from Phase 6) show as posted.
            return shown
        }
        let push = PushPayload(userInfo: notification.request.content.userInfo)
        let decision = PushRouter.foregroundDecision(
            for: push,
            isRecipient: preferences.isPushRecipient(push.recipient, cookie: sessionStore.sessionToken),
            viewingLatestMessages: viewingLatestMessages(),
            recentlyRead: push.messageId.map { recentReads.contains($0) } ?? false)
        switch decision {
        case .drop:
            return []
        case .refreshOnly, .show:
            if let receipt = push.receipt { receipts.acknowledge(receipt) }
            screen?.notificationsChanged()
            return decision == .show ? shown : []
        }
    }

    private func handle(_ response: UNNotificationResponse, completion: @escaping () -> Void) {
        let content = response.notification.request.content
        let push = PushPayload(userInfo: content.userInfo)
        let cookie = sessionStore.sessionToken
        let isRecipient = preferences.isPushRecipient(push.recipient, cookie: cookie)
        switch response.actionIdentifier {
        case UNNotificationDefaultActionIdentifier:
            if isRecipient, let receipt = push.receipt { receipts.acknowledge(receipt) }
            if let link = push.actionURL { open(link) }
            completion()
        case Self.markReadAction:
            // Android checks that the alert was posted for the current sign-in.
            guard isRecipient, let cookie, let receipt = push.receipt, let message = push.messageId else {
                completion()
                return
            }
            Task { @MainActor [weak self] in
                guard let self else { return completion() }
                if await self.receipts.markRead(receipt: receipt, messageId: message, cookie: cookie) {
                    self.markMessagesRead([message])
                    self.screen?.notificationsChanged()
                }
                completion()
            }
        default:
            completion()
        }
    }

    private func open(_ link: String) {
        if let screen {
            screen.open(actionURL: link)
        } else {
            pendingActionURL = link
        }
    }
}

extension NotificationPresenter: UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        DispatchQueue.main.async { [weak self] in
            completionHandler(self?.presentation(for: notification) ?? [])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return completionHandler() }
            self.handle(response, completion: completionHandler)
        }
    }
}
