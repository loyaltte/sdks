/** What every error from the SDK carries. `status` is null for errors that never got an answer. */
export interface LoyaltteErrorInit {
  message: string;
  status?: number | null;
  code?: string;
  fields?: Record<string, unknown> | null;
  requestId?: string | null;
  retryAfter?: number | null;
  cause?: unknown;
}

/** The base of every error this SDK throws. Messages never contain your secret key. */
export class LoyaltteError extends Error {
  /** The HTTP status; null for a local refusal or when there was no answer. */
  readonly status: number | null;
  /** The API's error code (`NOT_FOUND`, `VALIDATION_ERROR`, ...) or the SDK's own for a local refusal. */
  readonly code: string;
  /** Per-field detail the API sent, e.g. `{ scope: "bills:write" }` on a 403. */
  readonly fields: Record<string, unknown> | null;
  /** The id to quote to support (the answer's `requestId`, else its `X-Request-Id` header). */
  readonly requestId: string | null;
  /** Seconds the server asked you to wait (`Retry-After`), when it did. */
  readonly retryAfter: number | null;
  /**
   * On a failed `bills.create` or `returns.create`: the Idempotency-Key the call used. The bill may have been
   * recorded before the reply was lost; resend with THIS key (`{ idempotencyKey: error.idempotencyKey }`) to stay safe.
   */
  idempotencyKey: string | null = null;

  constructor(init: LoyaltteErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = new.target.name;
    this.status = init.status ?? null;
    this.code = init.code ?? "ERROR";
    this.fields = init.fields ?? null;
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
  }
}

/** 401: no key, or the key is revoked, expired or mistyped. */
export class AuthenticationError extends LoyaltteError {}
/** 403: the key lacks a permission (`fields.scope` names it), or the feature isn't in the plan. */
export class PermissionError extends LoyaltteError {}
/** 404: not found, or not in this key's account. */
export class NotFoundError extends LoyaltteError {}
/** 409: an Idempotency-Key or a bill/return number used for a different request, or a state conflict. */
export class ConflictError extends LoyaltteError {}
/** 400 or 422 from the API, or an argument the SDK refused before sending (`status` null, code `INVALID_ARGUMENT`). */
export class ValidationError extends LoyaltteError {}
/** 429, once the retries are used up. `retryAfter` is the wait the server asked for. */
export class RateLimitError extends LoyaltteError {}
/** Any other status (5xx, 413, 408, ...) once the retries are used up, or an answer that isn't JSON. */
export class ApiError extends LoyaltteError {}
/** No answer: no connection, DNS failure, reset, timeout. `status` is null. */
export class ConnectionError extends LoyaltteError {}
/** `Loyaltte.webhooks.constructEvent` could not verify the signature. */
export class WebhookSignatureError extends LoyaltteError {
  constructor(message = "The webhook signature could not be verified.") {
    super({ message, code: "WEBHOOK_SIGNATURE_INVALID" });
  }
}

/** A refusal of an argument, before anything is sent. */
export function invalidArgument(
  message: string,
  fields?: Record<string, unknown>,
): ValidationError {
  return new ValidationError({ message, code: "INVALID_ARGUMENT", fields: fields ?? null });
}

/** The typed error for an HTTP status (the mapping in contract/rules/server.json). */
export function errorForStatus(status: number): typeof LoyaltteError {
  switch (status) {
    case 401:
      return AuthenticationError;
    case 403:
      return PermissionError;
    case 404:
      return NotFoundError;
    case 409:
      return ConflictError;
    case 400:
    case 422:
      return ValidationError;
    case 429:
      return RateLimitError;
    default:
      return ApiError;
  }
}
