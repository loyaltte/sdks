package com.loyaltte;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** HMAC-SHA256 helpers shared by identity signing and webhook verification. */
final class Crypto {
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private Crypto() {}

    static String hmacSha256Hex(String secret, byte[] message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] out = mac.doFinal(message);
            char[] hex = new char[out.length * 2];
            for (int i = 0; i < out.length; i++) {
                hex[i * 2] = HEX[(out[i] >> 4) & 0xf];
                hex[i * 2 + 1] = HEX[out[i] & 0xf];
            }
            return new String(hex);
        } catch (NoSuchAlgorithmException | InvalidKeyException e) {
            throw new IllegalStateException("HmacSHA256 is unavailable", e);
        }
    }
}
