package com.loyaltte;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.loyaltte.Stub.Resp;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ClientTest {
    static final String KEY = "lyt_test_fake_key_0123456789";
    Stub stub;
    List<Long> sleeps;

    @BeforeEach
    void up() throws Exception {
        stub = new Stub();
        sleeps = new ArrayList<>();
    }

    @AfterEach
    void down() {
        stub.close();
    }

    Loyaltte.Builder b() {
        return Loyaltte.builder(KEY).baseUrl(stub.url()).sleeper(sleeps::add).random(() -> 0.5);
    }

    Loyaltte client() {
        return b().build();
    }

    static Map<String, Object> bill() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("bill_number", "INV-1");
        m.put("amount", new BigDecimal("4200.00"));
        m.put("customer", Collections.singletonMap("phone", "9876500001"));
        return m;
    }

    static String err(String code, String msg) {
        return "{\"error\":{\"code\":\"" + code + "\",\"message\":\"" + msg + "\",\"fields\":{\"scope\":\"bills:write\"}}}";
    }

    @Test
    void versionMatchesBuild() {
        assertEquals(System.getProperty("loyaltte.version"), Loyaltte.VERSION);
    }

    @Test
    void headersAndKeyRetrieve() {
        stub.reply(new Resp(200, "{\"key_id\":\"k1\",\"mode\":\"test\",\"scopes\":[\"bills:write\"],"
                + "\"account\":{\"id\":\"a1\",\"name\":\"Kaveri\"},\"stores\":[\"s1\"]}"));
        KeyInfo k = client().key().retrieve();
        assertEquals("Kaveri", k.getAccountName());
        assertEquals("a1", k.getAccountId());
        assertFalse(k.isLive());
        assertEquals(Arrays.asList("s1"), k.getStores());
        Stub.Req r = stub.requests.get(0);
        assertEquals("GET", r.method);
        assertEquals("/v1/key", r.path);
        assertEquals("Bearer " + KEY, r.headers.get("authorization"));
        assertEquals("java/" + Loyaltte.VERSION, r.headers.get("x-loyaltte-sdk"));
    }

    @Test
    void customersAndPoints() {
        stub.reply(new Resp(200, "{\"found\":true,\"customer\":{\"id\":\"c1\"}}"),
                new Resp(200, "{\"id\":\"c 1\"}"),
                new Resp(200, "{\"customer_id\":\"c1\",\"balance\":880,\"lifetime_earned\":3120,\"lifetime_redeemed\":2240,\"expiring_soon\":200}"));
        Loyaltte c = client();
        assertEquals(Boolean.TRUE, c.customers().lookup(LookupParams.phone("+91 98765/0")).get("found"));
        assertEquals("phone=%2B91+98765%2F0", stub.requests.get(0).query);
        c.customers().retrieve("c 1");
        assertEquals("/v1/customers/c%201", stub.requests.get(1).path);
        PointsBalance p = c.customers().points("c1");
        assertEquals(880, p.getBalance());
        assertEquals(200, p.getExpiringSoon());
        assertEquals("/v1/customers/c1/points", stub.requests.get(2).path);
    }

    @Test
    void refusesBadIds() {
        Loyaltte c = client();
        assertThrows(ValidationException.class, () -> c.customers().retrieve("."));
        assertThrows(ValidationException.class, () -> c.customers().retrieve(".."));
        assertThrows(ValidationException.class, () -> c.customers().points(" "));
        assertThrows(ValidationException.class, () -> c.customers().retrieve(null));
        assertEquals(0, stub.requests.size());
    }

    @Test
    void identify() {
        stub.reply(new Resp(200, "{\"status\":\"linked\",\"earlier_events\":3}"));
        Map<String, Object> r = client().visitors().identify("anon-1", LookupParams.externalId("KAV-1"));
        assertEquals(3L, r.get("earlier_events"));
        assertEquals("{\"anonymous_id\":\"anon-1\",\"external_id\":\"KAV-1\"}", stub.requests.get(0).body);
    }

    @Test
    void localRefusalsAreValidationErrorsWithACodeAndNoRequest() {
        for (Object amount : new Object[] {4200L, "4,200.10", "-5", "1e3", "", null}) {
            Map<String, Object> b = bill();
            b.put("amount", amount);
            ValidationException e = assertThrows(ValidationException.class, () -> client().returns().create(b), String.valueOf(amount));
            assertEquals("INVALID_ARGUMENT", e.getCode());
            assertEquals(0, e.getStatus());
            assertTrue(e.getFields().containsKey("amount"), String.valueOf(e.getFields()));
        }
        ValidationException empty = assertThrows(ValidationException.class,
                () -> client().events().send(Collections.<Map<String, Object>>emptyList()));
        assertEquals("empty", empty.getFields().get("events"));
        assertEquals(0, stub.requests.size());
    }

    @Test
    void otherStatusesAreApiErrorsWithAnHttpCode() {
        stub.reply(new Resp(413, "<html>too big</html>"));
        LoyaltteException e = assertThrows(ApiException.class, () -> client().key().retrieve());
        assertEquals("HTTP_413", e.getCode());
        stub.reply(new Resp(418, "{}"));
        assertThrows(ApiException.class, () -> client().key().retrieve());
    }

    @Test
    void aRetryAfterBeyondTheSleepBudgetEndsTheCall() {
        Resp r = new Resp(429, "{\"error\":{\"code\":\"TOO_MANY_REQUESTS\",\"message\":\"slow down\"}}");
        r.headers.put("Retry-After", "400");
        stub.reply(r);
        RateLimitException e = assertThrows(RateLimitException.class, () -> client().key().retrieve());
        assertEquals(Long.valueOf(400), e.getRetryAfter());
        assertEquals(1, stub.requests.size());
    }

    @Test
    void moneyIsAStringAndFloatsAreRefused() {
        stub.reply(new Resp(200, "{\"payable\":\"4200.00\"}"));
        client().bills().preview(bill());
        assertTrue(stub.requests.get(0).body.contains("\"amount\":\"4200.00\""), stub.requests.get(0).body);
        Map<String, Object> f = bill();
        f.put("amount", 4200.0);
        assertThrows(ValidationException.class, () -> client().bills().preview(f));
        Map<String, Object> nested = bill();
        nested.put("items", Collections.singletonList(Collections.singletonMap("price", 1.5f)));
        assertThrows(ValidationException.class, () -> client().bills().create(nested));
        assertEquals(1, stub.requests.size());
    }

    @Test
    void billsReuseTheSameIdempotencyKeyAcrossRetries() {
        stub.reply(new Resp(500, err("INTERNAL", "boom")), Resp.drop(), new Resp(200, "{\"bill_id\":\"b1\",\"replayed\":false}"));
        Map<String, Object> r = client().bills().create(bill());
        assertEquals("b1", r.get("bill_id"));
        assertEquals(3, stub.requests.size());
        String k = stub.requests.get(0).headers.get("idempotency-key");
        assertNotNull(k);
        assertTrue(k.matches("[0-9a-f-]{36}"));
        for (Stub.Req q : stub.requests) assertEquals(k, q.headers.get("idempotency-key"));
        assertEquals(2, sleeps.size());
    }

    @Test
    void givenKeyIsUsedAndErrorsCarryIt() {
        stub.fallback = new Resp(503, err("BUSY", "busy"));
        LoyaltteException e = assertThrows(ApiException.class, () -> b().maxRetries(2).build().returns().create(bill(), "ret-77"));
        assertEquals("ret-77", e.getIdempotencyKey());
        assertEquals(3, stub.requests.size());
        assertEquals(503, e.getStatus());
        // a validation error carries the key too
        stub.requests.clear();
        stub.reply(new Resp(422, err("INVALID", "bad")));
        LoyaltteException v = assertThrows(ValidationException.class, () -> client().bills().create(bill(), "k-1"));
        assertEquals("k-1", v.getIdempotencyKey());
    }

    @Test
    void refusesOddIdempotencyKeys() {
        Loyaltte c = client();
        for (String k : new String[] {"", "a\nb", "café", "a\u0000b", "x".repeat(256), "tab\t"}) {
            assertThrows(ValidationException.class, () -> c.bills().create(bill(), k), k);
        }
        assertEquals(0, stub.requests.size());
    }

    @Test
    void nonIdempotentPostIsNotRetriedAfter500() {
        stub.reply(new Resp(500, err("INTERNAL", "boom")), new Resp(200, "{}"));
        assertThrows(ApiException.class, () -> client().visitors().identify("a", LookupParams.phone("1")));
        assertEquals(1, stub.requests.size());
    }

    @Test
    void nonIdempotentPostIsNotRetriedAfterLostAnswer() {
        stub.reply(Resp.drop(), new Resp(200, "{}"));
        ApiConnectionException e = assertThrows(ApiConnectionException.class,
                () -> client().events().send(Collections.singletonList(Collections.singletonMap("name", "x"))));
        assertEquals("CONNECTION_ERROR", e.getCode());
        assertEquals(1, stub.requests.size());
    }

    @Test
    void nonIdempotentPostRetriesOn429OnlyWithRetryAfter() {
        stub.reply(new Resp(429, err("RATE", "slow")).header("Retry-After", "7"), new Resp(200, "{\"status\":\"ok\"}"));
        client().visitors().identify("a", LookupParams.phone("1"));
        assertEquals(2, stub.requests.size());
        assertEquals(7000L, sleeps.get(0).longValue());
        // 429 without Retry-After and 503 with it: not retried
        stub.requests.clear();
        stub.reply(new Resp(429, err("RATE", "slow")));
        assertThrows(RateLimitException.class, () -> client().visitors().identify("a", LookupParams.phone("1")));
        assertEquals(1, stub.requests.size());
        stub.requests.clear();
        stub.reply(new Resp(503, err("BUSY", "x")).header("Retry-After", "1"));
        assertThrows(ApiException.class, () -> client().visitors().identify("a", LookupParams.phone("1")));
        assertEquals(1, stub.requests.size());
    }

    @Test
    void connectFailureIsRetriedEvenForNonIdempotentPosts() throws Exception {
        int port;
        try (Stub dead = new Stub()) {
            port = dead.server.getAddress().getPort();
        }
        Loyaltte c = Loyaltte.builder(KEY).baseUrl("http://127.0.0.1:" + port).maxRetries(2)
                .sleeper(sleeps::add).random(() -> 0.5).build();
        ApiConnectionException e = assertThrows(ApiConnectionException.class,
                () -> c.visitors().identify("a", LookupParams.phone("1")));
        assertEquals(2, sleeps.size());
        assertEquals(500L, sleeps.get(0).longValue());
        assertEquals(1000L, sleeps.get(1).longValue());
        assertFalse(e.toString().contains(KEY));
    }

    @Test
    void getRetriesAndHonoursRetryAfter() {
        stub.reply(new Resp(429, err("RATE", "slow")).header("Retry-After", "30"), new Resp(502, ""), new Resp(200, "{\"balance\":1}"));
        client().customers().points("c1");
        assertEquals(3, stub.requests.size());
        assertEquals(30000L, sleeps.get(0).longValue()); // max(30 s, jitter 0.5 s)
        assertEquals(1000L, sleeps.get(1).longValue()); // 0.5 * 2000 ms
    }

    @Test
    void totalSleepIsCapped() {
        stub.fallback = new Resp(429, err("RATE", "slow")).header("Retry-After", "3600");
        assertThrows(RateLimitException.class, () -> client().customers().points("c1"));
        long total = 0;
        for (long s : sleeps) total += s;
        assertTrue(total <= 300_000, "slept " + total);
        assertTrue(sleeps.size() < 7);
    }

    @Test
    void otherStatusesAreNotRetriedAndMapToErrors() {
        Object[][] cases = {
            {400, ValidationException.class}, {401, AuthenticationException.class}, {403, PermissionDeniedException.class},
            {404, NotFoundException.class}, {409, ConflictException.class}, {422, ValidationException.class},
            {429, RateLimitException.class},
        };
        for (Object[] c : cases) {
            int status = (Integer) c[0];
            stub.requests.clear();
            Resp r = new Resp(status, err("CODE_X", "msg " + status)).header("X-Request-Id", "req_1");
            stub.reply(r);
            Loyaltte cl = b().maxRetries(status == 429 ? 0 : 7).build();
            LoyaltteException e = assertThrows(LoyaltteException.class, () -> cl.customers().points("c1"));
            assertEquals(c[1], e.getClass(), "status " + status);
            assertEquals(status, e.getStatus());
            assertEquals("CODE_X", e.getCode());
            assertEquals("req_1", e.getRequestId());
            assertEquals("bills:write", e.getFields().get("scope"));
            assertEquals(1, stub.requests.size());
        }
        stub.requests.clear();
        stub.reply(new Resp(418, "nope"));
        assertEquals(ApiException.class, assertThrows(LoyaltteException.class, () -> client().key().retrieve()).getClass());
    }

    @Test
    void non5xxJsonAndBadBodies() {
        stub.reply(new Resp(200, "<html>"));
        ApiException e = assertThrows(ApiException.class, () -> client().key().retrieve());
        assertEquals("INVALID_RESPONSE", e.getCode());
        stub.reply(new Resp(404, "<html>not json</html>"));
        NotFoundException n = assertThrows(NotFoundException.class, () -> client().customers().retrieve("x"));
        assertTrue(n.getMessage().contains("404"));
    }

    @Test
    void secretNeverInErrorsEvenWhenEchoed() {
        stub.reply(new Resp(401, err("BAD_KEY", "key " + KEY + " is not valid")));
        AuthenticationException e = assertThrows(AuthenticationException.class, () -> client().key().retrieve());
        assertFalse(e.getMessage().contains(KEY));
        assertFalse(e.toString().contains(KEY));
        assertTrue(e.getMessage().contains("[redacted]"));
        assertFalse(client().toString().contains(KEY));
    }

    @Test
    void refusesWrongKeysAndOddConfig() {
        assertEquals("INVALID_KEY", assertThrows(LoyaltteException.class, () -> new Loyaltte("lak_publishable_fake")).getCode());
        LoyaltteException e = assertThrows(LoyaltteException.class, () -> new Loyaltte("lps_identify_fake_secret"));
        assertFalse(e.getMessage().contains("lps_identify_fake_secret"));
        for (String k : new String[] {null, "", "  ", "lyt_test_a b", "lyt_test_a\n", "lyt_test_café"}) {
            assertThrows(LoyaltteException.class, () -> new Loyaltte(k), String.valueOf(k));
        }
        assertThrows(IllegalArgumentException.class, () -> Loyaltte.builder(KEY).baseUrl("http://api.example.com").build());
        assertThrows(IllegalArgumentException.class, () -> Loyaltte.builder(KEY).baseUrl("ftp://x").build());
        assertThrows(IllegalArgumentException.class, () -> Loyaltte.builder(KEY).baseUrl("https://user:pw@x.com").build());
        assertThrows(IllegalArgumentException.class, () -> Loyaltte.builder(KEY).maxRetries(-1).build());
        assertThrows(IllegalArgumentException.class, () -> Loyaltte.builder(KEY).timeout(java.time.Duration.ZERO).build());
        new Loyaltte(KEY); // the defaults are valid
    }

    @Test
    void redirectsAreNotFollowed() throws Exception {
        try (Stub other = new Stub()) {
            stub.reply(new Resp(302, "").header("Location", other.url() + "/v1/key"));
            assertThrows(LoyaltteException.class, () -> client().key().retrieve());
            assertEquals(0, other.requests.size());
        }
    }

    @Test
    void tlsCertificateFailureIsNeverRetried() throws Exception {
        // a real HTTPS server with a self-signed certificate: the default trust store must refuse it
        java.nio.file.Path dir = java.nio.file.Files.createTempDirectory("loyaltte-tls");
        java.nio.file.Path ks = dir.resolve("ks.p12");
        String keytool = java.nio.file.Paths.get(System.getProperty("java.home"), "bin", "keytool").toString();
        Process p = new ProcessBuilder(keytool, "-genkeypair", "-alias", "t", "-keyalg", "RSA", "-keysize", "2048", "-dname", "CN=localhost",
                "-validity", "2", "-storetype", "PKCS12", "-keystore", ks.toString(), "-storepass", "changeit", "-keypass", "changeit")
                .redirectErrorStream(true).start();
        p.getInputStream().readAllBytes();
        assertEquals(0, p.waitFor());
        java.security.KeyStore store = java.security.KeyStore.getInstance("PKCS12");
        try (java.io.InputStream in = java.nio.file.Files.newInputStream(ks)) {
            store.load(in, "changeit".toCharArray());
        }
        javax.net.ssl.KeyManagerFactory kmf = javax.net.ssl.KeyManagerFactory.getInstance(javax.net.ssl.KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(store, "changeit".toCharArray());
        javax.net.ssl.SSLContext ctx = javax.net.ssl.SSLContext.getInstance("TLS");
        ctx.init(kmf.getKeyManagers(), null, null);
        com.sun.net.httpserver.HttpsServer https = com.sun.net.httpserver.HttpsServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        https.setHttpsConfigurator(new com.sun.net.httpserver.HttpsConfigurator(ctx));
        https.createContext("/", ex -> {
            ex.sendResponseHeaders(200, -1);
            ex.close();
        });
        https.start();
        try {
            Loyaltte c = Loyaltte.builder(KEY).baseUrl("https://localhost:" + https.getAddress().getPort())
                    .sleeper(sleeps::add).random(() -> 0.5).build();
            ApiConnectionException e = assertThrows(ApiConnectionException.class, () -> c.customers().points("c1"));
            assertEquals("TLS_VERIFICATION_FAILED", e.getCode());
            assertEquals(0, sleeps.size());
            assertFalse(e.toString().contains(KEY));
        } finally {
            https.stop(0);
        }
    }

    @Test
    void eventsAreChunkedAt100AndSummed() {
        stub.fallback = new Resp(200, "{\"accepted\":100,\"duplicates\":0,\"rejected\":[],\"dropped_properties\":[]}");
        stub.reply(new Resp(200, "{\"accepted\":100,\"duplicates\":1,\"rejected\":[{\"i\":2}],\"dropped_properties\":[]}"));
        List<Map<String, Object>> evs = new ArrayList<>();
        for (int i = 0; i < 250; i++) {
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("id", "e" + i);
            e.put("name", "x");
            evs.add(e);
        }
        Map<String, Object> total = client().events().send(evs);
        assertEquals(3, stub.requests.size());
        assertEquals(3L, total.get("batches"));
        assertEquals(300L, total.get("accepted"));
        assertEquals(1L, total.get("duplicates"));
        assertEquals(1, ((List<?>) total.get("rejected")).size());
        assertTrue(stub.requests.get(0).body.startsWith("{\"events\":[{\"id\":\"e0\""));
        assertTrue(stub.requests.get(2).body.contains("\"id\":\"e249\""));
        assertThrows(ValidationException.class, () -> client().events().send(Collections.<Map<String, Object>>emptyList()));
    }

    @Test
    void eventsAreChunkedByBytes() {
        List<Map<String, Object>> evs = new ArrayList<>();
        for (int i = 0; i < 4; i++) evs.add(Collections.singletonMap("p", "y".repeat(20000)));
        client().events().send(evs);
        assertEquals(2, stub.requests.size()); // 3 x 20 KB would exceed 64 KiB
        for (Stub.Req r : stub.requests) assertTrue(r.body.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 65536);
        assertThrows(ValidationException.class,
                () -> client().events().send(Collections.singletonList(Collections.singletonMap("p", "y".repeat(70000)))));
    }

    @Test
    void emptyBodyIs200Map() {
        stub.reply(new Resp(204, ""));
        assertTrue(client().visitors().identify("a", LookupParams.phone("1")).isEmpty());
    }

    @Test
    void hostileInputsAreRefused() {
        Loyaltte c = client();
        Map<String, Object> huge = bill();
        huge.put("amount", new BigDecimal("1e999999999"));
        assertThrows(ValidationException.class, () -> c.bills().preview(huge));
        Map<String, Object> cyc = new LinkedHashMap<>();
        cyc.put("self", cyc);
        assertThrows(ValidationException.class, () -> c.bills().preview(cyc));
        assertThrows(ValidationException.class, () -> c.customers().retrieve("a\ud800b"));
        assertEquals(0, stub.requests.size());
    }

    @Test
    void controlCharsInServerMessagesAreStripped() {
        stub.reply(new Resp(404, "{\"error\":{\"code\":\"X\",\"message\":\"a\\nFAKE LOG LINE\"}}"));
        NotFoundException e = assertThrows(NotFoundException.class, () -> client().customers().retrieve("x"));
        assertFalse(e.getMessage().contains("\n"));
    }

    @Test
    void stalledBodyTimesOut() throws Exception {
        // headers are sent, then the body never arrives
        java.net.ServerSocket ss = new java.net.ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress());
        Thread t = new Thread(() -> {
            try (java.net.Socket so = ss.accept()) {
                so.getInputStream().read(new byte[4096]);
                so.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{".getBytes());
                so.getOutputStream().flush();
                Thread.sleep(5000);
            } catch (Exception ignored) {
                // test over
            }
        });
        t.setDaemon(true);
        t.start();
        Loyaltte c = Loyaltte.builder(KEY).baseUrl("http://127.0.0.1:" + ss.getLocalPort())
                .timeout(java.time.Duration.ofMillis(600)).maxRetries(0).build();
        long start = System.nanoTime();
        assertThrows(ApiConnectionException.class, () -> c.key().retrieve());
        assertTrue((System.nanoTime() - start) / 1_000_000 < 4000);
        ss.close();
    }
}
