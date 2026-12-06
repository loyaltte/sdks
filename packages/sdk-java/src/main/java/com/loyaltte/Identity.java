package com.loyaltte;

import java.nio.charset.StandardCharsets;
import java.time.Instant;

/**
 * Signing a customer in: your server signs with the identify secret (lps_..., Settings &gt; App push); the app or
 * page only passes the values on. Never put the identify secret in an app or a page.
 */
public final class Identity {
    private Identity() {}

    /** Plain (older SDKs): HMAC-SHA256 of {@code "<customer_id>:<timestamp>"}, signed now. */
    public static SignedIdentity sign(String secret, String customerId) {
        return sign(secret, customerId, null, null);
    }

    /** Install-bound (use this): HMAC-SHA256 of {@code "<customer_id>:<timestamp>:<install_id>"}, signed now. */
    public static SignedIdentity sign(String secret, String customerId, String installId) {
        return sign(secret, customerId, installId, null);
    }

    /**
     * @param secret your identify secret
     * @param customerId your own customer id (or the customer's mobile number); signed as UTF-8 bytes
     * @param installId the install id the app sends; null for the older plain form
     * @param timestamp Unix seconds; null for now
     * @throws ValidationException (code {@code INVALID_ARGUMENT}) when {@code installId} contains {@code ':'},
     *     the separator of the signed parts. A {@code customerId} may contain {@code ':'}.
     */
    public static SignedIdentity sign(String secret, String customerId, String installId, Long timestamp) {
        if (secret == null || secret.isEmpty()) throw new IllegalArgumentException("secret must be your identify secret (lps_...)");
        if (customerId == null || customerId.isEmpty()) throw new IllegalArgumentException("customerId must be a non-empty string");
        if (installId != null && installId.isEmpty()) {
            throw new IllegalArgumentException("installId must be non-empty, or null for the older plain form");
        }
        // ':' joins the parts: an install id that holds one could make a signature fit two different (customer, install) pairs.
        if (installId != null && installId.indexOf(':') >= 0) {
            throw ValidationException.invalid("installId must not contain ':' (it separates the signed parts)", "install_id", "invalid");
        }
        long ts = timestamp == null ? Instant.now().getEpochSecond() : timestamp;
        String text = installId != null ? customerId + ":" + ts + ":" + installId : customerId + ":" + ts;
        String signature = Crypto.hmacSha256Hex(secret, text.getBytes(StandardCharsets.UTF_8));
        return new SignedIdentity(customerId, ts, signature, installId != null ? "install" : null);
    }
}
