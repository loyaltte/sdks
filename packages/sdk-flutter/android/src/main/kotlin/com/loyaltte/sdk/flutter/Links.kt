package com.loyaltte.sdk.flutter

import java.net.URI

/**
 * A push or an inbox message carries any string as its link, so only two kinds are ever handed to Dart: an `https` page,
 * or a link one of THIS app's activities handles ([isOwnLink]) under a scheme that is not a web, file or intent scheme.
 * The canonical form is returned, never the raw string. Pictures must be `https`.
 */
internal class LinkPolicy(private val isOwnLink: (String) -> Boolean) {
    fun safe(link: String?): String? {
        if (link.isNullOrBlank() || link.any { it <= ' ' || it == '\u007f' }) return null
        val uri = try { URI(link) } catch (_: Exception) { return null }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme == "https") return if (!uri.host.isNullOrEmpty()) uri.toString() else null
        if (scheme in NEVER) return null
        return uri.toString().takeIf { isOwnLink(it) }
    }

    /** A picture address: `https` only. */
    fun image(url: String?): String? = url?.takeIf { safe(it) != null && it.startsWith("https", ignoreCase = true) }

    private companion object {
        val NEVER = setOf("http", "file", "content", "intent", "javascript", "data", "tel", "sms", "mailto", "market", "android-app", "blob", "ftp")
    }
}
