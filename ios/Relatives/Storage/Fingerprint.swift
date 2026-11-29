import CryptoKit
import Foundation

/// Base64 of the SHA-256 of a string's UTF-8 bytes. Same output as the Android
/// `PreferencesManager.fingerprint`, so a value can be compared across code bases.
enum Fingerprint {
    static func of(_ value: String) -> String {
        Data(SHA256.hash(data: Data(value.utf8))).base64EncodedString()
    }
}
