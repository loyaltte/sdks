package docs

import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.PushProvider

// region hms
// Huawei (HMS) or any other provider: the core SDK has no push dependency.
fun onHuaweiToken(token: String) {
    Loyaltte.setPushToken(token, PushProvider.HMS)
}

fun onPushData(data: Map<String, String>) {
    val n = Loyaltte.handlePush(data) // parses it and records "delivered"; null if it is not Loyaltte's
    if (n != null) { /* draw the notification yourself */ }
}
// endregion
