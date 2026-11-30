import UIKit
import WebKit

/// Saves chat attachments. Port of `chooseChatAttachmentDestination` and the save launcher in
/// the Android `MainActivity`.
///
/// Only `/messages/api/media.php?…&download=1`, requested from a chat page, is downloaded. The
/// file goes to a temporary folder, then the Files export sheet lets the person choose where to
/// keep it. Every other download is refused, as on Android.
final class DownloadCoordinator: NSObject {
    private let sessionStore: SessionStore

    /// Shows the export sheet.
    weak var presenter: UIViewController?
    /// Called with true when a file was saved, false when saving failed. Not called when the
    /// person cancels the sheet.
    var onResult: ((Bool) -> Void)?

    private var download: WKDownload?
    private var binding: String?
    private var folder: URL?
    private var file: URL?
    private var exporting = false

    init(sessionStore: SessionStore) {
        self.sessionStore = sessionStore
        super.init()
    }

    /// Whether `url`, requested while `page` is on screen, may be downloaded now.
    func mayDownload(_ url: URL?, from page: URL?) -> Bool {
        download == nil && !exporting
            && WebRoutes.isChatAttachment(url)
            && WebRoutes.isMessagesPage(page)
            && sessionStore.sessionBinding != nil
    }

    /// Takes over a download the web view started after `mayDownload` allowed it.
    func begin(_ newDownload: WKDownload) {
        guard download == nil, !exporting, let current = sessionStore.sessionBinding else {
            newDownload.cancel(nil)
            return
        }
        download = newDownload
        binding = current
        newDownload.delegate = self
    }

    /// A response the web view cannot show, or one the server marks as an attachment.
    static func isAttachment(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse,
              let disposition = http.value(forHTTPHeaderField: "Content-Disposition") else { return false }
        return disposition.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment")
    }

    /// The Android rules: slashes and control characters become "_", at most 240 characters,
    /// "Attachment" when nothing is left. A leading dot would hide the file, so it is replaced too.
    static func safeFilename(_ suggested: String) -> String {
        let mapped = suggested.map { character -> Character in
            let isControl = character.unicodeScalars.contains { scalar in
                scalar.value < 0x20 || (0x7F...0x9F).contains(scalar.value)
            }
            return character == "/" || character == "\\" || isControl ? "_" : character
        }
        var name = String(String(mapped).trimmingCharacters(in: .whitespacesAndNewlines).prefix(240))
        if name.hasPrefix(".") { name = "_" + name.dropFirst() }
        return name.isEmpty ? "Attachment" : name
    }

    private func finish(saved: Bool?) {
        // A failed destination is followed by a failure callback; report the outcome once.
        guard download != nil || exporting || folder != nil else { return }
        if let folder { try? FileManager.default.removeItem(at: folder) }
        download = nil
        binding = nil
        folder = nil
        file = nil
        exporting = false
        if let saved { onResult?(saved) }
    }

    private func presentExport(of file: URL) {
        guard let presenter, presenter.viewIfLoaded?.window != nil else {
            finish(saved: false)
            return
        }
        var top = presenter
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        exporting = true
        top.present(picker, animated: true)
        // UIKit silently drops a presentation it cannot make, and no delegate call follows. Without
        // this the export would never end and later downloads would be refused.
        DispatchQueue.main.async { [weak self, weak picker] in
            if picker?.presentingViewController == nil { self?.finish(saved: false) }
        }
    }
}

extension DownloadCoordinator: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            completionHandler(nil)
            finish(saved: false)
            return
        }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("Downloads", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            completionHandler(nil)
            finish(saved: false)
            return
        }
        let file = folder.appendingPathComponent(Self.safeFilename(suggestedFilename), isDirectory: false)
        self.folder = folder
        self.file = file
        completionHandler(file)
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest,
                  decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(WebRoutes.isTrusted(request.url) ? .allow : .cancel)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file else {
            finish(saved: false)
            return
        }
        self.download = nil
        // The person may have signed out or switched account while the file was loading.
        guard let binding, binding == sessionStore.sessionBinding else {
            finish(saved: false)
            return
        }
        presentExport(of: file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        finish(saved: false)
    }
}

extension DownloadCoordinator: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(saved: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(saved: nil)
    }
}
