import XCTest
@testable import Relatives

/// Port of `LiveLeaseTest.kt`.
final class LiveLeaseTests: XCTestCase {
    private var now: Int64 = 1_000_000
    private var lease: LiveLease!
    private let first = "11111111-1111-4111-8111-111111111111"
    private let second = "22222222-2222-4222-8222-222222222222"

    override func setUp() {
        super.setUp()
        now = 1_000_000
        lease = LiveLease { [unowned self] in self.now }
    }

    private func info(_ id: String, remaining: Int64 = 60_000, joinable: Bool = true, sample: Int64 = 5_000) -> LeaseInfo {
        LeaseInfo(id: id, remainingMs: remaining, sampleMs: sample, joinable: joinable)
    }

    private func reply(_ family: LeaseInfo?, pulsed: String? = nil, pulse: LeaseInfo? = nil,
                       sentAt: Int64? = nil, key: Bool = true) -> LiveReply {
        LiveReply(sentAt: sentAt ?? now, hasFamilyKey: key, family: family, pulsedId: pulsed, pulseLease: pulse)
    }

    private func json(_ text: String) -> [String: Any] {
        JSONValues.object(from: Data(text.utf8))!
    }

    func testAStartPushOpensAShortLeaseAndNeverExtendsIt() {
        XCTAssertEqual(lease.fromPush(first), .join)
        XCTAssertFalse(lease.confirmed)
        // An offline phone that got the push stops 30 s after the provisional lease, not two minutes.
        XCTAssertEqual(lease.giveUpAt, now + LiveLease.provisionalMs + LiveLease.unconfirmedGiveUpMs)
        let giveUp = lease.giveUpAt
        now += 10_000
        XCTAssertEqual(lease.fromPush(first), .noChange)
        XCTAssertEqual(lease.giveUpAt, giveUp)
        XCTAssertEqual(lease.fromPush(second), .checkStatus)
        XCTAssertEqual(lease.id, first)
        // The first server answer confirms it and grants the full allowance.
        XCTAssertEqual(lease.fromReply(reply(info(first, remaining: 40_000))), .renew)
        XCTAssertTrue(lease.confirmed)
        XCTAssertEqual(lease.giveUpAt, now + 40_000 + LiveLease.giveUpMs)
    }

    func testTheFamilySessionInAnyReplyJoinsRenewsAndEnds() {
        XCTAssertEqual(lease.fromReply(reply(info(first, joinable: false))), .noChange)
        XCTAssertEqual(lease.fromReply(reply(info(first, sample: 3_000))), .join)
        XCTAssertTrue(lease.confirmed)
        XCTAssertEqual(lease.sampleMs, 3_000)
        now += 5_000
        XCTAssertEqual(lease.fromReply(reply(info(first, remaining: 20_000), pulsed: first, pulse: info(first))), .renew)
        XCTAssertEqual(lease.giveUpAt, now + 20_000 + LiveLease.giveUpMs)
        XCTAssertEqual(lease.fromReply(reply(nil)), .end)
    }

    func testADifferentSessionIsFollowedOnlyWhileSomeoneIsWatching() {
        _ = lease.fromReply(reply(info(first)))
        now += 1
        XCTAssertEqual(lease.fromReply(reply(info(second))), .switchSession)
        XCTAssertEqual(lease.id, second)
        now += 1
        XCTAssertEqual(lease.fromReply(reply(info(first, joinable: false))), .end)
    }

    func testARefusedCheckInKeepsThePhoneInTheSession() {
        _ = lease.fromReply(reply(info(first)))
        now += 5_000
        XCTAssertEqual(lease.fromReply(reply(info(first), pulsed: first, pulse: nil)), .refused)
        XCTAssertEqual(lease.id, first)
        XCTAssertFalse(lease.givenUp())
    }

    func testAnAnswerSentBeforeTheLeaseWasAdoptedCannotEndOrReplaceIt() {
        let sentEarlier = now
        now += 100
        _ = lease.fromPush(first)
        XCTAssertEqual(lease.fromReply(reply(nil, sentAt: sentEarlier)), .noChange)
        XCTAssertEqual(lease.fromReply(reply(info(second), sentAt: sentEarlier)), .noChange)
        XCTAssertEqual(lease.fromStatus(sentAt: sentEarlier, lease: nil), .noChange)
        XCTAssertEqual(lease.id, first)
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: nil), .end)
    }

    func testAnOlderServerEndsTheSessionOnlyAfterAStatusCheck() {
        _ = lease.fromPush(first)
        XCTAssertEqual(lease.fromReply(reply(nil, key: false)), .noChange)
        XCTAssertEqual(lease.fromReply(reply(nil, pulsed: first, pulse: info(first), key: false)), .renew)
        XCTAssertTrue(lease.confirmed)
        XCTAssertEqual(lease.fromReply(reply(nil, pulsed: first, pulse: nil, key: false)), .checkStatus)
        XCTAssertEqual(lease.id, first)
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: nil), .end)
    }

    func testSessionStatusJoinsAndFollowsANewSession() {
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(first)), .join)
        now += 1
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(first)), .renew)
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(second)), .switchSession)
        XCTAssertEqual(lease.id, second)
    }

    func testAnAnswerSentBeforeTheSessionEndedCannotBringItBack() {
        let statusSent = now
        _ = lease.fromReply(reply(info(first)))
        now += 1_000
        XCTAssertEqual(lease.fromReply(reply(nil)), .end)
        lease.clear()
        now += 1_000
        XCTAssertEqual(lease.fromStatus(sentAt: statusSent, lease: info(first)), .noChange)
        XCTAssertEqual(lease.fromReply(reply(info(first), sentAt: statusSent)), .noChange)
        XCTAssertNil(lease.id)
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(first)), .join)
    }

    func testSessionStatusDoesNotJoinASessionNobodyIsWatching() {
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(first, joinable: false)), .noChange)
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(first)), .join)
        now += 1
        XCTAssertEqual(lease.fromStatus(sentAt: now, lease: info(second, joinable: false)), .end)
    }

    func testWithoutAnyServerAnswerThePhoneGivesUpAfterTheGrace() {
        _ = lease.fromReply(reply(info(first, remaining: 30_000)))
        now += 30_000 + LiveLease.giveUpMs - 1
        XCTAssertFalse(lease.givenUp())
        now += 1
        XCTAssertTrue(lease.givenUp())
        lease.clear()
        XCTAssertNil(lease.id)
        XCTAssertFalse(lease.givenUp())
    }

    func testLeaseValuesFromTheServerAreClamped() throws {
        let parsed = try XCTUnwrap(LeaseInfo.from(json(#"{"id":"\#(first)","remaining_ms":999999,"sample_ms":100,"joinable":false}"#)))
        XCTAssertEqual(parsed.remainingMs, 75_000)
        XCTAssertEqual(parsed.sampleMs, 2_000)
        XCTAssertFalse(parsed.joinable)
        XCTAssertNil(LeaseInfo.from(json(#"{"id":"not-a-session"}"#)))
        // An older server sends pulse_ms and no sample_ms.
        XCTAssertEqual(LeaseInfo.from(json(#"{"id":"\#(first)","remaining_ms":5000,"pulse_ms":30000}"#))?.sampleMs, 30_000)
    }
}
