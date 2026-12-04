package com.loyaltte.sdk.fcm

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Add to your manifest when you have no FirebaseMessagingService of your own:
 *
 * ```xml
 * <service android:name="com.loyaltte.sdk.fcm.LoyaltteMessagingService" android:exported="false">
 *   <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>
 * </service>
 * ```
 *
 * Extend it to add your own handling for pushes that aren't Loyaltte's.
 */
open class LoyaltteMessagingService : FirebaseMessagingService() {
    /**
     * Gives Loyaltte the new FCM token.
     *
     * @param token the new token.
     */
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        LoyaltteFcm.onNewToken(token)
    }

    /**
     * Records the `delivered` receipt for a Loyaltte push and shows it when the app is in the foreground.
     *
     * @param message the message FCM delivered.
     */
    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        LoyaltteFcm.onMessageReceived(this, message)
    }
}
