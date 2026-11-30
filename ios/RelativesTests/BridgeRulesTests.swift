import CoreLocation
import XCTest
@testable import Relatives

/// Which bridge command is allowed on which page. Cases follow `TrackingBridge.install` in the
/// Android app.
final class BridgeRulesTests: XCTestCase {
    private func page(_ path: String) -> URL { URL(string: "https://www.relatives.co.za\(path)")! }

    private func action(_ command: String, on path: String) -> BridgeAction? {
        BridgeRoute.action(for: command, on: page(path))
    }

    func testNotificationCommandsOnlyOnTheNotificationSettingsPage() {
        XCTAssertEqual(action("notifications", on: "/profile/notifications.php"), .requestNotificationPermission)
        XCTAssertEqual(action("notification_settings", on: "/profile/notifications.php"), .openNotificationSettings)
        XCTAssertEqual(action("notification_status", on: "/profile/notifications.php"), .notificationStatus)
        XCTAssertNil(action("notifications", on: "/home/"))
        XCTAssertNil(action("notification_status", on: "/tracking/app/"))
    }

    func testChatCommandsOnlyOnTheChatPage() {
        XCTAssertEqual(action("messages_visible", on: "/messages/"), .chatVisible(true))
        XCTAssertEqual(action("messages_hidden", on: "/messages/index.php"), .chatVisible(false))
        XCTAssertEqual(action("messages_read:12,13", on: "/messages/"), .chatRead(["12", "13"]))
        XCTAssertNil(action("messages_visible", on: "/home/"))
        // Every other command from the chat page is ignored.
        XCTAssertNil(action("weather_location", on: "/messages/"))
        XCTAssertNil(action("state", on: "/messages/"))
    }

    func testReadMessageListsAreChecked() {
        XCTAssertEqual(BridgeRoute.readMessages("messages_read:7"), ["7"])
        XCTAssertNil(BridgeRoute.readMessages("messages_read:"))
        XCTAssertNil(BridgeRoute.readMessages("messages_read:0"))
        XCTAssertNil(BridgeRoute.readMessages("messages_read:1,,2"))
        XCTAssertNil(BridgeRoute.readMessages("messages_read:1,x"))
        XCTAssertNil(BridgeRoute.readMessages("messages_read:12345678901234567890"))
        let hundred = (1...100).map(String.init).joined(separator: ",")
        XCTAssertEqual(BridgeRoute.readMessages("messages_read:" + hundred)?.count, 100)
        XCTAssertNil(BridgeRoute.readMessages("messages_read:" + hundred + ",101"))
    }

    func testStopIsAcceptedFromThePrivacyAndDeletionPages() {
        XCTAssertEqual(action("stop", on: "/profile/privacy.php"), .stopSharing)
        XCTAssertEqual(action("stop", on: "/legal/delete-account.php"), .stopSharing)
        XCTAssertEqual(action("stop", on: "/tracking/app/"), .tracking(.stop))
        XCTAssertNil(action("stop", on: "/notes/"))
    }

    func testWeatherLocationIsAnsweredOnAnySitePage() {
        // The answer itself is false away from Home and Weather (GeolocationBridge.prepare).
        XCTAssertEqual(action("weather_location", on: "/weather/"), .weatherLocation)
        XCTAssertEqual(action("weather_location", on: "/notes/"), .weatherLocation)
    }

    func testTrackingHealthOnlyOnTheTrackingSettingsPage() {
        XCTAssertEqual(action("tracking_health", on: "/tracking/app/settings.php"), .trackingHealth)
        XCTAssertNil(action("tracking_health", on: "/tracking/app/"))
    }

    func testMapCommandsOnlyOnTheMap() {
        let commands: [String: TrackingCommand] = [
            "state": .state, "start": .start, "stop": .stop, "navigation": .navigation,
            "refresh_device": .refreshDevice, "join_live_tracking": .joinLiveTracking,
            "keep_screen_on": .keepScreenOn, "keep_screen_off": .keepScreenOff,
            "web_family_polling": .webFamilyPolling, "refresh_tracking_policy": .refreshTrackingPolicy,
            "map_visible": .mapVisible, "map_hidden": .mapHidden,
        ]
        for (command, expected) in commands {
            XCTAssertEqual(action(command, on: "/tracking/app/"), .tracking(expected), command)
            XCTAssertNil(action(command, on: "/tracking/app/events.php"), command)
        }
        XCTAssertNil(action("start", on: "/home/"))
        XCTAssertNil(action("unknown", on: "/tracking/app/"))
    }

    func testPositionsUseNullForUnknownValues() {
        let location = CLLocation(coordinate: CLLocationCoordinate2D(latitude: -25.75, longitude: 28.19),
                                  altitude: 1340, horizontalAccuracy: 12, verticalAccuracy: -1,
                                  course: -1, speed: 3.5, timestamp: Date(timeIntervalSince1970: 1_800_000_000))
        let position = GeolocationBridge.position(from: location)
        XCTAssertEqual(position["latitude"] as? Double, -25.75)
        XCTAssertEqual(position["accuracy"] as? Double, 12)
        XCTAssertTrue(position["altitude"] is NSNull)
        XCTAssertTrue(position["heading"] is NSNull)
        XCTAssertEqual(position["speed"] as? Double, 3.5)
        XCTAssertEqual(position["timestamp"] as? Double, 1_800_000_000_000)
    }

    func testThePageScriptsAreTheTestedOnes() {
        XCTAssertTrue(BridgeScripts.nativePort.contains("Object.defineProperty(window, 'RelativesNative'"))
        XCTAssertTrue(BridgeScripts.trackingBridge.contains("window.TrackingBridge = Object.freeze({"))
        XCTAssertTrue(BridgeScripts.geolocationShim.contains("geolocation.watchPosition = function"))
        XCTAssertEqual(BridgeScripts.userScripts().count, 3)
    }
}
