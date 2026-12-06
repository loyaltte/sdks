# loyaltte/loyaltte-php 0.1.3

The Loyaltte server SDK for PHP: record bills and returns, look customers up, send website and app events, sign customers in for your mobile app and verify webhooks.

|         |                                                                                                                                                                                                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs   | PHP **7.4+** with `ext-curl` and `ext-json`. No other dependencies (no Guzzle, no PSR packages).                                                                                                                                                                                                                                            |
| Source  | [`packages/sdk-php`](https://github.com/loyaltte/sdks/tree/main/packages/sdk-php) in [loyaltte/sdks](https://github.com/loyaltte/sdks) (issues go there), mirrored to [loyaltte/sdk-php](https://github.com/loyaltte/sdk-php) for Composer; contract in [`packages/sdk-spec`](https://github.com/loyaltte/sdks/tree/main/packages/sdk-spec) |
| Returns | Plain PHP arrays, decoded from the API's JSON.                                                                                                                                                                                                                                                                                              |

## Install

```sh
composer require loyaltte/loyaltte-php
```

## Keys

Make a **secret key** in Loyaltte (Settings > API keys) and keep it on your server: an environment variable, never in a page, an app or a repository. The client refuses a publishable key (`lak_...`) and an identify secret (`lps_...`) with a clear error, and never prints the key in an error message, `var_dump` or `print_r`.

There are three different secrets. Do not mix them:

| Secret                 | Looks like     | Used for                                             |
| ---------------------- | -------------- | ---------------------------------------------------- |
| Secret API key         | `lyt_live_...` | `new Loyaltte(...)`: every API call                  |
| Identify secret        | `lps_...`      | `Identity::sign()`: signing customers in for the app |
| Webhook signing secret | `whsec_...`    | `Webhook::verify()`: checking webhook deliveries     |

## Quick start

```php
<?php
require 'vendor/autoload.php';

use Loyaltte\Loyaltte;

$client = new Loyaltte(getenv('LOYALTTE_SECRET_KEY'));

$client->key->retrieve();                                        // which account and mode, permissions, stores
$client->customers->lookup(['phone' => '9876543210']);           // ['found' => true, 'customer' => [...]]
$client->customers->retrieve($customerId);
$client->customers->points($customerId);                         // balance, earned, redeemed, expiring soon
$client->visitors->identify(['anonymous_id' => 'v_8f2c91d4a7', 'phone' => '9876543210']);
$client->events->send([['id' => 'evt_1', 'type' => 'page_viewed', 'anonymous_id' => 'v_8f2c91d4a7']]);
$client->bills->preview(['store_id' => $storeId, 'amount' => '4200.00', 'customer' => ['phone' => '9876543210']]);
$client->bills->create($body, 'order-10442');                    // see "Bills" below
$client->returns->create(['bill_number' => 'BLR-000482', 'return_number' => 'RET-91', 'amount' => '2100.00']);
```

Options (all optional): `new Loyaltte($key, ['base_url' => 'https://api.loyaltte.com', 'timeout' => 30, 'max_retries' => 7, 'transport' => $transport, 'sleep' => $callable])`. `base_url` must be https (http only for localhost) and must never come from user input: the key is sent there.

`events->send()` takes any number of events: it splits them into calls of at most 100 events (and 64 KB) and adds the answers together. Give every event an `id` so a resend is counted once.

## Bills, money and idempotency

Money is a decimal **string** (`'4200.00'`), never a float: a float in an `amount` or `quantity` field throws `ValidationError` before anything is sent.

`bills->create()` and `returns->create()` always send an `Idempotency-Key`. Pass your own (an order reference is ideal) or the SDK makes a UUID v4. Every retry of the call reuses the same key, so a bill is never recorded twice: if the first try reached the server, the retry gets the first receipt back (`replayed: true`). To stay safe across a crash or a queue retry, pass the same key you used before; a failed call's error carries it as `$e->idempotencyKey`.

```php
try {
    $bill = $client->bills->create([
        'store_id'    => $storeId,
        'bill_number' => 'BLR-IND-000482',
        'amount'      => '4200.00',
        'occurred_at' => '2026-11-16T13:05:00+05:30',
        'customer'    => ['phone' => '9876543210'],
        'items'       => [['name' => 'Cotton bedsheet set', 'sku' => 'KV-BS-118', 'amount' => '4200.00', 'quantity' => 1]],
    ], 'order-10442');
} catch (\Loyaltte\ConflictError $e) {
    // the same key (or bill number) was used for a different bill
}
```

## Sign customers in (for your mobile app)

Your server signs; the app only passes the result to the SDK. Use the **identify secret**, never the API key.

```php
// POST /loyaltte/sign-in  (plain PHP)
$installId = $_POST['install_id'] ?? null;   // the app sends SDK.installId
$session = \Loyaltte\Identity::sign(getenv('LOYALTTE_IDENTIFY_SECRET'), $currentUser->id, $installId);
header('Content-Type: application/json');
echo json_encode($session);   // ['customer_id' => ..., 'timestamp' => ..., 'signature' => ..., 'bind' => 'install']
```

Laravel:

```php
Route::post('/loyaltte/sign-in', function (Request $request) {
    return response()->json(\Loyaltte\Identity::sign(
        config('services.loyaltte.identify_secret'),
        (string) $request->user()->id,
        $request->string('install_id')->toString() ?: null
    ));
})->middleware('auth');
```

Customer and install ids are joined with `:`, so an `install_id` containing `:` is refused with a `ValidationError` (code `INVALID_ARGUMENT`). A `customer_id` may contain `:` (a Shopify `gid://shopify/Customer/123`, say). Without an install id you get the older plain form (`bind` is `null`). The signature is valid for 15 minutes.

## Webhooks

Verify the **raw body exactly as received**: re-encoding the JSON changes the bytes and the check fails.

```php
// plain PHP
$raw = file_get_contents('php://input');
try {
    $event = \Loyaltte\Webhook::constructEvent(
        getenv('LOYALTTE_WEBHOOK_SECRET'),
        $_SERVER['HTTP_LOYALTTE_SIGNATURE'] ?? '',
        $raw
    );
} catch (\Loyaltte\WebhookSignatureError $e) {
    http_response_code(400);
    exit;
}
// A signature stays valid for 5 minutes, so dedupe on $event['id']: ignore one you have handled. Answer 2xx quickly.
```

Laravel: `$request->getContent()` is the raw body and `$request->header('Loyaltte-Signature')` the header.

`Webhook::verify($secretOrSecrets, $header, $rawBody, $tolerance = 300, $now = null)` returns a bool. It compares in constant time, refuses a timestamp more than 300 seconds from now (past or future), accepts any matching `v1` in the header, and returns `false` for a malformed header. During a secret rotation pass both secrets as an array.

## Errors

Every error extends `\Loyaltte\LoyaltteError`, which has `status`, `errorCode`, `fields`, `requestId` and `retryAfter` (and the usual `getMessage()`).

| Class                   | When                                                           |
| ----------------------- | -------------------------------------------------------------- |
| `AuthenticationError`   | 401: no key, or it is revoked or mistyped                      |
| `PermissionError`       | 403: the key lacks a permission (`fields['scope']`)            |
| `NotFoundError`         | 404                                                            |
| `ConflictError`         | 409                                                            |
| `ValidationError`       | 400 or 422 (`fields`), and bad arguments caught before sending |
| `RateLimitError`        | 429 (`retryAfter` seconds)                                     |
| `ApiError`              | 5xx and any other unexpected status                            |
| `ConnectionError`       | no answer: DNS, connect, TLS, timeout                          |
| `WebhookSignatureError` | `Webhook::constructEvent()` failed                             |

Quote `requestId` when you contact support.

## Retries

Built in, following the contract: full-jitter exponential backoff (1 s, doubling, up to 60 s), up to 8 attempts (`max_retries` = 7; set 0 to turn it off), on network errors and status 408, 425, 429, 500, 502, 503 and 504, honouring `Retry-After`.

- Reads (`GET`) are retried freely.
- Bills and returns are retried because they carry an `Idempotency-Key` (see above).
- Other writes (`events`, `visitors->identify`) are **not** retried after a server error or a timeout, because a repeat might not be harmless. They are retried only when the request certainly never reached Loyaltte (could not resolve or connect) or on 429 with a `Retry-After`.
- A **TLS certificate failure** is never retried: `ConnectionError` with code `TLS_VERIFICATION_FAILED`.

## Other HTTP stacks (WordPress, tests)

HTTP is behind `\Loyaltte\Http\TransportInterface` (one method, `send()`). Pass your own as the `transport` option, for example one built on `wp_remote_request`, or a fake in tests. TLS verification is on in the default transport and redirects are not followed (so the key is never sent to another host).

## Tests

```sh
composer install
vendor/bin/phpunit          # includes a PHP built-in-server stub and the identity contract vectors
vendor/bin/phpstan analyse  # level 8
```

`tests/_harness.php` speaks the same stdin protocol as the dev-portal server samples (`sign` and `verify` lines), so `scripts/check-samples.mjs` style checks can drive it.

## License

MIT
