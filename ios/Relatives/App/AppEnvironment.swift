import Foundation

/// Fixed values shared by the whole app. Mirrors the constants at the top of the Android
/// `MainActivity` so the two apps stay easy to compare.
enum AppEnvironment {
    static let site = URL(string: "https://www.relatives.co.za")!
    static let home = URL(string: "https://www.relatives.co.za/home/")!
    /// Saved for play without a network by the game's own service worker.
    static let rumblejack = URL(string: "https://www.relatives.co.za/games/rumblejack/")!
    static let trustedHosts: Set<String> = ["www.relatives.co.za", "relatives.co.za"]

    // Page paths the app treats specially.
    static let homePaths: Set<String> = ["/", "/home", "/home/", "/home/index.php"]
    static let rumblejackPaths: Set<String> = ["/games/rumblejack", "/games/rumblejack/", "/games/rumblejack/index.php"]
    static let weatherLocationPaths: Set<String> = homePaths
        .subtracting(["/"])
        .union(["/weather", "/weather/", "/weather/index.php"])
    static let mapPaths: Set<String> = ["/tracking/app", "/tracking/app/", "/tracking/app/index.php"]
    static let chatPaths: Set<String> = ["/messages", "/messages/", "/messages/index.php"]
    static let chatFilePath = "/messages/api/media.php"
    static let logoutPath = "/logout.php"

    // The PHP session cookie, and the only values the app accepts for it.
    static let sessionCookieName = "RELATIVES_SESSION"
    static let sessionCookiePattern = "^[A-Za-z0-9,-]{16,256}$"

    /// Replaces the web view's default last user-agent token (`Mobile/15E148`), so that
    /// token is kept in front. The server recognises the app by `RelativesIOS/`.
    static let userAgentSuffix = "Mobile/15E148 RelativesIOS/1"

    /// Three web content crashes inside this window send the app to Home instead of
    /// reloading the page that keeps crashing.
    static let crashLoopWindow: TimeInterval = 60
    static let crashLoopLimit = 3

    static var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }
}

extension String {
    /// True when the whole string matches `pattern` (Kotlin's `Regex.matches`). Plain
    /// `range(of:options:)` is not enough for a check: `$` also matches just before a final line
    /// break, so `"5\n"` would pass as digits.
    func matchesFully(_ pattern: String) -> Bool {
        range(of: pattern, options: .regularExpression) == startIndex..<endIndex
    }
}
