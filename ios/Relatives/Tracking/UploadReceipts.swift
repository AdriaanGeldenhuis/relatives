import Foundation

/// Which queued fixes an upload reply settled. Port of `UploadReceipts` in
/// `LocationUploadWorker.kt`: a result counts only when its index points at a sent fix, its
/// `client_event_id` (when present) matches that fix, and its status is final.
enum UploadReceipts {
    static let finalStates: Set<String> = ["stored", "duplicate", "skipped", "error"]

    /// - Parameters:
    ///   - ids: the `client_event_id` of each fix, in the order sent.
    ///   - results: the reply's `results` array.
    /// - Returns: client event id → final status.
    static func acknowledged(ids: [String], results: [Any]?) -> [String: String] {
        var accepted: [String: String] = [:]
        for element in results ?? [] {
            guard let result = element as? [String: Any],
                  let index = result.number("index"), index >= 0, index < Int64(ids.count) else { continue }
            let id = ids[Int(index)]
            if let returned = result.text("client_event_id"), returned != id { continue }
            if let status = result.text("status"), finalStates.contains(status) {
                accepted[id] = status
            }
        }
        return accepted
    }
}
