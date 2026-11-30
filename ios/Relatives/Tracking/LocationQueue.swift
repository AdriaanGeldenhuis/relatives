import Foundation
import SQLite3

/// One fix waiting for upload. Port of `QueuedLocationEntity.kt`; column names are the same.
struct QueuedLocation: Equatable {
    var clientEventId = UUID().uuidString.lowercased()
    var lat: Double
    var lng: Double
    var accuracy: Double?
    var altitude: Double?
    var bearing: Double?
    var speed: Double?
    var speedKmh: Double?
    var isMoving = false
    var batteryLevel: Int?
    /// Capture time on the server's clock, milliseconds since 1970 (`TrackingClock.capture`).
    var timestamp: Int64
    var retryCount = 0
    var sent = false
    /// Urgent rows (a boundary crossing, a Wake reply) go first.
    var priority = 0
    var wakeRequestId: String?
    var wakeDeadlineMs: Int64?
    var consentScope: String?
}

/// The offline upload queue, in SQLite. Port of `QueuedLocationDao.kt` and the queue half of
/// `TrackingStore.kt`.
///
/// Readable after the first unlock following a restart, so a locked phone can still upload.
/// Fixes older than a week are the only unsent rows ever discarded, apart from trimming to 300.
/// All calls are serialised on one queue and may be made from any thread.
final class LocationQueue {
    static let maxRows = 300
    static let maxAgeMs: Int64 = 7 * 24 * 60 * 60 * 1000

    private let queue = DispatchQueue(label: "za.co.relatives.app.location-queue")
    private var db: OpaquePointer?
    private let file: String

    /// - Parameter path: nil for the app's own file; tests pass `":memory:"`.
    init(path: String? = nil) {
        file = path ?? Self.defaultPath()
        queue.sync { open() }
    }

    /// Opens the file and creates the table. It fails before the first unlock after a restart,
    /// when iOS has launched the app in the background and the file cannot be read yet; every
    /// later call tries again. Call on `queue`.
    private func open() {
        guard sqlite3_open_v2(file, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else {
            sqlite3_close(db)
            db = nil
            return
        }
        let created = sqlite3_exec(db, """
                CREATE TABLE IF NOT EXISTS queued_locations (
                    client_event_id TEXT PRIMARY KEY NOT NULL,
                    lat REAL NOT NULL, lng REAL NOT NULL,
                    accuracy REAL, altitude REAL, bearing REAL, speed REAL, speed_kmh REAL,
                    is_moving INTEGER NOT NULL DEFAULT 0, battery_level INTEGER,
                    timestamp INTEGER NOT NULL, retry_count INTEGER NOT NULL DEFAULT 0,
                    sent INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0,
                    wake_request_id TEXT, wake_deadline_ms INTEGER, consent_scope TEXT)
                """, nil, nil, nil)
        if created != SQLITE_OK {
            sqlite3_close(db)
            db = nil
        }
    }

    deinit {
        sqlite3_close(db)
    }

    private static func defaultPath() -> String {
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                 attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        let file = folder.appendingPathComponent("tracking_queue.sqlite")
        if !FileManager.default.fileExists(atPath: file.path) {
            FileManager.default.createFile(atPath: file.path, contents: nil,
                                           attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        }
        return file.path
    }

    // MARK: Queue operations (Android `TrackingStore`)

    /// Queues a fix under `scope`, provided consent for that scope still stands before and after
    /// the write (Android `enqueueLocation`). Trims the queue to 300 rows.
    @discardableResult
    func enqueue(_ fix: QueuedLocation, scope: String, currentScope: () -> String?) -> Bool {
        guard currentScope() == scope else { return false }
        var row = fix
        row.consentScope = scope
        guard insert(row) else { return false }
        guard currentScope() == scope else {
            deleteScope(scope)
            return false
        }
        trim(to: Self.maxRows)
        return true
    }

    @discardableResult
    func insert(_ fix: QueuedLocation) -> Bool {
        queue.sync {
            run("""
                INSERT OR REPLACE INTO queued_locations (client_event_id, lat, lng, accuracy, altitude, bearing, speed,
                    speed_kmh, is_moving, battery_level, timestamp, retry_count, sent, priority, wake_request_id,
                    wake_deadline_ms, consent_scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, [.text(fix.clientEventId), .real(fix.lat), .real(fix.lng), .real(fix.accuracy), .real(fix.altitude),
                      .real(fix.bearing), .real(fix.speed), .real(fix.speedKmh), .int(fix.isMoving ? 1 : 0),
                      .int(fix.batteryLevel.map { Int64($0) }), .int(fix.timestamp), .int(Int64(fix.retryCount)),
                      .int(fix.sent ? 1 : 0), .int(Int64(fix.priority)), .text(fix.wakeRequestId),
                      .int(fix.wakeDeadlineMs), .text(fix.consentScope)])
        }
    }

    /// Urgent rows first, then oldest first.
    func unsent(scope: String, limit: Int = 100) -> [QueuedLocation] {
        select("WHERE consent_scope = ? AND sent = 0 ORDER BY priority DESC, timestamp ASC LIMIT ?",
               [.text(scope), .int(Int64(limit))])
    }

    /// The most recently queued unsent row (insertion order, independent of the clock).
    func newestUnsent(scope: String) -> QueuedLocation? {
        select("WHERE consent_scope = ? AND sent = 0 ORDER BY rowid DESC LIMIT 1", [.text(scope)]).first
    }

    func unsent(scope: String, id: String) -> QueuedLocation? {
        select("WHERE consent_scope = ? AND client_event_id = ? AND sent = 0", [.text(scope), .text(id)]).first
    }

    func deleteExpiredWake(now: Int64) {
        write("DELETE FROM queued_locations WHERE wake_deadline_ms IS NOT NULL AND wake_deadline_ms <= ?", [.int(now)])
    }

    func markSent(_ id: String) {
        write("UPDATE queued_locations SET sent = 1 WHERE client_event_id = ?", [.text(id)])
    }

    func incrementRetry(_ id: String) {
        write("UPDATE queued_locations SET retry_count = retry_count + 1 WHERE client_event_id = ?", [.text(id)])
    }

    func deleteSent() {
        write("DELETE FROM queued_locations WHERE sent = 1", [])
    }

    /// Age-based expiry: the only thing besides trimming that discards unsent rows.
    func deleteOlderThan(_ cutoffMs: Int64) {
        write("DELETE FROM queued_locations WHERE timestamp < ?", [.int(cutoffMs)])
    }

    /// Keeps the newest unsent, most urgent rows (Android `trimToMaxSize`).
    func trim(to maxRows: Int) {
        write("""
            DELETE FROM queued_locations WHERE client_event_id IN (
                SELECT client_event_id FROM queued_locations ORDER BY sent DESC, priority ASC, timestamp ASC
                LIMIT MAX(0, (SELECT COUNT(*) FROM queued_locations) - ?))
            """, [.int(Int64(maxRows))])
    }

    func deleteScope(_ scope: String) {
        write("DELETE FROM queued_locations WHERE consent_scope = ?", [.text(scope)])
    }

    func unsentCount(scope: String) -> Int {
        queue.sync {
            var count = 0
            query("SELECT COUNT(*) FROM queued_locations WHERE consent_scope = ? AND sent = 0", [.text(scope)]) { row in
                count = Int(sqlite3_column_int64(row, 0))
            }
            return count
        }
    }

    // MARK: SQLite

    private enum Value {
        case text(String?)
        case real(Double?)
        case int(Int64?)
    }

    private static let columns = """
        client_event_id, lat, lng, accuracy, altitude, bearing, speed, speed_kmh, is_moving, battery_level,
        timestamp, retry_count, sent, priority, wake_request_id, wake_deadline_ms, consent_scope
        """

    private func select(_ clause: String, _ values: [Value]) -> [QueuedLocation] {
        queue.sync {
            var rows: [QueuedLocation] = []
            query("SELECT \(Self.columns) FROM queued_locations \(clause)", values) { row in
                rows.append(QueuedLocation(
                    clientEventId: Self.text(row, 0) ?? "",
                    lat: sqlite3_column_double(row, 1),
                    lng: sqlite3_column_double(row, 2),
                    accuracy: Self.real(row, 3), altitude: Self.real(row, 4), bearing: Self.real(row, 5),
                    speed: Self.real(row, 6), speedKmh: Self.real(row, 7),
                    isMoving: sqlite3_column_int64(row, 8) != 0,
                    batteryLevel: Self.integer(row, 9).map { Int($0) },
                    timestamp: sqlite3_column_int64(row, 10),
                    retryCount: Int(sqlite3_column_int64(row, 11)),
                    sent: sqlite3_column_int64(row, 12) != 0,
                    priority: Int(sqlite3_column_int64(row, 13)),
                    wakeRequestId: Self.text(row, 14),
                    wakeDeadlineMs: Self.integer(row, 15),
                    consentScope: Self.text(row, 16)))
            }
            return rows
        }
    }

    private func write(_ sql: String, _ values: [Value]) {
        queue.sync { _ = run(sql, values) }
    }

    /// Runs one statement; true when it completed. Call on `queue`.
    @discardableResult
    private func run(_ sql: String, _ values: [Value]) -> Bool {
        query(sql, values) { _ in }
    }

    /// Prepares, binds, steps through every row, finalises; true when every step succeeded.
    /// Call on `queue`.
    @discardableResult
    private func query(_ sql: String, _ values: [Value], row: (OpaquePointer) -> Void) -> Bool {
        if db == nil { open() }
        guard let db else { return false }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else { return false }
        defer { sqlite3_finalize(statement) }
        for (index, value) in values.enumerated() {
            let position = Int32(index + 1)
            switch value {
            case .text(let text?):
                sqlite3_bind_text(statement, position, text, -1, Self.transient)
            case .real(let number?):
                sqlite3_bind_double(statement, position, number)
            case .int(let number?):
                sqlite3_bind_int64(statement, position, number)
            case .text(nil), .real(nil), .int(nil):
                sqlite3_bind_null(statement, position)
            }
        }
        var result = sqlite3_step(statement)
        while result == SQLITE_ROW {
            row(statement)
            result = sqlite3_step(statement)
        }
        return result == SQLITE_DONE
    }

    /// SQLite copies bound text at once.
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private static func text(_ row: OpaquePointer, _ column: Int32) -> String? {
        guard sqlite3_column_type(row, column) != SQLITE_NULL, let raw = sqlite3_column_text(row, column) else { return nil }
        return String(cString: raw)
    }

    private static func real(_ row: OpaquePointer, _ column: Int32) -> Double? {
        sqlite3_column_type(row, column) == SQLITE_NULL ? nil : sqlite3_column_double(row, column)
    }

    private static func integer(_ row: OpaquePointer, _ column: Int32) -> Int64? {
        sqlite3_column_type(row, column) == SQLITE_NULL ? nil : sqlite3_column_int64(row, column)
    }
}
