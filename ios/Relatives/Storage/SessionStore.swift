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

    /// The `RELATIVES_SESSION` cookie value copied from the web view, or nil when signed out.
    var sessionToken: String? {
        get {
            if !tokenLoaded {
                cachedToken = read(.sessionToken)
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
        if let existing = read(.installationId) { return existing }
        let generated = UUID().uuidString.lowercased()
        write(.installationId, generated)
        return generated
    }

    // MARK: Keychain

    private func query(_ item: Item) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: item.rawValue,
        ]
    }

    private func read(_ item: Item) -> String? {
        var request = query(item)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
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
