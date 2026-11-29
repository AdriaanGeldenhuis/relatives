import Foundation
import WebKit

/// Keeps the native copy of the session cookie in step with the web view.
/// Port of `syncNativeSession` and `clearNativeSession` in the Android `MainActivity`.
///
/// The web view owns the login. After each page load, on every return to the app, and when the
/// cookie store changes, this reads `RELATIVES_SESSION` and stores it in the Keychain. A
/// different value first clears everything bound to the old sign-in.
final class SessionCookieSync: NSObject {
    private let cookieStore: WKHTTPCookieStore
    private let sessionStore: SessionStore
    private let preferences: Preferences
    private var generation = 0

    /// Called after the native session was cleared, with whether one existed.
    var onSessionCleared: ((_ hadSession: Bool) -> Void)?
    /// Called after a new session value was stored.
    var onSessionStarted: (() -> Void)?
    /// The page on screen, used when the cookie store reports a change.
    var currentPage: (() -> URL?)?

    init(cookieStore: WKHTTPCookieStore, sessionStore: SessionStore, preferences: Preferences) {
        self.cookieStore = cookieStore
        self.sessionStore = sessionStore
        self.preferences = preferences
        super.init()
        cookieStore.add(self)
    }

    /// Reads the cookie for the host of `pageURL`. Does nothing for other sites.
    func sync(pageURL: URL?) {
        guard let pageURL, WebRoutes.isTrusted(pageURL), let host = pageURL.host()?.lowercased() else { return }
        generation += 1
        let request = generation
        cookieStore.getAllCookies { [weak self] cookies in
            guard let self, request == self.generation else { return }
            self.apply(Self.sessionValue(in: cookies, host: host))
        }
    }

    /// Forgets everything bound to the current sign-in.
    func clearNativeSession() {
        let hadSession = sessionStore.sessionToken != nil
        sessionStore.sessionToken = nil
        preferences.clearSession()
        onSessionCleared?(hadSession)
    }

    private func apply(_ value: String?) {
        guard sessionStore.sessionToken != value else { return }
        clearNativeSession()
        sessionStore.sessionToken = value
        if value != nil { onSessionStarted?() }
    }

    /// The session cookie for `host`, when it has an accepted value and has not expired.
    static func sessionValue(in cookies: [HTTPCookie], host: String, now: Date = Date()) -> String? {
        let cookie = cookies.first { cookie in
            cookie.name == AppEnvironment.sessionCookieName
                && domain(cookie.domain, matches: host)
                && (cookie.expiresDate.map { $0 > now } ?? true)
        }
        guard let value = cookie?.value,
              value.range(of: AppEnvironment.sessionCookiePattern, options: .regularExpression) != nil else { return nil }
        return value
    }

    /// A host-only cookie matches its own host; a domain cookie (".relatives.co.za") also
    /// matches the hosts below it.
    static func domain(_ domain: String, matches host: String) -> Bool {
        let domain = domain.lowercased()
        if domain == host { return true }
        guard domain.hasPrefix(".") else { return false }
        return host == String(domain.dropFirst()) || host.hasSuffix(domain)
    }
}

extension SessionCookieSync: WKHTTPCookieStoreObserver {
    func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
        sync(pageURL: currentPage?())
    }
}
