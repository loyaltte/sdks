package com.loyaltte;

import java.util.Map;

/** 409: e.g. a bill number already used for a different bill, or an Idempotency-Key reused with another body. */
public class ConflictException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public ConflictException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
