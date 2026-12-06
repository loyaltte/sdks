package com.loyaltte;

import java.util.Map;

/** 404: not found, or not in this key's account. */
public class NotFoundException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public NotFoundException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
