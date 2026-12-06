import { randomUUID } from "node:crypto";

import { ApiError, ConnectionError, LoyaltteError, errorForStatus } from "./errors.js";
import { VERSION } from "./version.js";

/** From `x-retry` in the OpenAPI spec (contract/rules/server.json). */
export const RETRY = {
  baseMs: 1000,
  maxMs: 60_000,
  multiplier: 2,
  maxAttempts: 8,
  statuses: new Set([408, 425, 429, 500, 502, 503, 504]),
  /** Across one call's retries: a bad Retry-After must not park a worker for hours. */
  maxTotalSleepMs: 300_000,
};

/**
 * How an operation may be repeated:
 * - `always`: a GET. Retried on every retry status and every network error.
 * - `idempotency-key`: bills and returns. Retried the same way, always with the SAME Idempotency-Key.
 * - `refused-only`: a POST the server can't tell from a new call. Retried only when the server certainly did
 *   nothing: a connection that was never made, or a 429 that says when (Retry-After). Not 503.
 */
export type RetryClass = "always" | "idempotency-key" | "refused-only";

export interface Operation {
  method: "GET" | "POST";
  /** Path, e.g. `/v1/bills`. */
  path: string;
  retry: RetryClass;
}

export interface RequestInput {
  query?: Record<string, string | undefined>;
  body?: unknown;
  idempotencyKey?: string;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface TransportConfig {
  secretKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
}

const NEVER_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const errorCode = (error: unknown): string | undefined => {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" ? code : undefined;
};

/** The certificate was refused: never retried, however the operation is classed. */
function isCertificateFailure(error: unknown): boolean {
  const code = errorCode(error);
  return (
    code !== undefined &&
    (code.startsWith("ERR_TLS_") ||
      /^(CERT_|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|UNABLE_TO_(VERIFY_LEAF|GET_ISSUER|GET_LOCAL_ISSUER)|HOSTNAME_MISMATCH)/.test(
        code,
      ))
  );
}

/** The request certainly never reached the server (no connection was made). */
function neverSent(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" && NEVER_SENT.has(code);
}

interface ErrorDetail {
  code?: unknown;
  message?: unknown;
  requestId?: unknown;
  fields?: unknown;
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\s*\d+(\.\d+)?\s*$/.test(value)) return null;
  return Number(value);
}

/** The jittered backoff before the next try; `attempt` is 1 for the first retry. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const cap = Math.min(RETRY.maxMs, RETRY.baseMs * RETRY.multiplier ** (attempt - 1));
  return Math.floor(random() * cap);
}

/**
 * Sends the requests. The secret key lives only in a private field: it is never a property, never printed, never
 * in an error. Nothing here logs.
 */
export class Transport {
  readonly #secretKey: string;
  readonly #config: Omit<TransportConfig, "secretKey">;

  constructor({ secretKey, ...config }: TransportConfig) {
    this.#secretKey = secretKey;
    this.#config = config;
  }

  async request<T>(operation: Operation, input: RequestInput = {}): Promise<T> {
    try {
      return await this.#attempts<T>(operation, input);
    } catch (error) {
      // After a raised error the caller can resend with this key and stay safe (a bill or return may have been
      // recorded before the reply was lost).
      if (error instanceof LoyaltteError && input.idempotencyKey !== undefined)
        error.idempotencyKey = input.idempotencyKey;
      throw error;
    }
  }

  async #attempts<T>(operation: Operation, input: RequestInput): Promise<T> {
    const { baseUrl, timeoutMs, maxRetries, fetch, sleep } = this.#config;
    const query = Object.entries(input.query ?? {}).filter(([, v]) => v !== undefined) as [
      string,
      string,
    ][];
    const url = `${baseUrl}${operation.path}${query.length ? `?${new URLSearchParams(query).toString()}` : ""}`;
    const body = input.body === undefined ? undefined : JSON.stringify(input.body);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#secretKey}`,
      "X-Loyaltte-SDK": `node/${VERSION}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // One key per call, the same on every attempt: that is what makes a retry after a lost reply safe.
    if (input.idempotencyKey !== undefined) headers["Idempotency-Key"] = input.idempotencyKey;

    let slept = 0; // ms waited so far in this call: capped at RETRY.maxTotalSleepMs
    for (let attempt = 1; ; attempt += 1) {
      const retriesLeft = attempt <= maxRetries && slept < RETRY.maxTotalSleepMs;
      let response: Response;
      let text: string;
      // A plain timer (not AbortSignal.timeout, whose timer is unref'd on Node 18) so the timeout always fires,
      // covering the body read too; cleared as soon as the attempt ends.
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new DOMException("The request timed out.", "TimeoutError")),
        timeoutMs,
      );
      try {
        response = await fetch(url, {
          method: operation.method,
          headers,
          body,
          redirect: "error", // never follow a redirect with the key attached
          signal: controller.signal,
        });
        text = await response.text();
      } catch (error) {
        if (isCertificateFailure(error))
          throw new ConnectionError({
            message: "TLS certificate verification failed; refusing to send the request.",
            code: "TLS_VERIFICATION_FAILED",
            cause: { name: "TlsError", code: errorCode(error) },
          });
        const retryable = operation.retry === "refused-only" ? neverSent(error) : true;
        if (retryable && retriesLeft) {
          slept += await this.#wait(sleep, backoffMs(attempt), slept);
          continue;
        }
        throw this.#connectionError(error);
      } finally {
        clearTimeout(timer);
      }

      if (response.ok) return this.#parse<T>(response, text);

      const failure = this.#failure(response, text);
      const status = response.status;
      const asked = status === 429 || status === 503 ? failure.retryAfter : null;
      // Not safe to repeat unless the server certainly did nothing: for these POSTs that is a 429 that says when.
      const retryable =
        RETRY.statuses.has(status) &&
        (operation.retry !== "refused-only" || (status === 429 && asked !== null));
      if (retryable && retriesLeft) {
        // A Retry-After longer than what is left of the budget ends the call with this error: no early retry.
        if (asked !== null && asked * 1000 > RETRY.maxTotalSleepMs - slept) throw failure;
        const jitter = backoffMs(attempt);
        slept += await this.#wait(
          sleep,
          asked === null ? jitter : Math.max(asked * 1000, jitter),
          slept,
        );
        continue;
      }
      throw failure;
    }
  }

  /** Sleeps `ms` (at most what is left of the call's budget) and says how long that was. */
  async #wait(sleep: (ms: number) => Promise<void>, ms: number, slept: number): Promise<number> {
    const wait = Math.max(0, Math.min(ms, RETRY.maxTotalSleepMs - slept));
    await sleep(wait);
    return wait;
  }

  #parse<T>(response: Response, text: string): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError({
        message: "Loyaltte answered with something that isn't JSON.",
        status: response.status,
        code: "INVALID_RESPONSE",
        requestId: response.headers.get("x-request-id"),
      });
    }
  }

  #failure(response: Response, text: string): LoyaltteError {
    const status = response.status;
    let detail = null as ErrorDetail | null;
    try {
      const parsed = JSON.parse(text) as { error?: ErrorDetail };
      if (parsed && typeof parsed === "object" && parsed.error && typeof parsed.error === "object")
        detail = parsed.error;
    } catch {
      // not JSON: use the status below
    }
    const text2 = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
    const fields =
      detail?.fields && typeof detail.fields === "object" && !Array.isArray(detail.fields)
        ? (detail.fields as Record<string, unknown>)
        : null;
    const Type = errorForStatus(status);
    return new Type({
      status,
      code: this.#redact(text2(detail?.code) ?? `HTTP_${status}`),
      message: this.#redact(text2(detail?.message) ?? (response.statusText || `HTTP ${status}`)),
      fields: fields && JSON.parse(this.#redact(JSON.stringify(fields))),
      requestId: this.#redactOrNull(
        text2(detail?.requestId) ?? response.headers.get("x-request-id"),
      ),
      retryAfter: parseRetryAfter(response.headers.get("retry-after")),
    });
  }

  /** Belt and braces: whatever text reaches an error, the key itself never does. */
  #redact(text: string): string {
    return text.split(this.#secretKey).join("[redacted key]");
  }

  #redactOrNull(text: string | null): string | null {
    return text === null ? null : this.#redact(text);
  }

  #connectionError(error: unknown): ConnectionError {
    const name = (error as { name?: string } | null)?.name;
    const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    const timedOut = name === "TimeoutError" || name === "AbortError";
    return new ConnectionError({
      message: timedOut
        ? `Loyaltte did not answer within ${this.#config.timeoutMs} ms.`
        : `Could not reach Loyaltte${typeof code === "string" ? ` (${code})` : ""}.`,
      code: timedOut ? "TIMEOUT" : "CONNECTION_FAILED",
      // Only what is safe to show: a custom fetch's error could carry the request, headers included.
      cause: { name: String(name ?? "Error"), code: typeof code === "string" ? code : undefined },
    });
  }
}

export const newIdempotencyKey = (): string => randomUUID();
