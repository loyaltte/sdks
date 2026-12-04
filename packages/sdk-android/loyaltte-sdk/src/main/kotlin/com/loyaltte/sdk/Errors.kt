package com.loyaltte.sdk

/** Why a call failed. Check [LoyaltteException.code], not the message. */
enum class ErrorCode {
    /** Not set up: call `Loyaltte.init` first. */
    NOT_INITIALIZED,
    /** The call needs a signed-in customer: call `identify` first. */
    NOT_SIGNED_IN,
    /** The session ended (it expired, or the customer signed out elsewhere): ask the brand's server for a new signature and `identify` again. */
    SESSION_ENDED,
    /** No connection (or the request timed out). Online-only calls fail fast; events and receipts wait in the queue. */
    NO_CONNECTION,
    /** The publishable key is wrong or turned off. The SDK stops sending until a config refresh succeeds. */
    INVALID_KEY,
    /** The signature is wrong, stale or for another install, or the install secret is wrong. */
    FORBIDDEN,
    /** The account has this feature switched off. The SDK stops that kind of call until the next config refresh. */
    MODULE_OFF,
    /** The request is invalid (for example a signature older than 15 minutes). */
    VALIDATION,
    /** Signing in is busy or not set up on the account; try again later. */
    CONFLICT,
    /** The server said to slow down (429). The SDK waits for `Retry-After` and retries. */
    RATE_LIMITED,
    /** The server failed (5xx). The SDK retries with backoff. */
    SERVER_ERROR,
    /** Gave up after the retry limit; whatever was waiting stays queued and is tried again later. */
    RETRIES_EXHAUSTED,
    /** An event was dropped before sending (reserved name, too large, ...). */
    EVENT_REJECTED,
    /** Anything else. */
    UNKNOWN,
}

/**
 * Everything the SDK throws or reports.
 *
 * @property code why it failed; branch on this, not on the message.
 * @property status the HTTP status when the server answered, else `null`.
 * @property serverCode the server's own error code (`FORBIDDEN`, `MODULE_OFF`, ...), when it sent one.
 */
class LoyaltteException(
    val code: ErrorCode,
    message: String,
    /** The HTTP status when the server answered, else null. */
    val status: Int? = null,
    /** The server's own error code (`FORBIDDEN`, `MODULE_OFF`, ...), when it sent one. */
    val serverCode: String? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

/** Why the SDK stopped sending something by itself. See [LoyaltteListener.onPaused]. */
enum class PausedReason {
    /** The publishable key was refused (404): nothing is sent until a config refresh works. */
    INVALID_KEY,
    /** Event intake is off for the account (403 MODULE_OFF). Events are kept (up to the queue limit). */
    EVENTS_OFF,
    /** Push registration is off for the account. */
    PUSH_OFF,
    /** The customer opted out in the app ([Loyaltte.optOut]): events are not collected. */
    OPTED_OUT,
}

/** Errors and paused states, delivered on the main thread. Override what you need. */
interface LoyaltteListener {
    /** Something failed in the background (a batch was refused, retries ran out, a session ended...). Never contains personal data. */
    fun onError(error: LoyaltteException) {}

    /** The SDK stopped (`paused = true`) or resumed (`false`) sending something by itself. */
    fun onPaused(reason: PausedReason, paused: Boolean) {}

    /** The session ended: sign the customer in again (see [ErrorCode.SESSION_ENDED]). */
    fun onSessionEnded() {}

    /** This SDK version is below the account's minimum: it keeps working; update the app's dependency. */
    fun onUnsupportedVersion(minSupportedVersion: String?) {}
}
