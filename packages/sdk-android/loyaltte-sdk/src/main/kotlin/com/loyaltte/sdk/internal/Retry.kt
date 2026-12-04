package com.loyaltte.sdk.internal

import com.loyaltte.sdk.RemoteConfig
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/**
 * contract/rules/retry.json. Full jitter: random(0, min(max, base * multiplier^(attempt-1))); on 429 and 503 with
 * Retry-After, wait max(Retry-After, jitter), at most an hour.
 */
internal object Retry {
    const val MAX_RETRY_AFTER_MS = 3_600_000L

    fun backoffCeilingMs(config: RemoteConfig, attempt: Int): Long {
        val raw = config.retryBaseMs * config.retryMultiplier.pow((attempt - 1).coerceAtLeast(0))
        return min(config.retryMaxMs.toDouble(), raw).toLong().coerceAtLeast(0)
    }

    /** @param attempt 1 for the first retry. @param retryAfterSeconds the Retry-After header, if any. */
    fun delayMs(
        config: RemoteConfig,
        attempt: Int,
        status: Int?,
        retryAfterSeconds: Long?,
        random: Random,
    ): Long {
        val ceiling = backoffCeilingMs(config, attempt)
        val jitter = if (ceiling <= 0) 0L else random.nextLong(ceiling + 1)
        if (config.honourRetryAfter && retryAfterSeconds != null && (status == 429 || status == 503)) {
            val asked = (retryAfterSeconds.coerceAtLeast(0)).coerceAtMost(MAX_RETRY_AFTER_MS / 1000) * 1000
            return min(MAX_RETRY_AFTER_MS, maxOf(asked, jitter))
        }
        return jitter
    }
}
