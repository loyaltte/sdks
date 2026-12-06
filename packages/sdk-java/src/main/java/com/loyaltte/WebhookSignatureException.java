package com.loyaltte;

/** A webhook did not verify (or its body is not a JSON object). Reply 400 and do not process it. */
public class WebhookSignatureException extends LoyaltteException {
    private static final long serialVersionUID = 1L;

    public WebhookSignatureException(String message, String code) {
        super(message, 0, code, null, null, null);
    }
}
