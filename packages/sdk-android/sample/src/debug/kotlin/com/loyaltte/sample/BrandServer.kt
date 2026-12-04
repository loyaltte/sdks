package com.loyaltte.sample

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * DEBUG ONLY: a stand-in for YOUR server. In production the identify secret lives on your server, never in the
 * app: the server computes the signature and hands the app { customerId, timestamp, signature }. This fake does
 * it in the debug build so the sample runs with no backend (the secret is the mock server's published fixture).
 */
object BrandServer {
    private const val MOCK_IDENTIFY_SECRET = "lps_mock_identify_secret_0001"
    val available = true

    class Signed(val customerId: String, val timestamp: Long, val signature: String)

    fun signIn(customerId: String, installId: String): Signed {
        val ts = System.currentTimeMillis() / 1000
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(MOCK_IDENTIFY_SECRET.toByteArray(), "HmacSHA256")) }
        val sig = mac.doFinal("$customerId:$ts:$installId".toByteArray()).joinToString("") { "%02x".format(it) }
        return Signed(customerId, ts, sig)
    }
}
