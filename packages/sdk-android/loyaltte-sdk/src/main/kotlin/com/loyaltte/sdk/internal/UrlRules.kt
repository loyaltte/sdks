package com.loyaltte.sdk.internal

import java.net.URI

internal object UrlRules {
    private val LOOPBACK = setOf("10.0.2.2", "localhost", "127.0.0.1", "10.0.3.2")

    /** https only. Plain http is for the emulator reaching your machine, in a debuggable build, and nothing else. */
    fun validateBaseUrl(url: String, debuggable: Boolean, allowLoopbackCleartext: Boolean = debuggable): String {
        val u = try { URI(url.trim()) } catch (e: Exception) { throw IllegalArgumentException("Loyaltte: baseUrl is not a URL.") }
        val host = u.host?.lowercase() ?: throw IllegalArgumentException("Loyaltte: baseUrl needs a host (https://api.loyaltte.com).")
        when (u.scheme?.lowercase()) {
            "https" -> {}
            "http" -> require(allowLoopbackCleartext && host in LOOPBACK) {
                "Loyaltte: baseUrl must be https. (http is accepted only for 10.0.2.2/localhost in a debuggable build.)"
            }
            else -> throw IllegalArgumentException("Loyaltte: baseUrl must be https.")
        }
        require(u.userInfo == null) { "Loyaltte: baseUrl must not carry credentials." }
        val port = if (u.port > 0) ":${u.port}" else ""
        return "${u.scheme.lowercase()}://$host$port"
    }

    /** The key in an app is the publishable one (`lak_`). A secret key (`lyt_`) in an app is a leak. */
    fun validateKey(key: String) {
        require(!key.startsWith("lyt_")) {
            "Loyaltte: that is a SECRET key (lyt_...). Never put it in an app. Use the publishable key (lak_...) from Settings > App push."
        }
        require(Regex("^lak_[A-Za-z0-9_-]{1,200}$").matches(key)) { "Loyaltte: the publishable key starts with lak_ (Settings > App push)." }
    }
}
