import LoyaltteSDK

/// The whole Notification Service Extension: the SDK does the work (picture, buttons, delivered receipt).
/// In a real app pass the App Group and Keychain group you also gave `LoyaltteOptions` in the app.
final class NotificationService: LoyaltteNotificationServiceExtension {
    override var configuration: LoyaltteExtensionConfiguration {
        LoyaltteExtensionConfiguration(appGroup: nil, keychainAccessGroup: nil)
    }
}
