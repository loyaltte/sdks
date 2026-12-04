# @loyaltte/sdk-spec

The single source of truth for every Loyaltte SDK (Android, iOS, React Native, Flutter, web, and the server SDKs). D-321.

| Path              | What                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `openapi.yaml`    | The spec: the SDK surface (`/api/v1/sdk/*`, publishable key) plus the server-facing APIs SDKs wrap (events, identify, customers read, bills and returns, the webhook signature). **Generated, never hand-edited.** |
| `openapi.json`    | The same spec as JSON (what the mock server reads). Generated with it.                                                                                                                                             |
| `contract/`       | The contract test suite every SDK runs: wire vectors, rules, scenarios. See `contract/README.md`.                                                                                                                  |
| `mock/server.mjs` | A mock server that serves the SDK surface from memory, validates every request and every answer against the spec, and can fail on demand.                                                                          |

## Change the API, then the spec

The routes carry their own schemas (`apps/api/src/api/schemas/sdk.py`), and the spec is read from the live FastAPI app:

```sh
# regenerate after changing an SDK route, a schema in schemas/sdk.py, or a /v1 route used by the server SDKs
pnpm -C packages/sdk-spec spec:write

# the drift check: fails (with a diff) when the committed spec differs from the live API
pnpm -C packages/sdk-spec spec:check
```

`apps/api/tests/api/test_sdk_spec_drift.py` runs the same check, so a route changed without the spec fails the API tests too. A new `/sdk/*` route must also get an `operationId` in `SDK_OPERATIONS` (the script says so) and a wire vector (the selftest says so).

## Run the contract suite

```sh
pnpm -C packages/sdk-spec test            # the suite checks itself: vectors on the mock, rules, scenarios (needs only node)
pnpm -C packages/sdk-spec mock            # start the mock on http://127.0.0.1:4010 for your SDK's tests
pnpm -C packages/sdk-spec contract -- --base-url http://127.0.0.1:4010   # run the wire vectors against any server
```

The same vectors run against the real API in `apps/api/tests/api/test_sdk_contract.py`, so a vector that passes on both proves the mock and production agree: an SDK that passes the mock is correct against production.

## Two keys, one rule

- **Publishable** (`lak_…`, "Publishable (for apps and websites)"): goes inside an app or a page. Register an install, send events and receipts, read the inbox and member card of the customer a _verified_ sign-in identified. Never anyone else's, never account data.
- **Secret** (`lyt_live_…`, "Secret (for servers)"): your servers only. Signs customers in (the identify signature), reads and writes whatever its permissions allow.

An SDK never says who the customer is. Read `contract/rules/identity.json`.
