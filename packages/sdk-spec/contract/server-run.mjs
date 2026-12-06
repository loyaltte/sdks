#!/usr/bin/env node
// Drives a server SDK through contract/server/scenarios/*.json against the mock (D-328). The SDK is reached through
// a small *harness*: a program written in the SDK's own language that reads one JSON command per line on stdin and
// answers one JSON line on stdout. The protocol is in contract/README.md ("Server SDK harness"); this file is the
// reference runner and works with any harness:
//
//   node packages/sdk-spec/contract/server-run.mjs --harness "node packages/sdk-node/test/harness.mjs"
//   node packages/sdk-spec/contract/run.mjs --server-harness "python3 packages/sdk-python/tests/harness.py"
//   … --only retry-after-is-honoured        one scenario (name, or a part of it)
//   … --base-url http://127.0.0.1:4010       an already running mock (default: one in-process)
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { createMock, SPEC_PATH } from "../mock/server.mjs";
import { matches, render, serverVars } from "./run.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCENARIO_DIR = join(HERE, "server", "scenarios");
export const STEP_VERBS = new Set(["mock", "call", "leak_check"]);

export function loadScenarios(dir = SCENARIO_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ file: f, ...JSON.parse(readFileSync(join(dir, f), "utf8")) }));
}

/** One harness process: `send({cmd, …})` resolves with the harness's `{ok, result | error}` line. */
class Harness {
  constructor(command) {
    this.child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
    this.next = 1;
    this.waiting = new Map();
    this.stderr = "";
    this.child.stderr.on("data", (d) => (this.stderr += d));
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      let reply;
      try {
        reply = JSON.parse(line);
      } catch {
        return; // a harness may print noise; only JSON lines with an id are answers
      }
      this.waiting.get(reply.id)?.(reply);
      this.waiting.delete(reply.id);
    });
    this.child.on("exit", () => {
      for (const [id, resolve] of this.waiting)
        resolve({
          id,
          ok: false,
          error: { type: "HarnessExited", message: this.stderr.slice(-500) },
        });
      this.waiting.clear();
    });
  }
  send(command, timeoutMs = 60_000) {
    const id = this.next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({
          id,
          ok: false,
          error: { type: "HarnessTimeout", message: `no answer to ${command.cmd}` },
        });
      }, timeoutMs);
      this.waiting.set(id, (reply) => (clearTimeout(timer), resolve(reply)));
      this.child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
    });
  }
  close() {
    this.child.stdin.end();
    setTimeout(() => this.child.kill(), 2000).unref();
  }
}

const keyFor = (name, vars) =>
  ({
    secret: vars.secret_key,
    readonly: vars.readonly_key,
    revoked: vars.revoked_key,
    publishable: vars.key,
    identify_secret: vars.identify_secret,
  })[name] ?? name;

/** What a scenario's `expect.error` / `expect.result` says, against the harness's answer. */
function checkReply(reply, expect = { ok: true }) {
  const problems = [];
  if (reply.ok !== (expect.ok ?? true)) {
    problems.push(
      expect.ok === false
        ? `expected an error, got ${JSON.stringify(reply.result)?.slice(0, 200)}`
        : `expected success, got ${JSON.stringify(reply.error)?.slice(0, 300)}`,
    );
    return problems;
  }
  if (reply.ok && expect.result !== undefined)
    problems.push(...matches(expect.result, reply.result, "result"));
  if (!reply.ok && expect.error !== undefined)
    problems.push(...matches(expect.error, reply.error, "error"));
  return problems;
}

export async function runScenario(scenario, { baseUrl, harnessCommand, vars: base }) {
  await fetch(`${baseUrl}/__mock/reset`, { method: "POST", body: "{}" });
  const vars = { ...base, run: Math.random().toString(16).slice(2, 10) };
  const problems = [];
  const harness = new Harness(harnessCommand);
  try {
    const init = scenario.init ?? {};
    const hello = await harness.send({
      cmd: "init",
      base_url: baseUrl,
      secret_key: keyFor(init.key ?? "secret", vars),
      max_retries: init.max_retries,
      timeout_ms: init.timeout_ms,
      fake_sleep: true,
    });
    const initProblems = checkReply(hello, render(init.expect ?? { ok: true }, vars));
    problems.push(...initProblems.map((p) => `init: ${p}`));
    if (hello.ok && !problems.length) {
      for (const [i, step] of scenario.steps.entries()) {
        const verb = Object.keys(step).find((k) => STEP_VERBS.has(k));
        const where = `step ${i + 1} (${verb}${step.call ? ` ${step.call.operation}` : ""})`;
        if (verb === "mock") {
          const res = await fetch(`${baseUrl}/__mock/${step.mock.path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(render(step.mock.body ?? {}, vars)),
          });
          if (!res.ok) problems.push(`${where}: mock answered ${res.status}`);
        } else if (verb === "call") {
          const { operation, input, idempotency_key: idem } = step.call;
          const reply = await harness.send({
            cmd: "call",
            operation,
            input: render(input ?? {}, vars),
            ...(idem ? { idempotency_key: render(idem, vars) } : {}),
          });
          problems.push(
            ...checkReply(reply, render(step.expect ?? { ok: true }, vars)).map(
              (p) => `${where}: ${p}`,
            ),
          );
        } else if (verb === "leak_check") {
          const reply = await harness.send({ cmd: "texts" });
          if (!reply.ok || !Array.isArray(reply.result))
            problems.push(`${where}: texts must answer an array of strings`);
          else {
            const key = keyFor(scenario.init?.key ?? "secret", vars);
            const tail = key.slice(-4);
            // Any run of the key longer than its masked tail (the last 4 characters) is a leak.
            const needle = key.slice(0, key.length - 4);
            const probes = [key, needle, key.slice(0, 12), key.slice(4, 20)];
            reply.result.forEach((text, n) => {
              if (typeof text !== "string")
                return problems.push(`${where}: text ${n} is not a string`);
              if (probes.some((p) => text.includes(p)))
                problems.push(`${where}: text ${n} shows the secret key: ${text.slice(0, 120)}`);
            });
            if (reply.result.length === 0)
              problems.push(`${where}: texts answered nothing to check (tail ${tail})`);
          }
        } else problems.push(`${where}: unknown step`);
      }
      problems.push(...(await checkOutcome(scenario.expect ?? {}, { baseUrl, harness, vars })));
    }
  } finally {
    harness.close();
  }
  return problems;
}

async function checkOutcome(expect, { baseUrl, harness, vars }) {
  const problems = [];
  const json = async (path) => (await fetch(`${baseUrl}/__mock/${path}`)).json();
  if (expect.mock) {
    const requests = await json("requests");
    const m = render(expect.mock, vars);
    if (m.requests_total !== undefined && requests.length !== m.requests_total)
      problems.push(`mock saw ${requests.length} requests, expected ${m.requests_total}`);
    for (const r of requests)
      problems.push(...matches(m.all_requests ?? {}, r, `request ${r.operationId}`));
    for (const [op, want] of Object.entries(m.requests ?? {})) {
      const seen = requests.filter((r) => r.operationId === op);
      if (want.count !== undefined && seen.length !== want.count)
        problems.push(`mock saw ${seen.length} ${op} requests, expected ${want.count}`);
      for (const r of seen) problems.push(...matches(want.each ?? {}, r, `${op} request`));
      if (want.idempotency_keys === "same" && new Set(seen.map((r) => r.idempotencyKey)).size > 1)
        problems.push(
          `${op}: the attempts used different Idempotency-Keys: ${seen.map((r) => r.idempotencyKey).join(", ")}`,
        );
      if (want.idempotency_keys === "same" && seen.some((r) => !r.idempotencyKey))
        problems.push(`${op}: an attempt had no Idempotency-Key`);
    }
    if (m.server) problems.push(...matches(m.server, await json("server-state"), "server"));
  }
  if (expect.sdk?.waits_ms) {
    const reply = await harness.send({ cmd: "waits" });
    const waits = reply.result;
    if (!reply.ok || !Array.isArray(waits))
      problems.push("waits must answer an array of milliseconds");
    else {
      const want = expect.sdk.waits_ms;
      if (waits.length !== want.length)
        problems.push(
          `the SDK waited ${waits.length} times (${JSON.stringify(waits)}), expected ${want.length}`,
        );
      else
        want.forEach((range, i) => {
          if (waits[i] < (range.min ?? 0) || waits[i] > (range.max ?? Infinity))
            problems.push(
              `wait ${i + 1} was ${waits[i]} ms, expected ${range.min ?? 0}..${range.max} ms`,
            );
        });
    }
  }
  return problems;
}

export async function main(argv = process.argv.slice(2)) {
  const arg = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const harnessCommand = arg("harness") ?? arg("server-harness");
  if (!harnessCommand) {
    console.error(
      'usage: server-run.mjs --harness "<command that starts the SDK harness>" [--only <name>] [--base-url <url>]',
    );
    return 2;
  }
  let mock = null;
  let baseUrl = arg("base-url");
  if (!baseUrl) {
    mock = createMock(JSON.parse(readFileSync(SPEC_PATH, "utf8")));
    baseUrl = `http://127.0.0.1:${await mock.listen(0)}`;
  }
  const { FIXTURES } = await import("../mock/server.mjs");
  const vars = serverVars({
    key: FIXTURES.publishableKey,
    identify_secret: FIXTURES.identifySecret,
    unknown_customer: FIXTURES.unknownCustomer,
  });
  const only = arg("only");
  let failed = 0;
  let total = 0;
  for (const scenario of loadScenarios().filter((s) => !only || s.name.includes(only))) {
    total += 1;
    const problems = await runScenario(scenario, { baseUrl, harnessCommand, vars });
    if (problems.length) failed += 1;
    console.log(
      `${problems.length ? "FAIL" : "ok  "} ${scenario.name}${problems.length ? `\n       ${problems.join("\n       ")}` : ""}`,
    );
  }
  console.log(`\n${total - failed}/${total} server scenarios passed`);
  if (mock) await mock.close();
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
