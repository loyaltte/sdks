package com.loyaltte;

import java.util.LinkedHashMap;
import java.util.Map;

/** What your server hands the app or page so it can sign a customer in. Holds no secret. */
public final class SignedIdentity {
    private final String customerId;
    private final long timestamp;
    private final String signature;
    private final String bind;

    SignedIdentity(String customerId, long timestamp, String signature, String bind) {
        this.customerId = customerId;
        this.timestamp = timestamp;
        this.signature = signature;
        this.bind = bind;
    }

    public String getCustomerId() {
        return customerId;
    }

    /** Unix seconds when signed; the server accepts +/- 900 seconds. */
    public long getTimestamp() {
        return timestamp;
    }

    /** Lowercase hex HMAC-SHA256. */
    public String getSignature() {
        return signature;
    }

    /** {@code "install"} when bound to an install id, else null (the older plain form). */
    public String getBind() {
        return bind;
    }

    /** As a JSON-ready map: customer_id, timestamp, signature, bind (null when plain). */
    public Map<String, Object> toMap() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("customer_id", customerId);
        m.put("timestamp", timestamp);
        m.put("signature", signature);
        m.put("bind", bind);
        return m;
    }

    /** As JSON, ready to return from your sign-in endpoint. */
    public String toJson() {
        return Json.write(toMap());
    }

    @Override
    public String toString() {
        return "SignedIdentity{customerId=" + customerId + ", timestamp=" + timestamp + ", bind=" + bind + "}";
    }
}
