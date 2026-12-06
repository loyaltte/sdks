package com.loyaltte;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.ConnectException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.DoubleSupplier;

/**
 * The HTTP core: one request, retried per the contract (packages/sdk-spec x-retry). Redirects are never followed
 * (a redirect must not carry the Authorization header elsewhere) and TLS uses the platform's default verification.
 */
final class HttpCore {
    interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    static final Set<Integer> RETRY_STATUSES = Set.of(408, 425, 429, 500, 502, 503, 504);
    static final long BASE_MS = 1000;
    static final long MAX_MS = 60000;
    static final int MULTIPLIER = 2;
    static final int MAX_ATTEMPTS = 8;
    static final long MAX_RETRY_AFTER_S = 3600;
    static final long MAX_TOTAL_SLEEP_MS = 300_000; // across one call: a bad Retry-After must not park a worker for hours
    static final int MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

    private final String secret;
    private final String baseUrl;
    private final Duration timeout;
    private final int maxRetries;
    private final Sleeper sleeper;
    private final DoubleSupplier random;
    private final HttpClient client;

    HttpCore(String secretKey, String baseUrl, Duration timeout, int maxRetries, Sleeper sleeper, DoubleSupplier random) {
        this.secret = checkSecretKey(secretKey);
        URI uri;
        try {
            uri = URI.create(baseUrl);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("baseUrl is not a valid URL");
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (host == null || scheme == null || !(scheme.equals("https") || scheme.equals("http"))) {
            throw new IllegalArgumentException("baseUrl must be an http(s) URL");
        }
        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException("baseUrl must not contain credentials, a query or a fragment");
        }
        boolean loopback = host.equals("localhost") || host.equals("127.0.0.1") || host.equals("[::1]") || host.equals("::1");
        if (scheme.equals("http") && !loopback) {
            throw new IllegalArgumentException("baseUrl must be https (plain http is only allowed for localhost, in tests)");
        }
        if (maxRetries < 0) throw new IllegalArgumentException("maxRetries must be 0 or more");
        if (timeout.isZero() || timeout.isNegative()) throw new IllegalArgumentException("timeout must be positive");
        String b = baseUrl;
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        this.baseUrl = b;
        this.timeout = timeout;
        this.maxRetries = maxRetries;
        this.sleeper = sleeper;
        this.random = random;
        this.client = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(timeout)
                .version(HttpClient.Version.HTTP_1_1)
                .build(); // default SSLContext: certificate and hostname verification stay on
    }

    String baseUrl() {
        return baseUrl;
    }

    static String checkSecretKey(String key) {
        if (key == null || key.trim().isEmpty()) {
            throw invalidKey("Loyaltte needs your secret key (lyt_live_... or lyt_test_...), from Settings > API keys.");
        }
        if (key.startsWith("lak_")) {
            throw invalidKey("That is a publishable key (lak_...), which belongs in apps and web pages. "
                    + "Server code needs a secret key (lyt_live_... or lyt_test_...).");
        }
        if (key.startsWith("lps_")) {
            throw invalidKey("That is an identify secret (lps_...). Use it with Identity.sign(); "
                    + "the API client needs a secret key (lyt_live_... or lyt_test_...).");
        }
        if (!isPrintableAscii(key)) {
            throw invalidKey("The secret key has stray whitespace or odd characters; check how you read it from your settings.");
        }
        return key;
    }

    private static LoyaltteException invalidKey(String message) {
        return new LoyaltteException(message, 0, "INVALID_KEY", null, null, null);
    }

    /** Printable ASCII, no space (0x21-0x7e). */
    private static boolean isPrintableAscii(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x21 || c > 0x7e) return false;
        }
        return true;
    }

    static String newIdempotencyKey() {
        return UUID.randomUUID().toString();
    }

    static String checkIdempotencyKey(String key) {
        if (key == null) return newIdempotencyKey();
        if (key.isEmpty() || key.length() > 255) throw badKey();
        for (int i = 0; i < key.length(); i++) {
            char c = key.charAt(i);
            if (c < 0x20 || c > 0x7e) throw badKey();
        }
        return key;
    }

    private static ValidationException badKey() {
        return ValidationException.invalid("idempotencyKey must be 1-255 printable ASCII characters", "idempotency_key", "invalid");
    }

    /** The last name in a path like {@code body.items[0].amount}, for the error's fields. */
    private static String leaf(String path) {
        String s = path.substring(path.lastIndexOf('.') + 1);
        int i = s.indexOf('[');
        return i > 0 ? s.substring(0, i) : (s.isEmpty() ? "body" : s);
    }

    static ValidationException invalidAt(String path, String message) {
        return ValidationException.invalid(message, leaf(path), "invalid");
    }

    private static final java.util.regex.Pattern DECIMAL = java.util.regex.Pattern.compile("^\\d+(\\.\\d+)?$");

    /**
     * A bill's or return's {@code amount} (and each {@code items[].amount}) must be a decimal String or BigDecimal:
     * a number, a sign, an exponent, a comma or an empty string is refused before any request.
     */
    static void requireMoney(Map<String, ?> body) {
        requireAmount(body.get("amount"), "amount");
        Object items = body.get("items");
        if (items instanceof Iterable) {
            int i = 0;
            for (Object item : (Iterable<?>) items) {
                if (item instanceof Map) requireAmount(((Map<?, ?>) item).get("amount"), "items[" + i + "].amount");
                i++;
            }
        }
    }

    private static void requireAmount(Object v, String path) {
        boolean ok = v instanceof BigDecimal || (v instanceof String && DECIMAL.matcher((String) v).matches());
        if (!ok) throw invalidAt(path, path + " must be a decimal string like \"4200.00\" (never a number: floats lose paise)");
    }

    /** Make a body JSON-safe: BigDecimal -> string. With strictMoney a float or double anywhere is refused. */
    static Object normalise(Object value, boolean strictMoney, String path) {
        return normalise(value, strictMoney, path, 0);
    }

    static String decimal(BigDecimal d, String path) {
        if (Math.abs(d.scale()) > 100 || d.precision() > 100) throw invalidAt(path, path + ": that amount is out of range");
        return d.toPlainString();
    }

    private static Object normalise(Object value, boolean strictMoney, String path, int depth) {
        if (depth > Json.MAX_DEPTH) throw invalidAt(path, path + ": body is nested too deeply");
        if (value instanceof BigDecimal) return decimal((BigDecimal) value, path);
        if (value instanceof Double || value instanceof Float) {
            if (strictMoney) {
                throw invalidAt(path, path + ": floats are not accepted for money; pass a decimal String or BigDecimal (e.g. \"4200.00\")");
            }
            return value;
        }
        if (value instanceof Map) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : ((Map<?, ?>) value).entrySet()) {
                String k = String.valueOf(e.getKey());
                out.put(k, normalise(e.getValue(), strictMoney, path + "." + k, depth + 1));
            }
            return out;
        }
        if (value instanceof Iterable) {
            List<Object> out = new ArrayList<>();
            int i = 0;
            for (Object o : (Iterable<?>) value) out.add(normalise(o, strictMoney, path + "[" + i++ + "]", depth + 1));
            return out;
        }
        if (value instanceof Object[]) {
            List<Object> out = new ArrayList<>();
            Object[] arr = (Object[]) value;
            for (int i = 0; i < arr.length; i++) out.add(normalise(arr[i], strictMoney, path + "[" + i + "]", depth + 1));
            return out;
        }
        return value;
    }

    // ---- retry policy -------------------------------------------------------------------------------------

    private long delayMs(int attempt, Long retryAfterS) {
        long ceiling = Math.min(MAX_MS, BASE_MS * (1L << Math.min(attempt - 1, 20)));
        long delay = (long) (random.getAsDouble() * ceiling);
        if (retryAfterS != null) delay = Math.max(delay, Math.min(retryAfterS, MAX_RETRY_AFTER_S) * 1000);
        return delay;
    }

    private long pause(int attempt, Long retryAfterS, long sleptMs) {
        long delay = Math.min(delayMs(attempt, retryAfterS), Math.max(MAX_TOTAL_SLEEP_MS - sleptMs, 0));
        try {
            sleeper.sleep(delay);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiConnectionException("Interrupted while waiting to retry.", "INTERRUPTED");
        }
        return delay;
    }

    private static Long parseRetryAfter(String raw) {
        if (raw == null) return null;
        raw = raw.trim();
        if (raw.isEmpty() || raw.length() > 9) return null;
        for (int i = 0; i < raw.length(); i++) if (raw.charAt(i) < '0' || raw.charAt(i) > '9') return null;
        return Long.valueOf(raw);
    }

    // ---- request ------------------------------------------------------------------------------------------

    private static final class Raw {
        final int status;
        final Map<String, String> headers = new LinkedHashMap<>();
        final byte[] data;

        Raw(int status, byte[] data) {
            this.status = status;
            this.data = data;
        }
    }

    private static final class NeverReached extends Exception {
        private static final long serialVersionUID = 1L;
    }

    private static final class CertificateFailure extends Exception {
        private static final long serialVersionUID = 1L;
    }

    static String query(Map<String, String> params) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : params.entrySet()) {
            sb.append(sb.length() == 0 ? '?' : '&')
                    .append(URLEncoder.encode(e.getKey(), StandardCharsets.UTF_8))
                    .append('=')
                    .append(URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8));
        }
        return sb.toString();
    }

    Object request(String method, String path, Map<String, String> query, Object body, boolean idempotent,
                   String idempotencyKey, boolean strictMoney) {
        String target = baseUrl + path + (query == null || query.isEmpty() ? "" : query(query));
        byte[] payload = null;
        if (body != null) {
            try {
                payload = Json.write(normalise(body, strictMoney, "body")).getBytes(StandardCharsets.UTF_8);
            } catch (IllegalArgumentException e) {
                throw ValidationException.invalid(String.valueOf(e.getMessage()), "body", "invalid");
            }
        }
        boolean repeatable = method.equals("GET") || idempotent;
        try {
            return attempts(method, URI.create(target), payload, idempotencyKey, repeatable);
        } catch (LoyaltteException e) {
            if (idempotencyKey != null) e.setIdempotencyKey(idempotencyKey);
            throw e;
        }
    }

    private HttpRequest build(String method, URI uri, byte[] payload, String idempotencyKey) {
        HttpRequest.Builder b = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("Authorization", "Bearer " + secret)
                .header("Accept", "application/json")
                .header("User-Agent", "loyaltte-java/" + Version.VERSION)
                .header("X-Loyaltte-SDK", "java/" + Version.VERSION);
        if (payload != null) b.header("Content-Type", "application/json");
        if (idempotencyKey != null) b.header("Idempotency-Key", idempotencyKey); // the same value on every attempt
        b.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(payload));
        return b.build();
    }

    private static final java.util.concurrent.ScheduledExecutorService WATCHDOG =
            java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "loyaltte-body-watchdog");
                t.setDaemon(true);
                return t;
            });

    private Raw sendOnce(HttpRequest req) throws NeverReached, CertificateFailure, IOException {
        HttpResponse<InputStream> resp;
        try {
            resp = client.send(req, HttpResponse.BodyHandlers.ofInputStream());
        } catch (IOException e) {
            if (isCertificateFailure(e)) throw new CertificateFailure(); // never retried
            if (isConnectFailure(e)) throw new NeverReached();
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("interrupted");
        }
        // The request timeout only bounds the wait for headers: close the body stream if it stalls past the same limit.
        final InputStream in = resp.body();
        try {
            java.util.concurrent.ScheduledFuture<?> guard = WATCHDOG.schedule(() -> {
                try {
                    in.close();
                } catch (IOException ignored) {
                    // the read below fails, which is the point
                }
            }, timeout.toMillis(), java.util.concurrent.TimeUnit.MILLISECONDS);
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > MAX_RESPONSE_BYTES) throw new IOException("response too large");
                }
                Raw raw = new Raw(resp.statusCode(), out.toByteArray());
                resp.headers().map().forEach((k, v) -> {
                    if (!v.isEmpty()) raw.headers.put(k.toLowerCase(Locale.ROOT), v.get(0));
                });
                return raw;
            } finally {
                guard.cancel(false);
            }
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
                // nothing more to do
            }
        }
    }

    private static boolean isCertificateFailure(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof java.security.cert.CertificateException || t instanceof javax.net.ssl.SSLHandshakeException
                    || t instanceof javax.net.ssl.SSLPeerUnverifiedException) {
                return true;
            }
            if (t.getCause() == t) break;
        }
        return false;
    }

    /** The request certainly never reached the server. A ConnectException about a dropped keep-alive connection is not that. */
    private static boolean isConnectFailure(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof ConnectException) {
                String m = String.valueOf(t.getMessage());
                if (m.contains("received no bytes") || m.contains("header parser")) return false;
                return true;
            }
            if (t instanceof java.nio.channels.UnresolvedAddressException || t instanceof java.net.UnknownHostException
                    || t instanceof HttpConnectTimeoutException) {
                return true;
            }
            if (t.getCause() == t) break;
        }
        return false;
    }

    private Object attempts(String method, URI uri, byte[] payload, String idempotencyKey, boolean repeatable) {
        HttpRequest req = build(method, uri, payload, idempotencyKey);
        int attempt = 0;
        long slept = 0;
        while (true) {
            attempt++;
            boolean canRetry = attempt <= maxRetries && slept < MAX_TOTAL_SLEEP_MS;
            Raw raw;
            try {
                raw = sendOnce(req);
            } catch (CertificateFailure e) {
                throw new ApiConnectionException("TLS certificate verification failed; refusing to send the request.", "TLS_VERIFICATION_FAILED");
            } catch (NeverReached e) {
                if (canRetry) {
                    slept += pause(attempt, null, slept);
                    continue;
                }
                throw new ApiConnectionException("Could not connect to Loyaltte.", "CONNECTION_ERROR");
            } catch (IOException e) {
                // The request may have been processed: only repeat it when that is safe.
                if (canRetry && repeatable) {
                    slept += pause(attempt, null, slept);
                    continue;
                }
                throw new ApiConnectionException("No answer from Loyaltte (" + e.getClass().getSimpleName()
                        + "); the request may have been processed.", "CONNECTION_ERROR");
            }
            if (raw.status >= 200 && raw.status < 300) return decodeOk(raw);
            Long retryAfter = parseRetryAfter(raw.headers.get("retry-after"));
            // A write with no idempotency guarantee: only a 429 (rate limited, not processed) that says when to come back.
            boolean safeToRepeat = repeatable || (raw.status == 429 && retryAfter != null);
            if (canRetry && RETRY_STATUSES.contains(raw.status) && safeToRepeat) {
                // A Retry-After longer than what is left of the call's budget ends the call with this error: no early retry.
                if (retryAfter != null && retryAfter * 1000 > MAX_TOTAL_SLEEP_MS - slept) throw error(raw, retryAfter);
                slept += pause(attempt, retryAfter, slept);
                continue;
            }
            throw error(raw, retryAfter);
        }
    }

    private Object decodeOk(Raw raw) {
        String text = new String(raw.data, StandardCharsets.UTF_8);
        if (text.trim().isEmpty()) return new LinkedHashMap<String, Object>();
        try {
            return Json.parse(text);
        } catch (Json.ParseException e) {
            throw new ApiException("Loyaltte answered with something that is not JSON.", raw.status, "INVALID_RESPONSE", null, null, null);
        }
    }

    private String redact(String s) {
        if (s == null) return null;
        s = s.replaceAll("[\\p{Cntrl}]", " "); // no CR/LF from the server in log lines
        return s.contains(secret) ? s.replace(secret, "[redacted]") : s;
    }

    @SuppressWarnings("unchecked")
    private Object redactTree(Object v) {
        if (v instanceof String) return redact((String) v);
        if (v instanceof Map) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) out.put(redact(e.getKey()), redactTree(e.getValue()));
            return out;
        }
        if (v instanceof Collection) {
            List<Object> out = new ArrayList<>();
            for (Object o : (Collection<Object>) v) out.add(redactTree(o));
            return out;
        }
        return v;
    }

    @SuppressWarnings("unchecked")
    private LoyaltteException error(Raw raw, Long retryAfter) {
        int status = raw.status;
        String code = null;
        String message = "Loyaltte answered HTTP " + status + ".";
        Map<String, Object> fields = null;
        String requestId = raw.headers.get("x-request-id");
        try {
            Object parsed = Json.parse(new String(raw.data, StandardCharsets.UTF_8));
            Object err = parsed instanceof Map ? ((Map<String, Object>) parsed).get("error") : null;
            if (err instanceof Map) {
                Map<String, Object> e = (Map<String, Object>) err;
                if (e.get("code") instanceof String) code = (String) e.get("code");
                if (e.get("message") instanceof String && !((String) e.get("message")).isEmpty()) message = (String) e.get("message");
                if (e.get("fields") instanceof Map) fields = (Map<String, Object>) redactTree(e.get("fields"));
                if (e.get("requestId") instanceof String) requestId = (String) e.get("requestId");
            }
        } catch (Json.ParseException ignored) {
            // keep the generic message
        }
        message = redact(message);
        code = redact(code == null ? "HTTP_" + status : code);
        requestId = redact(requestId);
        if (status == 401) return new AuthenticationException(message, status, code, fields, requestId, retryAfter);
        if (status == 403) return new PermissionDeniedException(message, status, code, fields, requestId, retryAfter);
        if (status == 404) return new NotFoundException(message, status, code, fields, requestId, retryAfter);
        if (status == 409) return new ConflictException(message, status, code, fields, requestId, retryAfter);
        if (status == 400 || status == 422) return new ValidationException(message, status, code, fields, requestId, retryAfter);
        if (status == 429) return new RateLimitException(message, status, code, fields, requestId, retryAfter);
        return new ApiException(message, status, code, fields, requestId, retryAfter); // every other status
    }
}
