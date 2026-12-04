# The SDK contract suite

Everything an SDK must do, as data. A new SDK is "done" when it passes this suite. Nothing here is specific to a language.

```
contract/
  vectors/     wire vectors: requests, expected answers, error cases, batching, idempotency (JSON)
  rules/       numbers and rules an SDK implements: retry/backoff, batching, offline queue, ids, identity (JSON)
  scenarios/   what an SDK must DO end to end, in neutral verbs, asserted against the mock (JSON)
  run.mjs      the reference interpreter of the wire vectors (node, no dependencies)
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

## Keeping it honest

- `pnpm -C packages/sdk-spec test` checks: every SDK operation has a vector and every vector names a real one; every vector passes on the mock; HMAC vectors, backoff ranges and batching examples agree with their formulas; scenarios use known verbs.
- `apps/api/tests/api/test_sdk_contract.py` runs the same wire vectors against the real API.
- `apps/api/tests/api/test_sdk_spec_drift.py` fails when the spec and the live API differ.
