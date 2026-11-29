import Foundation

/// Reads server JSON the way the Android app's helpers do (`text`, `number` and `flag` in
/// `TrackingTransport.kt`), so both apps accept and reject the same values.
///
/// Android reads every primitive as text first: a JSON number gives its digits, a boolean gives
/// `true` or `false`, a string gives itself. `number` then accepts whole numbers only and `flag`
/// accepts only `true` and `false`, from either a JSON boolean or a string.
extension Dictionary where Key == String, Value == Any {
    func text(_ key: String) -> String? {
        JSONValues.text(self[key])
    }

    /// A whole number (Android `toLongOrNull`): `30` and `"30"` are 30; `30.5` and `"x"` are nil.
    func number(_ key: String) -> Int64? {
        text(key).flatMap { Int64($0) }
    }

    /// A decimal number (Android `toDoubleOrNull`).
    func decimal(_ key: String) -> Double? {
        text(key).flatMap { Double($0) }.flatMap { $0.isFinite ? $0 : nil }
    }

    /// `true` or `false` only (Android `toBooleanStrictOrNull`).
    func flag(_ key: String) -> Bool? {
        switch text(key) {
        case "true": return true
        case "false": return false
        default: return nil
        }
    }

    /// A nested object, or nil.
    func object(_ key: String) -> [String: Any]? {
        self[key] as? [String: Any]
    }
}

enum JSONValues {
    /// A JSON primitive as text; nil for null, arrays and objects.
    static func text(_ value: Any?) -> String? {
        switch value {
        case let string as String:
            return string
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() { return number.boolValue ? "true" : "false" }
            if CFNumberIsFloatType(number as CFNumber) { return String(number.doubleValue) }
            return String(number.int64Value)
        default:
            return nil
        }
    }

    /// A coordinate inside a JSON array (Android `asDouble`): a number or numeric text.
    static func double(_ value: Any?) -> Double? {
        if let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() {
            return number.doubleValue.isFinite ? number.doubleValue : nil
        }
        return (value as? String).flatMap { Double($0) }.flatMap { $0.isFinite ? $0 : nil }
    }

    /// Parses a JSON object from bytes, or nil.
    static func object(from data: Data) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}
