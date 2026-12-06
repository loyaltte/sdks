# loyaltte-java

The Loyaltte **server** SDK for Java 11+. Look customers up, preview and record bills and returns, send events,
sign customers in to your app, and verify webhooks. Zero runtime dependencies (`java.net.http` only).

> Use this on your server only. It needs a **secret key** (`lyt_live_...` / `lyt_test_...`); never put one in an app or
> a web page. Publishable keys (`lak_...`) and identify secrets (`lps_...`) are refused by the client on purpose.

## Install

JitPack (built from the `java-v0.1.2` tag of [loyaltte/sdks](https://github.com/loyaltte/sdks)):

```kotlin
repositories { maven("https://jitpack.io") }
dependencies { implementation("com.github.loyaltte:sdks:java-v0.1.2") }
```

Maven Central (`com.loyaltte:loyaltte-java:0.1.0`) comes later. To try it locally today:
`./gradlew publishToMavenLocal`, then use `mavenLocal()` and `com.loyaltte:loyaltte-java:0.1.0`.

## Quick start

```java
import com.loyaltte.*;
import java.math.BigDecimal;
import java.util.Map;

Loyaltte client = new Loyaltte(System.getenv("LOYALTTE_SECRET_KEY"));
// or: Loyaltte.builder(key).baseUrl("https://api.loyaltte.com").timeout(Duration.ofSeconds(30)).maxRetries(7).build()

KeyInfo key = client.key().retrieve();                       // which account and mode; a good first call
Map<String, Object> found = client.customers().lookup(LookupParams.phone("9876500001"));
PointsBalance points = client.customers().points("<customer id>");
```

Resources: `key().retrieve()`, `events().send(list)`, `visitors().identify(anonymousId, LookupParams)`,
`customers().lookup(LookupParams) / retrieve(id) / points(id)`, `bills().preview(body) / create(body[, idempotencyKey])`,
`returns().create(body[, idempotencyKey])`. The client is thread-safe; share one.

Responses are `Map<String,Object>` / `List<Object>`: integers are `Long`, other numbers `BigDecimal` (never a double),
money is always a decimal **string**. `KeyInfo` and `PointsBalance` are small typed wrappers (`toMap()` gives the raw map).

`events().send` splits big lists into batches of at most 100 events and 64 KiB and sums the counts (`batches` says how
many requests were made). Give each event an `id`: events are not retried after a lost answer, and the id is what
makes your own resend count once.

## Bills and returns: idempotency

```java
Map<String, Object> bill = Map.of(
    "bill_number", "INV-1042",
    "amount", new BigDecimal("4200.00"),            // BigDecimal or String; a double/float is refused
    "customer", Map.of("phone", "9876500001"));

try {
    Map<String, Object> receipt = client.bills().create(bill);   // makes a UUID Idempotency-Key, reused on every retry
} catch (LoyaltteException e) {
    // The write may or may not have happened. Retry with the SAME key and it cannot be recorded twice:
    client.bills().create(bill, e.getIdempotencyKey());
}
```

Pass your own key (1-255 printable ASCII characters, e.g. derived from your return number) to make a retry safe
across restarts. `bills().preview(body)` records nothing.

## Sign-in endpoint (Spring)

Your server signs; the app only passes the values on. Keep the identify secret (`lps_...`, Settings > App push) server-side.

```java
@PostMapping("/loyaltte/sign-in")
Map<String, Object> signIn(@RequestBody Map<String, String> body, Principal user) {
    return Identity.sign(System.getenv("LOYALTTE_IDENTIFY_SECRET"), user.getName(), body.get("installId")).toMap();
    // {customer_id, timestamp, signature, bind: "install"}; the server accepts +/- 900 s
}
```

`Identity.sign(secret, customerId)` is the older plain form (`bind` is null). Ids are signed as UTF-8. An `installId` containing `:` (the separator of the signed text) is refused with a `ValidationException` (code `INVALID_ARGUMENT`). A `customerId` may contain `:` (a Shopify `gid://shopify/Customer/123`, say).

## Webhooks (read the RAW body)

Verify the bytes exactly as received, before any JSON parsing; a re-serialised body will not match.

```java
@PostMapping("/loyaltte/webhook")
ResponseEntity<Void> hook(@RequestBody byte[] raw, @RequestHeader("Loyaltte-Signature") String sig) {
    try {
        Map<String, Object> event = Webhook.constructEvent(System.getenv("LOYALTTE_WEBHOOK_SECRET"), sig, raw);
        // handle event ...
        return ResponseEntity.ok().build();
    } catch (WebhookSignatureException e) {
        return ResponseEntity.badRequest().build();
    }
}
```

`Webhook.verify(...)` returns a boolean (constant-time compare; a timestamp more than 300 s away in either direction is
refused; a malformed header is `false`). During a secret rotation pass several secrets:
`Webhook.verify(List.of(newSecret, oldSecret), header, raw, 300, null)`.

## Errors

All unchecked, all extend `LoyaltteException` (`getStatus()`, `getCode()`, `getFields()`, `getRequestId()`,
`getRetryAfter()`, `getIdempotencyKey()`): `AuthenticationException` 401, `PermissionDeniedException` 403
(`getFields().get("scope")` names the permission), `NotFoundException` 404, `ConflictException` 409,
`ValidationException` 400/422, `RateLimitException` 429, `ApiException` 5xx, `ApiConnectionException` (no answer,
timeout, TLS failure), `WebhookSignatureException`. The secret key never appears in a message or `toString()`.
Bad arguments (`.`/`..` ids, a float amount, an odd idempotency key) throw `ValidationException` (status 0, code `INVALID_ARGUMENT`) before any request; a wrong key type throws `LoyaltteException` with code `INVALID_KEY`.

## Retries

Per the API contract: full-jitter exponential backoff (1 s base, 60 s cap, up to 7 retries), only on 408, 425, 429, 500,
502, 503, 504 and network errors, honouring `Retry-After`; total sleeping per call is capped at 300 s.
GET, `bills().create` and `returns().create` retry freely (the same Idempotency-Key every time). Other POSTs retry only when
the request certainly never reached the server (could not connect) or on a 429 that carries `Retry-After`.
TLS certificate failures are never retried and verification cannot be turned off. Redirects are not followed.
`maxRetries(0)` turns retrying off. Timeouts apply per attempt.

## Development

```
export JAVA_HOME=$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home
./gradlew test javadoc harness
java -Dfile.encoding=UTF-8 -cp build/classes/java/main:build/harness Harness < cases   # same stdin protocol as packages/dev-portal/samples/server/*/_harness.*
```

### JitPack note

JitPack reads `jitpack.yml` at the root of loyaltte/sdks; a `java-v*` tag builds this SDK, an `android-v*` tag the
Android SDK.

MIT licensed.
