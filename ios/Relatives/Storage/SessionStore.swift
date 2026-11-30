import Foundation
import Security

/// Secrets kept in the Keychain: the native copy of the session cookie and the installation id.
///
/// Items are readable after the first unlock following a restart, so background work can
/// upload while the phone is locked, and never leave this device.
final class SessionStore {
    private enum Item: String {
        case sessionToken = "session_token"
        case installationId = "device_uuid"
    }

    private let service = "za.co.relatives.app"
    private var cachedToken: String?
    private var tokenLoaded = false
    private var cachedInstallationId: String?

    private enum Stored {
        case value(String)
        case missing
        /// The Keychain could not be read (locked since the restart, or an error): not an answer.
        case unavailable
    }

    /// The `RELATIVES_SESSION` cookie value copied from the web view, or nil when signed out.
    var sessionToken: String? {
        get {
            if !tokenLoaded {
                switch read(.sessionToken) {
                case .value(let token):
                    cachedToken = token
                case .missing:
                    cachedToken = nil
                case .unavailable:
                    // Not remembered: the Keychain is asked again once it can be read.
                    return nil
                }
                tokenLoaded = true
            }
            return cachedToken
        }
        set {
            if let newValue {
                write(.sessionToken, newValue)
            } else {
                delete(.sessionToken)
            }
            cachedToken = newValue
            tokenLoaded = true
        }
    }

    /// A fingerprint of the current sign-in. Work started under one sign-in checks it before
    /// it finishes, so it never completes for a different account.
    var sessionBinding: String? { sessionToken.map(Fingerprint.of) }

    /// Stable id of this installation (lowercase UUID). The server binds push tokens, Wake
    /// requests and live sessions to it.
    var installationId: String {
        if let cachedInstallationId { return cachedInstallationId }
        let generated = UUID().uuidString.lowercased()
        switch read(.installationId) {
        case .value(let existing):
            cachedInstallationId = existing
            return existing
        case .missing:
            write(.installationId, generated)
            cachedInstallationId = generated
            return generated
        case .unavailable:
            // Locked: a throwaway id for this call only. Nothing is stored, and nothing can be
            // uploaded without the session, which is unreadable too.
            return generated
        }
    }

    /// True before the first unlock after a restart, when the Keychain cannot be read yet. iOS can
    /// launch the app in the background in that state (a location event); the settings in user
    /// defaults cannot be read then either, so nothing may be concluded from their absence.
    var isLocked: Bool {
        if case .unavailable = read(.installationId) { return true }
        if case .unavailable = read(.sessionToken) { return true }
        return false
    }

    // MARK: Keychain

    private func query(_ item: Item) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: item.rawValue,
        ]
    }

    private func read(_ item: Item) -> Stored {
        var request = query(item)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return .missing }
        guard status == errSecSuccess, let data = result as? Data,
              let text = String(data: data, encoding: .utf8) else { return .unavailable }
        return .value(text)
    }

    private func write(_ item: Item, _ value: String) {
        let attributes: [String: Any] = [
            kSecValueData as String: Data(value.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query(item) as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let newItem = query(item).merging(attributes) { _, new in new }
            SecItemAdd(newItem as CFDictionary, nil)
        }
    }

    private func delete(_ item: Item) {
        SecItemDelete(query(item) as CFDictionary)
    }
}
