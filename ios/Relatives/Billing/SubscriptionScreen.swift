import StoreKit
import SwiftUI
import UIKit

/// What the screen offers below its title. Port of the branches in
/// `SubscriptionActivity.loadBillingAccount`.
enum SubscriptionAvailability: Equatable {
    case signedOut
    case notOwner
    /// The server cannot check App Store purchases yet.
    case unavailable
    /// The plan is active but was bought outside the App Store; selling a second one here would
    /// charge the family twice.
    case managedElsewhere
    /// The plans can be bought; `current` is the active App Store plan, if any.
    case plans(current: String?)

    static func of(_ details: SubscriptionDetails) -> SubscriptionAvailability {
        guard details.familyId != nil else { return .signedOut }
        if details.active && !details.activeThroughAppStore { return .managedElsewhere }
        guard details.canManage else { return .notOwner }
        guard details.accountToken != nil, !details.productIds.isEmpty else { return .unavailable }
        return .plans(current: details.activeThroughAppStore ? details.planCode : nil)
    }
}

/// The subscription screen's state and actions.
@MainActor
final class SubscriptionModel: ObservableObject {
    enum Phase: Equatable {
        case loading
        case failed(String)
        case ready
    }

    @Published private(set) var phase = Phase.loading
    @Published private(set) var details: SubscriptionDetails?
    @Published private(set) var products: [Product] = []
    /// A purchase or restore is running; the buttons wait and the sheet stays up.
    @Published private(set) var busy = false {
        didSet { onBusyChanged?(busy) }
    }
    @Published private(set) var restoring = false
    /// A message for an alert (Android shows these as toasts).
    @Published var notice: String?

    var windowScene: (() -> UIWindowScene?)?
    var onClose: (() -> Void)?
    var onSetUpTracking: (() -> Void)?
    var onOpenLink: ((URL) -> Void)?
    var onBusyChanged: ((Bool) -> Void)?

    private let store: StoreManager
    private var loaded = false

    init(store: StoreManager) {
        self.store = store
    }

    var isActive: Bool { details?.active == true }

    var availability: SubscriptionAvailability? { details.map(SubscriptionAvailability.of) }

    var canRestore: Bool {
        if case .plans = availability { return !busy }
        return false
    }

    /// The text shown instead of the plans.
    var availabilityMessage: String? {
        switch availability {
        case .signedOut: return String(localized: "Sign in again to view plans.")
        case .notOwner: return String(localized: "The family owner manages this subscription.")
        case .unavailable: return String(localized: "App Store plans are temporarily unavailable.")
        case .managedElsewhere:
            return String(localized: "Your family’s plan was bought outside the App Store. Change or cancel it where it was bought.")
        case .plans, nil: return nil
        }
    }

    func loadIfNeeded() async {
        guard !loaded else { return }
        loaded = true
        await load()
    }

    func load() async {
        phase = .loading
        do {
            let details = try await store.details()
            if case .plans = SubscriptionAvailability.of(details) {
                products = (try? await store.products(for: details.productIds)) ?? []
            } else {
                products = []
            }
            self.details = details
            phase = .ready
        } catch PinnedSessionClient.ClientError.signedOut {
            phase = .failed(String(localized: "Sign in to Relatives to view plans."))
        } catch {
            phase = .failed(String(localized: "Could not load subscription details. Check your connection and try again."))
        }
    }

    func buy(_ product: Product) async {
        guard !busy, let scene = windowScene?() else { return }
        busy = true
        let outcome = await store.purchase(product, in: scene)
        busy = false
        switch outcome {
        case .activated:
            notice = String(localized: "Subscription activated.")
            await load()
        case .pending:
            notice = String(localized: "Your purchase is waiting for approval. The plan starts once it is approved.")
        case .cancelled:
            break
        case .rejected(let reason):
            notice = Self.message(forRefusal: reason)
        case .notVerified:
            notice = String(localized: "Could not verify purchase. Try Restore Purchases.")
        case .failed:
            notice = String(localized: "The purchase could not be completed. Please try again.")
        }
    }

    func restore() async {
        guard canRestore else { return }
        busy = true
        restoring = true
        let outcome = await store.restore()
        restoring = false
        busy = false
        switch outcome {
        case .activated:
            notice = String(localized: "Subscription activated.")
            await load()
        case .nothingFound:
            notice = String(localized: "No active subscriptions found")
        case .otherFamily:
            notice = String(localized: "The subscription on this Apple Account belongs to another Relatives family.")
        case .rejected(let reason):
            notice = Self.message(forRefusal: reason)
        case .notVerified:
            notice = String(localized: "Could not restore purchases. Check your connection and try again.")
        }
    }

    func manage() async {
        guard let scene = windowScene?() else { return }
        await store.manage(in: scene)
        // The plan may have changed or been canceled in the sheet.
        await load()
    }

    func open(_ path: String) {
        guard let url = URL(string: AppEnvironment.site.absoluteString + path) else { return }
        onOpenLink?(url)
    }

    nonisolated static func message(forRefusal reason: String) -> String {
        switch reason {
        case "sandbox_purchase_not_allowed":
            return String(localized: "Test purchases cannot activate a family plan.")
        case "revoked":
            return String(localized: "This purchase was refunded or revoked.")
        case SubscriptionAPI.notVerified:
            return String(localized: "This subscription is no longer active.")
        default:
            return String(localized: "This App Store purchase cannot be used for your family.")
        }
    }
}

/// Full-screen sheet for the three monthly plans. Port of `SubscriptionActivity.SubscriptionScreen`,
/// with the details App Review asks for: price per period, automatic renewal, how to cancel,
/// Restore Purchases, and the terms and privacy links.
struct SubscriptionScreen: View {
    @ObservedObject var model: SubscriptionModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    header
                    content
                    footer
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 24)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
            .navigationTitle("Subscription")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { model.onClose?() }
                        .disabled(model.busy)
                }
            }
            .alert(model.notice ?? "", isPresented: noticeShown) {
                Button("OK", role: .cancel) {}
            }
        }
        .task { await model.loadIfNeeded() }
    }

    private var noticeShown: Binding<Bool> {
        Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })
    }

    private var header: some View {
        VStack(spacing: 8) {
            Text(model.isActive ? "Subscription active" : "Choose Your Plan")
                .font(.largeTitle.bold())
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text("Monthly plans renew automatically through the App Store until canceled.")
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            ProgressView("Loading plans…")
                .frame(maxWidth: .infinity, minHeight: 180)
        case .failed(let message):
            VStack(spacing: 12) {
                Text(message)
                    .multilineTextAlignment(.center)
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity, minHeight: 180)
        case .ready:
            ready
        }
    }

    @ViewBuilder
    private var ready: some View {
        if model.isActive {
            Button {
                model.onSetUpTracking?()
            } label: {
                Text("Set up family tracking").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        }
        if let message = model.availabilityMessage {
            Text(message)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        } else if case .plans(let current)? = model.availability {
            if model.products.isEmpty {
                Text("No monthly plans are available in the App Store right now.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(model.products) { product in
                    PlanCard(product: product, isCurrent: product.id == current, hasPlan: current != nil,
                             busy: model.busy) {
                        Task { await model.buy(product) }
                    }
                }
                Text("Payment is charged to your Apple Account when you confirm the purchase. The subscription renews automatically each month at the price shown unless it is canceled at least 24 hours before the end of the current period. Manage or cancel it in your App Store account settings.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.leading)
            }
        }
    }

    private var footer: some View {
        VStack(spacing: 12) {
            Button {
                Task { await model.restore() }
            } label: {
                HStack(spacing: 8) {
                    if model.restoring { ProgressView() }
                    Text("Restore Purchases")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .disabled(!model.canRestore)

            Button {
                Task { await model.manage() }
            } label: {
                Text("Manage App Store Subscriptions").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .disabled(model.busy)

            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { legalLinks }
                VStack(spacing: 8) { legalLinks }
            }
            .font(.footnote)
            .padding(.top, 4)
        }
        .padding(.top, 8)
    }

    @ViewBuilder
    private var legalLinks: some View {
        Button("Terms of Use") { model.open("/legal/?doc=terms") }
        Button("Licence Agreement") { model.open("/legal/?doc=eula") }
        Button("Privacy Policy") { model.open("/legal/privacy.php") }
    }
}

/// One plan: name, price per month, description, and its button.
private struct PlanCard: View {
    let product: Product
    let isCurrent: Bool
    /// The family already has an App Store plan, so the others are a change of plan.
    let hasPlan: Bool
    let busy: Bool
    let action: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(product.displayName)
                    .font(.title3.bold())
                Spacer(minLength: 8)
                if isCurrent {
                    Text("Current plan")
                        .font(.caption.bold())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(Color.accentColor.opacity(0.15)))
                        // The button below already says it.
                        .accessibilityHidden(true)
                }
            }
            Text("\(product.displayPrice) per month")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Color.accentColor)
            if !product.description.isEmpty {
                Text(product.description)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Button(action: action) {
                Text(buttonTitle).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(busy || isCurrent)
            .padding(.top, 8)
        }
        .padding(20)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous)
            .fill(Color(uiColor: .secondarySystemGroupedBackground)))
        .accessibilityElement(children: .contain)
    }

    private var buttonTitle: LocalizedStringKey {
        if isCurrent { return "Current plan" }
        if busy { return "Processing…" }
        return hasPlan ? "Switch to this plan" : "Subscribe"
    }
}
