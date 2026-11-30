import Foundation

/// What `/api/subscription/details.php` says about the family's subscription. Port of the fields
/// `SubscriptionActivity.loadBillingAccount` reads.
struct SubscriptionDetails: Equatable {
    static let appStoreProvider = "apple_app_store"

    /// Only the family owner may buy or restore.
    let canManage: Bool
    let familyId: Int64?
    /// Active through any store, or set by an administrator.
    let active: Bool
    /// Where the active plan was bought (`apple_app_store`, `google_play`, ...).
    let provider: String?
    /// The product id of the active plan.
    let planCode: String?
    /// The StoreKit appAccountToken the server issued for this family; nil when the server cannot
    /// check App Store purchases yet, or the user is not the owner.
    let accountToken: UUID?
    /// The products the server accepts from the App Store.
    let productIds: [String]

    var activeThroughAppStore: Bool { active && provider == Self.appStoreProvider }

    static func parse(_ json: [String: Any]) -> SubscriptionDetails? {
        guard json.flag("ok") == true else { return nil }
        let status = json.object("status")
        let apple = json.object("apple_app_store")
        return SubscriptionDetails(
            canManage: json.flag("can_manage") == true,
            familyId: status?.number("family_id"),
            active: status?.text("status") == "active",
            provider: status?.text("provider"),
            planCode: status?.text("plan_code"),
            accountToken: apple?.text("account_token").flatMap { UUID(uuidString: $0) },
            productIds: (apple?["product_ids"] as? [Any])?.compactMap { JSONValues.text($0) } ?? [])
    }
}

/// The two subscription endpoints, called with the session cookie (Android `ApiClient`).
final class SubscriptionAPI {
    enum Activation: Equatable {
        /// The server checked the purchase with Apple and the family has the plan.
        case active
        /// The server will never accept this purchase: it has lapsed or was refunded, belongs to
        /// another family, or is a sandbox purchase for a real family. It can be finished.
        case rejected(String)
        /// Not now: Apple or the server could not be reached, or this sign-in may not activate it.
        /// The transaction stays unfinished, so StoreKit offers it again.
        case notNow(String)
    }

    /// The server's answer when Apple does not report an active subscription for the purchase.
    static let notVerified = "purchase_not_verified"

    /// Refusals that are about the purchase itself, not about this moment or this sign-in.
    private static let permanentRefusals: Set<String> = [
        notVerified, "unsupported_product", "sandbox_purchase_not_allowed",
    ]

    private let client: PinnedSessionClient

    init(client: PinnedSessionClient) {
        self.client = client
    }

    func details(cookie: String) async throws -> SubscriptionDetails {
        let reply = try await client.send(path: "/api/subscription/details.php", cookie: cookie, timeout: 10)
        guard reply.isSuccess, let json = reply.json, let details = SubscriptionDetails.parse(json) else {
            throw PinnedSessionClient.ClientError.invalidResponse
        }
        return details
    }

    /// `start-from-native.php` with the StoreKit transaction id (Android `verifyPurchase`).
    func activate(familyId: Int64, productId: String, transactionId: UInt64, cookie: String) async -> Activation {
        let body: [String: Any] = [
            "platform": SubscriptionDetails.appStoreProvider,
            "family_id": familyId,
            "product_id": productId,
            "purchase_token": String(transactionId),
        ]
        guard let reply = try? await client.send(path: "/api/subscription/start-from-native.php", json: body,
                                                 cookie: cookie, timeout: 30) else { return .notNow("network") }
        return Self.activation(status: reply.status, json: reply.json)
    }

    /// How the endpoint's answer decides whether the transaction is finished.
    static func activation(status: Int, json: [String: Any]?) -> Activation {
        let error = json?.text("error") ?? "http_\(status)"
        if status == 200 && json?.flag("ok") == true { return .active }
        // 409: the purchase is bound to another family or has no entitlement.
        if status == 409 || (status == 422 || status == 403) && permanentRefusals.contains(error) {
            return .rejected(error)
        }
        return .notNow(error)
    }
}
