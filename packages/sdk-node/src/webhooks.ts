import { createHmac, timingSafeEqual } from "node:crypto";

import { WebhookSignatureError } from "./errors.js";
import type { WebhookEvent } from "./types.js";

export interface VerifyParams {
  /** The signing secret (`whsec_…`). During a rotation pass `secrets` instead. */
  secret?: string;
  /** Every signing secret you currently hold (two during a rotation). */
  secrets?: string[];
  /** The `Loyaltte-Signature` header: `t=<unix seconds>,v1=<hex>[,v1=<hex>]`. */
  header: string | null | undefined;
  /** The request body exactly as received: a Buffer or the raw string, never parsed-and-stringified JSON. */
  rawBody: string | Buffer | Uint8Array;
  /** How far `t` may be from now, in seconds. Default 300. */
  toleranceSeconds?: number;
  /** Unix seconds to treat as now (tests). */
  now?: number;
}

const HEX64 = /^[0-9a-fA-F]{64}$/;
const DIGITS = /^\d{1,15}$/;

/**
 * Checks a webhook's signature. Never throws: a header it can't read, a stale timestamp or a wrong signature is
 * `false`. The signature is the hex HMAC-SHA256, keyed with the signing secret, of `<t>.` plus the raw body;
 * any `v1` in the header may match (a rotation sends two); the comparison is constant time.
 */
export function verify(params: VerifyParams): boolean {
  try {
    const { header, rawBody, toleranceSeconds = 300 } = params;
    const secrets = [
      ...(Array.isArray(params.secrets) ? params.secrets : []),
      ...(params.secret ? [params.secret] : []),
    ].filter((s) => typeof s === "string" && s !== "");
    if (typeof header !== "string" || secrets.length === 0) return false;
    if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) return false; // never "accept everything"

    const pairs = header.split(",").map((part) => {
      const at = part.indexOf("=");
      return at < 0 ? [part.trim(), ""] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    });
    const stamps = pairs.filter(([k]) => k === "t").map(([, v]) => v);
    const t = stamps[0];
    if (stamps.length !== 1 || t === undefined || !DIGITS.test(t)) return false;
    const now = params.now ?? Math.floor(Date.now() / 1000);
    if (!Number.isFinite(now)) return false;
    if (Math.abs(now - Number(t)) > toleranceSeconds) return false;

    const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : Buffer.from(rawBody);
    const given = pairs
      .filter(([k, v]) => k === "v1" && HEX64.test(v ?? ""))
      .map(([, v]) => Buffer.from(v as string, "hex"));
    let matched = false;
    for (const secret of secrets) {
      const expected = createHmac("sha256", secret).update(`${t}.`).update(body).digest();
      // every comparison runs, so the time doesn't say which one matched
      for (const candidate of given) if (timingSafeEqual(candidate, expected)) matched = true;
    }
    return matched;
  } catch {
    return false;
  }
}

/** Verifies the signature and returns the parsed event; throws `WebhookSignatureError` when it can't be trusted. */
export function constructEvent<T = Record<string, unknown>>(params: VerifyParams): WebhookEvent<T> {
  if (!verify(params)) throw new WebhookSignatureError();
  const text =
    typeof params.rawBody === "string"
      ? params.rawBody
      : Buffer.from(params.rawBody).toString("utf8");
  try {
    return JSON.parse(text) as WebhookEvent<T>;
  } catch {
    throw new WebhookSignatureError("The webhook body is signed but is not JSON.");
  }
}

export const webhooks = { verify, constructEvent };
