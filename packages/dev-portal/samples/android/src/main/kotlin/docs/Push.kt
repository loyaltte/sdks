package docs

import android.app.Activity
import android.os.Bundle
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.fcm.LoyaltteFcm

// region fcm-service
class MyService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = LoyaltteFcm.onNewToken(token)

    override fun onMessageReceived(message: RemoteMessage) {
        if (!LoyaltteFcm.onMessageReceived(this, message)) {
            // not Loyaltte's: handle your own push here
        }
    }
}
// endregion

// region fcm-launch
class LauncherActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val deepLink: String? = LoyaltteFcm.handleIntent(this, intent) // records "opened"
        if (deepLink != null) { /* navigate to it */ }
    }
}
// endregion

// region permission
fun onNotificationPermissionAnswered() {
    Loyaltte.refreshPushPermission() // tells Loyaltte whether this phone can be reached
}
// endregion
