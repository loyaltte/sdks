package docs

import com.loyaltte.sdk.ErrorCode
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteException

/** What YOUR server returns when the app asks it to sign a customer in with Loyaltte. */
data class SignedIn(val customerId: String, val signature: String, val timestamp: Long)

interface MyBackend {
    /** Your own endpoint: it signs `customerId:timestamp:installId` with the identify secret. */
    suspend fun signInWithLoyaltte(installId: String): SignedIn
}

// region sign-in
suspend fun signCustomerIn(backend: MyBackend): Boolean {
    val signed = backend.signInWithLoyaltte(installId = Loyaltte.installId)
    return try {
        Loyaltte.identify(signed.customerId, signed.signature, signed.timestamp).signedIn
    } catch (e: LoyaltteException) {
        when (e.code) {
            ErrorCode.FORBIDDEN -> false // bad, stale (> 15 min) or borrowed signature
            ErrorCode.NO_CONNECTION -> false // sign-in is online-only: try again later
            else -> throw e
        }
    }
}
// endregion

// region sign-out
suspend fun signCustomerOut() {
    Loyaltte.signOut() // the local session is gone at once, even offline
}
// endregion
