package com.loyaltte;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.DoubleSupplier;

/**
 * The Loyaltte server client. Thread-safe; make one and share it.
 *
 * <pre>{@code
 * Loyaltte client = new Loyaltte(System.getenv("LOYALTTE_SECRET_KEY"));
 * Map<String, Object> found = client.customers().lookup(LookupParams.phone("9876500001"));
 * }</pre>
 *
 * Responses are {@code Map<String,Object>} / {@code List<Object>} (integers are {@code Long}, other numbers
 * {@code BigDecimal}); money is always a decimal string. Calls throw the unchecked {@link LoyaltteException} family.
 */
public final class Loyaltte {
    public static final String VERSION = Version.VERSION;
    public static final String DEFAULT_BASE_URL = "https://api.loyaltte.com";
    /** x-limits.maxEventsPerBatch */
    static final int MAX_EVENTS_PER_BATCH = 100;
    /** x-limits.maxBodyBytes */
    static final int MAX_BODY_BYTES = 65536;
    private static final String EMPTY_EVENTS = "{\"events\":[]}";

    private final HttpCore http;
    private final Key key;
    private final Events events;
    private final Visitors visitors;
    private final Customers customers;
    private final Bills bills;
    private final Returns returns;

    /** A client with the defaults: api.loyaltte.com, 30 s timeout, 7 retries. */
    public Loyaltte(String secretKey) {
        this(builder(secretKey));
    }

    public static Builder builder(String secretKey) {
        return new Builder(secretKey);
    }

    private Loyaltte(Builder b) {
        this.http = new HttpCore(b.secretKey, b.baseUrl, b.timeout, b.maxRetries, b.sleeper, b.random);
        this.key = new Key();
        this.events = new Events();
        this.visitors = new Visitors();
        this.customers = new Customers();
        this.bills = new Bills();
        this.returns = new Returns();
    }

    public Key key() {
        return key;
    }

    public Events events() {
        return events;
    }

    public Visitors visitors() {
        return visitors;
    }

    public Customers customers() {
        return customers;
    }

    public Bills bills() {
        return bills;
    }

    public Returns returns() {
        return returns;
    }

    @Override
    public String toString() {
        return "Loyaltte{baseUrl=" + http.baseUrl() + ", secretKey=[redacted]}";
    }

    /** Builds a {@link Loyaltte}. */
    public static final class Builder {
        private final String secretKey;
        private String baseUrl = DEFAULT_BASE_URL;
        private Duration timeout = Duration.ofSeconds(30);
        private int maxRetries = HttpCore.MAX_ATTEMPTS - 1;
        private HttpCore.Sleeper sleeper = Thread::sleep;
        private DoubleSupplier random = Math::random;

        private Builder(String secretKey) {
            this.secretKey = secretKey;
        }

        /** Default {@code https://api.loyaltte.com}. Plain http is accepted only for localhost (tests). */
        public Builder baseUrl(String baseUrl) {
            if (baseUrl == null) throw new IllegalArgumentException("baseUrl must not be null");
            this.baseUrl = baseUrl;
            return this;
        }

        /** Per attempt: connecting, waiting for the answer, and reading the body each get this long. Default 30 s. */
        public Builder timeout(Duration timeout) {
            if (timeout == null) throw new IllegalArgumentException("timeout must not be null");
            this.timeout = timeout;
            return this;
        }

        /** Retries after the first attempt; default 7 (x-retry max_attempts 8). 0 turns retrying off. */
        public Builder maxRetries(int maxRetries) {
            this.maxRetries = maxRetries;
            return this;
        }

        // Package-private test hooks: no real sleeping, deterministic jitter.
        Builder sleeper(HttpCore.Sleeper sleeper) {
            this.sleeper = sleeper;
            return this;
        }

        Builder random(DoubleSupplier random) {
            this.random = random;
            return this;
        }

        public Loyaltte build() {
            return new Loyaltte(this);
        }
    }

    static String id(String value, String what) {
        if (value == null || value.trim().isEmpty()) throw ValidationException.invalid(what + " must be a non-empty string", what, "required");
        boolean allDots = true;
        for (int i = 0; i < value.length(); i++) if (value.charAt(i) != '.') allDots = false;
        if (allDots) throw ValidationException.invalid(what + " is not valid", what, "invalid");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            boolean ok = !Character.isSurrogate(c)
                    || (Character.isHighSurrogate(c) && i + 1 < value.length() && Character.isLowSurrogate(value.charAt(i + 1)))
                    || (Character.isLowSurrogate(c) && i > 0 && Character.isHighSurrogate(value.charAt(i - 1)));
            if (!ok) throw ValidationException.invalid(what + " is not valid text", what, "invalid");
        }
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object o) {
        if (o instanceof Map) return (Map<String, Object>) o;
        throw new ApiException("Loyaltte answered with an unexpected shape.", 0, "INVALID_RESPONSE", null, null, null);
    }

    /** GET /v1/key. */
    public final class Key {
        private Key() {}

        /** Which account and mode the key is for, its permissions and stores. A good first call. */
        public KeyInfo retrieve() {
            return new KeyInfo(map(http.request("GET", "/v1/key", null, null, false, null, false)));
        }
    }

    /** POST /v1/events. */
    public final class Events {
        private Events() {}

        /**
         * Sent in batches of at most 100 events and 64 KiB, in order; the counts are summed. Returns accepted,
         * duplicates, rejected, dropped_properties and batches (how many requests were made).
         *
         * <p>Give each event an {@code id} so a resend is counted once: this call is not retried after a lost
         * answer. If a batch fails, the earlier batches were already accepted and the error is thrown.
         */
        @SuppressWarnings("unchecked")
        public Map<String, Object> send(List<? extends Map<String, ?>> events) {
            if (events == null || events.isEmpty()) throw ValidationException.invalid("events must not be empty", "events", "empty");
            List<List<Object>> batches = new ArrayList<>();
            List<Object> current = new ArrayList<>();
            int size = EMPTY_EVENTS.length();
            for (Map<String, ?> e : events) {
                Object item = HttpCore.normalise(e, false, "event");
                int n = Json.write(item).getBytes(StandardCharsets.UTF_8).length + 1;
                if (n + EMPTY_EVENTS.length() > MAX_BODY_BYTES) {
                    throw ValidationException.invalid("one event is larger than " + MAX_BODY_BYTES + " bytes", "events", "too_large");
                }
                if (!current.isEmpty() && (current.size() >= MAX_EVENTS_PER_BATCH || size + n > MAX_BODY_BYTES)) {
                    batches.add(current);
                    current = new ArrayList<>();
                    size = EMPTY_EVENTS.length();
                }
                current.add(item);
                size += n;
            }
            batches.add(current);
            long accepted = 0;
            long duplicates = 0;
            List<Object> rejected = new ArrayList<>();
            List<Object> dropped = new ArrayList<>();
            for (List<Object> batch : batches) {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("events", batch);
                Map<String, Object> res = map(http.request("POST", "/v1/events", null, body, false, null, false));
                accepted += res.get("accepted") instanceof Number ? ((Number) res.get("accepted")).longValue() : 0;
                duplicates += res.get("duplicates") instanceof Number ? ((Number) res.get("duplicates")).longValue() : 0;
                if (res.get("rejected") instanceof List) rejected.addAll((List<Object>) res.get("rejected"));
                if (res.get("dropped_properties") instanceof List) dropped.addAll((List<Object>) res.get("dropped_properties"));
            }
            Map<String, Object> total = new LinkedHashMap<>();
            total.put("accepted", accepted);
            total.put("duplicates", duplicates);
            total.put("rejected", rejected);
            total.put("dropped_properties", dropped);
            total.put("batches", (long) batches.size());
            return total;
        }
    }

    /** POST /v1/identify. */
    public final class Visitors {
        private Visitors() {}

        /** Link a visitor's earlier events to the customer, found by phone, email or your external id. */
        public Map<String, Object> identify(String anonymousId, LookupParams who) {
            if (anonymousId == null || anonymousId.isEmpty()) throw ValidationException.invalid("anonymousId is required", "anonymous_id", "required");
            if (who == null) throw ValidationException.invalid("who is required: LookupParams.phone/email/externalId", "customer", "required");
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("anonymous_id", anonymousId);
            body.put(who.name(), who.value());
            return map(http.request("POST", "/v1/identify", null, body, false, null, false));
        }
    }

    /** Customers. */
    public final class Customers {
        private Customers() {}

        /** GET /v1/customers/lookup. Returns {@code found} and, when found, {@code customer}. */
        public Map<String, Object> lookup(LookupParams params) {
            if (params == null) throw ValidationException.invalid("give a LookupParams", "query", "required");
            Map<String, String> q = new LinkedHashMap<>();
            q.put(params.name(), params.value());
            return map(http.request("GET", "/v1/customers/lookup", q, null, false, null, false));
        }

        /** GET /v1/customers/{id}. */
        public Map<String, Object> retrieve(String customerId) {
            return map(http.request("GET", "/v1/customers/" + id(customerId, "customerId"), null, null, false, null, false));
        }

        /** GET /v1/customers/{id}/points. */
        public PointsBalance points(String customerId) {
            return new PointsBalance(map(http.request("GET", "/v1/customers/" + id(customerId, "customerId") + "/points",
                    null, null, false, null, false)));
        }
    }

    /** Bills. */
    public final class Bills {
        private Bills() {}

        /** POST /v1/bills/preview: what a bill would earn and cost, without recording it. Amounts: String or BigDecimal. */
        public Map<String, Object> preview(Map<String, ?> body) {
            Map<String, ?> checked = requireBody(body);
            HttpCore.requireMoney(checked);
            return map(http.request("POST", "/v1/bills/preview", null, checked, false, null, true));
        }

        /** As {@link #create(Map, String)} with a generated Idempotency-Key. */
        public Map<String, Object> create(Map<String, ?> body) {
            return create(body, null);
        }

        /**
         * POST /v1/bills. A UUID Idempotency-Key is made when you give none and reused on every retry. If this
         * throws, {@link LoyaltteException#getIdempotencyKey()} is the key used: pass it to a later attempt.
         * Amounts are decimal strings (or BigDecimal), never floats. The same {@code bill_number} again returns the
         * first receipt with {@code replayed: true}.
         */
        public Map<String, Object> create(Map<String, ?> body, String idempotencyKey) {
            Map<String, ?> checked = requireBody(body);
            HttpCore.requireMoney(checked);
            String key = HttpCore.checkIdempotencyKey(idempotencyKey);
            return map(http.request("POST", "/v1/bills", null, checked, true, key, true));
        }
    }

    /** Returns. */
    public final class Returns {
        private Returns() {}

        /** As {@link #create(Map, String)} with a generated Idempotency-Key. */
        public Map<String, Object> create(Map<String, ?> body) {
            return create(body, null);
        }

        /**
         * POST /v1/returns. Same idempotency rules as bills. A return has no natural unique key, so after a thrown
         * error (connection, 5xx) retry with the SAME key ({@link LoyaltteException#getIdempotencyKey()}, or one
         * derived from your return number), or it may be recorded twice.
         */
        public Map<String, Object> create(Map<String, ?> body, String idempotencyKey) {
            Map<String, ?> checked = requireBody(body);
            HttpCore.requireMoney(checked);
            String key = HttpCore.checkIdempotencyKey(idempotencyKey);
            return map(http.request("POST", "/v1/returns", null, checked, true, key, true));
        }
    }

    private static Map<String, ?> requireBody(Map<String, ?> body) {
        if (body == null) throw ValidationException.invalid("body is required", "body", "required");
        return body;
    }
}
