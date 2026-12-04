package com.loyaltte.sample

/** Release builds have no fake: call your own backend here (see the README, "Sign the customer in"). */
object BrandServer {
    val available = false

    class Signed(val customerId: String, val timestamp: Long, val signature: String)

    fun signIn(customerId: String, installId: String): Signed =
        throw UnsupportedOperationException("Ask your own server to sign $customerId for install $installId.")
}
