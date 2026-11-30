import XCTest
@testable import Relatives

/// Reading subscription details, deciding when a transaction is finished, and what the plans
/// screen offers (`SubscriptionActivity.kt`, `start-from-native.php`).
final class SubscriptionRulesTests: XCTestCase {
    private let token = "0f8fad5b-d9cb-469f-a165-70867728950e"

    private func details(canManage: Bool = true, status: String = "trial", provider: String = "none",
                         planCode: Any = NSNull(), apple: Any? = nil) -> SubscriptionDetails? {
        let familyStatus: [String: Any] = ["status": status, "provider": provider, "plan_code": planCode,
                                           "family_id": 12]
        let appStore: [String: Any] = ["account_token": token,
                                       "product_ids": ["relatives.starter.monthly", "relatives.family.monthly"]]
        let json: [String: Any] = [
            "ok": true,
            "can_manage": canManage,
            "status": familyStatus,
            "apple_app_store": apple ?? appStore,
        ]
        return SubscriptionDetails.parse(json)
    }

    // MARK: Details

    func testDetailsAreRead() throws {
        let read = try XCTUnwrap(details())
        XCTAssertTrue(read.canManage)
        XCTAssertEqual(read.familyId, 12)
        XCTAssertFalse(read.active)
        XCTAssertEqual(read.accountToken, UUID(uuidString: token))
        XCTAssertEqual(read.productIds, ["relatives.starter.monthly", "relatives.family.monthly"])
        XCTAssertNil(read.planCode)
    }

    func testDetailsWithoutAppStoreSetupHaveNoToken() throws {
        let read = try XCTUnwrap(details(apple: NSNull()))
        XCTAssertNil(read.accountToken)
        XCTAssertTrue(read.productIds.isEmpty)
        let notAUUID: [String: Any] = ["account_token": "family-12", "product_ids": [String]()]
        let badToken = try XCTUnwrap(details(apple: notAUUID))
        XCTAssertNil(badToken.accountToken)
    }

    func testAFailedAnswerIsNotRead() {
        XCTAssertNil(SubscriptionDetails.parse(["ok": false, "error": "Not authenticated"]))
        XCTAssertNil(SubscriptionDetails.parse([:]))
    }

    // MARK: Finishing transactions

    func testOnlyAnAcceptedOrPermanentlyRefusedPurchaseIsFinished() {
        XCTAssertEqual(SubscriptionAPI.activation(status: 200, json: ["ok": true, "status": "active"]), .active)
        XCTAssertEqual(SubscriptionAPI.activation(status: 422, json: ["success": false, "error": "purchase_not_verified"]),
                       .rejected("purchase_not_verified"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 422, json: ["error": "unsupported_product"]),
                       .rejected("unsupported_product"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 403, json: ["error": "sandbox_purchase_not_allowed"]),
                       .rejected("sandbox_purchase_not_allowed"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 409, json: ["error": "Purchase is linked to another family."]),
                       .rejected("Purchase is linked to another family."))
    }

    func testAMomentaryOrSignInProblemKeepsTheTransaction() {
        XCTAssertEqual(SubscriptionAPI.activation(status: 503, json: ["error": "store_verification_unavailable"]),
                       .notNow("store_verification_unavailable"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 401, json: ["error": "not_authenticated"]),
                       .notNow("not_authenticated"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 403, json: ["error": "family_owner_required"]),
                       .notNow("family_owner_required"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 403, json: ["error": "wrong_family"]), .notNow("wrong_family"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 429, json: nil), .notNow("http_429"))
        XCTAssertEqual(SubscriptionAPI.activation(status: 429, json: ["error": "too_many_attempts"]),
                       .notNow("too_many_attempts"))
        // A 200 that is not a success is not taken as one.
        XCTAssertEqual(SubscriptionAPI.activation(status: 200, json: ["ok": false]), .notNow("http_200"))
    }

    func testAPurchaseStoreKitStillCountsAsCurrentIsNeverFinishedAsLapsed() {
        let lapsed = SubscriptionAPI.Activation.rejected(SubscriptionAPI.notVerified)
        // Expired on the phone too: finished.
        XCTAssertEqual(StoreManager.settle(lapsed, stillCurrent: false), lapsed)
        // Paid and running on the phone, unknown to Apple's servers for the moment: kept.
        XCTAssertEqual(StoreManager.settle(lapsed, stillCurrent: true), .notNow(SubscriptionAPI.notVerified))
        // Other answers are not changed.
        XCTAssertEqual(StoreManager.settle(.active, stillCurrent: true), .active)
        XCTAssertEqual(StoreManager.settle(.rejected("sandbox_purchase_not_allowed"), stillCurrent: true),
                       .rejected("sandbox_purchase_not_allowed"))
        XCTAssertEqual(StoreManager.settle(.notNow("too_many_attempts"), stillCurrent: false), .notNow("too_many_attempts"))
    }

    func testOutcomesShownAfterAPurchase() {
        XCTAssertEqual(StoreManager.purchaseOutcome(.active), .activated)
        XCTAssertEqual(StoreManager.purchaseOutcome(.rejected("revoked")), .rejected("revoked"))
        XCTAssertEqual(StoreManager.purchaseOutcome(.notNow("network")), .notVerified)
        XCTAssertEqual(StoreManager.purchaseOutcome(nil), .notVerified)
    }

    func testRestoreGivesOneAnswerForAllSubscriptions() {
        XCTAssertEqual(StoreManager.restoreOutcome([]), .nothingFound)
        XCTAssertEqual(StoreManager.restoreOutcome([.rejected("purchase_not_verified"), .active]), .activated)
        XCTAssertEqual(StoreManager.restoreOutcome([.rejected("purchase_not_verified"), .notNow("network")]),
                       .notVerified)
        XCTAssertEqual(StoreManager.restoreOutcome([nil, .rejected("revoked")]), .rejected("revoked"))
        XCTAssertEqual(StoreManager.restoreOutcome([nil]), .otherFamily)
    }

    // MARK: The plans screen

    func testTheOwnerSeesPlans() throws {
        XCTAssertEqual(SubscriptionAvailability.of(try XCTUnwrap(details())), .plans(current: nil))
    }

    func testAnAppStorePlanIsMarkedCurrent() throws {
        let active = try XCTUnwrap(details(status: "active", provider: "apple_app_store",
                                           planCode: "relatives.family.monthly"))
        XCTAssertTrue(active.activeThroughAppStore)
        XCTAssertEqual(SubscriptionAvailability.of(active), .plans(current: "relatives.family.monthly"))
    }

    func testAPlanBoughtElsewhereIsNotSoldAgain() throws {
        let android = try XCTUnwrap(details(status: "active", provider: "google_play",
                                            planCode: "relatives.family.monthly"))
        XCTAssertEqual(SubscriptionAvailability.of(android), .managedElsewhere)
        let member = try XCTUnwrap(details(canManage: false, status: "active", provider: "google_play"))
        XCTAssertEqual(SubscriptionAvailability.of(member), .managedElsewhere)
    }

    func testOthersCannotBuy() throws {
        XCTAssertEqual(SubscriptionAvailability.of(try XCTUnwrap(details(canManage: false, apple: NSNull()))),
                       .notOwner)
        XCTAssertEqual(SubscriptionAvailability.of(try XCTUnwrap(details(apple: NSNull()))), .unavailable)
        let noFamily = try XCTUnwrap(SubscriptionDetails.parse(["ok": true, "can_manage": true]))
        XCTAssertEqual(SubscriptionAvailability.of(noFamily), .signedOut)
    }

    func testRefusalsHaveMessages() {
        XCTAssertNotEqual(SubscriptionModel.message(forRefusal: "sandbox_purchase_not_allowed"),
                          SubscriptionModel.message(forRefusal: "Purchase is linked to another family."))
        XCTAssertFalse(SubscriptionModel.message(forRefusal: "anything").isEmpty)
    }

    // MARK: Links

    func testOnlyTheSubscriptionLinkOpensTheScreen() throws {
        XCTAssertTrue(DeepLink.isSubscription(try XCTUnwrap(URL(string: "relatives://subscription"))))
        XCTAssertTrue(DeepLink.isSubscription(try XCTUnwrap(URL(string: "RELATIVES://Subscription/"))))
        XCTAssertFalse(DeepLink.isSubscription(try XCTUnwrap(URL(string: "relatives://subscription/buy"))))
        XCTAssertFalse(DeepLink.isSubscription(try XCTUnwrap(URL(string: "relatives://tracking"))))
        XCTAssertFalse(DeepLink.isSubscription(try XCTUnwrap(URL(string: "https://subscription"))))
        XCTAssertFalse(DeepLink.isSubscription(try XCTUnwrap(URL(string: "relatives:subscription"))))
    }

    func testUniversalLinksOpenOnlyTrustedSitePages() throws {
        let page = try XCTUnwrap(URL(string: "https://www.relatives.co.za/messages/?message=12"))
        XCTAssertEqual(DeepLink.webPage(activityType: NSUserActivityTypeBrowsingWeb, url: page), page)
        XCTAssertNil(DeepLink.webPage(activityType: "za.co.relatives.app.other", url: page))
        XCTAssertNil(DeepLink.webPage(activityType: NSUserActivityTypeBrowsingWeb, url: nil))
        XCTAssertNil(DeepLink.webPage(activityType: NSUserActivityTypeBrowsingWeb,
                                      url: URL(string: "http://www.relatives.co.za/home/")))
        XCTAssertNil(DeepLink.webPage(activityType: NSUserActivityTypeBrowsingWeb,
                                      url: URL(string: "https://relatives.co.za.example.com/")))
    }
}
