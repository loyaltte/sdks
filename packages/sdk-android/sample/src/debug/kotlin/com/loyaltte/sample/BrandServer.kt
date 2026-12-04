package com.loyaltte.sample

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * DEBUG ONLY: a stand-in for YOUR server. In production the identify secret lives on your server, never in the
 * app: the server computes the signature and hands the app { customerId, timestamp, signature }. This fake does
 * it in the debug build so the sample runs with no backend (by default the mock server's published fixture; see sample/build.gradle.kts for a real one).
 */
object BrandServer {
    private val IDENTIFY_SECRET = BuildConfig.LOYALTTE_IDENTIFY_SECRET
    val available = true

    class Signed(val customerId: String, val timestamp: Long, val signature: String)

    fun signIn(customerId: String, installId: String): Signed {
        val ts = System.currentTimeMillis() / 1000
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(IDENTIFY_SECRET.toByteArray(), "HmacSHA256")) }
        val sig = mac.doFinal("$customerId:$ts:$installId".toByteArray()).joinToString("") { "%02x".format(it) }
        return Signed(customerId, ts, sig)
    }
}
