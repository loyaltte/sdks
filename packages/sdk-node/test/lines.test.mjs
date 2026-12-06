// The check-samples.mjs protocol (the same lines every other language's sample gets): identity vectors and the
// webhook cases, through harness/lines.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { ROOT, contractRule } from "./helpers.mjs";

const identity = contractRule("identity");
const webhooks = contractRule("webhooks");
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");

test("harness/lines.mjs: identity vectors and webhook cases match the contract", () => {
  const cases = [];
  for (const v of identity.vectors) {
    cases.push([
      `sign\t${identity.secret}\t${b64(v.customer_id)}\t${v.timestamp}\t${v.install_id}`,
      v.install_bound,
    ]);
    cases.push([`sign\t${identity.secret}\t${b64(v.customer_id)}\t${v.timestamp}\t-`, v.plain]);
  }
  for (const r of identity.refusals)
    cases.push([
      `sign\t${identity.secret}\t${b64(r.customer_id)}\t${r.timestamp}\t${r.install_id}`,
      "REFUSED",
    ]);
  for (const c of webhooks.cases) {
    const body =
      c.body_base64 !== undefined
        ? c.body_base64
        : Buffer.from(c.body_utf8, "utf8").toString("base64");
    cases.push([
      `verify\t${webhooks.secret}\t${webhooks.now}\t${b64(c.header)}\t${body}`,
      String(c.expect),
    ]);
  }
  const run = spawnSync(process.execPath, [join(ROOT, "harness", "lines.mjs")], {
    input: `${cases.map(([line]) => line).join("\n")}\n`,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    run.stdout.trim().split("\n"),
    cases.map(([, want]) => want),
  );
});
