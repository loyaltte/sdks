package docs

import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteException
import com.loyaltte.sdk.LoyaltteListener
import com.loyaltte.sdk.PausedReason

// region consent
suspend fun privacyChoices() {
    Loyaltte.setChannelConsent(mapOf("sms" to false)) // the customer's own choice; needs a signed-in customer
    Loyaltte.setPushEnabled(false) // pushes to this install off (works offline)
    Loyaltte.optOut() // pushes off AND the SDK stops collecting events
    Loyaltte.optIn()
}
// endregion

// region listener
fun listen() {
    Loyaltte.setListener(object : LoyaltteListener {
        override fun onError(error: LoyaltteException) { /* background problems, never personal data */ }
        override fun onPaused(reason: PausedReason, paused: Boolean) { /* INVALID_KEY, EVENTS_OFF, PUSH_OFF, OPTED_OUT */ }
        override fun onSessionEnded() { /* ask your server for a new signature and identify again */ }
        override fun onUnsupportedVersion(minSupportedVersion: String?) { /* update the dependency */ }
    })
}
// endregion
