import Foundation

/// A family live session lease as the server describes it. Port of `LeaseInfo` in `LiveLease.kt`.
struct LeaseInfo: Equatable {
    static let defaultSampleMs: Int64 = 5_000
    private static let idPattern = "^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$"

    let id: String
    let remainingMs: Int64
    let sampleMs: Int64
    let joinable: Bool

    static func isSessionId(_ value: String) -> Bool {
        value.range(of: idPattern, options: .regularExpression) != nil
    }

    static func from(_ json: [String: Any]?) -> LeaseInfo? {
        guard let json, let id = json.text("id"), isSessionId(id) else { return nil }
        return LeaseInfo(
            id: id,
            remainingMs: clamp(json.number("remaining_ms") ?? 0, 0, 75_000),
            // A server that sends no sample_ms cannot store fixes every few seconds sensibly.
            sampleMs: clamp(json.number("sample_ms") ?? json.number("pulse_ms") ?? 30_000, 2_000, 30_000),
            joinable: json.flag("joinable") ?? true)
    }
}

/// What one successful upload reply says about the family session. `hasFamilyKey` is false for
/// servers that do not report `family_live` (or sent something unreadable).
struct LiveReply {
    let sentAt: Int64
    let hasFamilyKey: Bool
    let family: LeaseInfo?
    let pulsedId: String?
    let pulseLease: LeaseInfo?
}

/// The phone's view of the family live session. Port of `LiveLease.kt`: plain code with an
/// injected monotonic clock, so the rules are unit-tested. The engine acts on the returned
/// `Decision`.
final class LiveLease {
    enum Decision: Equatable { case noChange, join, renew, switchSession, end, refused, checkStatus }

    /// A start push opens a short lease until the server confirms it.
    static let provisionalMs: Int64 = 45_000
    /// Without any successful server answer, the phone keeps sampling this long past its lease.
    static let giveUpMs: Int64 = 120_000
    /// The same for a lease no server answer has confirmed yet (a start push), so an offline
    /// phone stops sooner.
    static let unconfirmedGiveUpMs: Int64 = 30_000

    private let clock: () -> Int64

    private(set) var id: String?
    private(set) var sampleMs = LeaseInfo.defaultSampleMs
    private(set) var confirmed = false
    private(set) var giveUpAt: Int64 = 0
    private var adoptedAt = Int64.min
    /// When the phone last left a session; older answers cannot bring it back.
    private var endedAt = Int64.min

    init(clock: @escaping () -> Int64) {
        self.clock = clock
    }

    var active: Bool { id != nil }

    func clear() {
        if id != nil { endedAt = clock() }
        id = nil
        sampleMs = LeaseInfo.defaultSampleMs
        confirmed = false
        giveUpAt = 0
        adoptedAt = Int64.min
    }

    func givenUp(now: Int64? = nil) -> Bool {
        active && (now ?? clock()) >= giveUpAt
    }

    /// A start push may open a lease, but never extends or replaces one.
    func fromPush(_ sessionId: String) -> Decision {
        if id == sessionId { return .noChange }
        if active { return .checkStatus }
        adopt(LeaseInfo(id: sessionId, remainingMs: Self.provisionalMs, sampleMs: LeaseInfo.defaultSampleMs, joinable: true),
              confirmed: false, at: clock())
        return .join
    }

    func fromReply(_ reply: LiveReply) -> Decision {
        let current = id
        // An answer to a request sent before the current lease was adopted cannot end or replace it.
        let stale = current != nil && reply.sentAt < adoptedAt
        if reply.hasFamilyKey {
            let family = reply.family
            guard let current else {
                if let family, family.joinable, reply.sentAt >= endedAt {
                    adopt(family, confirmed: true, at: reply.sentAt)
                    return .join
                }
                return .noChange
            }
            guard let family else { return stale ? .noChange : .end }
            if family.id == current {
                if !stale { renew(family) }
                return reply.pulsedId == current && reply.pulseLease == nil ? .refused : .renew
            }
            if stale { return .noChange }
            if family.joinable {
                adopt(family, confirmed: true, at: reply.sentAt)
                return .switchSession
            }
            return .end
        }
        // A server without family_live: only a check-in reply about the current session counts.
        guard let current, reply.pulsedId == current, !stale else { return .noChange }
        if let pulse = reply.pulseLease, pulse.id == current {
            renew(pulse)
            return .renew
        }
        return .checkStatus
    }

    /// `session_status.php` reports the session (or nil when there is none).
    func fromStatus(sentAt: Int64, lease: LeaseInfo?) -> Decision {
        let current = id
        let stale = current != nil && sentAt < adoptedAt
        guard let lease else { return current == nil || stale ? .noChange : .end }
        guard let current else {
            if lease.joinable && sentAt >= endedAt {
                adopt(lease, confirmed: true, at: sentAt)
                return .join
            }
            return .noChange
        }
        if lease.id == current {
            if !stale { renew(lease) }
            return .renew
        }
        if stale { return .noChange }
        if lease.joinable {
            adopt(lease, confirmed: true, at: sentAt)
            return .switchSession
        }
        return .end
    }

    /// `at` is when the answer that started this lease was requested (or now, for a push).
    private func adopt(_ lease: LeaseInfo, confirmed: Bool, at: Int64) {
        id = lease.id
        adoptedAt = at
        renew(lease, confirmed: confirmed)
    }

    private func renew(_ lease: LeaseInfo, confirmed: Bool = true) {
        sampleMs = lease.sampleMs
        giveUpAt = clock() + lease.remainingMs + (confirmed ? Self.giveUpMs : Self.unconfirmedGiveUpMs)
        self.confirmed = confirmed
    }
}
