package com.loyaltte;

import java.util.Map;

/** 429: too many requests for this key; see {@link #getRetryAfter()}. */
public class RateLimitException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public RateLimitException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
