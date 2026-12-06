# @loyaltte/node 0.1.2

Loyaltte for Node.js servers: record bills and returns **exactly once**, look up customers and their points, send events, sign customers in for the app SDKs, and verify webhooks.

**Zero runtime dependencies.** It uses the global `fetch` and `node:crypto`, ships ES modules, CommonJS and TypeScript types, and needs Node 18 or newer.

|                 |                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs           | Node **18+** (global `fetch`)                                                                                                                              |
| Key             | a **secret** key (`lyt_live_…` or `lyt_test_…`), for your servers only                                                                                     |
| Source of truth | the contract in [`packages/sdk-spec`](../sdk-spec): `openapi.yaml`, the rules in `contract/rules/` (webhooks, server SDK, identity) and `contract/server/` |

## Install

```sh
npm install @loyaltte/node        # or: yarn add / pnpm add @loyaltte/node
```

## Keys

Loyaltte has two kinds of key, and this package takes only one of them.

- **Secret key** (`lyt_live_…`, `lyt_test_…`, from Settings › API keys): for your servers. It does whatever its permissions allow. Keep it in an environment variable or a secrets manager. **Never put it in an app, a web page or a repository.**
- **Publishable key** (`lak_…`): for apps and web pages, with the app and web SDKs. It cannot call the server API, so `new Loyaltte("lak_…")` throws before anything is sent. The same goes for an identify secret (`lps_…`): that signs sign-ins (see below) and is not an API key.

The client keeps the key in a private field. It is not a property, and it does not appear when you print the client (`lyt_live_...wxyz`), in an error, or in a log. The SDK writes no logs.

## Quick start

```ts
import { Loyaltte } from "@loyaltte/node";

const loyaltte = new Loyaltte(process.env.LOYALTTE_SECRET_KEY!);

const key = await loyaltte.key.retrieve(); // which account and mode, its permissions and stores

const { found, customer } = await loyaltte.customers.lookup({ phone: "9876543210" });
if (found) {
  const points = await loyaltte.customers.points(customer!.id);
  console.log(points.balance, points.expiring_soon);
}
```

CommonJS works too: `const { Loyaltte } = require("@loyaltte/node");`

### Options

```ts
new Loyaltte(secretKey, {
  baseUrl: "https://api.loyaltte.com", // default; https only (plain http just for localhost)
  timeoutMs: 30000, // per attempt
  maxRetries: 7, // after the first attempt; 0 turns retries off
  fetch: myFetch, // your own fetch (a proxy, a test double)
});
```

### Everything it can do

| Call                                                           | Endpoint                        | Permission       |
| -------------------------------------------------------------- | ------------------------------- | ---------------- |
| `loyaltte.key.retrieve()`                                      | `GET /v1/key`                   | any server key   |
| `loyaltte.events.send(events)`                                 | `POST /v1/events`               | `events:write`   |
| `loyaltte.visitors.identify({ anonymous_id, … })`              | `POST /v1/identify`             | `events:write`   |
| `loyaltte.customers.lookup({ phone \| email \| external_id })` | `GET /v1/customers/lookup`      | `customers:read` |
| `loyaltte.customers.retrieve(id)`                              | `GET /v1/customers/{id}`        | `customers:read` |
| `loyaltte.customers.points(id)`                                | `GET /v1/customers/{id}/points` | `points:read`    |
| `loyaltte.bills.preview(body)`                                 | `POST /v1/bills/preview`        | `bills:write`    |
| `loyaltte.bills.create(body, { idempotencyKey? })`             | `POST /v1/bills`                | `bills:write`    |
| `loyaltte.returns.create(body, { idempotencyKey? })`           | `POST /v1/returns`              | `bills:write`    |

Answers are the API's JSON, typed. Every type is exported (`Bill`, `Customer`, `Points`, `KeyInfo`, …).

## Bills, exactly once

Money is **always a decimal string** such as `"4200.00"`, going in and coming out. Floats lose paise, so a number for an amount is refused before anything is sent.

```ts
const bill = await loyaltte.bills.create(
  {
    store_id: "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
    bill_number: "BLR-IND-000482", // unique per bill
    amount: "4200.00",
    customer: { phone: "9876543210" }, // leave out for a walk-in
    redeem_points: 400,
  },
  { idempotencyKey: "order-10442" }, // optional: see below
);
console.log(bill.points_earned, bill.payable, bill.replayed);
```

Every bill and return carries an `Idempotency-Key`. If you give none, the SDK makes a UUID v4 for the call and **sends the same key on every retry**. So when the reply is lost (a timeout, a dropped connection) and the SDK tries again, Loyaltte answers with the first receipt (`replayed: true`) and records nothing twice. Give your own key (your order id) and a retry from a process that crashed in between is safe too. The same key with a different body is a `ConflictError`.

`loyaltte.bills.preview(body)` works a bill out without recording it: the points a customer can spend, what is payable, what it will earn, and any `problems` that would stop it.

```ts
await loyaltte.returns.create({
  bill_number: "BLR-IND-000482",
  return_number: "RET-17",
  amount: "2100.00",
});
```

## Events and visitors

```ts
await loyaltte.events.send([
  {
    id: "evt-1001",
    type: "cart_updated",
    anonymous_id: "anon_8f3a9c1d7b",
    properties: { cart_value: 4200 },
  },
  { id: "evt-1002", type: "checkout_started", customer: { phone: "9876543210" } },
]);

await loyaltte.visitors.identify({ anonymous_id: "anon_8f3a9c1d7b", phone: "9876543210" });
```

A longer list is sent in order as several requests of at most 100 events and 64 KiB each, and the counts are summed (`rejected` entries keep the index the server gave, within their batch). An empty list throws a `ValidationError` before anything is sent. If a batch fails, its error is raised and the earlier batches stay accepted: give every event an `id` and resend them all, a repeat is counted once.

## Sign a customer in for the app

The app SDKs never decide who the customer is. Your server signs the login with the identify secret (`lps_…`, Settings › App push) and the app passes the result to the SDK's `identify`. Sign only a customer your own session has authenticated.

```ts
import express from "express";
import { Loyaltte } from "@loyaltte/node";

const app = express();
app.use(express.json());

app.post("/loyaltte/sign-in", (req, res) => {
  const customerId = req.session?.customerId; // YOUR login: never trust an id sent by the app
  if (!customerId) return res.sendStatus(401);
  const { installId } = req.body; // the app's SDK installId
  if (typeof installId !== "string" || !/^[A-Za-z0-9._-]{8,128}$/.test(installId))
    return res.sendStatus(400);

  res.set("Cache-Control", "no-store").json(
    Loyaltte.signIdentity({
      secret: process.env.LOYALTTE_IDENTIFY_SECRET!,
      customerId,
      installId, // with it the signature works for that install only (recommended)
    }),
  );
});
```

`signIdentity` returns `{ customer_id, timestamp, signature, bind }`. The signature is the hex HMAC-SHA256 of `customer_id:timestamp:install_id` and is valid for 15 minutes. An `installId` containing `:` is refused with a `ValidationError` (code `INVALID_ARGUMENT`), because `:` is the separator of the signed text. A customer id may contain `:` (a Shopify `gid://shopify/Customer/123`, say).

## Webhooks

Loyaltte signs every webhook in the `Loyaltte-Signature` header. Verify it against the **raw body, exactly as received**. If a JSON parser runs first and you stringify the result again, the bytes change and the signature will not match.

```ts
import express from "express";
import { Loyaltte, WebhookSignatureError } from "@loyaltte/node";

const app = express();

// express.raw, NOT express.json, on this route
app.post("/loyaltte/webhooks", express.raw({ type: "application/json" }), (req, res) => {
  try {
    const event = Loyaltte.webhooks.constructEvent({
      secret: process.env.LOYALTTE_WEBHOOK_SECRET!, // whsec_…
      header: req.get("Loyaltte-Signature"),
      rawBody: req.body, // a Buffer
    });
    // event.id is unique: ignore one you have handled. Any 2xx counts as delivered.
    console.log(event.type, event.data);
    res.sendStatus(200);
  } catch (error) {
    if (error instanceof WebhookSignatureError) return res.sendStatus(400);
    throw error;
  }
});
```

- `Loyaltte.webhooks.verify({ secret | secrets, header, rawBody, toleranceSeconds = 300 })` returns a boolean and never throws. `constructEvent` takes the same options and throws `WebhookSignatureError` or returns the parsed event.
- A signature older (or newer) than `toleranceSeconds` is refused: that is a replay.
- During a signing-secret rotation, pass both secrets as `secrets: [new, old]`. A rotation also sends two `v1` values in the header, and either may match.
- The comparison is constant time.

## Errors

Every error is a `LoyaltteError` with `status`, `code`, `message`, `fields`, `requestId` (quote it to support) and `retryAfter` (seconds, when the server sent it).

| Class                   | When                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `AuthenticationError`   | 401: no key, or the key is revoked, expired or mistyped                             |
| `PermissionError`       | 403: the key lacks a permission (`error.fields.scope` names it)                     |
| `NotFoundError`         | 404                                                                                 |
| `ConflictError`         | 409: an Idempotency-Key, bill number or return number used for a different request  |
| `ValidationError`       | 400 or 422 from the API, or an argument refused before sending (`status` is `null`) |
| `RateLimitError`        | 429, once retries are used up                                                       |
| `ApiError`              | any other status (5xx, 413, …) once retries are used up                             |
| `ConnectionError`       | no answer: no connection, DNS failure, reset, timeout (`status` is `null`)          |
| `WebhookSignatureError` | `constructEvent` could not verify a webhook                                         |

```ts
try {
  await loyaltte.bills.create(body);
} catch (error) {
  if (error instanceof PermissionError) console.error("missing permission", error.fields?.scope);
  else if (error instanceof ConflictError) console.error("already used for another bill");
  else throw error;
}
```

## Retries

The SDK retries what is safe to repeat, with exponential backoff and full jitter (1 s, doubling, up to 60 s), up to `maxRetries` times (default 7, the spec's 8 attempts), and waits at least `Retry-After` on a 429 or 503. **One call sleeps at most 300 s in total**: a `Retry-After` longer than what is left of that ends the call at once with the 429/503 error (`error.retryAfter` says how long the server asked).

- **Reads** (`key`, `customers.*`) are retried on 408, 425, 429, 500, 502, 503, 504 and on any network error.
- **Bills and returns** are retried the same way, always with the same `Idempotency-Key`. If the call still fails, `error.idempotencyKey` is the key it used: resend with `{ idempotencyKey: error.idempotencyKey }` to stay safe.
- **Events, identify and preview** are POSTs the server cannot tell from a new call, so they are retried only when the server certainly did nothing: a connection that was never made, or a 429 that carries `Retry-After`. After a 503, a reset or a timeout you get the error and decide (a resend of events with the same ids is counted once).
- A **TLS certificate failure** is never retried: `ConnectionError` with code `TLS_VERIFICATION_FAILED`.
- Any other status (400, 401, 403, 404, 409, 413, …) is never retried. Redirects are not followed.

## Develop

```sh
pnpm -C packages/sdk-node build        # tsc, twice: dist/esm and dist/cjs, each with .d.ts
pnpm -C packages/sdk-node type-check
pnpm -C packages/sdk-node lint
pnpm -C packages/sdk-node test         # unit tests, the webhook and identity vectors, and the server contract against the mock
```

The tests drive this SDK through the language-neutral server contract (`packages/sdk-spec/contract/server/scenarios`) with the harness in `harness/harness.mjs`:

```sh
node packages/sdk-spec/contract/server-run.mjs --harness "node packages/sdk-node/harness/harness.mjs"
```

Releases are published by GitHub Actions from [github.com/loyaltte/sdks](https://github.com/loyaltte/sdks) with npm provenance.

## License

MIT
