package com.loyaltte;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The Java SDK's end of the server contract (packages/sdk-spec/contract/README.md, "Server SDK harness"): one JSON
 * command per line on stdin, one JSON answer per line on stdout. Test code only; it sits in the SDK's package to reach
 * the package-private sleeper hook. Driven by {@code ContractTest}, or by hand:
 * {@code node packages/sdk-spec/contract/server-run.mjs --harness "java -cp <test classpath> com.loyaltte.ContractHarness"}.
 */
public final class ContractHarness {
    private static Loyaltte client;
    private static final List<Long> WAITS = new ArrayList<>();
    private static final List<Throwable> SEEN = new ArrayList<>();

    private ContractHarness() {}

    public static void main(String[] args) throws Exception {
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        System.setOut(System.err); // anything the SDK prints is not an answer
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            if (line.trim().isEmpty()) continue;
            @SuppressWarnings("unchecked")
            Map<String, Object> command = (Map<String, Object>) Json.parse(line);
            Map<String, Object> reply = new LinkedHashMap<>();
            reply.put("id", command.get("id"));
            try {
                Object result = handle(command);
                reply.put("ok", true);
                reply.put("result", result);
            } catch (Throwable t) {
                SEEN.add(t);
                reply.put("ok", false);
                reply.put("error", describe(t));
            }
            out.println(Json.write(reply));
        }
    }

    @SuppressWarnings("unchecked")
    private static Object handle(Map<String, Object> c) {
        String cmd = (String) c.get("cmd");
        switch (cmd) {
            case "init": {
                Loyaltte.Builder b = Loyaltte.builder((String) c.get("secret_key")).baseUrl((String) c.get("base_url"));
                if (c.get("max_retries") != null) b.maxRetries(((Number) c.get("max_retries")).intValue());
                if (c.get("timeout_ms") != null) b.timeout(Duration.ofMillis(((Number) c.get("timeout_ms")).longValue()));
                if (Boolean.TRUE.equals(c.get("fake_sleep"))) {
                    b.sleeper(ms -> {
                        synchronized (WAITS) {
                            WAITS.add(ms);
                        }
                    });
                }
                client = b.build();
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("sdk_header", "java/" + Version.VERSION);
                return r;
            }
            case "call":
                return call((String) c.get("operation"), orEmpty(c.get("input")), (String) c.get("idempotency_key"));
            case "waits":
                synchronized (WAITS) {
                    return new ArrayList<Object>(WAITS);
                }
            case "texts": {
                List<Object> texts = new ArrayList<>();
                if (client != null) texts.add(client.toString());
                for (Throwable t : SEEN) {
                    texts.add(String.valueOf(t));
                    texts.add(String.valueOf(t.getMessage()));
                    StringWriter sw = new StringWriter();
                    t.printStackTrace(new PrintWriter(sw));
                    texts.add(sw.toString());
                    texts.add(Json.write(describe(t)));
                }
                return texts;
            }
            default:
                throw new IllegalStateException("unknown command " + cmd);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> orEmpty(Object o) {
        return o instanceof Map ? (Map<String, Object>) o : new LinkedHashMap<String, Object>();
    }

    @SuppressWarnings("unchecked")
    private static Object call(String operation, Map<String, Object> input, String idempotencyKey) {
        Map<String, Object> path = orEmpty(input.get("path"));
        Map<String, Object> query = orEmpty(input.get("query"));
        // JSON numbers must arrive as numbers: a fractional one is a double, which the SDK refuses for money.
        Map<String, Object> body = input.get("body") == null ? null : (Map<String, Object>) floats(input.get("body"));
        switch (operation) {
            case "checkKey":
                return client.key().retrieve().toMap();
            case "serverTrackEvents":
                return client.events().send((List<Map<String, Object>>) body.get("events"));
            case "serverIdentify":
                return client.visitors().identify((String) body.get("anonymous_id"), who(body));
            case "lookupCustomer":
                return client.customers().lookup(who(query));
            case "getCustomer":
                return client.customers().retrieve((String) path.get("customer_id"));
            case "getCustomerPoints":
                return client.customers().points((String) path.get("customer_id")).toMap();
            case "previewBill":
                return client.bills().preview(body);
            case "recordBill":
                return client.bills().create(body, idempotencyKey);
            case "recordReturn":
                return client.returns().create(body, idempotencyKey);
            default:
                throw new IllegalStateException("no such operation " + operation);
        }
    }

    private static LookupParams who(Map<String, Object> m) {
        if (m.get("phone") != null) return LookupParams.phone((String) m.get("phone"));
        if (m.get("email") != null) return LookupParams.email((String) m.get("email"));
        if (m.get("external_id") != null) return LookupParams.externalId((String) m.get("external_id"));
        return null;
    }

    private static Object floats(Object v) {
        if (v instanceof BigDecimal) return ((BigDecimal) v).doubleValue();
        if (v instanceof Map) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) out.put((String) e.getKey(), floats(e.getValue()));
            return out;
        }
        if (v instanceof List) {
            List<Object> out = new ArrayList<>();
            for (Object o : (List<?>) v) out.add(floats(o));
            return out;
        }
        return v;
    }

    private static Map<String, Object> describe(Throwable t) {
        Map<String, Object> e = new LinkedHashMap<>();
        if (t instanceof LoyaltteException) {
            LoyaltteException l = (LoyaltteException) t;
            e.put("type", typeName(l));
            e.put("status", l.getStatus() == 0 ? null : (Object) (long) l.getStatus());
            e.put("code", l.getCode());
            e.put("message", String.valueOf(l.getMessage()));
            e.put("fields", l.getFields().isEmpty() ? null : l.getFields());
            e.put("request_id", l.getRequestId());
            e.put("retry_after", l.getRetryAfter());
            e.put("idempotency_key", l.getIdempotencyKey());
        } else {
            e.put("type", t.getClass().getSimpleName());
            e.put("message", String.valueOf(t.getMessage()));
        }
        return e;
    }

    /** The contract names the error classes ApiError, ConnectionError, ...; the Java classes end in Exception. */
    private static String typeName(LoyaltteException l) {
        if (l instanceof AuthenticationException) return "AuthenticationError";
        if (l instanceof PermissionDeniedException) return "PermissionError";
        if (l instanceof NotFoundException) return "NotFoundError";
        if (l instanceof ConflictException) return "ConflictError";
        if (l instanceof ValidationException) return "ValidationError";
        if (l instanceof RateLimitException) return "RateLimitError";
        if (l instanceof ApiConnectionException) return "ConnectionError";
        if (l instanceof ApiException) return "ApiError";
        return "LoyaltteError";
    }
}
