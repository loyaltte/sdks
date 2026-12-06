package com.loyaltte;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Verifying webhooks: {@code Loyaltte-Signature: t=<unix time>,v1=<hex>[,v1=<hex>]}. The signature is hex
 * HMAC-SHA256, keyed with the signing secret (whsec_...), of {@code "<t>."} followed by the RAW body bytes exactly as
 * received (before any JSON parsing).
 */
public final class Webhook {
    /** Default replay window, in seconds, applied both ways. */
    public static final long DEFAULT_TOLERANCE = 300;

    private Webhook() {}

    /** Verify with one secret, the default tolerance and the current time. */
    public static boolean verify(String secret, String header, byte[] rawBody) {
        return verify(Collections.singletonList(secret), header, rawBody, DEFAULT_TOLERANCE, null);
    }

    /** As {@link #verify(String, String, byte[])} for a body held as text (encoded as UTF-8). */
    public static boolean verify(String secret, String header, String rawBody) {
        return verify(secret, header, rawBody == null ? null : rawBody.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * True only when a {@code v1} matches (constant time) and {@code t} is within {@code toleranceSeconds} of now,
     * both ways. Pass several secrets during a rotation: any match is enough. A malformed header is false, never an
     * exception.
     *
     * @param now Unix seconds, or null for the current time
     */
    public static boolean verify(Collection<String> secrets, String header, byte[] rawBody, long toleranceSeconds, Long now) {
        if (header == null || rawBody == null || secrets == null) return false;
        List<String> usable = new ArrayList<>();
        for (String s : secrets) if (s != null && !s.isEmpty()) usable.add(s);
        if (usable.isEmpty()) return false;
        long[] t = new long[1];
        List<String> sigs = new ArrayList<>();
        if (!parse(header, t, sigs)) return false;
        long current = now == null ? Instant.now().getEpochSecond() : now;
        if (Math.abs(current - t[0]) > toleranceSeconds) return false;
        ByteArrayOutputStream signed = new ByteArrayOutputStream(rawBody.length + 24);
        byte[] prefix = (t[0] + ".").getBytes(StandardCharsets.US_ASCII);
        signed.write(prefix, 0, prefix.length);
        signed.write(rawBody, 0, rawBody.length);
        byte[] message = signed.toByteArray();
        boolean matched = false;
        for (String secret : usable) { // no early exit: the work does not depend on which one matches
            byte[] expected = Crypto.hmacSha256Hex(secret, message).getBytes(StandardCharsets.US_ASCII);
            for (String candidate : sigs) {
                if (MessageDigest.isEqual(expected, candidate.getBytes(StandardCharsets.UTF_8))) matched = true;
            }
        }
        return matched;
    }

    /** Verify (one secret, default tolerance), then return the decoded event; throws on failure. */
    public static Map<String, Object> constructEvent(String secret, String header, byte[] rawBody) {
        return constructEvent(Collections.singletonList(secret), header, rawBody, DEFAULT_TOLERANCE, null);
    }

    /** As {@link #constructEvent(String, String, byte[])} for a body held as text (encoded as UTF-8). */
    public static Map<String, Object> constructEvent(String secret, String header, String rawBody) {
        return constructEvent(secret, header, rawBody == null ? null : rawBody.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Verify, then return the decoded event.
     *
     * @throws WebhookSignatureException when verification fails or the body is not a JSON object
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> constructEvent(Collection<String> secrets, String header, byte[] rawBody, long toleranceSeconds, Long now) {
        if (!verify(secrets, header, rawBody, toleranceSeconds, now)) {
            throw new WebhookSignatureException("Webhook signature verification failed.", "INVALID_SIGNATURE");
        }
        Object event;
        try {
            String text = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(rawBody))
                    .toString();
            event = Json.parse(text);
        } catch (CharacterCodingException | Json.ParseException e) {
            throw new WebhookSignatureException("Webhook body is not valid JSON.", "INVALID_PAYLOAD");
        }
        if (!(event instanceof Map)) throw new WebhookSignatureException("Webhook body is not a JSON object.", "INVALID_PAYLOAD");
        return (Map<String, Object>) event;
    }

    private static boolean parse(String header, long[] tOut, List<String> sigs) {
        boolean haveT = false;
        for (String piece : header.split(",", -1)) {
            String p = piece.trim();
            int eq = p.indexOf('=');
            if (eq < 0) return false;
            String key = p.substring(0, eq);
            String value = p.substring(eq + 1);
            if (key.equals("t")) {
                if (haveT || value.isEmpty() || value.length() > 15 || !isAsciiDigits(value)) return false;
                tOut[0] = Long.parseLong(value);
                haveT = true;
            } else if (key.equals("v1")) {
                sigs.add(value);
            }
        }
        return haveT && !sigs.isEmpty();
    }

    private static boolean isAsciiDigits(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }
}
