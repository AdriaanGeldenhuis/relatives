import UserNotifications
import XCTest
@testable import Relatives

/// The push rules ported from `RelativesFirebaseService.kt`, `NotificationHelper.kt`,
/// `PushReceiptWorker.kt` and the registration checks in `PreferencesManager.kt`.
final class PushRulesTests: XCTestCase {
    private let receipt = String(repeating: "ab", count: 16)

    // MARK: Payload

    func testChatPayloadIsRead() {
        let push = PushPayload(userInfo: [
            "type": "message", "recipient_user_id": "12", "action_url": "/messages/?message=99",
            "receipt": receipt, "message_id": "99", "new_message": "1", "notification_id": "345",
            "aps": ["alert": ["title": "Anna", "body": "New message"]],
        ])
        XCTAssertEqual(push.type, "message")
        XCTAssertEqual(push.recipient, "12")
        XCTAssertEqual(push.actionURL, "/messages/?message=99")
        XCTAssertEqual(push.receipt, receipt)
        XCTAssertEqual(push.messageId, "99")
        XCTAssertTrue(push.newMessage)
        XCTAssertEqual(push.notificationId, "345")
        XCTAssertFalse(push.isSilent)
    }

    func testMissingTypeIsSystem() {
        XCTAssertEqual(PushPayload(userInfo: [:]).type, "system")
    }

    func testMessageIdOnlyOnChatPushes() {
        XCTAssertNil(PushPayload(userInfo: ["type": "shopping", "message_id": "5"]).messageId)
        XCTAssertNil(PushPayload(userInfo: ["type": "message", "message_id": "5a"]).messageId)
        XCTAssertNil(PushPayload(userInfo: ["type": "message", "message_id": String(repeating: "9", count: 20)]).messageId)
        XCTAssertNil(PushPayload(userInfo: ["type": "message", "message_id": 5]).messageId)
        // A reaction has a message id but is not a new message.
        let reaction = PushPayload(userInfo: ["type": "message", "message_id": "5"])
        XCTAssertEqual(reaction.messageId, "5")
        XCTAssertFalse(reaction.newMessage)
    }

    func testMalformedReceiptIsIgnored() {
        XCTAssertNil(PushPayload(userInfo: ["receipt": "ABCDEF"]).receipt)
        XCTAssertNil(PushPayload(userInfo: ["receipt": String(repeating: "A", count: 32)]).receipt)
        XCTAssertNil(PushPayload(userInfo: ["receipt": receipt + "0"]).receipt)
    }

    func testLocationAlertNeedsFlag() {
        XCTAssertTrue(PushPayload(userInfo: ["type": "tracking", "location_alert": "1"]).locationAlert)
        XCTAssertFalse(PushPayload(userInfo: ["type": "tracking"]).locationAlert)
        XCTAssertFalse(PushPayload(userInfo: ["type": "system", "location_alert": "1"]).locationAlert)
    }

    func testSilentTypes() {
        XCTAssertTrue(PushPayload(userInfo: ["type": "wake_tracking"]).isSilent)
        XCTAssertTrue(PushPayload(userInfo: ["type": "family_live_start"]).isSilent)
        XCTAssertFalse(PushPayload(userInfo: ["type": "weather"]).isSilent)
    }

    func testMessageIdForMarkRead() {
        XCTAssertTrue(PushPayload.isMessageId("1"))
        XCTAssertTrue(PushPayload.isMessageId("1234567890123456789"))
        XCTAssertFalse(PushPayload.isMessageId("0"))
        XCTAssertFalse(PushPayload.isMessageId("01"))
        XCTAssertFalse(PushPayload.isMessageId("12345678901234567890"))
    }

    // MARK: Foreground decision

    private func decide(_ info: [AnyHashable: Any], recipient: Bool = true, viewing: Bool = false,
                        read: Bool = false) -> ForegroundDecision {
        PushRouter.foregroundDecision(for: PushPayload(userInfo: info), isRecipient: recipient,
                                      viewingLatestMessages: viewing, recentlyRead: read)
    }

    func testOtherAccountIsDropped() {
        XCTAssertEqual(decide(["type": "shopping"], recipient: false), .drop)
    }

    func testOrdinaryAlertIsShown() {
        XCTAssertEqual(decide(["type": "calendar"]), .show)
        XCTAssertEqual(decide(["type": "tracking", "location_alert": "1"]), .show)
    }

    func testTrackingWithoutFlagIsDropped() {
        XCTAssertEqual(decide(["type": "tracking"]), .drop)
    }

    func testSilentPushShowsNothing() {
        XCTAssertEqual(decide(["type": "wake_tracking"]), .drop)
    }

    func testNewMessageWhileChatShowsNewest() {
        let message: [AnyHashable: Any] = ["type": "message", "message_id": "7", "new_message": "1"]
        XCTAssertEqual(decide(message, viewing: true), .refreshOnly)
        XCTAssertEqual(decide(message, viewing: true, read: true), .refreshOnly)
        XCTAssertEqual(decide(message, read: true), .drop)
        XCTAssertEqual(decide(message), .show)
    }

    func testReactionIsShownWhileChatOpen() {
        XCTAssertEqual(decide(["type": "message", "message_id": "7"], viewing: true), .show)
    }

    // MARK: Registration and recipient

    private func freshPreferences() -> Preferences {
        let name = "PushRulesTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return Preferences(defaults: defaults)
    }

    func testRegistrationFingerprintMatchesAndroid() {
        // Android: fingerprint("$cookie:$token:$capability:family-live")
        XCTAssertEqual(Preferences.registrationFingerprint(cookie: "c", token: "t", capability: "paused", familyLive: true),
                       Fingerprint.of("c:t:paused:family-live"))
        XCTAssertNotEqual(Preferences.registrationFingerprint(cookie: "c", token: "t", capability: "paused", familyLive: false),
                          Fingerprint.of("c:t:paused:family-live"))
    }

    func testRegistrationIsSkippedForADay() {
        let preferences = freshPreferences()
        let sent = Date(timeIntervalSince1970: 1_800_000_000)
        preferences.recordRegistration(cookie: "c", token: "t", capability: "paused", familyLive: false, now: sent)
        XCTAssertTrue(preferences.registrationMatches(cookie: "c", token: "t", capability: "paused", familyLive: false,
                                                      now: sent.addingTimeInterval(3_600)))
        XCTAssertFalse(preferences.registrationMatches(cookie: "c", token: "t", capability: "paused", familyLive: false,
                                                       now: sent.addingTimeInterval(86_401)))
        XCTAssertFalse(preferences.registrationMatches(cookie: "c", token: "t2", capability: "paused", familyLive: false,
                                                       now: sent))
        XCTAssertFalse(preferences.registrationMatches(cookie: "c", token: "t", capability: "silent_ready", familyLive: false,
                                                       now: sent))
        preferences.forgetPushRegistration()
        XCTAssertFalse(preferences.registrationMatches(cookie: "c", token: "t", capability: "paused", familyLive: false,
                                                       now: sent))
    }

    func testRecipientIsBoundToTheSignIn() {
        let preferences = freshPreferences()
        preferences.bindPushRecipient(cookie: "cookie-one", recipient: "42")
        XCTAssertTrue(preferences.isPushRecipient("42", cookie: "cookie-one"))
        XCTAssertFalse(preferences.isPushRecipient("43", cookie: "cookie-one"))
        XCTAssertFalse(preferences.isPushRecipient("42", cookie: "cookie-two"))
        XCTAssertFalse(preferences.isPushRecipient(nil, cookie: "cookie-one"))
        XCTAssertFalse(preferences.isPushRecipient("42", cookie: nil))
        preferences.clearSession()
        XCTAssertFalse(preferences.isPushRecipient("42", cookie: "cookie-one"))
    }

    func testRecipientMustBeDigits() {
        let preferences = freshPreferences()
        preferences.bindPushRecipient(cookie: "c", recipient: "4x")
        XCTAssertFalse(preferences.isPushRecipient("4x", cookie: "c"))
        preferences.bindPushRecipient(cookie: "c", recipient: "")
        XCTAssertFalse(preferences.isPushRecipient("", cookie: "c"))
    }

    // MARK: Chat alerts

    func testChatAlertRecognised() {
        let chat = UNMutableNotificationContent()
        chat.threadIdentifier = "message"
        XCTAssertTrue(NotificationPresenter.isChatAlert(chat))

        let withId = UNMutableNotificationContent()
        withId.userInfo = ["message_id": "3"]
        XCTAssertTrue(NotificationPresenter.isChatAlert(withId))

        let shopping = UNMutableNotificationContent()
        shopping.threadIdentifier = "shopping"
        XCTAssertFalse(NotificationPresenter.isChatAlert(shopping))
    }
}
