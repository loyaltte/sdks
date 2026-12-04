#if canImport(UserNotifications) && !os(macOS)
import Foundation
// region nse
import LoyaltteSDK

final class NotificationService: LoyaltteNotificationServiceExtension {
    override var configuration: LoyaltteExtensionConfiguration {
        LoyaltteExtensionConfiguration(
            appGroup: "group.com.acme.app", // the same App Group you pass to the app, see below
            keychainAccessGroup: "TEAMID.com.acme.shared")
    }
}
// endregion

// region nse-app-options
func configureWithSharedGroups() throws {
    var options = LoyaltteOptions()
    options.appGroup = "group.com.acme.app"
    options.keychainAccessGroup = "TEAMID.com.acme.shared"
    try Loyaltte.configure(
        publishableKey: "lak_…", baseURL: URL(string: "https://api.loyaltte.com")!, options: options)
}
// endregion
#endif
