import FirebaseCore
import FirebaseMessaging
import os
import UIKit

/// Push registration: APNs token → Firebase → FCM token → `/api/fcm/register.php`.
/// Port of `FcmRegistrationWorker.kt` and `syncFcmToken` in the Android `MainActivity`.
///
/// Push works only when `GoogleService-Info.plist` is in the app. Without it (the GitHub build,
/// or before the file is added) the app runs normally and `configured` stays false.
/// Call from the main thread.
final class PushManager: NSObject {
    static let registerPath = "/api/fcm/register.php"
    /// Android: WorkManager with exponential back-off from 30 seconds, 6 attempts.
    private static let maxAttempts = 6
    private static let retryBase: UInt64 = 30

    private let preferences: Preferences
    private let sessionStore: SessionStore
    private let client: PinnedSessionClient
    private let tracking: TrackingEngine
    private let log = Logger(subsystem: "za.co.relatives.app", category: "push")

    /// Firebase is set up, so this build can receive pushes.
    private(set) var configured = false
    /// Called once the server has bound this installation to a sign-in.
    var onRegistered: (() -> Void)?

    private var hasAPNsToken = false
    /// The FCM token was asked for under the current sign-in (Android `fcmTokenSynced`).
    private var tokenRequested = false
    private var registration: Task<Void, Never>?

    init(preferences: Preferences, sessionStore: SessionStore, client: PinnedSessionClient, tracking: TrackingEngine) {
        self.preferences = preferences
        self.sessionStore = sessionStore
        self.client = client
        self.tracking = tracking
        super.init()
    }

    /// Sets up Firebase and asks iOS for an APNs token. Needs no permission from the user;
    /// showing alerts does (`NotificationPermission`).
    func configure() {
        guard !configured else { return }
        guard let path = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist"),
              let options = FirebaseOptions(contentsOfFile: path) else {
            log.notice("GoogleService-Info.plist is not in the app; push is off")
            return
        }
        if FirebaseApp.app() == nil {
            FirebaseApp.configure(options: options)
        }
        Messaging.messaging().delegate = self
        configured = true
        UIApplication.shared.registerForRemoteNotifications()
    }

    /// iOS issued an APNs token. Swizzling is off, so Firebase gets it from here.
    func apnsTokenReceived(_ token: Data) {
        guard configured else { return }
        Messaging.messaging().apnsToken = token
        hasAPNsToken = true
        requestToken()
    }

    func apnsRegistrationFailed(_ error: Error) {
        log.error("APNs registration failed: \(error.localizedDescription, privacy: .public)")
    }

    /// The app came to the foreground (Android `onResume`: `syncFcmToken` and `enqueue`).
    func appBecameActive() {
        requestToken()
        register()
    }

    /// A new sign-in was copied from the web view.
    func sessionStarted() {
        tokenRequested = false
        requestToken()
        register()
    }

    /// The sign-in ended (Android `clearNativeSession`: `FcmRegistrationWorker.cancel`).
    func sessionCleared() {
        registration?.cancel()
        registration = nil
        tokenRequested = false
    }

    /// The registration's inputs changed, for example the Wake capability. Sends it again.
    func registrationChanged() {
        register()
    }

    /// A background push (`content-available`), checked against the bound sign-in first
    /// (Android `RelativesFirebaseService.onMessageReceived`). `completion` runs when the work it
    /// started has ended; iOS gives it about 30 seconds.
    func receivedBackgroundPush(_ userInfo: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
        let push = PushPayload(userInfo: userInfo)
        guard push.isSilent,
              preferences.isPushRecipient(push.recipient, cookie: sessionStore.sessionToken) else { return completion(.noData) }
        log.info("Received \(push.type, privacy: .public)")
        switch push.type {
        case "wake_tracking":
            // The completion waits for the capture, but never past 25 seconds: iOS allows about
            // 30, and acknowledging, a slow fix and the upload can add up to more. The capture
            // then finishes for as long as iOS keeps the app running.
            let finish = RunOnce<UIBackgroundFetchResult>(completion)
            tracking.receiveWakePush(userInfo) { finish(.newData) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { finish(.newData) }
        case "family_live_start":
            // The first live check-ins go out while iOS keeps the app running. A push that was
            // not for this phone holds no background time.
            guard tracking.receiveLivePush(userInfo) else { return completion(.noData) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 20) { completion(.newData) }
        default:
            completion(.noData)
        }
    }

    /// Asks Firebase for the current token once per sign-in.
    private func requestToken() {
        guard configured, hasAPNsToken, sessionStore.sessionToken != nil, !tokenRequested else { return }
        tokenRequested = true
        let cookie = sessionStore.sessionToken
        Messaging.messaging().token { [weak self] token, _ in
            DispatchQueue.main.async {
                guard let self, self.sessionStore.sessionToken == cookie else { return }
                guard let token, !token.isEmpty else {
                    self.tokenRequested = false
                    return
                }
                self.preferences.fcmToken = token
                self.register()
            }
        }
    }

    /// Sends the registration unless an identical one is under 24 hours old
    /// (Android `FcmRegistrationWorker.enqueue`, which replaces a pending attempt).
    private func register() {
        guard configured, let token = preferences.fcmToken, let cookie = sessionStore.sessionToken,
              !preferences.registrationMatches(cookie: cookie, token: token,
                                               capability: tracking.wakeCapability,
                                               familyLive: tracking.familyLiveAvailable) else { return }
        registration?.cancel()
        registration = Task { @MainActor [weak self] in
            for attempt in 1...Self.maxAttempts {
                guard let self, !Task.isCancelled else { return }
                switch await self.attemptRegistration() {
                case .done:
                    return
                case .retry:
                    guard attempt < Self.maxAttempts else { return }
                    try? await Task.sleep(nanoseconds: (Self.retryBase << UInt64(attempt - 1)) * 1_000_000_000)
                }
            }
        }
    }

    private enum Outcome { case done, retry }

    /// One attempt (Android `FcmRegistrationWorker.doWork`).
    @MainActor
    private func attemptRegistration() async -> Outcome {
        guard let token = preferences.fcmToken, let cookie = sessionStore.sessionToken else { return .done }
        let capability = tracking.wakeCapability
        let familyLive = tracking.familyLiveAvailable
        if preferences.registrationMatches(cookie: cookie, token: token, capability: capability,
                                           familyLive: familyLive) { return .done }
        let body: [String: Any] = [
            "token": token,
            "device_type": "ios",
            "installation_id": sessionStore.installationId,
            "wake_capability": capability,
            "device_info": ["family_live": familyLive],
        ]
        do {
            let reply = try await client.send(path: Self.registerPath, json: body, cookie: cookie)
            if reply.status == 401 { return .done }
            guard reply.isSuccess else { return .retry }
            guard let recipient = reply.json?["recipient_user_id"] as? String else { return .done }
            guard sessionStore.sessionToken == cookie, preferences.fcmToken == token else { return .done }
            preferences.bindPushRecipient(cookie: cookie, recipient: recipient)
            preferences.recordRegistration(cookie: cookie, token: token, capability: capability, familyLive: familyLive)
            onRegistered?()
            return .done
        } catch {
            log.notice("Push registration failed; will retry")
            return .retry
        }
    }
}

extension PushManager: MessagingDelegate {
    /// Firebase issued or rotated the token (Android `onNewToken`).
    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let fcmToken, !fcmToken.isEmpty else { return }
            self.preferences.fcmToken = fcmToken
            self.register()
        }
    }
}
