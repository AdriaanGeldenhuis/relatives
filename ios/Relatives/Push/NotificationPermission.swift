import UIKit
import UserNotifications

/// The notification permission, as the notification settings page uses it. Port of
/// `requestNotificationPermission`, `openNotificationSettings` and `canShowMessageAlerts` in
/// the Android `MainActivity`. Push registration itself is `PushManager`.
enum NotificationPermission {
    private static let enabledStates: [UNAuthorizationStatus] = [.authorized, .provisional, .ephemeral]

    /// Whether alerts may be shown, answered on the main thread.
    static func isEnabled(_ completion: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let enabled = enabledStates.contains(settings.authorizationStatus)
            DispatchQueue.main.async { completion(enabled) }
        }
    }

    /// Asks the first time; afterwards opens the app's notification settings.
    static func requestOrOpenSettings() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let undecided = settings.authorizationStatus == .notDetermined
            DispatchQueue.main.async {
                if undecided {
                    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
                } else {
                    openSettings()
                }
            }
        }
    }

    /// Asks once, after the first sign-in has registered this phone for push, while the app is on
    /// screen. Later the **Enable** button on the notification settings page asks or opens Settings.
    static func requestOnceAfterSignIn(_ preferences: Preferences) {
        guard !preferences.notificationPrompted, UIApplication.shared.applicationState == .active else { return }
        preferences.notificationPrompted = true
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            DispatchQueue.main.async {
                UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
            }
        }
    }

    static func openSettings() {
        guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}
