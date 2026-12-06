// region sign
import { createHmac } from "node:crypto";

/**
 * Signs a customer in with Loyaltte: the hex HMAC-SHA256, keyed with your identify secret, of
 * "<customerId>:<timestamp>:<installId>". Hand the result to your app; the app passes it to the SDK.
 * Pass installId = null for the older plain form "<customerId>:<timestamp>".
 */
export function signLoyaltteIdentity(identifySecret, customerId, installId, timestamp = Math.floor(Date.now() / 1000)) {
  if (installId && installId.includes(":"))
    throw new Error("installId must not contain ':' (it separates the signed parts)");
  const message = installId ? `${customerId}:${timestamp}:${installId}` : `${customerId}:${timestamp}`;
  const signature = createHmac("sha256", identifySecret).update(message, "utf8").digest("hex");
  return { customerId, timestamp, signature };
}
// endregion
