import { LoyaltteError, invalidArgument } from "./errors.js";
import { signIdentity } from "./identity.js";
import {
  RETRY,
  Transport,
  newIdempotencyKey,
  type FetchLike,
  type Operation,
} from "./transport.js";
import type {
  Bill,
  BillParams,
  BillPreview,
  BillPreviewParams,
  BillReturn,
  CustomerResult,
  EventsResult,
  IdentifyParams,
  IdentifyResult,
  KeyInfo,
  LookupParams,
  LookupResult,
  Points,
  ReturnParams,
  ServerEvent,
} from "./types.js";
import { webhooks } from "./webhooks.js";

/** `x-limits.maxEventsPerBatch` in the spec. */
export const MAX_EVENTS_PER_BATCH = 100;
/** `x-limits.maxBodyBytes` in the spec. */
export const MAX_BODY_BYTES = 65_536;
const EVENTS_ENVELOPE_BYTES = '{"events":[]}'.length;

export interface LoyaltteOptions {
  /** Default `https://api.loyaltte.com`. */
  baseUrl?: string;
  /** Per attempt, in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Retries after the first attempt. Default 7 (the spec's 8 attempts); 0 turns retries off. */
  maxRetries?: number;
  /** Your own `fetch` (a proxy, a test double). Default: the global one. */
  fetch?: FetchLike;
  /** @internal Tests replace the wait between attempts. */
  sleep?: (ms: number) => Promise<void>;
}

export interface IdempotencyOptions {
  /**
   * 1-255 characters. Use your own order id and a retry from a crashed process is safe too. When left out the SDK
   * makes a UUID v4 for the call and reuses it on every retry.
   */
  idempotencyKey?: string;
}

const DECIMAL = /^\d+(\.\d+)?$/;
const op = (method: Operation["method"], path: string, retry: Operation["retry"]): Operation => ({
  method,
  path,
  retry,
});
const OPS = {
  checkKey: op("GET", "/v1/key", "always"),
  events: op("POST", "/v1/events", "refused-only"),
  identify: op("POST", "/v1/identify", "refused-only"),
  lookup: op("GET", "/v1/customers/lookup", "always"),
  customer: (id: string) => op("GET", `/v1/customers/${encodeURIComponent(id)}`, "always"),
  points: (id: string) => op("GET", `/v1/customers/${encodeURIComponent(id)}/points`, "always"),
  preview: op("POST", "/v1/bills/preview", "refused-only"),
  bill: op("POST", "/v1/bills", "idempotency-key"),
  returns: op("POST", "/v1/returns", "idempotency-key"),
} as const;

function requireId(id: unknown, what: string, inPath = false): string {
  if (typeof id !== "string" || id === "")
    throw invalidArgument(`${what} is required.`, { [what]: "required" });
  if (inPath && /^\.+$/.test(id))
    throw invalidArgument(`${what} is not valid.`, { [what]: "invalid" });
  return id;
}

/** Money is a decimal string: a number (a float) is refused before anything is sent. */
function requireMoney(value: unknown, field: string): void {
  if (typeof value !== "string" || !DECIMAL.test(value))
    throw invalidArgument(
      `${field} must be a decimal string like "4200.00" (never a number: floats lose paise).`,
      { [field]: "must be a decimal string" },
    );
}

function checkBill(body: BillPreviewParams): void {
  if (body === null || typeof body !== "object")
    throw invalidArgument("body is required.", { body: "required" });
  requireMoney(body.amount, "amount");
  if (body.items !== undefined) {
    if (!Array.isArray(body.items))
      throw invalidArgument("items must be a list.", { items: "invalid" });
    body.items.forEach((line, i) => requireMoney(line?.amount, `items[${i}].amount`));
  }
}

function idempotencyKeyFor(options: IdempotencyOptions | undefined): string {
  const given = options?.idempotencyKey;
  if (given === undefined) return newIdempotencyKey();
  if (typeof given !== "string" || !/^[\x20-\x7e]{1,255}$/.test(given))
    throw invalidArgument("idempotencyKey must be 1 to 255 printable ASCII characters.", {
      idempotencyKey: "invalid",
    });
  return given;
}

/** `lyt_live_abcd…wxyz` -> `lyt_live_...wxyz`: enough to tell keys apart, never the key. */
export function maskKey(key: string): string {
  const prefix = /^lyt_(?:live|test)_/.exec(key)?.[0] ?? "";
  return `${prefix}...${key.length >= 12 ? key.slice(-4) : ""}`;
}

class Resource {
  readonly #transport: Transport;
  constructor(transport: Transport) {
    this.#transport = transport;
  }
  protected call<T>(operation: Operation, input?: Parameters<Transport["request"]>[1]): Promise<T> {
    return this.#transport.request<T>(operation, input);
  }
}

/** `GET /v1/key`. */
class KeyResource extends Resource {
  /** Which account and mode the key is for, its permissions and stores. A good first call. */
  retrieve(): Promise<KeyInfo> {
    return this.call(OPS.checkKey);
  }
}

class EventsResource extends Resource {
  /**
   * Sends events (`POST /v1/events`). A longer list is sent in order as several requests of at most 100 events and
   * 64 KiB each, and the answers are summed (`accepted`, `duplicates`; `rejected` entries keep the index the server gave,
   * which is within their own batch). An empty list is a ValidationError before anything is sent. If a batch fails the error is raised and the
   * earlier batches stay accepted: give every event an `id` and resend them all, a repeat is counted once.
   */
  send(events: ServerEvent[]): Promise<EventsResult> {
    if (!Array.isArray(events) || events.length === 0)
      throw invalidArgument("Send at least one event.", { events: "empty" });
    const batches: ServerEvent[][] = [];
    let current: ServerEvent[] = [];
    let size = EVENTS_ENVELOPE_BYTES;
    events.forEach((event, i) => {
      const bytes = Buffer.byteLength(JSON.stringify(event) ?? "null", "utf8") + 1; // + the comma
      if (bytes + EVENTS_ENVELOPE_BYTES > MAX_BODY_BYTES)
        throw invalidArgument(`Event ${i} is larger than ${MAX_BODY_BYTES} bytes.`, {
          events: "too_large",
        });
      if (
        current.length > 0 &&
        (current.length >= MAX_EVENTS_PER_BATCH || size + bytes > MAX_BODY_BYTES)
      ) {
        batches.push(current);
        current = [];
        size = EVENTS_ENVELOPE_BYTES;
      }
      current.push(event);
      size += bytes;
    });
    batches.push(current);
    return this.#sendAll(batches);
  }

  async #sendAll(batches: ServerEvent[][]): Promise<EventsResult> {
    const total: EventsResult = {
      accepted: 0,
      duplicates: 0,
      rejected: [],
      dropped_properties: [],
    };
    for (const batch of batches) {
      const answer = await this.call<EventsResult>(OPS.events, { body: { events: batch } });
      total.accepted += answer.accepted ?? 0;
      total.duplicates += answer.duplicates ?? 0;
      total.rejected.push(...(answer.rejected ?? []));
      total.dropped_properties.push(...(answer.dropped_properties ?? []));
    }
    return total;
  }
}

class VisitorsResource extends Resource {
  /** Ties a visitor's `anonymous_id` to a customer (`POST /v1/identify`); their earlier events become the customer's. */
  identify(params: IdentifyParams): Promise<IdentifyResult> {
    if (!params || typeof params.anonymous_id !== "string" || params.anonymous_id === "")
      throw invalidArgument("anonymous_id is required.", { anonymous_id: "required" });
    if (!params.phone && !params.email && !params.external_id)
      throw invalidArgument("Give phone, email or external_id.", { customer: "required" });
    return this.call(OPS.identify, { body: params });
  }
}

class CustomersResource extends Resource {
  /** Finds a customer by `phone`, `email` or `external_id` (`GET /v1/customers/lookup`). `found` is false when there is none. */
  lookup(params: LookupParams): Promise<LookupResult> {
    const { phone, email, external_id } = params ?? {};
    if (!phone && !email && !external_id)
      throw invalidArgument("Give phone, email or external_id.", { customer: "required" });
    return this.call(OPS.lookup, { query: { phone, email, external_id } });
  }

  /** The profile summary (`GET /v1/customers/{id}`): membership, tier, points, lifetime spend, consent. */
  retrieve(customerId: string): Promise<CustomerResult> {
    return this.call(OPS.customer(requireId(customerId, "customerId", true)));
  }

  /** The balance, lifetime earned and redeemed, and points expiring soon (`GET /v1/customers/{id}/points`). */
  points(customerId: string): Promise<Points> {
    return this.call(OPS.points(requireId(customerId, "customerId", true)));
  }
}

class BillsResource extends Resource {
  /** Works a bill out without recording it (`POST /v1/bills/preview`). Amounts are decimal strings. */
  preview(body: BillPreviewParams): Promise<BillPreview> {
    checkBill(body);
    return this.call(OPS.preview, { body });
  }

  /**
   * Records a bill (`POST /v1/bills`), exactly once: the call carries an Idempotency-Key (yours, or one the SDK
   * makes) that every retry reuses, so a lost reply never records the bill twice. A repeat comes back with
   * `replayed: true`.
   */
  create(body: BillParams, options?: IdempotencyOptions): Promise<Bill> {
    checkBill(body);
    requireId(body.bill_number, "bill_number");
    return this.call(OPS.bill, { body, idempotencyKey: idempotencyKeyFor(options) });
  }
}

class ReturnsResource extends Resource {
  /** Records a full or part return against an earlier bill (`POST /v1/returns`), exactly once like `bills.create`. */
  create(body: ReturnParams, options?: IdempotencyOptions): Promise<BillReturn> {
    if (body === null || typeof body !== "object")
      throw invalidArgument("body is required.", { body: "required" });
    requireId(body.bill_number, "bill_number");
    requireId(body.return_number, "return_number");
    requireMoney(body.amount, "amount");
    return this.call(OPS.returns, { body, idempotencyKey: idempotencyKeyFor(options) });
  }
}

const DEFAULT_BASE_URL = "https://api.loyaltte.com";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https only (the key travels in every request); plain http just for localhost, in tests. */
function checkBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalidArgument("baseUrl is not a URL.", { baseUrl: "invalid" });
  }
  const ok = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!ok || url.username || url.password || url.search || url.hash)
    throw invalidArgument(
      "baseUrl must be an https:// address without credentials, query or fragment (plain http is only for localhost).",
      { baseUrl: "invalid" },
    );
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/**
 * The Loyaltte server client. Use a SECRET key (`lyt_live_…` / `lyt_test_…`) and only on your server.
 *
 * ```ts
 * const loyaltte = new Loyaltte(process.env.LOYALTTE_SECRET_KEY!);
 * const key = await loyaltte.key.retrieve();
 * ```
 */
export class Loyaltte {
  /** Signs a customer in for the app SDK: see {@link signIdentity}. */
  static readonly signIdentity = signIdentity;
  /** Checks and parses the webhooks Loyaltte sends. */
  static readonly webhooks = webhooks;

  readonly key: KeyResource;
  readonly events: EventsResource;
  readonly visitors: VisitorsResource;
  readonly customers: CustomersResource;
  readonly bills: BillsResource;
  readonly returns: ReturnsResource;
  /** The key, masked: `lyt_live_...wxyz`. The key itself is not kept anywhere you can read it. */
  readonly maskedKey: string;

  constructor(secretKey: string, options: LoyaltteOptions = {}) {
    if (typeof secretKey !== "string" || secretKey.trim() === "")
      throw new LoyaltteError({
        message: "Pass your secret key (lyt_live_… or lyt_test_…) from Settings › API keys.",
        code: "INVALID_KEY",
      });
    if (secretKey.startsWith("lak_"))
      throw new LoyaltteError({
        message:
          "That is a publishable key (lak_…): it is for apps and web pages and cannot call the Server API. Use a secret key (lyt_live_… or lyt_test_…).",
        code: "INVALID_KEY",
      });
    if (secretKey.startsWith("lps_"))
      throw new LoyaltteError({
        message:
          "That is an identify secret (lps_…): it signs sign-ins (Loyaltte.signIdentity) and is not an API key. Use a secret key (lyt_live_… or lyt_test_…).",
        code: "INVALID_KEY",
      });
    const fetchImpl = options.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!fetchImpl)
      throw new LoyaltteError({
        message:
          "This runtime has no global fetch (Node 18 or newer has it). Pass one as options.fetch.",
        code: "NO_FETCH",
      });
    const maxRetries = options.maxRetries ?? RETRY.maxAttempts - 1;
    const timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isInteger(maxRetries) || maxRetries < 0)
      throw invalidArgument("maxRetries is a whole number, 0 or more.", { maxRetries: "invalid" });
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
      throw invalidArgument("timeoutMs is milliseconds, more than 0.", { timeoutMs: "invalid" });

    const transport = new Transport({
      secretKey,
      baseUrl: checkBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL),
      timeoutMs,
      maxRetries,
      fetch: fetchImpl,
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    });
    this.maskedKey = maskKey(secretKey);
    this.key = new KeyResource(transport);
    this.events = new EventsResource(transport);
    this.visitors = new VisitorsResource(transport);
    this.customers = new CustomersResource(transport);
    this.bills = new BillsResource(transport);
    this.returns = new ReturnsResource(transport);
  }

  toString(): string {
    return `Loyaltte(${this.maskedKey})`;
  }

  toJSON(): { key: string } {
    return { key: this.maskedKey };
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toString();
  }
}
