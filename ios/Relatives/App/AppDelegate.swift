import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let services = AppServices.shared
        // Before launch finishes, so a tapped alert that launched the app reaches the presenter.
        services.notifications.install()
        services.push.onRegistered = { NotificationPermission.requestOnceAfterSignIn(services.preferences) }
        services.push.configure()
        // Sharing that is switched on resumes at every launch. Phase 5d adds the launches iOS
        // makes in the background for location.
        services.tracking.restoreIfEnabled()
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default Configuration",
                                                 sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    // MARK: Push

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        AppServices.shared.push.apnsTokenReceived(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        AppServices.shared.push.apnsRegistrationFailed(error)
    }

    /// Background pushes (`content-available`): Wake and family live start.
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        AppServices.shared.push.receivedBackgroundPush(userInfo)
        completionHandler(.noData)
    }
}
