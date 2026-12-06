package com.loyaltte;

import java.util.Map;

/** 401: no key, or the key is revoked, expired or mistyped. */
public class AuthenticationException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public AuthenticationException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
