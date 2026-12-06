package com.loyaltte;

import java.util.Map;

/** 400 or 422: an invalid field, parameter or header; {@link #getFields()} names each one. */
public class ValidationException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public ValidationException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
