package com.loyaltte;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

class IdentityWebhookTest {
    static final String SECRET = "lps_contract_test_secret_0000000000";

    /** Independent HMAC-SHA256 hex, straight from the spec. */
    static String hmac(String secret, byte[] msg) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        StringBuilder sb = new StringBuilder();
        for (byte b : mac.doFinal(msg)) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    // vectors copied from packages/sdk-spec/contract/rules/identity.json
    @Test
    void contractVectors() {
        Object[][] v = {
            {"KAV-1029", 1794000000L, "inst_3f2a9c1d7b", "9de614c3865cbd87ada19fa2842b8eb90be17bf9c58e9be582b7a700860edcbd",
                "b0391e59f35f679f6bf9e574927855340e09c584ea994da5c3b5b0bdd812747d"},
            {"9876500001", 1794000123L, "inst_abcdefgh01", "b2e2ffef2428aa6a94c5b39e43055bba378c64028e55ba22d577ccf08d0b067f",
                "d89303904d2da1b2c8de3cdd4a9930920b8dc04e9b08db9d4f67098f6fccb904"},
            {"\u00c5sa/\u00fc \u65e5\u672c", 1794000999L, "inst_unicode0001",
                "d8a9c3bf9bb81797ec3be3a310d2215dbd466a6a4bbf3af34884892d07b3c93c",
                "4fddbe6c9e2555c9774eb8f04260e1477078290d021888f975df428f3b93c7e8"},
            {"gid://shopify/Customer/7012345678901", 1794001500L, "inst_gid0000001",
                "adf2ef2b9da6931da12da023f70c2f5aeec97377c62c5177a5326a1b591278e0",
                "2557b6917d3e3fcb61b5e335477ddf0c704727253452cfb4e6d0063a8c7a4834"},
        };
        for (Object[] x : v) {
            SignedIdentity plain = Identity.sign(SECRET, (String) x[0], null, (Long) x[1]);
            assertEquals(x[3], plain.getSignature());
            assertNull(plain.getBind());
            SignedIdentity bound = Identity.sign(SECRET, (String) x[0], (String) x[2], (Long) x[1]);
            assertEquals(x[4], bound.getSignature());
            assertEquals("install", bound.getBind());
            assertEquals(x[1], bound.getTimestamp());
            assertEquals(x[0], bound.toMap().get("customer_id"));
        }
    }

    // refusals copied from packages/sdk-spec/contract/rules/identity.json
    @Test
    void signRefusesAColonInTheInstallIdOnly() {
        Object[][] refusals = {
            {"KAV-1029", 1794000000L, "inst:3f2a9c1d7b"},
            {"a", 1794000000L, "1794000000:b"},
        };
        for (Object[] r : refusals) {
            ValidationException e = assertThrows(ValidationException.class,
                () -> Identity.sign(SECRET, (String) r[0], (String) r[2], (Long) r[1]));
            assertEquals("INVALID_ARGUMENT", e.getCode());
            assertEquals("invalid", e.getFields().get("install_id"));
            assertFalse(e.getMessage().contains(SECRET));
        }
    }

    @Test
    void signDefaultsToNowAndValidates() {
        long before = System.currentTimeMillis() / 1000;
        SignedIdentity s = Identity.sign(SECRET, "c1", "inst_12345678");
        assertTrue(s.getTimestamp() >= before && s.getTimestamp() <= before + 5);
        assertThrows(IllegalArgumentException.class, () -> Identity.sign("", "c1"));
        assertThrows(IllegalArgumentException.class, () -> Identity.sign(SECRET, ""));
        assertThrows(IllegalArgumentException.class, () -> Identity.sign(SECRET, "c1", ""));
        assertFalse(s.toString().contains(SECRET));
    }

    // ---- webhooks: expected values computed in-test from the spec ("<t>." + raw body) -----------------------

    static final String WH = "whsec_test_fake_000000";
    static final long NOW = 1794000000L;

    static String header(String secret, long t, byte[] body) throws Exception {
        byte[] prefix = (t + ".").getBytes(StandardCharsets.US_ASCII);
        byte[] msg = new byte[prefix.length + body.length];
        System.arraycopy(prefix, 0, msg, 0, prefix.length);
        System.arraycopy(body, 0, msg, prefix.length, body.length);
        return "t=" + t + ",v1=" + hmac(secret, msg);
    }

    static boolean verify(String secret, String header, byte[] body, long now) {
        return Webhook.verify(Collections.singletonList(secret), header, body, 300, now);
    }

    @Test
    void webhookValidAndNonAscii() throws Exception {
        byte[] body = "{\"type\":\"bill.created\"}".getBytes(StandardCharsets.UTF_8);
        assertTrue(verify(WH, header(WH, NOW, body), body, NOW));
        byte[] uni = "{\"name\":\"\u00c5sa \u65e5\u672c \ud83d\ude00\"}".getBytes(StandardCharsets.UTF_8);
        assertTrue(verify(WH, header(WH, NOW, uni), uni, NOW));
        // header with spaces after the commas
        assertTrue(verify(WH, header(WH, NOW, body).replace(",", ", "), body, NOW));
    }

    @Test
    void webhookRejections() throws Exception {
        byte[] body = "{\"a\":1}".getBytes(StandardCharsets.UTF_8);
        String h = header(WH, NOW, body);
        assertFalse(verify("whsec_other", h, body, NOW), "wrong secret");
        assertFalse(verify(WH, h, "{\"a\":2}".getBytes(StandardCharsets.UTF_8), NOW), "tampered body");
        assertFalse(verify(WH, h, body, NOW + 301), "too old");
        assertFalse(verify(WH, h, body, NOW - 301), "too far in the future");
        assertTrue(verify(WH, h, body, NOW + 300), "edge of the window");
        for (String bad : new String[] {"", "garbage", "t=abc,v1=00", "v1=00", "t=" + NOW, "t=" + NOW + ",v1", "t=-5,v1=00",
                "t=" + NOW + ",t=" + NOW + ",v1=" + h.substring(h.indexOf("v1=") + 3), "t=1" + "0".repeat(20) + ",v1=00"}) {
            assertFalse(verify(WH, bad, body, NOW), "malformed: " + bad);
        }
        assertFalse(Webhook.verify(WH, null, body));
        assertFalse(verify("", h, body, NOW));
    }

    @Test
    void webhookRotation() throws Exception {
        byte[] body = "{\"a\":1}".getBytes(StandardCharsets.UTF_8);
        String oldSig = header("whsec_old", NOW, body).substring(header("whsec_old", NOW, body).indexOf("v1="));
        String newSig = header("whsec_new", NOW, body).substring(header("whsec_new", NOW, body).indexOf("v1="));
        String two = "t=" + NOW + "," + oldSig + "," + newSig;
        assertTrue(verify("whsec_new", two, body, NOW));
        assertTrue(verify("whsec_old", two, body, NOW));
        assertFalse(verify("whsec_third", two, body, NOW));
        List<String> both = Arrays.asList("whsec_zzz", "whsec_new");
        assertTrue(Webhook.verify(both, "t=" + NOW + "," + newSig, body, 300, NOW));
    }

    @Test
    void constructEvent() throws Exception {
        byte[] body = "{\"id\":\"evt_1\",\"data\":{\"points\":12,\"amount\":\"10.50\"}}".getBytes(StandardCharsets.UTF_8);
        Map<String, Object> ev = Webhook.constructEvent(Collections.singletonList(WH), header(WH, NOW, body), body, 300, NOW);
        assertEquals("evt_1", ev.get("id"));
        assertThrows(WebhookSignatureException.class,
                () -> Webhook.constructEvent(Collections.singletonList("nope"), header(WH, NOW, body), body, 300, NOW));
        byte[] notObject = "[1]".getBytes(StandardCharsets.UTF_8);
        WebhookSignatureException e = assertThrows(WebhookSignatureException.class,
                () -> Webhook.constructEvent(Collections.singletonList(WH), header(WH, NOW, notObject), notObject, 300, NOW));
        assertEquals("INVALID_PAYLOAD", e.getCode());
        byte[] bad = {'{', (byte) 0xff, '}'};
        assertThrows(WebhookSignatureException.class,
                () -> Webhook.constructEvent(Collections.singletonList(WH), header(WH, NOW, bad), bad, 300, NOW));
    }
}
