import Foundation

/// Triggers (zone, driving, movement) that reach the engine before it is sampling. They are
/// merged into one record and run when sampling begins: a boundary capture first, then driving,
/// which already counts as movement. Port of `PendingTrigger.kt`.
struct PendingTrigger: Equatable {
    enum Action: Equatable { case boundary, driving, movement }

    static let empty = PendingTrigger()

    var boundary = false
    var driving = false
    var movement = false

    func merge(_ other: PendingTrigger) -> PendingTrigger {
        PendingTrigger(boundary: boundary || other.boundary,
                       driving: driving || other.driving,
                       movement: movement || other.movement)
    }

    func actions() -> [Action] {
        var list: [Action] = []
        if boundary { list.append(.boundary) }
        if driving {
            list.append(.driving)
        } else if movement {
            list.append(.movement)
        }
        return list
    }
}
