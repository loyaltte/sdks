package com.loyaltte;

import java.util.Map;

/** 5xx (or an unexpected status or a body that is not JSON): the API failed. */
public class ApiException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public ApiException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
