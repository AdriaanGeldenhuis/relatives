import StoreKit
import UIKit

/// StoreKit 2 for the three monthly plans. Port of `BillingManager.kt` and the purchase parts of
/// `SubscriptionActivity.kt`.
///
/// A transaction is finished only after the server has checked it with Apple and accepted it, or
/// refused it for good. Until then StoreKit keeps it and offers it again through
/// `Transaction.updates`, which is listened to from launch. That also covers a purchase approved
/// later (Ask to Buy), a renewal or plan change made on another device, and the app being closed
/// right after paying. Every method runs on the main actor.
final class StoreManager {
    enum PurchaseOutcome: Equatable {
        case activated
        /// Waiting for approval (Ask to Buy) or for the bank; it arrives later through updates.
        case pending
        case cancelled
        /// The server refused this purchase for good.
        case rejected(String)
        /// Paid, but the server could not be reached or could not check it yet.
        case notVerified
        /// StoreKit failed, or the plan cannot be bought from this sign-in.
        case failed
    }

    enum RestoreOutcome: Equatable {
        case activated
        case nothingFound
        /// The App Store subscription on this Apple Account was bought for another family.
        case otherFamily
        case rejected(String)
        case notVerified
    }

    /// The family the server last described, and the sign-in it was described under.
    private struct Account {
        let binding: String
        let familyId: Int64
        let productIds: Set<String>
        /// Nil when this sign-in may not buy (not the owner, or the server cannot check yet).
        let token: UUID?
    }

    private let api: SubscriptionAPI
    private let sessionStore: SessionStore
    private var listener: Task<Void, Never>?
    private var account: Account?

    init(api: SubscriptionAPI, sessionStore: SessionStore) {
        self.api = api
        self.sessionStore = sessionStore
    }

    /// Starts listening for transactions. Called at launch, before any purchase can be made.
    @MainActor
    func listen() {
        guard listener == nil else { return }
        listener = Task { @MainActor [weak self] in
            for await update in Transaction.updates {
                await self?.handle(update)
            }
        }
    }

    /// Sends transactions left unfinished (the server was unreachable, or nobody was signed in)
    /// once someone signs in.
    @MainActor
    func sessionStarted() {
        Task { @MainActor [weak self] in
            for await update in Transaction.unfinished {
                await self?.handle(update)
            }
        }
    }

    /// The server's answer about the family, remembered for this sign-in.
    @MainActor
    func details() async throws -> SubscriptionDetails {
        guard let cookie = sessionStore.sessionToken, let binding = sessionStore.sessionBinding else {
            throw PinnedSessionClient.ClientError.signedOut
        }
        let details = try await api.details(cookie: cookie)
        guard sessionStore.sessionBinding == binding else { throw PinnedSessionClient.ClientError.signedOut }
        if let familyId = details.familyId {
            account = Account(binding: binding, familyId: familyId, productIds: Set(details.productIds),
                              token: details.canManage ? details.accountToken : nil)
        } else {
            account = nil
        }
        return details
    }

    /// The plans on sale that the server accepts, cheapest first.
    @MainActor
    func products(for ids: [String]) async throws -> [Product] {
        try await Product.products(for: ids)
            .filter { $0.type == .autoRenewable }
            .sorted { $0.price < $1.price }
    }

    /// Buys `product` for the signed-in family, then activates it on the server.
    @MainActor
    func purchase(_ product: Product, in scene: UIScene) async -> PurchaseOutcome {
        guard let account = currentAccount(), let token = account.token,
              account.productIds.contains(product.id) else { return .failed }
        let result: Product.PurchaseResult
        do {
            // The token ties the purchase to this family; the server checks it with Apple.
            result = try await product.purchase(confirmIn: scene, options: [.appAccountToken(token)])
        } catch {
            return .failed
        }
        switch result {
        case .success(.verified(let transaction)):
            return Self.purchaseOutcome(await activate(transaction))
        case .success(.unverified):
            return .failed
        case .pending:
            return .pending
        case .userCancelled:
            return .cancelled
        @unknown default:
            return .failed
        }
    }

    /// Restore Purchases: syncs with the App Store, then sends each current subscription to the
    /// server (Android `queryExistingPurchases`). Only on a tap: syncing may ask for the
    /// Apple Account password.
    @MainActor
    func restore() async -> RestoreOutcome {
        try? await AppStore.sync()
        var outcomes: [SubscriptionAPI.Activation?] = []
        for await entitlement in Transaction.currentEntitlements {
            guard case .verified(let transaction) = entitlement, transaction.productType == .autoRenewable else {
                continue
            }
            outcomes.append(await activate(transaction))
        }
        return Self.restoreOutcome(outcomes)
    }

    /// Opens the system's subscription management sheet.
    @MainActor
    func manage(in scene: UIWindowScene) async {
        do {
            try await AppStore.showManageSubscriptions(in: scene)
        } catch {
            if let url = URL(string: "https://apps.apple.com/account/subscriptions") {
                _ = await UIApplication.shared.open(url)
            }
        }
    }

    // MARK: Activation

    /// The remembered family, when it was described under the current sign-in.
    @MainActor
    private func currentAccount() -> Account? {
        guard let account, account.binding == sessionStore.sessionBinding else { return nil }
        return account
    }

    /// Sends a verified transaction to the server and finishes it once the server has decided.
    /// Nil when it was not sent: bought for another family, or this sign-in cannot activate it.
    @MainActor
    private func activate(_ transaction: Transaction) async -> SubscriptionAPI.Activation? {
        if transaction.revocationDate != nil {
            await transaction.finish()
            return .rejected("revoked")
        }
        if currentAccount() == nil { _ = try? await details() }
        guard let account = currentAccount(), let token = account.token,
              account.productIds.contains(transaction.productID),
              let cookie = sessionStore.sessionToken else { return .notNow("not_signed_in_as_owner") }
        // Another family's purchase on this Apple Account stays theirs. It is left unfinished, so
        // it is sent when their owner signs in here.
        if let owner = transaction.appAccountToken, owner != token { return nil }
        let answer = await api.activate(familyId: account.familyId, productId: transaction.productID,
                                        transactionId: transaction.id, cookie: cookie)
        let current = (transaction.expirationDate ?? .distantPast) > Date()
        let activation = Self.settle(answer, stillCurrent: current)
        switch activation {
        case .active, .rejected:
            await transaction.finish()
        case .notNow:
            break
        }
        return activation
    }

    /// A transaction from `Transaction.updates` or `Transaction.unfinished`.
    @MainActor
    private func handle(_ update: VerificationResult<Transaction>) async {
        // An unverified transaction is never sent; StoreKit keeps it.
        guard case .verified(let transaction) = update, transaction.productType == .autoRenewable,
              sessionStore.sessionToken != nil else { return }
        _ = await activate(transaction)
    }

    // MARK: Rules

    /// The server's answer, corrected by what StoreKit says about the transaction on this phone.
    /// "Not verified" normally means the subscription has lapsed. When StoreKit says the period is
    /// still running, Apple's servers and the phone disagree for the moment, and a purchase that
    /// was just paid must not be finished and forgotten: it is kept and sent again.
    static func settle(_ answer: SubscriptionAPI.Activation, stillCurrent: Bool) -> SubscriptionAPI.Activation {
        if stillCurrent, case .rejected(let reason) = answer, reason == SubscriptionAPI.notVerified {
            return .notNow(reason)
        }
        return answer
    }

    static func purchaseOutcome(_ activation: SubscriptionAPI.Activation?) -> PurchaseOutcome {
        switch activation {
        case .active: return .activated
        case .rejected(let reason): return .rejected(reason)
        case .notNow, nil: return .notVerified
        }
    }

    /// One answer for all current subscriptions: any activation wins, then a failure to reach the
    /// server (worth trying again), then a refusal.
    static func restoreOutcome(_ outcomes: [SubscriptionAPI.Activation?]) -> RestoreOutcome {
        if outcomes.isEmpty { return .nothingFound }
        if outcomes.contains(.active) { return .activated }
        if outcomes.contains(where: { if case .notNow = $0 { return true } else { return false } }) {
            return .notVerified
        }
        for case .rejected(let reason)? in outcomes { return .rejected(reason) }
        return .otherFamily
    }
}
