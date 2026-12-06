package com.loyaltte;

import java.util.Map;

/** 403: the key lacks the permission ({@code getFields().get("scope")} names it), or the plan lacks the feature. */
public class PermissionDeniedException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public PermissionDeniedException(String message, int status, String code, Map<String, Object> fields, String requestId, Long retryAfter) {
        super(message, status, code, fields, requestId, retryAfter);
    }
}
