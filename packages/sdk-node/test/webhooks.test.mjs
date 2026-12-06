import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { Loyaltte, WebhookSignatureError } from "../dist/esm/index.js";
import { contractRule } from "./helpers.mjs";

const rule = contractRule("webhooks");
const bodyOf = (c) =>
  c.body_base64 !== undefined
    ? Buffer.from(c.body_base64, "base64")
    : Buffer.from(c.body_utf8, "utf8");

for (const c of rule.cases)
  test(`webhook: ${c.name}`, () => {
    const params = { secret: rule.secret, header: c.header, rawBody: bodyOf(c), now: rule.now };
    assert.equal(Loyaltte.webhooks.verify(params), c.expect);
    // a string body is the same bytes when it is valid UTF-8
    if (c.body_utf8 !== undefined)
      assert.equal(Loyaltte.webhooks.verify({ ...params, rawBody: c.body_utf8 }), c.expect);
    // constructEvent agrees: parsed event or WebhookSignatureError
    if (c.expect && c.body_utf8 !== undefined)
      assert.equal(Loyaltte.webhooks.constructEvent(params).type, "purchase.completed");
    if (!c.expect)
      assert.throws(() => Loyaltte.webhooks.constructEvent(params), WebhookSignatureError);
  });

const valid = rule.cases.find((c) => c.name === "valid");
const base = { header: valid.header, rawBody: bodyOf(valid), now: rule.now };

test("webhook: secrets[] accepts any held secret (a rotation of the signing secret)", () => {
  assert.equal(Loyaltte.webhooks.verify({ ...base, secrets: ["whsec_old", rule.secret] }), true);
  assert.equal(Loyaltte.webhooks.verify({ ...base, secrets: ["whsec_old", "whsec_older"] }), false);
  assert.equal(Loyaltte.webhooks.verify({ ...base, secrets: [] }), false);
  assert.equal(Loyaltte.webhooks.verify({ ...base }), false);
});

test("webhook: toleranceSeconds is honoured, and a nonsense tolerance never accepts everything", () => {
  const old = `t=${rule.now - 60},v1=${createHmac("sha256", rule.secret)
    .update(`${rule.now - 60}.`)
    .update(base.rawBody)
    .digest("hex")}`;
  assert.equal(
    Loyaltte.webhooks.verify({ ...base, header: old, secret: rule.secret, toleranceSeconds: 30 }),
    false,
  );
  assert.equal(
    Loyaltte.webhooks.verify({ ...base, header: old, secret: rule.secret, toleranceSeconds: 61 }),
    true,
  );
  for (const bad of [Number.NaN, -1, Infinity])
    assert.equal(
      Loyaltte.webhooks.verify({
        ...base,
        header: old,
        secret: rule.secret,
        toleranceSeconds: bad,
      }),
      false,
    );
});

test("webhook: verify never throws, whatever it is given", () => {
  for (const header of [undefined, null, "", "t", "=", ",,,", "t=1,t=2,v1=00", 42, {}])
    assert.equal(
      Loyaltte.webhooks.verify({ secret: rule.secret, header, rawBody: "x", now: rule.now }),
      false,
    );
  assert.equal(
    Loyaltte.webhooks.verify({
      secret: rule.secret,
      header: valid.header,
      rawBody: undefined,
      now: rule.now,
    }),
    false,
  );
});

test("webhook: two t values are refused (which one was signed?)", () => {
  const mac = createHmac("sha256", rule.secret)
    .update(`${rule.now}.`)
    .update(base.rawBody)
    .digest("hex");
  assert.equal(
    Loyaltte.webhooks.verify({
      ...base,
      secret: rule.secret,
      header: `t=${rule.now},t=${rule.now},v1=${mac}`,
    }),
    false,
  );
});

test("webhook: a signed body that is not JSON throws WebhookSignatureError from constructEvent", () => {
  const raw = Buffer.from("not json");
  const mac = createHmac("sha256", rule.secret).update(`${rule.now}.`).update(raw).digest("hex");
  assert.throws(
    () =>
      Loyaltte.webhooks.constructEvent({
        secret: rule.secret,
        header: `t=${rule.now},v1=${mac}`,
        rawBody: raw,
        now: rule.now,
      }),
    WebhookSignatureError,
  );
});

test("webhook: default time is the real clock", () => {
  const t = Math.floor(Date.now() / 1000);
  const raw = "{}";
  const mac = createHmac("sha256", "whsec_x").update(`${t}.${raw}`).digest("hex");
  assert.equal(
    Loyaltte.webhooks.verify({ secret: "whsec_x", header: `t=${t},v1=${mac}`, rawBody: raw }),
    true,
  );
  assert.equal(
    Loyaltte.webhooks.verify({
      secret: "whsec_x",
      header: `t=${t - 1000},v1=${mac}`,
      rawBody: raw,
    }),
    false,
  );
});
