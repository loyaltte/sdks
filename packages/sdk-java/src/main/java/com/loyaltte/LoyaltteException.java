package com.loyaltte;

import java.util.Collections;
import java.util.Map;

/** Base class of every error this SDK raises about a call. Never carries the secret key. */
public class LoyaltteException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int status;
    private final String code;
    private final transient Map<String, Object> fields;
    private final String requestId;
    private final Long retryAfter;
    private volatile String idempotencyKey;

    public LoyaltteException(String message) {
        this(message, 0, null, null, null, null);
    }

    public LoyaltteException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message);
        this.status = status;
        this.code = code;
        this.fields = fields == null ? Collections.<String, Object>emptyMap() : Collections.unmodifiableMap(fields);
        this.requestId = requestId;
        this.retryAfter = retryAfter;
    }

    /** HTTP status, or 0 when there was no answer (connection errors) or the error is not about an HTTP call. */
    public int getStatus() {
        return status;
    }

    /** The API's machine-readable error code (e.g. {@code MODULE_OFF}), or null. */
    public String getCode() {
        return code;
    }

    /** Field-level details (validation errors; for 403, {@code scope} names the missing permission). Never null. */
    public Map<String, Object> getFields() {
        return fields;
    }

    public String getRequestId() {
        return requestId;
    }

    /** Seconds the API asked you to wait (Retry-After), or null. */
    public Long getRetryAfter() {
        return retryAfter;
    }

    /**
     * On bills and returns: the Idempotency-Key the call used. After an error, retry with this same key
     * ({@code bills().create(body, e.getIdempotencyKey())}) so the write cannot be recorded twice.
     */
    public String getIdempotencyKey() {
        return idempotencyKey;
    }

    void setIdempotencyKey(String key) {
        this.idempotencyKey = key;
    }

    @Override
    public String toString() {
        StringBuilder sb = new StringBuilder(getClass().getSimpleName()).append(": ").append(getMessage());
        if (status != 0) {
            sb.append(" (HTTP ").append(status);
            if (code != null) sb.append(", ").append(code);
            sb.append(')');
        } else if (code != null) {
            sb.append(" (").append(code).append(')');
        }
        if (requestId != null) sb.append(" [request ").append(requestId).append(']');
        return sb.toString();
    }
}
