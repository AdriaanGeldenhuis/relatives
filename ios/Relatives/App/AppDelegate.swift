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
        // Before any purchase can be made: renewals, approvals and purchases left unfinished
        // arrive here.
        services.store.listen()
        BackgroundWork.register { task in services.tracking.backgroundRefresh(task) }
        // Sharing that is switched on resumes at every launch, also when iOS launches the app in
        // the background for a significant change, a visit or a zone. Core Location keeps a
        // relaunched app's sessions for only a few seconds, so this runs before launch ends.
        services.tracking.restoreIfEnabled()
        return true
    }

    func applicationProtectedDataDidBecomeAvailable(_ application: UIApplication) {
        AppServices.shared.tracking.phoneUnlocked()
    }

    func applicationWillTerminate(_ application: UIApplication) {
        AppServices.shared.tracking.appWillTerminate()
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
        AppServices.shared.push.receivedBackgroundPush(userInfo, completion: completionHandler)
    }
}
