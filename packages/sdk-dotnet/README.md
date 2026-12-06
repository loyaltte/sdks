# Loyaltte 0.1.2 (.NET)

The Loyaltte server SDK for .NET: record bills and returns, look customers up, send website and app events, sign customers in for your mobile app and verify webhooks.

|         |                                                                                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs   | .NET 8+ or any .NET Standard 2.0 runtime (.NET Framework 4.6.2+, .NET Core 2.0+). The only dependency is `System.Text.Json`, and only on netstandard2.0. |
| Source  | [`packages/sdk-dotnet`](.) in the monorepo; contract in [`packages/sdk-spec`](../sdk-spec)                                                               |
| Returns | `System.Text.Json.JsonElement` (decoded from the API's JSON), so there is nothing to keep in step with the API.                                          |

## Install

```sh
dotnet add package Loyaltte
```

## Keys

Make a **secret key** in Loyaltte (Settings > API keys) and keep it on your server: an environment variable or a secret store, never in a page, an app or a repository. The client refuses a publishable key (`lak_...`) and an identify secret (`lps_...`) with a clear error, and never prints the key in an exception message, `ToString()` or a log line.

There are three different secrets. Do not mix them:

| Secret                 | Looks like     | Used for                                            |
| ---------------------- | -------------- | --------------------------------------------------- |
| Secret API key         | `lyt_live_...` | `new LoyaltteClient(...)`: every API call           |
| Identify secret        | `lps_...`      | `Identity.Sign()`: signing customers in for the app |
| Webhook signing secret | `whsec_...`    | `Webhook.Verify()`: checking webhook deliveries     |

## Quick start

```csharp
using Loyaltte;

using var client = new LoyaltteClient(Environment.GetEnvironmentVariable("LOYALTTE_SECRET_KEY")!);

await client.Key.RetrieveAsync();                                          // which account and mode, permissions, stores
var found = await client.Customers.LookupAsync(phone: "9876543210");       // { "found": true, "customer": { ... } }
await client.Customers.RetrieveAsync(customerId);
await client.Customers.PointsAsync(customerId);                            // balance, earned, redeemed, expiring soon
await client.Visitors.IdentifyAsync("v_8f2c91d4a7", phone: "9876543210");
await client.Events.SendAsync(new object[] { new { id = "evt_1", type = "page_viewed", anonymous_id = "v_8f2c91d4a7" } });
await client.Bills.PreviewAsync(new { store_id = storeId, amount = 4200.00m, customer = new { phone = "9876543210" } });
await client.Bills.CreateAsync(body, "order-10442");                       // see "Bills" below
await client.Returns.CreateAsync(new { bill_number = "BLR-000482", return_number = "RET-91", amount = "2100.00" });
```

Every call is `async` and takes an optional `CancellationToken`. Request bodies are anonymous objects, your own classes, dictionaries or `JsonElement`s. Property names of your own classes are sent in `snake_case` (`StoreId` becomes `store_id`); dictionary keys and anonymous-type names are sent exactly as written. Read an answer with the usual `JsonElement` API:

```csharp
var receipt = await client.Bills.CreateAsync(body);
var points = receipt.GetProperty("points_earned").GetInt32();
```

Options (all optional): `new LoyaltteClient(key, new LoyaltteClientOptions { BaseUrl = "https://api.loyaltte.com", Timeout = TimeSpan.FromSeconds(30), MaxRetries = 7, HttpClient = http })`. `BaseUrl` must be https (http only for localhost) and must never come from user input: the key is sent there.

`Events.SendAsync()` takes any number of events: it splits them into calls of at most 100 events (and 64 KB) and adds the answers together (`EventsResult`). Give every event an `id` so a resend is counted once.

### HttpClient and dependency injection

Pass your own `HttpClient` (or just an `HttpMessageHandler`) so connections are pooled and your handlers apply:

```csharp
builder.Services.AddHttpClient("loyaltte")
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
builder.Services.AddSingleton(sp => new LoyaltteClient(
    builder.Configuration["Loyaltte:SecretKey"]!,
    new LoyaltteClientOptions { HttpClient = sp.GetRequiredService<IHttpClientFactory>().CreateClient("loyaltte") }));
```

The SDK never changes an injected client's headers, `BaseAddress` or `Timeout` (it times each attempt itself) and never disposes it. **Turn off redirects on a client you inject** (as above): a redirect would carry the key to another host. The client the SDK builds itself never follows them.

## Bills, money and idempotency

Money is a `decimal` or a decimal **string** (`"4200.00"`), never a `double` or `float`: a floating-point number anywhere in a bill or return body, or an `amount` that is not decimal text like `"4200.00"`, throws `ValidationException` (code `INVALID_ARGUMENT`) before anything is sent. A `decimal` is sent as a string with the invariant culture, whatever the server's locale.

`Bills.CreateAsync()` and `Returns.CreateAsync()` always send an `Idempotency-Key` (1 to 255 printable ASCII characters). Pass your own (an order reference is ideal) or the SDK makes a UUID. Every retry of the call reuses the same key, so a bill is never recorded twice: if the first try reached the server, the retry gets the first receipt back (`replayed: true`). To stay safe across a crash or a queue retry, pass the same key you used before; a failed call's exception carries it as `ex.IdempotencyKey`.

```csharp
try
{
    var bill = await client.Bills.CreateAsync(new
    {
        store_id = storeId,
        bill_number = "BLR-IND-000482",
        amount = 4200.00m,
        occurred_at = DateTimeOffset.Parse("2026-11-16T13:05:00+05:30"),
        customer = new { phone = "9876543210" },
        items = new[] { new { name = "Cotton bedsheet set", sku = "KV-BS-118", amount = 4200.00m, quantity = 1 } },
    }, "order-10442");
}
catch (ConflictException)
{
    // the same key (or bill number) was used for a different bill
}
```

## Sign customers in (for your mobile app)

Your server signs; the app only passes the result to the SDK. Use the **identify secret**, never the API key.

```csharp
// ASP.NET Core minimal API
app.MapPost("/loyaltte/sign-in", (HttpContext http, SignInRequest body) =>
{
    var customerId = http.User.FindFirst("sub")!.Value;                    // your own authenticated user
    return Results.Json(Identity.Sign(Environment.GetEnvironmentVariable("LOYALTTE_IDENTIFY_SECRET")!, customerId, body.InstallId));
    // { "customer_id": ..., "timestamp": ..., "signature": ..., "bind": "install" }
}).RequireAuthorization();

record SignInRequest(string? InstallId);
```

`SignedIdentity` serialises with the names the SDKs expect, so return it as is. Customer and install ids are joined with `:`, so an `installId` containing `:` is refused with a `ValidationException` (code `INVALID_ARGUMENT`). A `customerId` may contain `:` (a Shopify `gid://shopify/Customer/123`, say). Without an install id you get the older plain form (`Bind` is `null`). The signature is valid for 15 minutes.

## Webhooks

Verify the **raw body exactly as received**: re-encoding the JSON changes the bytes and the check fails.

```csharp
app.MapPost("/loyaltte/webhook", async (HttpRequest req) =>
{
    using var ms = new MemoryStream();
    await req.Body.CopyToAsync(ms);                                        // raw bytes, not a bound model
    try
    {
        var ev = Webhook.ConstructEvent(
            Environment.GetEnvironmentVariable("LOYALTTE_WEBHOOK_SECRET")!,
            req.Headers["Loyaltte-Signature"].ToString(),
            ms.ToArray());
        // A signature stays valid for 5 minutes, so dedupe on ev.GetProperty("id"): ignore one you have handled.
        return Results.Ok();                                               // answer 2xx quickly
    }
    catch (WebhookSignatureException)
    {
        return Results.BadRequest();
    }
});
```

`Webhook.Verify(secretOrSecrets, header, rawBody, tolerance: 300, now: null)` returns a `bool` and takes the body as `byte[]` or `string`. It compares in constant time (`CryptographicOperations.FixedTimeEquals` on .NET 8, a manual constant-time loop on netstandard2.0), refuses a timestamp more than 300 seconds from now (past or future), accepts any matching `v1` in the header, and returns `false` for a malformed header. During a secret rotation pass both secrets as an `IEnumerable<string>`.

## Errors

Every error extends `LoyaltteException`, which has `Status`, `Code`, `Fields`, `RequestId`, `RetryAfter` and `IdempotencyKey`. Quote `RequestId` when you contact support.

| Class                       | When                                                |
| --------------------------- | --------------------------------------------------- |
| `AuthenticationException`   | 401: no key, or it is revoked or mistyped           |
| `PermissionDeniedException` | 403: the key lacks a permission (`Fields["scope"]`) |
| `NotFoundException`         | 404                                                 |
| `ConflictException`         | 409                                                 |
| `ValidationException`       | 400 or 422 (`Fields`)                               |
| `RateLimitException`        | 429 (`RetryAfter`)                                  |
| `ApiException`              | 5xx, and an answer that is not JSON                 |
| `ApiConnectionException`    | no answer: DNS, connect, TLS, timeout               |
| `WebhookSignatureException` | `Webhook.ConstructEvent()` failed                   |

Bad arguments (an empty id, `.` or `..` as an id, a float amount, a key with odd characters) throw `ValidationException` (`Status` null, code `INVALID_ARGUMENT`, `Fields` naming the input) before anything is sent; a refused key (`lak_`, `lps_`, odd characters) throws `LoyaltteException` with code `INVALID_KEY` when the client is built. A cancelled `CancellationToken` throws `OperationCanceledException`.

## Retries

Built in, following the contract: full-jitter exponential backoff (1 s, doubling, up to 60 s), up to 8 attempts (`MaxRetries` = 7; set 0 to turn it off), on network errors and status 408, 425, 429, 500, 502, 503 and 504, honouring `Retry-After`. The total time spent waiting in one call is capped at 300 seconds, however large a `Retry-After` is: one that does not fit in what is left of that budget ends the call with the 429 or 503 error instead of retrying early.

- Reads (`GET`) are retried freely.
- Bills and returns are retried because they carry an `Idempotency-Key` (see above).
- Other writes (`Events`, `Visitors.IdentifyAsync`) are **not** retried after a server error or a timeout, because a repeat might not be harmless. They are retried only when the request certainly never reached Loyaltte (could not resolve or connect) or on 429 with a `Retry-After`.
- A TLS certificate failure is never retried and the request is never sent over an unverified connection.

## Develop

```sh
dotnet test tests/Loyaltte.Tests              # xUnit, stub handler + HttpListener
dotnet pack src/Loyaltte -c Release           # Loyaltte.0.1.2.nupkg (+ .snupkg) with this README and the MIT license
dotnet test tests/Loyaltte.Tests --filter PassesTheSharedServerContract   # the shared server contract (needs node and packages/sdk-spec; skips without)
dotnet run --project tools/ContractHarness       # its stdin/stdout harness (tools/ContractHarness, not packed)
dotnet run --project tools/Harness < cases    # the sign / verify stdin protocol used by packages/dev-portal samples
```

No Docker-free .NET SDK? `docker run --rm -v "$PWD":/w -w /w/packages/sdk-dotnet mcr.microsoft.com/dotnet/sdk:8.0 dotnet test tests/Loyaltte.Tests`.
