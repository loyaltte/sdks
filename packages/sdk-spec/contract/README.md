# The SDK contract suite

Everything an SDK must do, as data. A new SDK is "done" when it passes this suite. Nothing here is specific to a language.

```
contract/
  vectors/     wire vectors: requests, expected answers, error cases, batching, idempotency (JSON)
  rules/       numbers and rules an SDK implements: retry/backoff, batching, offline queue, ids, identity (JSON)
  scenarios/   what an SDK must DO end to end, in neutral verbs, asserted against the mock (JSON)
  server/      the SERVER API (secret keys, /v1/…): vectors/ (wire) and scenarios/ (what a server SDK must do)
  run.mjs      the reference interpreter of the wire vectors (node, no dependencies)
  server-run.mjs  the reference runner of the server scenarios: drives any server SDK through a harness
  selftest.mjs the suite checking itself
../mock/       the mock server (and its JSON Schema validator)
```

## How an SDK uses it

1. **Build your transport from `../openapi.yaml`** (operation ids, bodies, headers). Read the batch size, flush interval, retry numbers and limits from `GET /sdk/config` rather than hard-coding them (`rules/batching.json` lists the fallbacks).
2. **Implement the rules** in `rules/*.json` (retry and backoff, batching, the offline queue, ids, identity). Each has worked examples: turn them into unit tests.
3. **Run the mock** (`node packages/sdk-spec/mock/server.mjs --port 4010`; key `lak_mock_publishable_key_0001`, identify secret `lps_mock_identify_secret_0001`, member phone `9876500001`) and write a small _scenario player_ in your test code: it reads `scenarios/*.json`, maps each verb to your public API (`track`, `flush`, `registerPush`, `identify`, `signOut`, …) and, after the steps, compares your SDK with `GET /__mock/state` and `GET /__mock/requests`. Reset between scenarios with `POST /__mock/reset`.
4. **Check your wire format** by running the wire vectors against the mock with your own HTTP stack if you like, or just rely on the scenarios: the mock validates every request body and every answer against the spec and answers a 400 `VALIDATION_ERROR` naming the first mismatch.
5. **Send the headers** on every request: `X-Loyaltte-Key: <publishable key>` and `X-Loyaltte-SDK: <platform>/<version>` (platform one of `x-sdk-platforms` in the spec). The scenarios assert both.

Test hooks your SDK needs for scenarios: a way to make its transport fail like "no connection", a clock it can be told to advance (flush timers, backoff waits, event ages), a way to restart over the same storage, and a way to read its queue length and last waits. They are test-only.

## Wire vectors (`vectors/*.json`)

```json
{
  "name": "devices",
  "description": "…",
  "tags": ["mock-only"],
  "steps": [
    {
      "name": "what this step shows",
      "vars": { "ts": "{{now:-3600}}" },
      "request": {
        "operation": "registerDevice",
        "auth": "header",
        "headers": { "X-Loyaltte-SDK": "android/1.2.0" },
        "body": { "install_id": "inst_{{run}}_a1", "platform": "android" }
      },
      "expect": { "status": 200, "body": { "device_id": "$uuid", "created": true }, "headers": {} },
      "save": { "secret": "device_secret" }
    },
    { "control": { "path": "fail", "body": { "operationId": "trackEvents", "status": 503 } } }
  ]
}
```

- `operation` is an `operationId` of the spec (method and path come from it). `auth`: `header` (default), `bearer`, `body` (the older `app_key`), `none`. `raw` sends a string as the body. A header set to `null` is removed.
- `expect.status: 0` means the connection failed (a lost reply).
- **Variables** `{{name}}`: `key`, `identify_secret`, `customer` (a member), `unknown_customer`, `run` (random per vector: keeps ids from meeting), `now` (unix seconds, fixed per vector), anything `save`d or set in `vars`. **Functions**: `{{now:-3600}}`, `{{iso_now:86400}}`, `{{uuid}}`, `{{sign:customer[:ts]}}` (plain identify signature), `{{sign_bound:customer:install[:ts]}}` (install-bound). A string that is exactly one placeholder keeps its type. `{"$repeat": {"count": 100, "item": {…"{{i}}"…}}}` builds an array.
- **Matchers** in `expect.body`: a literal must be equal; objects match as a subset; arrays match element by element and by length; `$any $string $nonempty $int $bool $null $uuid $iso $absent $object $array`, `{"$regex": "…"}`, `{"$length": n}`, `{"$oneOf": […]}`.
- Whatever a server answers with 200 is also validated against the spec's response schema.
- `tags: ["mock-only"]`: needs the mock's control endpoints; skipped against a real server. `control` steps call them.

## The mock server's control endpoints

Not part of the Loyaltte API: only of the mock.

| Endpoint                                                                                | Does                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /__mock/reset`                                                                    | forget everything                                                                                                                                |
| `GET /__mock/state`                                                                     | devices, session count, every event stored (by id), receipts, inbox, consent                                                                     |
| `GET /__mock/requests`                                                                  | every SDK call received in order: `operationId`, `sdk` header, key, body                                                                         |
| `POST /__mock/fail {operationId?, status?, code?, retry_after?, mode?, processFirst?}`  | the next matching call fails (queue several for several failures). `processFirst`: it IS processed, but the reply is lost (the connection drops) |
| `POST /__mock/limit {operationId?, max, retry_after}`                                   | 429 with `Retry-After` after `max` calls (`max: null` clears)                                                                                    |
| `POST /__mock/clock {offset_seconds}`                                                   | move the server's clock (sign-in and session expiry)                                                                                             |
| `POST /__mock/config {minVersions?, batchSize?, flushIntervalSeconds?, push?, events?}` | what `GET /sdk/config` answers                                                                                                                   |

## Server SDKs (node, python, php, java, …)

Everything above is for the SDKs inside apps and pages (publishable key, `/api/v1/sdk/*`). A **server SDK** calls the Server API (`/v1/*`, tag "Server API") with a **secret key**, and also signs customers in and verifies webhooks. It is done when it passes:

| What                   | Where                     | How                                                                                                             |
| ---------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Identity signing       | `rules/identity.json`     | `vectors[]`: plain and install-bound, unicode included; `refusals[]`: install ids with `:` that `sign` refuses. |
| Webhook verification   | `rules/webhooks.json`     | `cases[]` (24: rotation, replay window, malformed headers, non-UTF-8 bytes). Unit tests.                        |
| What a server SDK does | `rules/server.json`       | headers, key refusal and secrecy, retries by operation class, idempotency, money, limits, errors.               |
| The wire               | `server/vectors/*.json`   | same format as `vectors/`; extra `auth` modes below. They pin the mock (tag `mock-only`).                       |
| Behaviour end to end   | `server/scenarios/*.json` | driven through a **harness** (below) by `server-run.mjs`, against the mock.                                     |

`identity.json` and `webhooks.json` are the single source for every language: `packages/dev-portal/scripts/check-samples.mjs` feeds the same cases to the Node, Python, PHP, Java and Go samples, and the Node SDK's tests read them too.

**Mock fixtures** (`FIXTURES` in `mock/server.mjs`; all obviously fake): secret key `lyt_test_contract_00000000000000000000` (every permission the mock serves: `events:write`, `customers:read`, `points:read`, `bills:write`), `lyt_test_contract_readonly_0000000000` (`customers:read` and `points:read` only: a 403 elsewhere), `lyt_test_contract_revoked_00000000000` (always 401). The member is `9876500001` (also `asha.verma@example.com`, `external_id` `SHOP-10442`, id `3f1c2a9e-5b7d-4c11-9a2e-7d4b8c6e1f20`, 1,240 points); the store is `8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f`. Points move with every bill and return, so a scenario proves "recorded once" by reading the balance.

What the mock does on `/v1/*`: **Bearer** or **X-API-Key** auth (401), the operation's permission (403 with `fields.scope`), the required `Idempotency-Key` on bills and returns (400), request bodies against the spec's schemas (400), answers checked against the spec's examples (`mock/shape.mjs`), **Idempotency-Key semantics** (same key and body: the first answer with `replayed: true`; same key, other body: 409 `IDEMPOTENCY_KEY_REUSED`), bill and return numbers (same number, same bill: replayed; another bill: 409 `CONFLICT`), an `X-Request-Id` header on every answer, and the same `/__mock/fail` and `/__mock/limit` hooks as the SDK paths (a 429 with `Retry-After`, a lost reply, `processFirst`). The mock never stores the secret key: `GET /__mock/requests` shows `auth: { scheme: "bearer" | "x-api-key", valid }`, the `idempotencyKey`, the `query` and the `body` of each call. `GET /__mock/server-state` shows the member's points, the events, bills and returns recorded.

Wire vectors accept more `auth` values: `secret` (Bearer), `api-key` (X-API-Key), `readonly`, `revoked`, `publishable` (a `lak_` key where a secret one belongs). `request.query` sets a query string; `{param}` in a path comes from the variables (`{{customer_id}}`). Variables for the server: `secret_key`, `readonly_key`, `revoked_key`, `store_id`, `customer_id`, `customer_phone`, `customer_email`, `external_id`.

### Server SDK harness

A harness is a small program **in the SDK's language** that maps these commands to the SDK's public API. `server-run.mjs` starts it once per scenario, writes one JSON command per line to its stdin and reads one JSON answer per line from its stdout (anything else on stdout is ignored; stderr is for you). Nothing here is Node-specific, so a Python or PHP SDK needs only its own harness.

```sh
node packages/sdk-spec/contract/server-run.mjs --harness "node packages/sdk-node/harness/harness.mjs"
node packages/sdk-spec/contract/run.mjs --server-harness "python3 packages/sdk-python/tests/harness.py"   # the same
#   --only <part of a scenario name>   --base-url http://127.0.0.1:4010 (a running mock; default: one in-process)
```

Every command is `{"id": <int>, "cmd": "<name>", …}` and is answered `{"id": <same>, "ok": true, "result": …}` or `{"id": <same>, "ok": false, "error": {…}}`, in order. An `error` is the SDK's typed error: `{"type", "status", "code", "message", "fields", "request_id", "retry_after", "idempotency_key"}` (`type` is the class name from `rules/server.json` > `errors.types`; `status` and the rest are `null` when absent). An exception that is not the SDK's own is `{"type": "<its class>", "message": …}`.

| `cmd`   | Fields                                                                                                                    | Answers                                                                                                                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`  | `base_url`, `secret_key`, `max_retries` (omit for the SDK's default), `timeout_ms` (omit for default), `fake_sleep: true` | builds the client. `result: {"sdk_header": "<platform>/<version>"}`; or an error when the SDK refuses the key (`LoyaltteError`, code `INVALID_KEY`).                                                                        |
| `call`  | `operation` (an `operationId` of the Server API), `input: {path?, query?, body?}`, `idempotency_key?`                     | calls the SDK's method for that operation. `result` is the answer body **exactly as the API sent it** (JSON). On failure, the typed error.                                                                                  |
| `waits` | none                                                                                                                      | `result`: the milliseconds the SDK waited between attempts since `init`, in order (a list; `[]` when it never waited).                                                                                                      |
| `texts` | none                                                                                                                      | `result`: every string the SDK can show: the client printed in every way the language has, every error raised so far (message, repr, stack, JSON), every captured log line. The runner checks none contains the secret key. |

`operation` to the SDK's method (Node shown): `checkKey` > `key.retrieve()`, `serverTrackEvents` > `events.send(body.events)`, `serverIdentify` > `visitors.identify(body)`, `lookupCustomer` > `customers.lookup(query)`, `getCustomer` > `customers.retrieve(path.customer_id)`, `getCustomerPoints` > `customers.points(path.customer_id)`, `previewBill` > `bills.preview(body)`, `recordBill` > `bills.create(body, {idempotencyKey})`, `recordReturn` > `returns.create(body, {idempotencyKey})`. JSON numbers and strings must reach the SDK as numbers and strings (a number given for an `amount` must stay a number, so the SDK can refuse it).

**Test hooks the SDK needs**: `fake_sleep` (its wait between attempts is replaced by one that records the milliseconds and returns at once, so no scenario waits a real second), and a way to make a retry count of its own (`max_retries`).

### Server scenarios

`server/scenarios/<name>.json` (the file name is the `name`):

```json
{
  "name": "bill-lost-reply-is-recorded-once",
  "description": "…",
  "init": {
    "key": "secret",
    "max_retries": 2,
    "expect": { "ok": false, "error": { "code": "INVALID_KEY" } }
  },
  "steps": [
    {
      "mock": {
        "path": "fail",
        "body": { "operationId": "recordBill", "processFirst": true, "mode": "drop" }
      }
    },
    {
      "call": {
        "operation": "recordBill",
        "input": { "body": { "…": "…" } },
        "idempotency_key": "…"
      },
      "expect": { "ok": true, "result": { "replayed": true } }
    },
    { "leak_check": {} }
  ],
  "expect": {
    "mock": {
      "requests_total": 0,
      "all_requests": { "auth": { "scheme": "bearer", "valid": true } },
      "requests": {
        "recordBill": {
          "count": 2,
          "idempotency_keys": "same",
          "each": { "idempotencyKey": { "$regex": "…" } }
        }
      },
      "server": { "bills": { "$length": 1 }, "customer": { "balance": 1245 } }
    },
    "sdk": { "waits_ms": [{ "min": 0, "max": 1000 }] }
  }
}
```

- `init.key`: `secret` (default), `readonly`, `revoked`, `publishable` (`lak_…`), `identify_secret` (`lps_…`). `init.expect` is checked against the `init` answer (for the key refusals).
- Steps: `mock` (a `/__mock/<path>` control call, e.g. `fail`, `limit`), `call` (a harness `call` plus `expect`: `ok`, and `result` or `error` as **matchers** below), `leak_check` (asks for `texts`, fails when any shows the key).
- `{{run}}` (random per run: keeps bill numbers apart), `{{uuid}}` and the server variables above work everywhere; `{"$repeat": {"count": 101, "item": {…"{{i}}"…}}}` builds a list. Matchers are the same as for wire vectors (`$uuid`, `$nonempty`, `$null`, `$object`, `{"$regex": …}`, `{"$length": n}`, subset objects).
- `expect.mock`: `requests_total`; `all_requests` (matchers applied to every request the mock logged); `requests.<operationId>`: `count`, `each` (matchers per request), `idempotency_keys: "same"` (every attempt used one key); `server` (matchers against `GET /__mock/server-state`: `bills`, `returns`, `customer.balance`, `event_count`). `expect.sdk.waits_ms`: one `{min, max}` per wait, in order (the list length is checked: `[]` means it never waited).

## Keeping it honest

- `pnpm -C packages/sdk-spec test` checks: every SDK operation (and every Server API operation) has a vector and every vector names a real one; every vector passes on the mock; the webhook cases agree with a reference verify and the server rules cover every Server API operation as the spec marks it; HMAC vectors, backoff ranges and batching examples agree with their formulas; scenarios use known verbs.
- `apps/api/tests/api/test_sdk_contract.py` runs the same wire vectors against the real API.
- `apps/api/tests/api/test_sdk_spec_drift.py` fails when the spec and the live API differ.
