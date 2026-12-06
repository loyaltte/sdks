import { createHmac } from "node:crypto";

import { invalidArgument } from "./errors.js";

export interface SignIdentityParams {
  /** Your identify secret (`lps_…`), from Settings › App push. Server only: never in an app. */
  secret: string;
  /** Your own id for the logged-in customer (or their mobile number). */
  customerId: string;
  /** The app's install id (SDK `installId`). With it the signature works for that install only (recommended). */
  installId?: string;
  /** Unix seconds when signed; defaults to now. Valid for 15 minutes. */
  timestamp?: number;
}

export interface SignedIdentity {
  customer_id: string;
  timestamp: number;
  /** 64 hex characters. */
  signature: string;
  /** `install` when the signature covers the install id; null for the older plain form. */
  bind: "install" | null;
}

/**
 * Signs a customer in: hex HMAC-SHA256, keyed with the identify secret, of `<customerId>:<timestamp>[:<installId>]`
 * (UTF-8). Hand the result to your app, which passes it to the Loyaltte SDK's `identify`.
 * `:` joins the parts, so an install id containing one is refused (ValidationError, `INVALID_ARGUMENT`).
 * A customer id may contain `:` (for example a Shopify `gid://shopify/Customer/123`).
 */
export function signIdentity({
  secret,
  customerId,
  installId,
  timestamp,
}: SignIdentityParams): SignedIdentity {
  if (typeof secret !== "string" || secret === "")
    throw invalidArgument("secret is required.", { secret: "required" });
  if (typeof customerId !== "string" || customerId === "")
    throw invalidArgument("customerId is required.", { customerId: "required" });
  if (installId !== undefined && (typeof installId !== "string" || installId === ""))
    throw invalidArgument("installId must be a non-empty string.", { installId: "invalid" });
  if (installId?.includes(":"))
    throw invalidArgument("installId must not contain ':' (it separates the signed parts).", {
      installId: "invalid",
    });
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(ts) || ts < 0)
    throw invalidArgument("timestamp is whole unix seconds.", { timestamp: "invalid" });
  const message = installId ? `${customerId}:${ts}:${installId}` : `${customerId}:${ts}`;
  return {
    customer_id: customerId,
    timestamp: ts,
    signature: createHmac("sha256", secret).update(message, "utf8").digest("hex"),
    bind: installId ? "install" : null,
  };
}
