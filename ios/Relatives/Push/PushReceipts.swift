import Foundation

/// Delivery receipts and "Mark as read" (`/api/push/receipt.php`). Port of
/// `PushReceiptWorker.kt` and `ChatNotificationReceiver.kt`.
///
/// Every call is tied to the sign-in it started under: a receipt is never sent with a later
/// account's cookie. Call from the main thread.
final class PushReceipts {
    static let path = "/api/push/receipt.php"
    /// Android retries a server error 4 times and a transport error 3 times (WorkManager, 30 s
    /// back-off). In the foreground the same counts apply here.
    private static let serverRetries = 4
    private static let transportRetries = 3
    private static let retryBase: UInt64 = 30

    private let client: PinnedSessionClient
    private let sessionStore: SessionStore
    /// Receipts already sent or on their way (Android: unique work per receipt).
    private var started: [String] = []

    init(client: PinnedSessionClient, sessionStore: SessionStore) {
        self.client = client
        self.sessionStore = sessionStore
    }

    /// Reports that an alert reached this phone. Each receipt is sent once.
    func acknowledge(_ receipt: String) {
        guard PushPayload.isReceipt(receipt), !started.contains(receipt),
              let cookie = sessionStore.sessionToken else { return }
        started.append(receipt)
        if started.count > 200 { started.removeFirst(started.count - 200) }
        Task { @MainActor [weak self] in
            var serverFailures = 0
            var transportFailures = 0
            while let self, self.sessionStore.sessionToken == cookie {
                do {
                    let reply = try await self.client.send(path: Self.path, json: ["receipt": receipt], cookie: cookie)
                    guard reply.status >= 500 || reply.status == 429, serverFailures < Self.serverRetries else { return }
                    serverFailures += 1
                } catch {
                    guard transportFailures < Self.transportRetries else { return }
                    transportFailures += 1
                }
                let attempt = UInt64(serverFailures + transportFailures)
                try? await Task.sleep(nanoseconds: (Self.retryBase << (attempt - 1)) * 1_000_000_000)
            }
        }
    }

    /// Marks one chat message read from its alert. True when the server answered 204.
    /// `cookie` is the sign-in the alert was shown for.
    @MainActor
    func markRead(receipt: String, messageId: String, cookie: String) async -> Bool {
        guard PushPayload.isReceipt(receipt), PushPayload.isMessageId(messageId) else { return false }
        // iOS gives a notification action about 30 seconds, so one quick retry at most.
        for attempt in 0..<2 {
            guard sessionStore.sessionToken == cookie else { return false }
            do {
                let reply = try await client.send(path: Self.path, json: ["receipt": receipt, "action": "mark_read"],
                                                  cookie: cookie, timeout: 10)
                if reply.status == 204 { return true }
                guard reply.status >= 500 || reply.status == 429 else { return false }
            } catch {
                // Try once more below.
            }
            if attempt == 0 { try? await Task.sleep(nanoseconds: 2_000_000_000) }
        }
        return false
    }
}
