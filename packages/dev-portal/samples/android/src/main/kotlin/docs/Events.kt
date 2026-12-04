package docs

import com.loyaltte.sdk.Loyaltte

// region track
fun onProductViewed() {
    Loyaltte.track("product_viewed", mapOf("sku" to "K-1", "price" to 499))
}

fun onCartAdded() {
    Loyaltte.track("cart_added", mapOf("sku" to "K-1", "qty" to 2))
}
// endregion

// region flush
suspend fun sendNow() {
    Loyaltte.flush() // sends what is queued now; returns when done or gave up
}
// endregion
