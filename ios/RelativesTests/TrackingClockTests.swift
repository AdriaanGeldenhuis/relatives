import XCTest
@testable import Relatives

/// Port of `TrackingClockTest.kt`, plus the iOS capture-time rule.
final class TrackingClockTests: XCTestCase {
    private var monotonic: Int64 = 0
    private var wall: Int64 = 0
    private var clock: TrackingClock!

    override func setUp() {
        super.setUp()
        monotonic = 0
        wall = 0
        clock = TrackingClock(monotonic: { [unowned self] in self.monotonic }, wall: { [unowned self] in self.wall })
    }

    func testASlowReplyDoesNotMoveAClockThatAgreesWithIt() {
        clock.observe(serverMs: 1_000_000, sentMonotonic: 500, receivedMonotonic: 600)
        let before = clock.epochAt(10_000)
        // Sent at 9.3 s, answered after 2.7 s; the server's time falls inside that window.
        clock.observe(serverMs: 1_009_000, sentMonotonic: 9_300, receivedMonotonic: 12_000)
        XCTAssertEqual(clock.epochAt(10_000), before)
    }

    func testAClockAheadOfTheServerIsPulledBackAndNeverLeadsIt() throws {
        clock.observe(serverMs: 1_000_000, sentMonotonic: 500, receivedMonotonic: 600)
        clock.observe(serverMs: 1_005_000, sentMonotonic: 10_000, receivedMonotonic: 10_100)
        XCTAssertEqual(clock.epochAt(10_100), 1_005_000)
        XCTAssertLessThanOrEqual(try XCTUnwrap(clock.epochAt(10_000)), 1_005_000)
    }

    func testAClockBehindTheServerIsMovedForward() {
        clock.observe(serverMs: 1_000_000, sentMonotonic: 500, receivedMonotonic: 600)
        clock.observe(serverMs: 1_020_000, sentMonotonic: 10_000, receivedMonotonic: 10_100)
        XCTAssertEqual(clock.epochAt(10_100), 1_020_000)
    }

    func testAnAnswerWithoutASendTimeReanchors() {
        clock.observe(serverMs: 1_000_000, sentMonotonic: 500, receivedMonotonic: 600)
        clock.observe(serverMs: 1_002_000, sentMonotonic: 0, receivedMonotonic: 1_700)
        XCTAssertEqual(clock.epochAt(1_700), 1_002_000)
    }

    func testOnIPhoneLiveFixesAreKeptASampleApart() {
        // Core Location delivers about one fix a second; the server asked for one per sample.
        XCTAssertTrue(TrackingMotion.liveSampleGate(lastQueuedMs: nil, fixMs: 1_000, sampleMs: 5_000))
        XCTAssertFalse(TrackingMotion.liveSampleGate(lastQueuedMs: 10_000, fixMs: 13_000, sampleMs: 5_000))
        XCTAssertFalse(TrackingMotion.liveSampleGate(lastQueuedMs: 10_000, fixMs: 14_499, sampleMs: 5_000))
        XCTAssertTrue(TrackingMotion.liveSampleGate(lastQueuedMs: 10_000, fixMs: 14_500, sampleMs: 5_000))
        XCTAssertTrue(TrackingMotion.liveSampleGate(lastQueuedMs: 10_000, fixMs: 15_000, sampleMs: 5_000))
    }

    func testLiveFixesAreKeptAboutHalfASampleApart() {
        let second: Int64 = 1_000
        XCTAssertTrue(TrackingMotion.liveGate(lastQueuedMs: nil, fixMs: 5 * second, sampleMs: 5_000))
        XCTAssertTrue(TrackingMotion.liveGate(lastQueuedMs: 5 * second, fixMs: 7 * second + second / 2, sampleMs: 5_000))
        XCTAssertFalse(TrackingMotion.liveGate(lastQueuedMs: 5 * second, fixMs: 7 * second, sampleMs: 5_000))
        XCTAssertFalse(TrackingMotion.liveGate(lastQueuedMs: 5 * second, fixMs: 4 * second, sampleMs: 5_000))
    }

    func testAFixIsStampedOnTheServerClock() {
        // The phone's clock runs 5 minutes fast; the server anchor corrects it.
        monotonic = 100_000
        wall = 2_000_300_000
        clock.observe(serverMs: 2_000_000_000, sentMonotonic: 99_900, receivedMonotonic: 100_000)
        // A fix the phone stamped 4 seconds ago.
        XCTAssertEqual(clock.capture(fixWallMs: wall - 4_000), 2_000_000_000 - 4_000)
        monotonic += 1_000
        wall += 1_000
        XCTAssertEqual(clock.now(), 2_000_001_000)
    }

    func testWithoutAnAnchorTheFixKeepsThePhoneStamp() {
        wall = 1_700_000_000_000
        XCTAssertEqual(clock.capture(fixWallMs: wall - 2_000), wall - 2_000)
        XCTAssertEqual(clock.now(), wall)
    }

    func testASavedAnchorIsRestoredOnlyWhenNoneIsSet() {
        let saved = TrackingClock.Anchor(epochMs: 5_000_000, monotonicMs: 1_000)
        clock.restore(saved)
        XCTAssertEqual(clock.anchor, saved)
        clock.restore(TrackingClock.Anchor(epochMs: 9, monotonicMs: 9))
        XCTAssertEqual(clock.anchor, saved)
    }
}
