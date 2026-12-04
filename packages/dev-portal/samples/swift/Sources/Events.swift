import LoyaltteSDK

// region track
func trackBrowsing() {
    Loyaltte.track("product_viewed", properties: ["sku": "K-1029", "price": 499.5])
    Loyaltte.track("cart_added", properties: ["sku": "K-1029", "qty": 2])
}
// endregion

// region flush
func sendNow() async {
    await Loyaltte.flush() // sends what is queued now; returns when done or gave up
}
// endregion
