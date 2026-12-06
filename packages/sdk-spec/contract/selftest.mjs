#!/usr/bin/env node
// `pnpm -C packages/sdk-spec test`: the contract suite checks itself.
//   1. every SDK operation in the spec is exercised by a wire vector, and every vector names a real operation
//   2. every wire vector passes against the in-process mock (which validates requests AND answers against the spec)
//   3. the rule files are internally consistent (HMAC vectors, backoff ranges, batching examples)
//   4. every scenario uses known verbs and real operation ids
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createMock, FIXTURES, SPEC_PATH } from "../mock/server.mjs";
import { loadVectors, runVector, serverVars, SERVER_VECTOR_DIR } from "./run.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const spec = JSON.parse(readFileSync(SPEC_PATH, "utf8"));
const problems = [];
const fail = (text) => problems.push(text);

// 1. coverage
const sdkOps = Object.values(spec.paths)
  .flatMap((item) => Object.values(item))
  .filter((op) => op.tags?.includes("SDK"))
  .map((op) => op.operationId);
const vectors = loadVectors();
const used = new Set(
  vectors.flatMap((v) =>
    v.steps.filter((s) => s.request?.operation).map((s) => s.request.operation),
  ),
);
for (const op of sdkOps) if (!used.has(op)) fail(`operation ${op} has no wire vector`);
for (const op of used)
  if (!sdkOps.includes(op)) fail(`a vector names an operation that is not in the spec: ${op}`);

// 2. the vectors against the mock
const mock = createMock(spec);
const baseUrl = `http://127.0.0.1:${await mock.listen(0)}`;
const vars = {
  key: FIXTURES.publishableKey,
  identify_secret: FIXTURES.identifySecret,
  customer: FIXTURES.customerPhone,
  unknown_customer: FIXTURES.unknownCustomer,
};
let steps = 0;
for (const vector of vectors) {
  await fetch(`${baseUrl}/__mock/reset`, { method: "POST", body: "{}" });
  for (const r of await runVector(vector, { baseUrl, vars, spec, useControl: true })) {
    steps += 1;
    for (const p of r.problems) fail(`vector ${vector.name} › ${r.name}: ${p}`);
  }
}
// 2b. the Server API vectors (secret keys, /v1/…) against the mock
const serverVectors = loadVectors(SERVER_VECTOR_DIR);
const serverOps = Object.values(spec.paths)
  .flatMap((item) => Object.values(item))
  .filter((op) => op.tags?.includes("Server API"))
  .map((op) => op.operationId);
const serverUsed = new Set(
  serverVectors.flatMap((v) =>
    v.steps.filter((s) => s.request?.operation).map((s) => s.request.operation),
  ),
);
for (const op of serverOps)
  if (!serverUsed.has(op)) fail(`server operation ${op} has no wire vector`);
for (const op of serverUsed)
  if (!serverOps.includes(op)) fail(`a server vector names an operation not in the spec: ${op}`);
for (const vector of serverVectors) {
  await fetch(`${baseUrl}/__mock/reset`, { method: "POST", body: "{}" });
  const all = serverVars({ ...vars });
  for (const r of await runVector(vector, { baseUrl, vars: all, spec, useControl: true })) {
    steps += 1;
    for (const p of r.problems) fail(`server vector ${vector.name} › ${r.name}: ${p}`);
  }
}
await mock.close();

// 3. rules
const rules = (name) => JSON.parse(readFileSync(join(HERE, "rules", `${name}.json`), "utf8"));
const identity = rules("identity");
const hmac = (text) => createHmac("sha256", identity.secret).update(text, "utf8").digest("hex");
for (const v of identity.vectors) {
  if (hmac(`${v.customer_id}:${v.timestamp}`) !== v.plain)
    fail(`identity plain vector for ${v.customer_id} is wrong`);
  if (hmac(`${v.customer_id}:${v.timestamp}:${v.install_id}`) !== v.install_bound)
    fail(`identity bound vector for ${v.customer_id} is wrong`);
}
for (const r of identity.refusals)
  if (r.field !== "install_id" || !r.install_id.includes(":"))
    fail(`identity refusal "${r.note}" must be an install id with ':'`);
const refused = identity.refusals.find((r) => r.customer_id === "a");
if (refused && hmac(`a:${refused.timestamp}:${refused.install_id}`) !== hmac(`a:${refused.timestamp}:${refused.timestamp}:b`))
  fail("identity refusal 'same signed text' does not collide");
const retry = rules("retry");
for (const e of retry.examples) {
  const want = Math.min(
    retry.delay.max_ms,
    retry.delay.base_ms * retry.delay.multiplier ** (e.attempt - 1),
  );
  if (e.max_ms !== want)
    fail(`retry example attempt ${e.attempt}: max ${e.max_ms}, formula says ${want}`);
}
for (const e of retry.retry_after_examples) {
  const want = Math.min(3_600_000, Math.max(e.retry_after_seconds * 1000, e.jitter_ms));
  if (e.wait_ms !== want) fail(`retry-after example: wait ${e.wait_ms}, formula says ${want}`);
}
const batching = rules("batching");
for (const e of batching.examples) {
  const size = Math.min(e.batch_size, 100);
  if (e.requests.length === 0) continue;
  const out = [];
  for (let left = e.queued; left > 0; left -= size) out.push(Math.min(size, left));
  if (JSON.stringify(out) !== JSON.stringify(e.requests))
    fail(`batching example ${JSON.stringify(e)}: expected ${JSON.stringify(out)}`);
}
rules("ids");
rules("offline-queue");

// 3b. webhooks: a reference verify, written from the rule text, must agree with every case (and so with the hex)
const webhooks = rules("webhooks");
function referenceVerify({ secret, header, body, now }) {
  const parts = header.split(",").map((p) => p.trim().split("="));
  const tPart = parts.find(([k]) => k === "t")?.[1];
  if (tPart === undefined || !/^\d{1,15}$/.test(tPart)) return false;
  if (Math.abs(now - Number(tPart)) > webhooks.tolerance_seconds) return false;
  const expected = createHmac("sha256", secret).update(`${tPart}.`).update(body).digest();
  return parts
    .filter(([k]) => k === "v1")
    .some(([, hex]) => {
      if (!/^[0-9a-fA-F]{64}$/.test(hex ?? "")) return false;
      return timingSafeEqual(Buffer.from(hex, "hex"), expected);
    });
}
const caseNames = new Set();
for (const c of webhooks.cases) {
  if (caseNames.has(c.name)) fail(`webhook case "${c.name}" appears twice`);
  caseNames.add(c.name);
  const body =
    c.body_base64 !== undefined
      ? Buffer.from(c.body_base64, "base64")
      : Buffer.from(c.body_utf8, "utf8");
  if (
    referenceVerify({ secret: webhooks.secret, header: c.header, body, now: webhooks.now }) !==
    c.expect
  )
    fail(
      `webhook case "${c.name}": the reference verify says ${!c.expect}, the file says ${c.expect}`,
    );
}
if (
  !webhooks.cases.some((c) => c.expect === true) ||
  !webhooks.cases.some((c) => c.expect === false)
)
  fail("webhooks.json needs both accepting and refusing cases");

// 3c. the server SDK rules cover every Server API operation, the way the spec marks them
const serverRules = rules("server");
const retryClassOf = new Map(
  Object.entries(serverRules.retry.classes).flatMap(([cls, v]) =>
    v.operations.map((op) => [op, cls]),
  ),
);
for (const item of Object.values(spec.paths))
  for (const [method, op] of Object.entries(item)) {
    if (!op.tags?.includes("Server API")) continue;
    const cls = retryClassOf.get(op.operationId);
    if (!cls) fail(`server rules: no retry class for ${op.operationId}`);
    else if (op["x-idempotent"] === true && cls !== "with_idempotency_key")
      fail(`server rules: ${op.operationId} is x-idempotent but its retry class is ${cls}`);
    else if (op["x-idempotent"] !== true && cls === "with_idempotency_key")
      fail(
        `server rules: ${op.operationId} is not x-idempotent but is retried with an Idempotency-Key`,
      );
    else if (method === "get" && cls !== "always")
      fail(`server rules: GET ${op.operationId} should be retried always`);
  }
if (serverRules.limits.max_body_bytes !== spec["x-limits"].maxBodyBytes)
  fail("server rules: max_body_bytes differs from x-limits.maxBodyBytes");
if (serverRules.limits.max_events_per_batch !== spec["x-limits"].maxEventsPerBatch)
  fail("server rules: max_events_per_batch differs from x-limits.maxEventsPerBatch");
for (const status of spec["x-retry"].retry_statuses)
  if (!serverRules.retry.numbers.includes(String(status)))
    fail(`server rules: retry status ${status} not named`);

// 4. scenarios
const VERBS = new Set([
  "init",
  "track",
  "flush",
  "network",
  "restart_app",
  "advance_time",
  "background",
  "register_push",
  "identify",
  "sign_out",
  "mock",
  "call",
]);
const scenarioDir = join(HERE, "scenarios");
let scenarios = 0;
for (const file of readdirSync(scenarioDir).filter((f) => f.endsWith(".json"))) {
  const s = JSON.parse(readFileSync(join(scenarioDir, file), "utf8"));
  scenarios += 1;
  for (const step of s.steps) {
    const verb = Object.keys(step)[0];
    if (!VERBS.has(verb)) fail(`scenario ${s.name}: unknown verb ${verb}`);
  }
  for (const op of Object.keys(s.expect?.mock?.requests ?? {}))
    if (!sdkOps.includes(op)) fail(`scenario ${s.name}: unknown operation ${op}`);
}

// 4b. server scenarios: real operations, known step verbs, known keys; every rule file's scenario exists
const { loadScenarios, STEP_VERBS } = await import("./server-run.mjs");
const serverScenarios = loadScenarios();
const initKeys = new Set(["secret", "readonly", "revoked", "publishable", "identify_secret"]);
for (const sc of serverScenarios) {
  if (sc.name !== sc.file.replace(/\.json$/, ""))
    fail(`server scenario ${sc.file}: name is ${sc.name}`);
  if (!initKeys.has(sc.init?.key ?? "secret")) fail(`server scenario ${sc.name}: unknown init.key`);
  for (const step of sc.steps) {
    const verb = Object.keys(step).find((k) => STEP_VERBS.has(k));
    if (!verb) fail(`server scenario ${sc.name}: unknown step ${Object.keys(step)}`);
    if (verb === "call" && !serverOps.includes(step.call.operation))
      fail(`server scenario ${sc.name}: ${step.call.operation} is not a Server API operation`);
    if (
      verb === "mock" &&
      step.mock.body?.operationId &&
      !serverOps.includes(step.mock.body.operationId)
    )
      fail(`server scenario ${sc.name}: unknown operation ${step.mock.body.operationId}`);
  }
  for (const op of Object.keys(sc.expect?.mock?.requests ?? {}))
    if (!serverOps.includes(op)) fail(`server scenario ${sc.name}: unknown operation ${op}`);
}

if (problems.length) {
  console.error(problems.map((p) => `FAIL ${p}`).join("\n"));
  process.exit(1);
}
console.log(
  `sdk-spec contract OK: ${sdkOps.length} operations, ${vectors.length} vectors (${steps} steps) on the mock, ${scenarios} scenarios, ${serverOps.length} server operations (${serverVectors.length} vector file, ${serverScenarios.length} server scenarios), ${webhooks.cases.length} webhook cases, rules consistent.`,
);
