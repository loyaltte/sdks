/**
 * Why a call failed. These are the native cores' codes (the same on Android and iOS), plus the bridge's own. Branch on
 * the code, not the message.
 *
 * - `NOT_INITIALIZED`: `Loyaltte.init` was not called (or failed).
 * - `NOT_SIGNED_IN`: the call needs a signed-in customer: call `identify` first.
 * - `SESSION_ENDED`: the session expired or the customer signed out elsewhere: sign in again.
 * - `NO_CONNECTION`: offline, or the request timed out. Online-only calls fail fast; events wait in the queue.
 * - `INVALID_KEY`: the publishable key is wrong or turned off.
 * - `FORBIDDEN`: the identify signature is wrong, stale or made for another install.
 * - `MODULE_OFF`: the account has this feature switched off.
 * - `VALIDATION`: the server found the request invalid.
 * - `CONFLICT`: sign-in is busy or not set up for the account.
 * - `RATE_LIMITED`: the server said to slow down.
 * - `SERVER_ERROR` / `RETRIES_EXHAUSTED`: the server failed, or the retry limit was reached (the queue keeps the data).
 * - `EVENT_REJECTED`: an event was dropped before sending (reserved name, too large).
 * - `INVALID_CONFIGURATION` / `INVALID_ARGUMENT`: something passed to the SDK was unusable.
 * - `NATIVE_MODULE_MISSING`: the native module is not linked into this app (Expo Go, or a build without a native rebuild).
 * - `UNSUPPORTED`: this call is not available on this engine or platform.
 * - `UNKNOWN`: anything else.
 */
export type LoyaltteErrorCode =
  | "NOT_INITIALIZED"
  | "NOT_SIGNED_IN"
  | "SESSION_ENDED"
  | "NO_CONNECTION"
  | "INVALID_KEY"
  | "FORBIDDEN"
  | "MODULE_OFF"
  | "VALIDATION"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "RETRIES_EXHAUSTED"
  | "EVENT_REJECTED"
  | "INVALID_CONFIGURATION"
  | "INVALID_ARGUMENT"
  | "NATIVE_MODULE_MISSING"
  | "UNSUPPORTED"
  | "UNKNOWN";

/**
 * Thrown when Loyaltte refuses a call or the SDK cannot make it. Branch on `code` (and `status`), not the message.
 *
 * `status` is the HTTP status when the server answered, `401` for a call that needs a signed-in customer before one is,
 * and `0` when there was no answer (offline, not set up). `serverCode` is the server's own error code (`FORBIDDEN`,
 * `NOT_FOUND`, `TOO_MANY_REQUESTS`, `MODULE_OFF`, `VALIDATION_ERROR`, `CONFLICT`), when it sent one.
 */
export class LoyaltteError extends Error {
  /**
   * @param message - What went wrong, for logs. Never contains keys, sessions, signatures or personal data.
   * @param status - The HTTP status, or `0` when the server did not answer.
   * @param code - See {@link LoyaltteErrorCode}.
   * @param serverCode - The server's own error code, when it sent one.
   */
  constructor(
    message: string,
    readonly status: number,
    readonly code?: LoyaltteErrorCode | (string & {}),
    readonly serverCode?: string,
  ) {
    super(message);
    this.name = "LoyaltteError";
  }
}

const KNOWN = new Set<string>([
  "NOT_INITIALIZED",
  "NOT_SIGNED_IN",
  "SESSION_ENDED",
  "NO_CONNECTION",
  "INVALID_KEY",
  "FORBIDDEN",
  "MODULE_OFF",
  "VALIDATION",
  "CONFLICT",
  "RATE_LIMITED",
  "SERVER_ERROR",
  "RETRIES_EXHAUSTED",
  "EVENT_REJECTED",
  "INVALID_CONFIGURATION",
  "INVALID_ARGUMENT",
  "NATIVE_MODULE_MISSING",
  "UNSUPPORTED",
  "UNKNOWN",
]);

/** What a native rejection looks like in JS (React Native puts `userInfo` on the Error for both platforms). */
interface NativeRejection {
  code?: unknown;
  message?: unknown;
  userInfo?: { status?: unknown; serverCode?: unknown } | null;
  nativeStackAndroid?: unknown;
}

/**
 * Turns whatever the native module rejected with into a {@link LoyaltteError} carrying the native error code.
 *
 * @param err - The rejection.
 * @returns The typed error (an existing `LoyaltteError` is returned as it is).
 * @internal
 */
export function toLoyaltteError(err: unknown): LoyaltteError {
  if (err instanceof LoyaltteError) return err;
  const e = (err ?? {}) as NativeRejection;
  const raw = typeof e.code === "string" ? e.code : "UNKNOWN";
  const code = KNOWN.has(raw) ? raw : "UNKNOWN";
  const info = e.userInfo ?? {};
  const serverStatus = typeof info.status === "number" ? info.status : undefined;
  const status = serverStatus ?? (code === "NOT_SIGNED_IN" ? 401 : 0);
  const serverCode = typeof info.serverCode === "string" ? info.serverCode : undefined;
  let message = typeof e.message === "string" && e.message ? e.message : `Loyaltte: ${code}`;
  if (code === "FORBIDDEN")
    message +=
      " (Since 0.2.0 the signature covers the install id: sign customerId:timestamp:installId with Loyaltte.getInstallId().)";
  return new LoyaltteError(message, status, code, serverCode);
}
