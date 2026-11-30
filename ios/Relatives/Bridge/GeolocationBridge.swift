import CoreLocation
import WebKit

/// Answers the page's `navigator.geolocation` (see `BridgeScripts.geolocationShim`) from Core
/// Location, with the rules of the Android app (`onGeolocationPermissionsShowPrompt`):
///
/// - only the main frame of the site page on screen, and only the family map or a Home/Weather page;
/// - a request may start only within 5 seconds after the page called `prepareNavigation()` or
///   `prepareWeatherLocation()`; once granted, later requests on the same page load are allowed;
/// - it needs While Using location access, asked for at that moment. This never turns on family
///   sharing.
///
/// The web view's own geolocation is never used, so no extra website prompt appears.
final class GeolocationBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "relativesGeo"

    enum Purpose {
        case navigation, weather
    }

    private struct Request {
        let watch: Bool
        let highAccuracy: Bool
        let maximumAgeMs: Double
        var delivered = false
    }

    weak var host: WebPageHost?
    weak var webView: WKWebView?
    private let permissions: PermissionGate
    private let manager = CLLocationManager()
    private var requests: [Int: Request] = [:]
    private var windowUntil = Date.distantPast
    private var windowPageLoad = -1
    private var grantedPageLoad = -1
    private var paused = false

    init(permissions: PermissionGate) {
        self.permissions = permissions
        super.init()
        manager.delegate = self
    }

    /// Opens the 5-second window. Android `prepareWebNavigation` and `prepareWeatherLocation`.
    func prepare(_ purpose: Purpose) -> Bool {
        guard let host, host.isActive, let page = host.trustedPage else { return false }
        let rightPage = purpose == .navigation ? WebRoutes.isTrackingMap(page) : WebRoutes.isWeatherLocationPage(page)
        guard rightPage else { return false }
        windowUntil = Date().addingTimeInterval(5)
        windowPageLoad = host.pageLoad
        return true
    }

    /// A new page started loading: everything the old page asked for ends.
    func pageChanged() {
        requests.removeAll()
        windowUntil = .distantPast
        grantedPageLoad = -1
        updateLocationUpdates()
    }

    /// The app left the foreground; the page's location requests wait until it returns.
    func pause() {
        paused = true
        updateLocationUpdates()
    }

    func resume() {
        paused = false
        updateLocationUpdates()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String,
              let id = body["id"] as? Int else { return }
        if action == "clear" {
            // Only the main frame's requests are kept, so only the main frame can end one.
            guard message.frameInfo.isMainFrame else { return }
            requests[id] = nil
            updateLocationUpdates()
            return
        }
        guard action == "get" || action == "watch" else { return }
        let request = Request(watch: action == "watch",
                              highAccuracy: body["highAccuracy"] as? Bool ?? false,
                              maximumAgeMs: (body["maximumAge"] as? NSNumber)?.doubleValue ?? 0)

        guard message.frameInfo.isMainFrame,
              let host, let page = host.trustedPage,
              message.frameInfo.securityOrigin.isSameSite(as: page),
              WebRoutes.isTrackingMap(page) || WebRoutes.isWeatherLocationPage(page) else {
            // Answer the frame that asked: request numbers are counted per frame.
            fail(id, code: 1, in: message.frameInfo)
            return
        }
        let pageLoad = host.pageLoad
        let inWindow = Date() < windowUntil && windowPageLoad == pageLoad
        guard grantedPageLoad == pageLoad || inWindow else {
            fail(id, code: 1)
            return
        }
        windowUntil = .distantPast
        permissions.requestForegroundLocation { [weak self] granted in
            guard let self, self.host?.pageLoad == pageLoad else { return }
            guard granted else {
                self.fail(id, code: 1)
                return
            }
            self.grantedPageLoad = pageLoad
            self.requests[id] = request
            self.send(id, ["granted": true])
            self.updateLocationUpdates()
        }
    }

    private func updateLocationUpdates() {
        guard !requests.isEmpty, !paused else {
            manager.stopUpdatingLocation()
            return
        }
        manager.desiredAccuracy = requests.values.contains { $0.highAccuracy }
            ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
        manager.startUpdatingLocation()
    }

    /// Answers one request; `frame` nil is the main frame.
    private func send(_ id: Int, _ result: [String: Any], in frame: WKFrameInfo? = nil) {
        webView?.callAsyncJavaScript("window.__relativesGeoReply(id, result)", arguments: ["id": id, "result": result],
                                     in: frame, in: .page, completionHandler: nil)
    }

    private func fail(_ id: Int, code: Int, in frame: WKFrameInfo? = nil) {
        let message = code == 1 ? "Location permission was denied." : "The position could not be determined."
        send(id, ["code": code, "message": message], in: frame)
    }

    private func failAll(code: Int) {
        let ids = Array(requests.keys)
        requests.removeAll()
        updateLocationUpdates()
        ids.forEach { fail($0, code: code) }
    }

    /// The web API's position fields; unknown values are null.
    static func position(from location: CLLocation) -> [String: Any] {
        [
            "latitude": location.coordinate.latitude,
            "longitude": location.coordinate.longitude,
            "accuracy": location.horizontalAccuracy,
            "altitude": location.verticalAccuracy > 0 ? location.altitude as Any : NSNull() as Any,
            "altitudeAccuracy": location.verticalAccuracy > 0 ? location.verticalAccuracy as Any : NSNull() as Any,
            "heading": location.course >= 0 ? location.course as Any : NSNull() as Any,
            "speed": location.speed >= 0 ? location.speed as Any : NSNull() as Any,
            "timestamp": (location.timestamp.timeIntervalSince1970 * 1000).rounded(),
        ]
    }
}

extension GeolocationBridge: CLLocationManagerDelegate {
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last, location.horizontalAccuracy >= 0 else { return }
        let ageMs = -location.timestamp.timeIntervalSinceNow * 1000
        let position = Self.position(from: location)
        for (id, request) in requests {
            // An older position is used only when the page accepts that age.
            guard request.delivered || ageMs <= max(request.maximumAgeMs, 3000) else { continue }
            send(id, ["position": position])
            if request.watch {
                requests[id]?.delivered = true
            } else {
                requests[id] = nil
            }
        }
        updateLocationUpdates()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // "Location unknown" is temporary; Core Location keeps trying.
        if (error as? CLError)?.code == .denied { failAll(code: 1) }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if (status == .denied || status == .restricted) && !requests.isEmpty { failAll(code: 1) }
    }
}
