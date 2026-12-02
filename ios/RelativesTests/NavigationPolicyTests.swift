import UIKit
import XCTest
@testable import Relatives

/// The URL, navigation, cookie and file-name rules of the web shell. Cases follow the Android
/// `MainActivity` (`isTrustedUrl`, `shouldOverrideUrlLoading`, `loadDeepLink`,
/// `syncNativeSession`, `chooseChatAttachmentDestination`).
final class NavigationPolicyTests: XCTestCase {
    private func url(_ string: String) -> URL { URL(string: string)! }

    private func decide(_ string: String, mainFrame: Bool = true, tapped: Bool = false) -> NavigationDecision {
        NavigationPolicy.decide(NavigationRequest(url: URL(string: string), isMainFrame: mainFrame, isUserAction: tapped))
    }

    // MARK: Trusted pages

    func testOnlyTheSiteOverHttpsOnTheDefaultPortIsTrusted() {
        XCTAssertTrue(WebRoutes.isTrusted(url("https://www.relatives.co.za/home/")))
        XCTAssertTrue(WebRoutes.isTrusted(url("https://relatives.co.za/")))
        XCTAssertTrue(WebRoutes.isTrusted(url("https://www.relatives.co.za:443/notes/")))
        XCTAssertTrue(WebRoutes.isTrusted(url("https://WWW.Relatives.co.za/")))

        XCTAssertFalse(WebRoutes.isTrusted(url("http://www.relatives.co.za/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://www.relatives.co.za:8443/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://user@www.relatives.co.za/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://user:secret@www.relatives.co.za/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://evil.relatives.co.za/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://www.relatives.co.za.evil.com/")))
        XCTAssertFalse(WebRoutes.isTrusted(url("https://evil.com/?https://www.relatives.co.za/")))
        XCTAssertFalse(WebRoutes.isTrusted(nil))
    }

    func testPagesAreRecognisedByPath() {
        XCTAssertTrue(WebRoutes.isHome(url("https://www.relatives.co.za")))
        XCTAssertTrue(WebRoutes.isHome(url("https://www.relatives.co.za/home/index.php")))
        XCTAssertFalse(WebRoutes.isHome(url("https://www.relatives.co.za/notes/")))

        for path in ["/tracking/app", "/tracking/app/", "/tracking/app/index.php"] {
            XCTAssertTrue(WebRoutes.isTrackingMap(url("https://www.relatives.co.za\(path)")), path)
        }
        XCTAssertFalse(WebRoutes.isTrackingMap(url("https://www.relatives.co.za/tracking/app/settings.php")))
        XCTAssertTrue(WebRoutes.isMessagesPage(url("https://www.relatives.co.za/messages/?message=12")))

        XCTAssertTrue(WebRoutes.isWeatherLocationPage(url("https://www.relatives.co.za/weather/")))
        XCTAssertTrue(WebRoutes.isWeatherLocationPage(url("https://www.relatives.co.za/home/")))
        XCTAssertFalse(WebRoutes.isWeatherLocationPage(url("https://www.relatives.co.za/")))

        // The offline screen's Play Rumblejack page, and the failed loads it answers with the save hint.
        XCTAssertTrue(WebViewController.isRumblejackPage(AppEnvironment.rumblejack))
        XCTAssertTrue(WebViewController.isRumblejackPage(url("https://relatives.co.za/games/rumblejack/index.php?offline=1")))
        XCTAssertFalse(WebViewController.isRumblejackPage(url("https://www.relatives.co.za/games/")))
        XCTAssertFalse(WebViewController.isRumblejackPage(url("https://evil.com/games/rumblejack/")))
    }

    func testChatAttachmentsNeedTheDownloadFlag() {
        XCTAssertTrue(WebRoutes.isChatAttachment(url("https://www.relatives.co.za/messages/api/media.php?message=4&file=0&download=1")))
        XCTAssertFalse(WebRoutes.isChatAttachment(url("https://www.relatives.co.za/messages/api/media.php?message=4&file=0")))
        XCTAssertFalse(WebRoutes.isChatAttachment(url("https://www.relatives.co.za/notes/api/media.php?download=1")))
        XCTAssertFalse(WebRoutes.isChatAttachment(url("https://evil.com/messages/api/media.php?download=1")))
    }

    // MARK: Navigation decisions

    func testSitePagesStayInTheApp() {
        XCTAssertEqual(decide("https://www.relatives.co.za/notes/"), .allow)
        XCTAssertEqual(decide("https://www.relatives.co.za/upgrades"), .allow)
        XCTAssertEqual(decide("https://www.relatives.co.za/logout.php"), .allowAndClearSession)
    }

    func testTheWebCheckoutOpensTheStoreScreen() {
        XCTAssertEqual(decide("https://www.relatives.co.za/upgrade"), .openSubscription)
        XCTAssertEqual(decide("https://www.relatives.co.za/upgrade/"), .openSubscription)
        XCTAssertEqual(decide("https://www.relatives.co.za/upgrade/billing.php"), .openSubscription)
        XCTAssertEqual(decide("https://www.relatives.co.za/upgrade/", mainFrame: false), .cancel)
    }

    func testOtherSitesOpenOutsideTheAppOnlyAfterATap() {
        let maps = url("https://maps.google.com/?q=Pretoria")
        XCTAssertEqual(decide(maps.absoluteString, tapped: true), .openExternally(maps))
        XCTAssertEqual(decide(maps.absoluteString, tapped: false), .cancel)
        XCTAssertEqual(decide("mailto:privacy@relatives.co.za", tapped: true),
                       .openExternally(url("mailto:privacy@relatives.co.za")))
        XCTAssertEqual(decide("tel:+27110000000", tapped: true), .openExternally(url("tel:+27110000000")))

        XCTAssertEqual(decide("http://example.com/", tapped: true), .cancel)
        XCTAssertEqual(decide("javascript:alert(1)", tapped: true), .cancel)
        XCTAssertEqual(decide("intent://scan#Intent;end", tapped: true), .cancel)
        XCTAssertEqual(decide("about:blank", tapped: true), .cancel)
    }

    func testFramesMayLoadContentButNotOtherSchemes() {
        XCTAssertEqual(decide("https://www.youtube.com/embed/x", mainFrame: false), .allow)
        XCTAssertEqual(decide("about:blank", mainFrame: false), .allow)
        XCTAssertEqual(decide("tel:+27110000000", mainFrame: false, tapped: true), .cancel)
        XCTAssertEqual(decide("http://example.com/", mainFrame: false), .cancel)
    }

    func testAMissingURLIsCancelled() {
        XCTAssertEqual(NavigationPolicy.decide(NavigationRequest(url: nil, isMainFrame: true, isUserAction: true)), .cancel)
    }

    // MARK: Notification links

    func testNotificationLinksResolveToSitePagesOnly() {
        XCTAssertEqual(WebRoutes.resolveActionURL("/messages/?message=5"), url("https://www.relatives.co.za/messages/?message=5"))
        XCTAssertEqual(WebRoutes.resolveActionURL("https://relatives.co.za/notes/"), url("https://relatives.co.za/notes/"))
        XCTAssertEqual(WebRoutes.resolveActionURL("//evil.com/x"), AppEnvironment.site)
        XCTAssertEqual(WebRoutes.resolveActionURL("https://evil.com/"), AppEnvironment.site)
        XCTAssertEqual(WebRoutes.resolveActionURL("javascript:alert(1)"), AppEnvironment.site)
    }

    func testChecksMatchTheWholeValue() throws {
        // `$` alone also matches before a final line break; a checked value must not carry one.
        XCTAssertTrue("12".matchesFully("^[1-9][0-9]{0,18}$"))
        XCTAssertFalse("12\n".matchesFully("^[1-9][0-9]{0,18}$"))
        XCTAssertFalse("12\r\n".matchesFully("^[1-9][0-9]{0,18}$"))
        XCTAssertFalse("12\u{2028}".matchesFully("^[1-9][0-9]{0,18}$"))
        XCTAssertFalse("".matchesFully("^[1-9][0-9]{0,18}$"))
        XCTAssertFalse("x12".matchesFully("[0-9]+"))
        let link = try XCTUnwrap(URL(string: "https://www.relatives.co.za/messages/?message=5%0A"))
        XCTAssertNil(WebRoutes.chatMessageId(in: link))
    }

    func testChatMessageIdsAreDigitsOnly() {
        XCTAssertEqual(WebRoutes.chatMessageId(in: url("https://www.relatives.co.za/messages/?message=42")), "42")
        XCTAssertNil(WebRoutes.chatMessageId(in: url("https://www.relatives.co.za/messages/?message=0")))
        XCTAssertNil(WebRoutes.chatMessageId(in: url("https://www.relatives.co.za/messages/?message=4%27);alert(1)//")))
        XCTAssertNil(WebRoutes.chatMessageId(in: url("https://www.relatives.co.za/messages/")))
    }

    // MARK: Session cookie

    private func cookie(_ value: String, domain: String = "www.relatives.co.za", expires: Date? = nil) -> HTTPCookie {
        var properties: [HTTPCookiePropertyKey: Any] = [
            .name: AppEnvironment.sessionCookieName, .value: value, .domain: domain, .path: "/",
        ]
        if let expires { properties[.expires] = expires }
        return HTTPCookie(properties: properties)!
    }

    func testTheSessionCookieIsReadForThePageHostOnly() {
        let value = "abcdefghijklmnop0123"
        let host = "www.relatives.co.za"
        XCTAssertEqual(SessionCookieSync.sessionValue(in: [cookie(value)], host: host), value)
        XCTAssertEqual(SessionCookieSync.sessionValue(in: [cookie(value, domain: ".relatives.co.za")], host: host), value)
        XCTAssertNil(SessionCookieSync.sessionValue(in: [cookie(value, domain: "evil.com")], host: host))
    }

    func testOnlyAcceptedCookieValuesAreKept() {
        let host = "www.relatives.co.za"
        XCTAssertNil(SessionCookieSync.sessionValue(in: [cookie("short")], host: host))
        XCTAssertNil(SessionCookieSync.sessionValue(in: [cookie("abcdefghijklmnop.evil")], host: host))
        XCTAssertNil(SessionCookieSync.sessionValue(in: [cookie(String(repeating: "a", count: 257))], host: host))
        XCTAssertNil(SessionCookieSync.sessionValue(in: [cookie("abcdefghijklmnop0123", expires: Date(timeIntervalSinceNow: -60))], host: host))
        XCTAssertEqual(SessionCookieSync.sessionValue(in: [cookie("abc-defghijklmnop0123")], host: host), "abc-defghijklmnop0123")
    }

    func testFingerprintMatchesTheAndroidApp() {
        // Base64 of SHA-256("abc"), as java.util.Base64 encodes it.
        XCTAssertEqual(Fingerprint.of("abc"), "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=")
    }

    // MARK: Downloads

    func testAttachmentNamesAreMadeSafe() {
        XCTAssertEqual(DownloadCoordinator.safeFilename("Holiday photo.jpg"), "Holiday photo.jpg")
        XCTAssertEqual(DownloadCoordinator.safeFilename("../../etc/passwd"), "_._.._etc_passwd")
        XCTAssertEqual(DownloadCoordinator.safeFilename("a\\b\u{0007}c.pdf"), "a_b_c.pdf")
        XCTAssertEqual(DownloadCoordinator.safeFilename(".hidden"), "_hidden")
        XCTAssertEqual(DownloadCoordinator.safeFilename("   "), "Attachment")
        XCTAssertEqual(DownloadCoordinator.safeFilename(String(repeating: "x", count: 300)).count, 240)
    }

    func testAttachmentResponsesAreRecognised() {
        let page = url("https://www.relatives.co.za/messages/api/media.php?download=1")
        let attachment = HTTPURLResponse(url: page, statusCode: 200, httpVersion: nil,
                                         headerFields: ["Content-Disposition": "attachment; filename*=UTF-8''photo.jpg"])!
        let inline = HTTPURLResponse(url: page, statusCode: 200, httpVersion: nil,
                                     headerFields: ["Content-Disposition": "inline"])!
        XCTAssertTrue(DownloadCoordinator.isAttachment(attachment))
        XCTAssertFalse(DownloadCoordinator.isAttachment(inline))
    }

    // MARK: Status bar

    func testStatusBarTextFollowsTheFooterColour() {
        XCTAssertEqual(SystemBarColor.statusBarStyle(for: 0xF3F2E9), .darkContent)
        XCTAssertEqual(SystemBarColor.statusBarStyle(for: 0x06070F), .lightContent)
        XCTAssertEqual(SystemBarColor.luminance(of: 0xFFFFFF), 1, accuracy: 0.0001)
        XCTAssertEqual(SystemBarColor.luminance(of: 0x000000), 0, accuracy: 0.0001)
    }
}
