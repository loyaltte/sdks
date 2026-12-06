# loyaltte 0.1.2 (Python)

The Loyaltte server SDK for Python: record bills and returns, look up customers and their points, send events, sign customers in to your app, and verify webhooks.

**Zero dependencies** (standard library only), fully typed (`py.typed`), Python 3.9+.

|                 |                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| Needs           | Python **3.9+**, nothing else                                                                                    |
| Source of truth | the contract in [`packages/sdk-spec`](https://github.com/loyaltte/sdks/tree/main/packages/sdk-spec) (Server API) |
| Use it on       | **your server only**: it holds a secret key. Apps and web pages use the publishable SDKs                         |

## Install

```sh
pip install loyaltte
```

## Keys

| Key             | Looks like                  | Where it goes                                 |
| --------------- | --------------------------- | --------------------------------------------- |
| **Secret key**  | `lyt_live_…` / `lyt_test_…` | `Loyaltte(...)`: server only, from an env var |
| Identify secret | `lps_…`                     | `loyaltte.sign_identity(...)`: server only    |
| Webhook secret  | `whsec_…`                   | `loyaltte.webhooks.verify(...)`: server only  |
| Publishable key | `lak_…`                     | apps and web pages: **never** here            |

`Loyaltte("lak_…")` and `Loyaltte("lps_…")` are refused with an error that says which key you need. The key is never in an error message, `repr` or log line.

## Quick start

```python
import os
from decimal import Decimal
from loyaltte import Loyaltte

client = Loyaltte(os.environ["LOYALTTE_SECRET_KEY"])

print(client.key.retrieve())                       # which account and mode, permissions, stores

found = client.customers.lookup(phone="9876543210")  # or email=..., or external_id=...
if found["found"]:
    print(client.customers.points(found["customer"]["id"]))

receipt = client.bills.create({
    "store_id": "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
    "bill_number": "BLR-IND-000482",
    "amount": Decimal("4200.00"),                   # or "4200.00": never a float
    "customer": {"phone": "9876543210"},
})
print(receipt["points_earned"], receipt["replayed"])
```

Options: `Loyaltte(secret_key, base_url="https://api.loyaltte.com", timeout=30, max_retries=7)`.

| Call                                                                        | API                                   |
| --------------------------------------------------------------------------- | ------------------------------------- |
| `client.key.retrieve()`                                                     | `GET /v1/key`                         |
| `client.events.send(events)`                                                | `POST /v1/events`                     |
| `client.visitors.identify(anonymous_id, phone=… / email=… / external_id=…)` | `POST /v1/identify`                   |
| `client.customers.lookup(phone=… / email=… / external_id=…)`                | `GET /v1/customers/lookup`            |
| `client.customers.retrieve(id)` / `.points(id)`                             | `GET /v1/customers/{id}` / `…/points` |
| `client.bills.preview(body)`                                                | `POST /v1/bills/preview`              |
| `client.bills.create(body, idempotency_key=None)`                           | `POST /v1/bills`                      |
| `client.returns.create(body, idempotency_key=None)`                         | `POST /v1/returns`                    |

Answers are plain dicts (with `TypedDict` shapes in `loyaltte.types` for your editor).

**Events** are sent in batches of at most 100 events and 64 KiB, in order, and the counts are summed (`batches` says how many requests were made). Give every event an `id` so a resend is counted once. If a later batch fails, the earlier ones were already accepted and the error is raised.

**Money is a decimal string.** Pass a `str` or a `Decimal`; a `float` in a bill, preview or return raises `TypeError` before anything is sent.

## Sign a customer in (your sign-in endpoint)

The app never tells Loyaltte who the customer is: your server signs the sign-in with your identify secret, and hands the app the values. The install id comes from the app (`SDK.installId`).

```python
import os
from flask import Flask, jsonify, request
from loyaltte import sign_identity

app = Flask(__name__)

@app.post("/loyaltte/sign-in")
def loyaltte_sign_in():
    customer = current_customer()          # your own session check; 401 if nobody is signed in
    signed = sign_identity(
        os.environ["LOYALTTE_IDENTIFY_SECRET"],
        customer.id,                       # your customer id (or the customer's mobile number)
        request.json["installId"],
    )
    return jsonify(signed)                 # {"customer_id", "timestamp", "signature", "bind": "install"}
```

FastAPI is the same: `return sign_identity(secret, user.id, body.install_id)`. Without an `install_id` you get the older plain form (`bind` is `None`). The server accepts a timestamp within 15 minutes. An `install_id` containing `:` is refused with `InvalidArgumentError` (a `ValidationError` and a `ValueError`, code `INVALID_ARGUMENT`), because `:` is the separator of the signed text. A customer id may contain `:` (a Shopify `gid://shopify/Customer/123`, say).

## Webhooks

Check the signature on the **raw body**, exactly as received. Parsing the JSON first and re-serialising it changes the bytes and breaks the check.

```python
import os
from flask import Flask, request
from loyaltte import WebhookSignatureError, webhooks

app = Flask(__name__)

@app.post("/loyaltte/webhook")
def loyaltte_webhook():
    try:
        event = webhooks.construct_event(
            os.environ["LOYALTTE_WEBHOOK_SECRET"],
            request.headers.get("Loyaltte-Signature"),
            request.get_data(),            # bytes, NOT request.json
        )
    except WebhookSignatureError:
        return "", 400
    if already_handled(event["id"]):       # ids are unique; a retry has the same id
        return "", 200
    handle(event["type"], event["data"])
    return "", 200
```

`webhooks.verify(secret_or_secrets, header, raw_body, tolerance=300, now=None) -> bool` is the same check without raising. It compares in constant time, refuses a timestamp more than `tolerance` seconds away (older or newer), treats a malformed header as `False`, and accepts any matching `v1` (during a secret rotation Loyaltte sends two). Pass a list of secrets to accept both old and new on your side.

## Bills and idempotency

`bills.create` and `returns.create` are safe to retry. If you pass no `idempotency_key`, the SDK makes a UUID and sends the **same one on every retry** of that call. To make a retry safe across your own process restarts or queues, pass your own stable key (a bill or order reference):

```python
client.bills.create(body, idempotency_key=f"order-{order.id}")
client.returns.create({"bill_number": "BLR-IND-000482", "return_number": "RET-000091", "amount": "2100.00"})
```

The same `bill_number` again returns the first receipt with `replayed: true`; the same key with a different body is a `ConflictError` (409).

## Errors

All errors derive from `LoyaltteError` (`status`, `code`, `message`, `fields`, `request_id`, `retry_after`):

| Class                   | When                                                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AuthenticationError`   | 401: the key is missing, revoked or mistyped                                                                                                                                                         |
| `PermissionDeniedError` | 403: the key lacks a permission (`fields["scope"]`) or the plan lacks the feature                                                                                                                    |
| `NotFoundError`         | 404                                                                                                                                                                                                  |
| `ConflictError`         | 409                                                                                                                                                                                                  |
| `ValidationError`       | 400, 422 (`fields` names each input), and any argument refused locally: status `None`, code `INVALID_ARGUMENT` (`InvalidArgumentError`, also a `ValueError`; `InvalidMoneyError` also a `TypeError`) |
| `RateLimitError`        | 429 (`retry_after` seconds)                                                                                                                                                                          |
| `ApiError`              | 5xx                                                                                                                                                                                                  |
| `APIConnectionError`    | no answer: DNS, connect, TLS, reset, timeout                                                                                                                                                         |
| `WebhookSignatureError` | from `webhooks.construct_event`                                                                                                                                                                      |

Quote `request_id` to support.

## Retries

Built in, per the contract: full-jitter exponential backoff (1 s base, 60 s cap, doubling), at most 8 attempts, on network errors and statuses 408, 425, 429, 500, 502, 503 and 504, honouring `Retry-After` (a call never sleeps more than 5 minutes in total). Other 4xx are never retried.

- `GET`s and `bills` / `returns` (idempotent) are retried freely.
- Other `POST`s (`events`, `identify`, `bills.preview`) are retried only when the request certainly never reached Loyaltte (the connection could not be made) or on a 429/503 that carries `Retry-After`. A 500 or a lost answer is raised, never repeated blindly.
- `max_retries=0` turns retries off.

TLS certificates are always verified, redirects are never followed (so the key cannot be sent to another host), and plain `http://` is accepted only for `localhost`.

## Develop

```sh
python -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/pytest && .venv/bin/ruff check . && .venv/bin/mypy
.venv/bin/python -m build        # sdist + wheel
```

MIT licence.
