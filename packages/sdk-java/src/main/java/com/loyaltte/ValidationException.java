package com.loyaltte;

import java.util.Map;

/**
 * 400 or 422: an invalid field, parameter or header; {@link #getFields()} names each one. Also thrown, with status 0 and
 * code {@code INVALID_ARGUMENT}, when the SDK refuses an argument before sending anything.
 */
public class ValidationException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public ValidationException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }

    /** A local refusal of an argument: no request was made (status 0, code INVALID_ARGUMENT, one field named). */
    static ValidationException invalid(String message, String field, String reason) {
        Map<String, Object> fields = new java.util.LinkedHashMap<>();
        fields.put(field, reason);
        return new ValidationException(message, 0, "INVALID_ARGUMENT", fields, null, null);
    }
}
