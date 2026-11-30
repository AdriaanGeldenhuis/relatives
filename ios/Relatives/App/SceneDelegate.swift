import UIKit

/// The app's one window. Apps built with the iOS 27 SDK must use scenes.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var webViewController: WebViewController?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let controller = WebViewController(services: AppServices.shared)
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        webViewController = controller
        openLinks(connectionOptions.urlContexts)
    }

    /// `relatives://` links while the app is running.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        openLinks(URLContexts)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        webViewController?.sceneDidBecomeActive()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        webViewController?.sceneWillResignActive()
    }

    private func openLinks(_ contexts: Set<UIOpenURLContext>) {
        guard contexts.contains(where: { DeepLink.isSubscription($0.url) }) else { return }
        webViewController?.presentSubscription()
    }
}
