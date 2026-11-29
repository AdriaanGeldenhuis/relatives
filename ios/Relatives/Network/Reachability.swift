import Foundation
import Network

/// Whether the phone has a network path. `unknown` until the first report, which arrives
/// shortly after launch; the app treats `unknown` as online.
final class Reachability {
    enum Status {
        case unknown, online, offline
    }

    private(set) var status: Status = .unknown
    var onChange: ((Status) -> Void)?

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "za.co.relatives.app.reachability")

    func start() {
        monitor.pathUpdateHandler = { [weak self] path in
            let status: Status = path.status == .satisfied ? .online : .offline
            DispatchQueue.main.async {
                self?.update(status)
            }
        }
        monitor.start(queue: queue)
    }

    private func update(_ newStatus: Status) {
        guard newStatus != status else { return }
        status = newStatus
        onChange?(newStatus)
    }
}
