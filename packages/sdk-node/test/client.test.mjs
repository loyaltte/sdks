import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { test } from "node:test";

import {
  ApiError,
  AuthenticationError,
  ConflictError,
  ConnectionError,
  Loyaltte,
  LoyaltteError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  VERSION,
  ValidationError,
} from "../dist/esm/index.js";
import { ROOT, fakeFetch, networkError } from "./helpers.mjs";

const KEY = "lyt_test_unit_0123456789abcdef0123456789";
const waits = [];
const client = (fetch, options = {}) => {
  waits.length = 0;
  return new Loyaltte(KEY, { fetch, sleep: async (ms) => void waits.push(ms), ...options });
};
const BILL = { store_id: "s1", amount: "500.00", bill_number: "B-1" };
const err = (status, code = "X", extra = {}) => ({
  status,
  body: { error: { code, message: "no", ...extra.error } },
  headers: extra.headers,
});

test("version matches package.json", () => {
  assert.equal(VERSION, JSON.parse(readFileSync(`${ROOT}/package.json`, "utf8")).version);
});

test("keys: publishable, identify secret and empty keys are refused before any request", () => {
  for (const [key, code] of [
    ["lak_abc", /publishable/],
    ["lps_abc", /identify secret/],
    ["", /secret key/],
    ["  ", /secret key/],
  ]) {
    assert.throws(
      () => new Loyaltte(key, { fetch: fakeFetch({}) }),
      (e) =>
        e instanceof LoyaltteError &&
        e.code === "INVALID_KEY" &&
        code.test(e.message) &&
        !e.message.includes("abc"),
    );
  }
  assert.throws(() => new Loyaltte(undefined), LoyaltteError);
  assert.throws(() => new Loyaltte(KEY, { maxRetries: -1 }), ValidationError);
  assert.throws(() => new Loyaltte(KEY, { timeoutMs: 0 }), ValidationError);
});

test("every call: Bearer key, X-Loyaltte-SDK node/<version>, Accept; Content-Type only with a body", async () => {
  const f = fakeFetch({ body: { key_id: "k" } });
  await client(f).key.retrieve();
  const [get] = f.calls;
  assert.equal(get.url, "https://api.loyaltte.com/v1/key");
  assert.equal(get.method, "GET");
  assert.deepEqual(get.headers, {
    Authorization: `Bearer ${KEY}`,
    "X-Loyaltte-SDK": `node/${VERSION}`,
    Accept: "application/json",
  });
  assert.equal(get.body, undefined);
  const g = fakeFetch({ body: { accepted: 1 } });
  await client(g).events.send([{ id: "1", type: "page_viewed" }]);
  assert.equal(g.calls[0].headers["Content-Type"], "application/json");
  assert.equal(g.calls[0].headers["Idempotency-Key"], undefined);
  assert.deepEqual(JSON.parse(g.calls[0].body), { events: [{ id: "1", type: "page_viewed" }] });
});

test("baseUrl is used (a trailing slash is dropped); lookup sends only the given query values; ids are encoded", async () => {
  const f = fakeFetch({ body: { found: false, customer: null } });
  const c = client(f, { baseUrl: "http://127.0.0.1:9/" });
  await c.customers.lookup({ phone: "+91 98765 00001", email: undefined });
  assert.equal(f.calls[0].url, "http://127.0.0.1:9/v1/customers/lookup?phone=%2B91+98765+00001");
  await c.customers.points("a/b c");
  assert.equal(f.calls[1].url, "http://127.0.0.1:9/v1/customers/a%2Fb%20c/points");
  assert.throws(() => c.customers.retrieve(""), ValidationError);
  assert.throws(() => c.customers.points(undefined), ValidationError);
});

test("the key is not readable from the client: not in toString, inspect, JSON, own properties or errors", async () => {
  const f = fakeFetch(err(404, "NOT_FOUND"));
  const c = client(f);
  assert.equal(c.maskedKey, "lyt_test_...cdef".replace("cdef", KEY.slice(-4)));
  const shown = [
    String(c),
    `${c}`,
    inspect(c, { depth: 8, showHidden: true }),
    JSON.stringify(c),
    JSON.stringify(Object.getOwnPropertyNames(c)),
  ];
  for (const resource of ["key", "events", "visitors", "customers", "bills", "returns"])
    shown.push(inspect(c[resource], { depth: 8, showHidden: true }), JSON.stringify(c[resource]));
  const e = await c.key.retrieve().catch((x) => x);
  shown.push(String(e), inspect(e, { depth: 8, showHidden: true }), e.stack, JSON.stringify(e));
  const down = await client(fakeFetch(networkError("ECONNREFUSED")), { maxRetries: 0 })
    .key.retrieve()
    .catch((x) => x);
  shown.push(String(down), inspect(down, { depth: 8, showHidden: true }), JSON.stringify(down));
  for (const text of shown)
    assert.ok(
      !text.includes(KEY.slice(0, 20)) && !text.includes(KEY.slice(-12)),
      text.slice(0, 100),
    );
});

test("a key that an API message echoes back is redacted from the error", async () => {
  const f = fakeFetch(err(401, "UNAUTHORIZED", { error: { message: `bad key ${KEY}` } }));
  const e = await client(f)
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e instanceof AuthenticationError);
  assert.ok(!e.message.includes(KEY));
});

test("status -> typed error, with status, code, message, fields, request id and retry_after", async () => {
  const cases = [
    [401, AuthenticationError],
    [403, PermissionError],
    [404, NotFoundError],
    [409, ConflictError],
    [400, ValidationError],
    [422, ValidationError],
    [429, RateLimitError],
    [413, ApiError],
    [500, ApiError],
    [418, ApiError],
  ];
  for (const [status, Type] of cases) {
    const f = fakeFetch(
      err(status, "CODE", {
        error: { fields: { scope: "bills:write" }, requestId: "req_1" },
        headers: { "retry-after": "7" },
      }),
    );
    const e = await client(f, { maxRetries: 0 })
      .key.retrieve()
      .catch((x) => x);
    assert.ok(e instanceof Type && e instanceof LoyaltteError, `${status} -> ${Type.name}`);
    assert.equal(e.constructor, Type);
    assert.equal(e.name, Type.name);
    assert.deepEqual(
      [e.status, e.code, e.message, e.fields, e.requestId, e.retryAfter],
      [status, "CODE", "no", { scope: "bills:write" }, "req_1", 7],
    );
  }
});

test("request id falls back to the X-Request-Id header; a non-JSON error body still gets the typed error", async () => {
  const e1 = await client(fakeFetch(err(404, "N", { headers: { "x-request-id": "hdr_1" } })))
    .key.retrieve()
    .catch((x) => x);
  assert.equal(e1.requestId, "hdr_1");
  const html = new Response("<html>bad gateway</html>", { status: 502, statusText: "Bad Gateway" });
  const e2 = await client(fakeFetch(html), { maxRetries: 0 })
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e2 instanceof ApiError);
  assert.deepEqual(
    [e2.status, e2.code, e2.message, e2.fields, e2.retryAfter],
    [502, "HTTP_502", "Bad Gateway", null, null],
  );
  const e3 = await client(fakeFetch(new Response("<html>", { status: 200 })))
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e3 instanceof ApiError && e3.code === "INVALID_RESPONSE");
});

test("retry: a GET is retried on retry statuses with full-jitter backoff and then succeeds", async () => {
  const f = fakeFetch(err(503), err(502), { body: { key_id: "k" } });
  assert.deepEqual(await client(f).key.retrieve(), { key_id: "k" });
  assert.equal(f.calls.length, 3);
  assert.equal(waits.length, 2);
  assert.ok(waits[0] >= 0 && waits[0] <= 1000 && waits[1] >= 0 && waits[1] <= 2000, String(waits));
});

test("retry: backoff caps at 60 s, and by default there are 8 attempts", async () => {
  const f = fakeFetch(err(503));
  const e = await client(f)
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e instanceof ApiError);
  assert.equal(f.calls.length, 8);
  const caps = [1000, 2000, 4000, 8000, 16000, 32000, 60000];
  waits.forEach((w, i) => assert.ok(w >= 0 && w <= caps[i], `${i}: ${w}`));
  assert.equal(waits.length, 7);
});

test("retry: maxRetries 0 means one attempt; 2 means three", async () => {
  const f = fakeFetch(err(503));
  await client(f, { maxRetries: 0 })
    .key.retrieve()
    .catch(() => {});
  assert.equal(f.calls.length, 1);
  await client(f, { maxRetries: 2 })
    .key.retrieve()
    .catch(() => {});
  assert.equal(f.calls.length, 4);
});

test("retry: Retry-After is waited (at least), on 429 and 503; not on other statuses", async () => {
  await client(
    fakeFetch(err(429, "T", { headers: { "retry-after": "30" } }), { body: {} }),
  ).key.retrieve();
  assert.ok(waits[0] >= 30_000 && waits[0] <= 300_000);
  await client(
    fakeFetch(err(503, "T", { headers: { "retry-after": "120" } }), { body: {} }),
  ).key.retrieve();
  assert.ok(waits[0] >= 120_000 && waits[0] <= 300_000);
  await client(
    fakeFetch(err(500, "T", { headers: { "retry-after": "30" } }), { body: {} }),
  ).key.retrieve();
  assert.ok(waits[0] <= 1000);
  await client(
    fakeFetch(err(429, "T", { headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" } }), {
      body: {},
    }),
  ).key.retrieve();
  assert.ok(waits[0] <= 1000, "an HTTP date is not seconds: ignored");
});

test("retry: a call sleeps at most 300 s in total; a Retry-After over what is left ends it with that error", async () => {
  const long = fakeFetch(err(429, "T", { headers: { "retry-after": "400" } }), { body: {} });
  const e = await client(long)
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e instanceof RateLimitError && e.retryAfter === 400);
  assert.equal(long.calls.length, 1);
  assert.deepEqual(waits, []);
  const two = fakeFetch(err(429, "T", { headers: { "retry-after": "200" } }));
  const e2 = await client(two)
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e2 instanceof RateLimitError);
  assert.equal(two.calls.length, 2);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] >= 200_000 && waits[0] <= 300_000);
  // plain backoff is cut to what is left of the budget
  const down = fakeFetch(err(503));
  await client(down, { maxRetries: 50 })
    .key.retrieve()
    .catch(() => {});
  assert.ok(waits.reduce((a, b) => a + b, 0) <= 300_000);
});

test("retry: statuses outside the list are never retried (one request)", async () => {
  for (const status of [400, 401, 403, 404, 409, 413, 418, 501]) {
    const f = fakeFetch(err(status));
    await client(f)
      .key.retrieve()
      .catch(() => {});
    assert.equal(f.calls.length, 1, String(status));
  }
});

test("retry: every retry status is retried on a GET", async () => {
  for (const status of [408, 425, 429, 500, 502, 503, 504]) {
    const f = fakeFetch(err(status), { body: {} });
    await client(f).key.retrieve();
    assert.equal(f.calls.length, 2, String(status));
  }
});

test("retry: network errors are retried on a GET, then raise ConnectionError", async () => {
  const f = fakeFetch(networkError("ECONNRESET"), { body: {} });
  await client(f).key.retrieve();
  assert.equal(f.calls.length, 2);
  const g = fakeFetch(networkError("ECONNRESET"));
  const e = await client(g, { maxRetries: 1 })
    .key.retrieve()
    .catch((x) => x);
  assert.ok(
    e instanceof ConnectionError &&
      e.status === null &&
      e.code === "CONNECTION_FAILED" &&
      /ECONNRESET/.test(e.message),
  );
  assert.equal(g.calls.length, 2);
});

test("retry: a timeout is a network error (TIMEOUT)", async () => {
  const timeout = Object.assign(new Error("t"), { name: "TimeoutError" });
  const e = await client(fakeFetch(timeout), { maxRetries: 0, timeoutMs: 1234 })
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e instanceof ConnectionError && e.code === "TIMEOUT" && e.message.includes("1234"));
});

test("a real timeout aborts a hung request", async () => {
  const hang = (url, init) =>
    new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  const e = await client(hang, { maxRetries: 0, timeoutMs: 20 })
    .key.retrieve()
    .catch((x) => x);
  assert.ok(e instanceof ConnectionError && e.code === "TIMEOUT");
});

test("POSTs that aren't idempotent (events, identify, preview): retried only when never connected, or on a 429 with Retry-After", async () => {
  const events = [{ id: "1", type: "page_viewed" }];
  const f = fakeFetch(err(429, "T", { headers: { "retry-after": "2" } }), {
    body: { accepted: 1 },
  });
  await client(f).events.send(events);
  assert.equal(f.calls.length, 2);
  assert.ok(waits[0] >= 2000);
  for (const answer of [
    err(429),
    err(503),
    err(503, "T", { headers: { "retry-after": "1" } }),
    err(408),
    err(425),
    err(500),
    err(502),
    err(504),
  ]) {
    const g = fakeFetch(answer, { body: {} });
    await client(g)
      .events.send(events)
      .catch(() => {});
    assert.equal(g.calls.length, 1, String(answer.status));
  }
  for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]) {
    const g = fakeFetch(networkError(code), { body: { accepted: 1 } });
    await client(g).events.send(events);
    assert.equal(g.calls.length, 2, code);
  }
  for (const code of ["ECONNRESET", "UND_ERR_SOCKET", "EPIPE"]) {
    const g = fakeFetch(networkError(code), { body: { accepted: 1 } });
    const e = await client(g)
      .visitors.identify({ anonymous_id: "anon_00000001", phone: "1" })
      .catch((x) => x);
    assert.ok(e instanceof ConnectionError, code);
    assert.equal(g.calls.length, 1, code);
  }
  const timeout = fakeFetch(Object.assign(new Error("t"), { name: "TimeoutError" }), { body: {} });
  await client(timeout)
    .bills.preview({ store_id: "s", amount: "1.00" })
    .catch(() => {});
  assert.equal(timeout.calls.length, 1, "a timeout may have been processed");
});

test("a TLS certificate failure is never retried, for any operation", async () => {
  for (const code of [
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "SELF_SIGNED_CERT_IN_CHAIN",
  ]) {
    for (const call of [
      (c) => c.key.retrieve(),
      (c) => c.bills.create(BILL),
      (c) => c.events.send([{ id: "1", type: "x" }]),
    ]) {
      const f = fakeFetch(networkError(code), { body: {} });
      const e = await call(client(f)).catch((x) => x);
      assert.ok(e instanceof ConnectionError && e.code === "TLS_VERIFICATION_FAILED", code);
      assert.equal(f.calls.length, 1, code);
    }
  }
});

test("errors from bills and returns carry the Idempotency-Key used", async () => {
  const e = await client(fakeFetch(err(503)), { maxRetries: 1 })
    .bills.create(BILL)
    .catch((x) => x);
  assert.match(e.idempotencyKey, /^[0-9a-f-]{36}$/);
  const f = fakeFetch(err(404, "NOT_FOUND"));
  const r = await client(f)
    .returns.create(
      { bill_number: "B", return_number: "R", amount: "1.00" },
      { idempotencyKey: "mine" },
    )
    .catch((x) => x);
  assert.equal(r.idempotencyKey, "mine");
  const g = await client(fakeFetch(err(404)))
    .key.retrieve()
    .catch((x) => x);
  assert.equal(g.idempotencyKey, null);
});

test("baseUrl: https only, http only for localhost; no credentials, query or fragment", () => {
  for (const ok of [
    "https://api.loyaltte.com",
    "https://eu.example.com/proxy/",
    "http://localhost:4010",
    "http://127.0.0.1:4010",
    "http://[::1]:4010",
  ])
    assert.doesNotThrow(() => new Loyaltte(KEY, { baseUrl: ok, fetch: fakeFetch({}) }), ok);
  for (const bad of [
    "http://api.loyaltte.com",
    "ftp://x",
    "api.loyaltte.com",
    "https://u:p@api.loyaltte.com",
    "https://api.loyaltte.com?x=1",
    "https://api.loyaltte.com#f",
    "http://localhost.evil.com",
    "",
  ])
    assert.throws(
      () => new Loyaltte(KEY, { baseUrl: bad, fetch: fakeFetch({}) }),
      ValidationError,
      bad,
    );
});

test("customer ids of dots are refused; redirects are not followed", async () => {
  const f = fakeFetch({ body: {} });
  const c = client(f);
  for (const id of [".", "..", "..."]) {
    assert.throws(() => c.customers.retrieve(id), ValidationError);
    assert.throws(() => c.customers.points(id), ValidationError);
  }
  await c.key.retrieve();
  assert.equal(f.calls[0].redirect, "error");
});

test("bills and returns: one Idempotency-Key (UUID v4) per call, reused on every retry, for every kind of failure", async () => {
  const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const f = fakeFetch(err(503), networkError("ECONNRESET"), err(429), {
    status: 201,
    body: { replayed: true },
  });
  const c = client(f);
  await c.bills.create(BILL);
  assert.equal(f.calls.length, 4);
  const keys = new Set(f.calls.map((x) => x.headers["Idempotency-Key"]));
  assert.equal(keys.size, 1);
  assert.match([...keys][0], UUID4);
  await c.bills.create(BILL);
  assert.notEqual(
    f.calls.at(-1).headers["Idempotency-Key"],
    [...keys][0],
    "a new call gets a new key",
  );
  const r = fakeFetch(networkError("ECONNRESET"), { status: 201, body: {} });
  await client(r).returns.create({ bill_number: "B", return_number: "R", amount: "10.00" });
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[0].headers["Idempotency-Key"], r.calls[1].headers["Idempotency-Key"]);
});

test("bills and returns: the caller's key is used as given and validated (1-255 chars)", async () => {
  const f = fakeFetch({ status: 201, body: {} });
  await client(f).bills.create(BILL, { idempotencyKey: "order-77" });
  assert.equal(f.calls[0].headers["Idempotency-Key"], "order-77");
  await client(f).returns.create(
    { bill_number: "B", return_number: "R", amount: "10.00" },
    { idempotencyKey: "x".repeat(255) },
  );
  for (const bad of ["", "x".repeat(256), 5, "a\r\nb", "é"])
    assert.throws(() => client(f).bills.create(BILL, { idempotencyKey: bad }), ValidationError);
  assert.equal(f.calls.length, 2);
});

test("409 and 4xx on a bill are not retried", async () => {
  const f = fakeFetch(err(409, "IDEMPOTENCY_KEY_REUSED"));
  const e = await client(f)
    .bills.create(BILL)
    .catch((x) => x);
  assert.ok(e instanceof ConflictError && e.code === "IDEMPOTENCY_KEY_REUSED");
  assert.equal(f.calls.length, 1);
});

test("events: batches of at most 100 events and 64 KiB, in order, counts summed; none is a local ValidationError", async () => {
  const f = fakeFetch(
    { body: { accepted: 100, duplicates: 0, rejected: [], dropped_properties: [] } },
    {
      body: {
        accepted: 0,
        duplicates: 1,
        rejected: [{ index: 0, reason: "x" }],
        dropped_properties: ["a"],
      },
    },
  );
  const c = client(f);
  const many = Array.from({ length: 101 }, (_, i) => ({ id: String(i), type: "page_viewed" }));
  const out = await c.events.send(many);
  assert.deepEqual(
    f.calls.map((x) => JSON.parse(x.body).events.length),
    [100, 1],
  );
  assert.deepEqual(out, {
    accepted: 100,
    duplicates: 1,
    rejected: [{ index: 0, reason: "x" }],
    dropped_properties: ["a"],
  });
  assert.equal(JSON.parse(f.calls[1].body).events[0].id, "100", "in order");
  for (const events of [[], undefined])
    assert.throws(
      () => c.events.send(events),
      (e) =>
        e instanceof ValidationError &&
        e.status === null &&
        e.code === "INVALID_ARGUMENT" &&
        e.fields.events === "empty",
    );
  const g = fakeFetch({
    body: { accepted: 1, duplicates: 0, rejected: [], dropped_properties: [] },
  });
  const big = Array.from({ length: 70 }, (_, i) => ({
    id: String(i),
    type: "x",
    properties: { note: "x".repeat(1000) },
  }));
  await client(g).events.send(big);
  assert.ok(g.calls.length >= 2);
  for (const call of g.calls)
    assert.ok(Buffer.byteLength(call.body) <= 65_536 && JSON.parse(call.body).events.length <= 100);
  assert.equal(
    g.calls.reduce((n, x) => n + JSON.parse(x.body).events.length, 0),
    70,
  );
  assert.throws(
    () => client(g).events.send([{ id: "1", type: "x", properties: { note: "x".repeat(70_000) } }]),
    (e) => e.fields.events === "too_large",
  );
  // a failing batch raises its error; the earlier ones stay accepted
  const h = fakeFetch(
    { body: { accepted: 100, duplicates: 0, rejected: [], dropped_properties: [] } },
    err(400, "VALIDATION_ERROR"),
  );
  await assert.rejects(client(h).events.send(many), ValidationError);
  assert.equal(h.calls.length, 2);
});

test("money: only decimal strings; numbers and odd text are refused locally, answers pass through untouched", async () => {
  const f = fakeFetch({ body: { payable: "4200.10", points_discount: "0.00" } });
  const c = client(f);
  for (const amount of [
    4200.1,
    4200,
    "4,200.10",
    "",
    " 1",
    "-5",
    "1e3",
    "abc",
    null,
    undefined,
    "1.",
  ])
    for (const call of [
      () => c.bills.preview({ store_id: "s", amount }),
      () => c.bills.create({ ...BILL, amount }),
      () => c.returns.create({ bill_number: "B", return_number: "R", amount }),
    ])
      assert.throws(
        call,
        (e) =>
          e instanceof ValidationError &&
          e.status === null &&
          e.code === "INVALID_ARGUMENT" &&
          "amount" in e.fields,
      );
  assert.throws(
    () => c.bills.create({ ...BILL, items: [{ amount: 10.5 }] }),
    (e) => "items[0].amount" in e.fields,
  );
  assert.throws(() => c.bills.create({ ...BILL, items: "x" }), ValidationError);
  assert.equal(f.calls.length, 0);
  for (const amount of ["0", "4200", "4200.10", "0.5"])
    await c.bills.preview({ store_id: "s", amount });
  assert.equal(f.calls.length, 4);
  assert.equal(JSON.parse(f.calls[2].body).amount, "4200.10");
  const out = await c.bills.preview({ store_id: "s", amount: "1.00" });
  assert.equal(out.payable, "4200.10");
  assert.equal(typeof out.payable, "string");
  assert.throws(() => c.bills.create({ ...BILL, bill_number: "" }), ValidationError);
});

test("identify and lookup need someone to point at; nothing is sent", () => {
  const f = fakeFetch({});
  const c = client(f);
  assert.throws(() => c.visitors.identify({ anonymous_id: "anon_00000001" }), ValidationError);
  assert.throws(() => c.visitors.identify({ phone: "1" }), ValidationError);
  assert.throws(() => c.customers.lookup({}), ValidationError);
  assert.throws(() => c.customers.lookup(undefined), ValidationError);
  assert.equal(f.calls.length, 0);
});

test("a custom fetch is used; the global fetch is the default", async () => {
  const f = fakeFetch({ body: { key_id: "x" } });
  assert.equal((await client(f).key.retrieve()).key_id, "x");
  assert.equal(typeof new Loyaltte(KEY).key.retrieve, "function");
});
