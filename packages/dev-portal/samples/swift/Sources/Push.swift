#if canImport(UIKit)
import LoyaltteSDK
import UIKit
import UserNotifications

// region push
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // After configure. Sends delivered / opened / dismissed receipts and tells you where a tap should go.
        Loyaltte.installNotificationHandling { notification, destination in
            if let url = destination { UIApplication.shared.open(url) } // the button's link, else the push's own
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
            DispatchQueue.main.async { application.registerForRemoteNotifications() }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Loyaltte.setPushToken(token) // safe on every launch: an unchanged token sends nothing
    }
}
// endregion
#endif
