import Foundation
#if canImport(UserNotifications)
import UserNotifications

/// A `UNUserNotificationCenterDelegate` that sends Loyaltte's delivered / opened / dismissed receipts and tells your
/// app where a tap should go. Install it once at launch:
///
///     Loyaltte.installNotificationHandling { notification, link in router.open(link) }
///
/// It forwards everything to the delegate you already had (pass it as `forwardingTo`), and for pushes that did not
/// come from Loyaltte it does nothing else.
@available(iOSApplicationExtension, unavailable)
public final class LoyaltteNotificationCenterDelegate: NSObject, UNUserNotificationCenterDelegate {
    public typealias OpenHandler = (_ notification: LoyaltteNotification, _ destination: URL?) -> Void

    private let forward: UNUserNotificationCenterDelegate?
    private let options: UNNotificationPresentationOptions
    private let onOpen: OpenHandler?

    /// - Parameters:
    ///   - forwardingTo: your own delegate, if you have one. It decides how a foreground push is presented.
    ///   - presentationOptions: how a foreground push shows when you forward nowhere (default: banner and sound).
    ///   - onOpen: called on the main queue when the customer taps the push or one of its buttons.
    public init(
        forwardingTo: UNUserNotificationCenterDelegate? = nil,
        presentationOptions: UNNotificationPresentationOptions? = nil,
        onOpen: OpenHandler? = nil
    ) {
        forward = forwardingTo
        options = presentationOptions ?? [.banner, .list, .sound]
        self.onOpen = onOpen
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let info = notification.request.content.userInfo
        if let n = LoyaltteNotification(userInfo: info), !n.isSilent {
            Task { _ = try? await Loyaltte.handleNotificationReceived(info) }
        }
        if let forward, forward.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:willPresent:withCompletionHandler:))) {
            forward.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler)
        } else {
            completionHandler(options)
        }
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        if let n = LoyaltteNotification(userInfo: info) {
            let action = response.actionIdentifier
            if action == UNNotificationDismissActionIdentifier {
                Task { _ = try? await Loyaltte.handleNotificationDismissed(info) }
            } else {
                let buttonId = action == UNNotificationDefaultActionIdentifier ? nil : action
                Task { _ = try? await Loyaltte.handleNotificationOpen(info, action: buttonId) }
                let link = n.safeDestination(forAction: buttonId).flatMap(URL.init(string:))
                DispatchQueue.main.async { [onOpen] in onOpen?(n, link) }
            }
        }
        if let forward, forward.responds(to: #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:didReceive:withCompletionHandler:))) {
            forward.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler)
        } else {
            completionHandler()
        }
    }
}
#endif
