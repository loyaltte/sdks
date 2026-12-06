package com.loyaltte;

/**
 * No answer: could not connect, timed out, the connection dropped, or TLS verification failed
 * (code {@code TLS_VERIFICATION_FAILED}, never retried). For a write the request may have been processed.
 */
public class ApiConnectionException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public ApiConnectionException(String message, String code) {
        super(message, 0, code, null, null, null);
    }
}
