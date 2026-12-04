// region verify
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Checks a Loyaltte webhook. `header` is the Loyaltte-Signature header ("t=<unix time>,v1=<hex>[,v1=<hex>]"),
 * `rawBody` the request body exactly as received (a Buffer, not parsed JSON).
 */
export function verifyLoyaltteSignature(secret, header, rawBody, now = Math.floor(Date.now() / 1000)) {
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isInteger(t) || Math.abs(now - t) > 300) return false; // missing, or older than five minutes: a replay
  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
  return parts
    .filter(([k]) => k === "v1")
    .some(([, hex]) => {
      const got = Buffer.from(hex ?? "", "hex");
      return got.length === expected.length && timingSafeEqual(got, expected); // accept either during a rotation
    });
}
// endregion
