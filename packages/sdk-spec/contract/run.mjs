#!/usr/bin/env node
// Runs the wire vectors in contract/vectors/*.json against any server that speaks the SDK API: the mock
// (default: starts one in-process) or a real Loyaltte API (--base-url, with a key and identify secret).
//
//   node packages/sdk-spec/contract/run.mjs                       # against an in-process mock
//   node packages/sdk-spec/contract/run.mjs --base-url http://127.0.0.1:4010
//   node packages/sdk-spec/contract/run.mjs --base-url https://api.loyaltte.com --key lak_… --identify-secret lps_… \
//        --customer 9876543210 --skip-tag mock-only
//
// The format of a vector is documented in contract/README.md. This file is the reference interpreter; the real
// API's own test (apps/api/tests/api/test_sdk_contract.py) interprets the same files the same way.
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createMock, FIXTURES, SPEC_PATH } from "../mock/server.mjs";
import { validate } from "../mock/schema.mjs";
import { shapeProblems } from "../mock/shape.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const VECTOR_DIR = join(HERE, "vectors");
export const SERVER_VECTOR_DIR = join(HERE, "server", "vectors");

/** The variables the Server API vectors and scenarios use ({{secret_key}}, {{store_id}}, …): the mock's fixtures. */
export function serverVars(overrides = {}) {
  return {
    secret_key: FIXTURES.secretKey,
    readonly_key: FIXTURES.readOnlySecretKey,
    revoked_key: FIXTURES.revokedSecretKey,
    store_id: FIXTURES.storeId,
    customer_id: FIXTURES.customerId,
    customer_phone: FIXTURES.customerPhone,
    customer_email: FIXTURES.customerEmail,
    external_id: FIXTURES.customerExternalId,
    ...overrides,
  };
}

export function loadVectors(dir = VECTOR_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ file: f, ...JSON.parse(readFileSync(join(dir, f), "utf8")) }));
}

// --- templates ------------------------------------------------------------------------------
// "{{name}}" is a variable; "{{sign:customer:install}}" etc. are functions. A string that is exactly one
// placeholder keeps the value's type (a number stays a number).
export function makeVars(base) {
  return { ...base };
}

function call(name, args, vars) {
  const secret = vars.identify_secret;
  const get = (a) => String(vars[a] ?? a);
  switch (name) {
    case "now":
      return Math.floor(Date.now() / 1000) + Number(args[0] ?? 0);
    case "uuid":
      return randomUUID();
    case "iso_now":
      return new Date(Date.now() + Number(args[0] ?? 0) * 1000).toISOString();
    case "sign": // HMAC-SHA256(secret, "<customer>:<timestamp>")
      return createHmac("sha256", secret)
        .update(`${get(args[0])}:${args[1] ? get(args[1]) : vars.now}`)
        .digest("hex");
    case "sign_bound": // HMAC-SHA256(secret, "<customer>:<timestamp>:<install>")
      return createHmac("sha256", secret)
        .update(`${get(args[0])}:${args[2] ? get(args[2]) : vars.now}:${get(args[1])}`)
        .digest("hex");
    default:
      throw new Error(`unknown template function ${name}`);
  }
}

export function render(value, vars) {
  if (Array.isArray(value)) return value.map((v) => render(v, vars));
  if (value && typeof value === "object") {
    if ("$repeat" in value) {
      const { count, item } = value.$repeat;
      return Array.from({ length: count }, (_, i) =>
        render(item, { ...vars, i: String(i).padStart(4, "0") }),
      );
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v, vars)]));
  }
  if (typeof value !== "string") return value;
  const whole = /^\{\{([^}]+)\}\}$/.exec(value);
  const one = (expr) => {
    const [head, ...args] = expr.trim().split(":");
    if (args.length === 0 && head in vars) return vars[head];
    return call(head, args, vars);
  };
  if (whole) return one(whole[1]);
  return value.replace(/\{\{([^}]+)\}\}/g, (_, expr) => String(one(expr)));
}

// --- matching -------------------------------------------------------------------------------
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Problems where `actual` doesn't fit `expected` (objects: subset; arrays: same length, element-wise). */
export function matches(expected, actual, path = "$") {
  if (typeof expected === "string" && expected.startsWith("$")) {
    const need = {
      $any: () => actual !== undefined,
      $string: () => typeof actual === "string",
      $nonempty: () => typeof actual === "string" && actual.length > 0,
      $int: () => Number.isInteger(actual),
      $bool: () => typeof actual === "boolean",
      $null: () => actual === null,
      $uuid: () => typeof actual === "string" && UUID.test(actual),
      $iso: () => typeof actual === "string" && ISO.test(actual),
      $absent: () => actual === undefined,
      $object: () => actual && typeof actual === "object" && !Array.isArray(actual),
      $array: () => Array.isArray(actual),
    }[expected];
    if (!need) throw new Error(`unknown matcher ${expected}`);
    return need() ? [] : [`${path}: expected ${expected}, got ${JSON.stringify(actual)}`];
  }
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    if ("$regex" in expected)
      return typeof actual === "string" && new RegExp(expected.$regex).test(actual)
        ? []
        : [`${path}: ${JSON.stringify(actual)} doesn't match /${expected.$regex}/`];
    if ("$length" in expected)
      return Array.isArray(actual) && actual.length === expected.$length
        ? []
        : [
            `${path}: expected ${expected.$length} items, got ${Array.isArray(actual) ? actual.length : typeof actual}`,
          ];
    if ("$oneOf" in expected)
      return expected.$oneOf.some((v) => matches(v, actual, path).length === 0)
        ? []
        : [`${path}: ${JSON.stringify(actual)} is none of ${JSON.stringify(expected.$oneOf)}`];
    if (!actual || typeof actual !== "object" || Array.isArray(actual))
      return [`${path}: expected an object, got ${JSON.stringify(actual)}`];
    return Object.entries(expected).flatMap(([k, v]) => matches(v, actual[k], `${path}.${k}`));
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length)
      return [`${path}: expected ${expected.length} items, got ${JSON.stringify(actual)}`];
    return expected.flatMap((v, i) => matches(v, actual[i], `${path}[${i}]`));
  }
  return JSON.stringify(expected) === JSON.stringify(actual)
    ? []
    : [`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
}

const dig = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

// --- running --------------------------------------------------------------------------------
export async function runVector(vector, { baseUrl, vars: base, spec, useControl }) {
  const vars = makeVars({ ...base, run: randomUUID().slice(0, 8) }); // `run`: keeps one run's ids from meeting another's
  const results = [];
  let ops = null;
  const operations = () =>
    (ops ??= new Map(
      Object.entries(spec.paths).flatMap(([path, item]) =>
        Object.entries(item).map(([method, op]) => [
          op.operationId,
          { method: method.toUpperCase(), path },
        ]),
      ),
    ));
  for (const step of vector.steps) {
    const name = step.name ?? step.request?.operation ?? "control";
    try {
      if (step.control) {
        const res = await fetch(`${baseUrl}/__mock/${step.control.path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(render(step.control.body ?? {}, vars)),
        });
        if (!res.ok) throw new Error(`control ${step.control.path} -> ${res.status}`);
        results.push({ name, problems: [] });
        continue;
      }
      const { request, expect = {}, save = {} } = step;
      for (const [k, v] of Object.entries(step.vars ?? {})) vars[k] = render(v, vars);
      const target = request.operation
        ? operations().get(request.operation)
        : { method: request.method, path: request.path };
      if (!target) throw new Error(`unknown operation ${request.operation}`);
      vars.now ??= Math.floor(Date.now() / 1000);
      const headers = {
        "content-type": "application/json",
        ...Object.fromEntries(
          Object.entries(render(request.headers ?? {}, vars)).filter(([, v]) => v !== null),
        ),
      };
      let body = request.body === undefined ? undefined : render(request.body, vars);
      const auth = request.auth ?? "header";
      if (auth === "header") headers["X-Loyaltte-Key"] ??= vars.key;
      if (auth === "bearer") headers.Authorization = `Bearer ${vars.key}`;
      // The Server API: a secret key as Bearer ("secret"), as X-API-Key ("api-key"), a key with fewer permissions
      // ("readonly"), a revoked one ("revoked"), or the publishable key where a secret one belongs ("publishable").
      if (auth === "secret") headers.Authorization = `Bearer ${vars.secret_key}`;
      if (auth === "api-key") headers["X-API-Key"] = vars.secret_key;
      if (auth === "readonly") headers.Authorization = `Bearer ${vars.readonly_key}`;
      if (auth === "revoked") headers.Authorization = `Bearer ${vars.revoked_key}`;
      if (auth === "publishable") headers.Authorization = `Bearer ${vars.key}`;
      if (auth === "body" && body) body = { app_key: vars.key, ...body };
      const init = { method: target.method, headers };
      if (target.method !== "GET")
        init.body = request.raw !== undefined ? request.raw : JSON.stringify(body ?? {});
      let path = target.path.replace(/\{([^}]+)\}/g, (_, name) =>
        encodeURIComponent(String(render(`{{${name}}}`, vars))),
      );
      if (request.query)
        path += `?${new URLSearchParams(Object.fromEntries(Object.entries(render(request.query, vars)))).toString()}`;
      let res;
      try {
        res = await fetch(`${baseUrl}${path}`, init);
      } catch (networkError) {
        // `expect.status: 0` is "the connection failed" (a lost reply): what a client sees offline.
        results.push({
          name,
          problems:
            expect.status === 0
              ? []
              : [`network error: ${networkError.cause?.code ?? networkError.message}`],
        });
        continue;
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : undefined;
      const problems = [];
      if (res.status !== (expect.status ?? 200))
        problems.push(
          `status: expected ${expect.status ?? 200}, got ${res.status} ${text.slice(0, 200)}`,
        );
      if (expect.body !== undefined) problems.push(...matches(render(expect.body, vars), json));
      for (const [h, want] of Object.entries(expect.headers ?? {}))
        problems.push(
          ...matches(render(want, vars), res.headers.get(h) ?? undefined, `header ${h}`),
        );
      // Whatever the server answers on 2xx must also be what the spec says: a schema where it has one (the SDK
      // paths), else the shape of the example it gives (the Server API).
      if (res.status >= 200 && res.status < 300 && request.operation && spec) {
        const op = spec.paths[target.path][target.method.toLowerCase()];
        const content = op.responses[String(res.status)]?.content?.["application/json"];
        if (content?.schema)
          problems.push(...validate(content.schema, json, spec).map((p) => `spec: ${p}`));
        else if (content?.example !== undefined)
          problems.push(...shapeProblems(content.example, json).map((p) => `spec: ${p}`));
      }
      for (const [variable, field] of Object.entries(save)) vars[variable] = dig(json, field);
      results.push({ name, problems });
    } catch (error) {
      results.push({ name, problems: [`error: ${error.message}`] });
    }
  }
  return results;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

if (import.meta.url === `file://${process.argv[1]}` && arg("server-harness")) {
  // A server SDK: drive it through contract/server/scenarios (see server-run.mjs and the README).
  const { spawnSync } = await import("node:child_process");
  const run = join(HERE, "server-run.mjs");
  process.exit(
    spawnSync(process.execPath, [run, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const spec = JSON.parse(readFileSync(SPEC_PATH, "utf8"));
  let baseUrl = arg("base-url");
  let mock = null;
  if (!baseUrl) {
    mock = createMock(spec);
    baseUrl = `http://127.0.0.1:${await mock.listen(0)}`;
  }
  const skip = new Set(
    process.argv.flatMap((a, i) => (a === "--skip-tag" ? [process.argv[i + 1]] : [])),
  );
  const onlyMock = !!mock || process.argv.includes("--control");
  const vars = {
    key: arg("key", FIXTURES.publishableKey),
    identify_secret: arg("identify-secret", FIXTURES.identifySecret),
    customer: arg("customer", FIXTURES.customerPhone),
    unknown_customer: FIXTURES.unknownCustomer,
  };
  let failed = 0;
  let total = 0;
  for (const vector of loadVectors()) {
    if (
      (vector.tags ?? []).some((t) => skip.has(t)) ||
      ((vector.tags ?? []).includes("mock-only") && !onlyMock)
    ) {
      console.log(`- skip ${vector.name}`);
      continue;
    }
    if (onlyMock) await fetch(`${baseUrl}/__mock/reset`, { method: "POST", body: "{}" });
    const results = await runVector(vector, { baseUrl, vars, spec, useControl: onlyMock });
    for (const r of results) {
      total += 1;
      if (r.problems.length) failed += 1;
      console.log(
        `${r.problems.length ? "FAIL" : "ok  "} ${vector.name} › ${r.name}${r.problems.length ? `\n       ${r.problems.join("\n       ")}` : ""}`,
      );
    }
  }
  console.log(`\n${total - failed}/${total} steps passed`);
  if (mock) await mock.close();
  process.exit(failed ? 1 : 0);
}
