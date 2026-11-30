import Foundation

/// The one way native code talks to the server. Port of the Android `pinnedSessionHttp`:
/// no cookie jar and no redirects. Every request carries the session cookie explicitly, so the
/// web view stays the only owner of the cookie and a request is tied to the sign-in it was
/// started under.
final class PinnedSessionClient: NSObject, URLSessionTaskDelegate {
    struct Reply {
        let status: Int
        let data: Data

        var isSuccess: Bool { (200...299).contains(status) }

        /// The body as a JSON object, or nil when it is not one.
        var json: [String: Any]? {
            (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
    }

    enum ClientError: Error {
        case signedOut
        case invalidResponse
    }

    private let sessionStore: SessionStore
    /// Made in `init`, not lazily: requests start from several tasks at once.
    private var session: URLSession!

    init(sessionStore: SessionStore) {
        self.sessionStore = sessionStore
        super.init()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    /// Sends one request to a site path such as `/tracking/api/batch.php`.
    /// - Parameters:
    ///   - cookie: the session cookie to send; defaults to the current one.
    ///   - json: a JSON object body; sent as POST when present.
    func send(path: String, method: String? = nil, json: [String: Any]? = nil,
              cookie: String? = nil, timeout: TimeInterval = 8) async throws -> Reply {
        guard let cookieValue = cookie ?? sessionStore.sessionToken else { throw ClientError.signedOut }
        guard let url = URL(string: AppEnvironment.site.absoluteString + path) else { throw ClientError.invalidResponse }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method ?? (json == nil ? "GET" : "POST")
        request.setValue("\(AppEnvironment.sessionCookieName)=\(cookieValue)", forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let json {
            request.httpBody = try JSONSerialization.data(withJSONObject: json)
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ClientError.invalidResponse }
        return Reply(status: http.statusCode, data: data)
    }

    // A redirect is returned to the caller as it is, never followed.
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
