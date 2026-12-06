import assert from "node:assert/strict";
import { test } from "node:test";

import { Loyaltte, ValidationError, signIdentity } from "../dist/esm/index.js";
import { contractRule } from "./helpers.mjs";

const identity = contractRule("identity");

test("signIdentity reproduces the contract's identity vectors (plain and install-bound, unicode included)", () => {
  assert.equal(identity.vectors.length >= 3, true);
  for (const v of identity.vectors) {
    const bound = Loyaltte.signIdentity({
      secret: identity.secret,
      customerId: v.customer_id,
      installId: v.install_id,
      timestamp: v.timestamp,
    });
    assert.deepEqual(bound, {
      customer_id: v.customer_id,
      timestamp: v.timestamp,
      signature: v.install_bound,
      bind: "install",
    });
    const plain = signIdentity({
      secret: identity.secret,
      customerId: v.customer_id,
      timestamp: v.timestamp,
    });
    assert.deepEqual(plain, {
      customer_id: v.customer_id,
      timestamp: v.timestamp,
      signature: v.plain,
      bind: null,
    });
  }
});

test("signIdentity defaults the timestamp to now", () => {
  const before = Math.floor(Date.now() / 1000);
  const { timestamp } = signIdentity({ secret: identity.secret, customerId: "KAV-1" });
  assert.ok(timestamp >= before && timestamp <= before + 2);
});

test("signIdentity refuses missing or odd arguments with a ValidationError", () => {
  for (const bad of [
    { secret: "", customerId: "a" },
    { secret: "s", customerId: "" },
    { secret: "s", customerId: "a", installId: "" },
    { secret: "s", customerId: "a", timestamp: 1.5 },
    { secret: "s", customerId: "a", timestamp: -1 },
  ])
    assert.throws(() => signIdentity(bad), ValidationError);
});

test("signIdentity refuses a ':' in the install id (the contract's refusals) but not in the customer id", () => {
  assert.equal(identity.refusals.length >= 2, true);
  for (const r of identity.refusals) {
    assert.throws(
      () =>
        signIdentity({
          secret: identity.secret,
          customerId: r.customer_id,
          installId: r.install_id,
          timestamp: r.timestamp,
        }),
      (e) =>
        e instanceof ValidationError &&
        e.code === "INVALID_ARGUMENT" &&
        e.status === null &&
        e.fields?.installId === "invalid",
      r.note,
    );
  }
  // a customer id with ':' is valid (it is one of the contract vectors above)
  assert.equal(
    identity.vectors.some((v) => v.customer_id.includes(":")),
    true,
  );
});
