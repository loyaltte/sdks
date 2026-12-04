#!/usr/bin/env node
// `pnpm -C packages/sdk-spec test`: the contract suite checks itself.
//   1. every SDK operation in the spec is exercised by a wire vector, and every vector names a real operation
//   2. every wire vector passes against the in-process mock (which validates requests AND answers against the spec)
//   3. the rule files are internally consistent (HMAC vectors, backoff ranges, batching examples)
//   4. every scenario uses known verbs and real operation ids
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createMock, FIXTURES, SPEC_PATH } from "../mock/server.mjs";
import { loadVectors, runVector } from "./run.mjs";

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

if (problems.length) {
  console.error(problems.map((p) => `FAIL ${p}`).join("\n"));
  process.exit(1);
}
console.log(
  `sdk-spec contract OK: ${sdkOps.length} operations, ${vectors.length} vectors (${steps} steps) on the mock, ${scenarios} scenarios, rules consistent.`,
);
