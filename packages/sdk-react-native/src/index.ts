/**
 * Loyaltte SDK for React Native, 0.1.0 (D-181).
 *
 * Thin by design: it doesn't bundle a push library. Your app gets the push
 * token from whatever it already uses (@react-native-firebase/messaging,
 * react-native-notifications, Expo Notifications…) and hands it here; when a
 * notification arrives or is tapped, your handler passes its data here.
 *
 *   Loyaltte.init({ appKey: "lak_…", endpoint: "https://api.loyaltte.com" })
 *   await Loyaltte.registerPush(token, { permission: "granted" })
 *   await Loyaltte.identify({ customerId, timestamp, signature })  // signed on your server
 *   Loyaltte.track("product_viewed", { sku: "K-1" })
 *   await Loyaltte.handleNotificationOpen(remoteMessage.data, { action: "b1" })
 *   const { messages, unread } = await Loyaltte.getInbox()
 *   const card = await Loyaltte.getMember()
 *   await Loyaltte.optOut()
 *
 * Every call goes to /api/v1/sdk/* with the app key in the JSON body.
 */

/**
 * The SDK version, sent as `X-Loyaltte-SDK: react-native/<version>` on every call. Loyaltte shows the versions in use per
 * account.
 */
export const SDK_VERSION = "0.1.0";

/**
 * The platform this install runs on.
 */
export type Platform = "android" | "ios";
/**
 * Where a push token comes from: `"fcm"` (Firebase) or `"apns"` (Apple). Defaults to `"apns"` on iOS and `"fcm"` on Android.
 */
export type PushProvider = "fcm" | "apns";
/**
 * The notification permission as the app reports it with the push token.
 */
export type PushPermission = "granted" | "provisional" | "denied" | "not_determined";

/**
 * Somewhere to keep the install id and the app session. `@react-native-async-storage/async-storage` fits as it is.
 */
export interface KeyValueStore {
  /**
   * Reads a value.
   *
   * @param key - The storage key.
   * @returns The stored text, or `null` when there is none.
   */
  getItem(key: string): Promise<string | null>;
  /**
   * Stores a value.
   *
   * @param key - The storage key.
   * @param value - The text to keep.
   */
  setItem(key: string, value: string): Promise<void>;
  /**
   * Deletes a value.
   *
   * @param key - The storage key.
   */
  removeItem(key: string): Promise<void>;
}

/**
 * What {@link Loyaltte.init} needs.
 */
export interface LoyaltteConfig {
  /**
   * The publishable key (`lak_…`) from Settings › App push. It is safe to ship in the app. Must start with `lak_`.
   */
  appKey: string;
  /** Your Loyaltte API address, without /api/v1. */
  endpoint: string;
  /**
   * `"android"` or `"ios"`. Defaults to react-native's `Platform.OS` when it can be read; otherwise `registerPush` throws.
   */
  platform?: Platform;
  /**
   * Your app's version, sent with the push registration.
   */
  appVersion?: string;
  /**
   * The operating-system version, sent with the push registration.
   */
  osVersion?: string;
  /**
   * The device locale, sent with the push registration.
   */
  locale?: string;
  /** Defaults to memory only: pass AsyncStorage so the install id survives restarts. */
  storage?: KeyValueStore;
  /** For tests, or a custom HTTP stack. */
  fetch?: typeof fetch;
  /**
   * Events are sent when this many are queued (default 20).
   */
  batchSize?: number;
  /**
   * Or this many milliseconds after the first queued event (default 10,000).
   */
  flushIntervalMs?: number;
}

/**
 * What your server returns to sign a customer in; pass it to {@link LoyaltteClient.identify}.
 */
export interface IdentifyInput {
  /**
   * Your own customer id (on their Loyaltte profile) or their 10-digit mobile number, exactly as signed.
   */
  customerId: string;
  /**
   * Unix seconds your server signed at. The signature is valid for 15 minutes.
   */
  timestamp: number;
  /**
   * Hex HMAC-SHA256 of `"<customerId>:<timestamp>"` with your identify secret, made on your server. This SDK does not send
   * an install binding, so it uses the plain form.
   */
  signature: string;
}

/**
 * One message in the signed-in customer's inbox.
 */
export interface InboxMessage {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  deepLink: string | null;
  data: Record<string, unknown>;
  messageId: string | null;
  source: string;
  createdAt: string;
  read: boolean;
}

/**
 * One page of the inbox, newest first.
 */
export interface Inbox {
  messages: InboxMessage[];
  /**
   * How many messages in the whole inbox are unread.
   */
  unread: number;
  /**
   * `true` when older messages exist: pass the last message's `createdAt` as `before` to {@link LoyaltteClient.getInbox}.
   */
  more: boolean;
}

/**
 * The member card as the server sends it, with keys in camelCase: `pointsBalance`, `pointsValue`, `currency`, `tier`,
 * `rewards`, `vouchers`, and `memberCard` with the member `code` and the rotating `qr` (`token`, `expiresAt`,
 * `refreshAfter`).
 */
export type MemberCard = Record<string, unknown>;

/**
 * What Loyaltte puts in every push's data, parsed by {@link parseNotification}.
 */
export interface LoyaltteNotification {
  messageId: string;
  deepLink: string | null;
  imageUrl: string | null;
  buttons: { id: string; label: string; deepLink: string }[];
  silent: boolean;
  /** The business's own data values. */
  data: Record<string, string>;
}

/**
 * Thrown when Loyaltte refuses a call. Branch on `status` and `code`, not the message.
 *
 * `status` is the HTTP status (401 for a call that needs a signed-in customer before one is). Useful codes:
 * `VALIDATION_ERROR`, `FORBIDDEN` (a wrong or stale signature), `NOT_FOUND` (an unknown key, an unregistered install or
 * an ended session: sign in again), `TOO_MANY_REQUESTS` (wait `Retry-After`), `MODULE_OFF`, `CONFLICT`.
 */
export class LoyaltteError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "LoyaltteError";
  }
}

const KEY_INSTALL = "loyaltte.install_id";
const KEY_SESSION = "loyaltte.session";
const MAX_QUEUE = 500;

class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  async getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  async setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  async removeItem(key: string) {
    this.map.delete(key);
  }
}

function randomId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return "inst_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function detectPlatform(): Platform | undefined {
  try {
    // Optional: only when running inside React Native.
    const g = globalThis as { require?: (m: string) => { Platform?: { OS?: string } } };
    const os = g.require?.("react-native")?.Platform?.OS;
    return os === "ios" || os === "android" ? os : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads Loyaltte's fields out of a push's data (FCM `data`, or the APNs payload).
 *
 * @param raw - The push's data.
 * @returns The parsed notification, or `null` when it is not a Loyaltte push (no `lyt_mid`).
 * @example
 * ```ts
 * const n = parseNotification(remoteMessage.data);
 * if (n) console.log(n.messageId, n.buttons);
 * ```
 */
export function parseNotification(
  raw: Record<string, unknown> | null | undefined,
): LoyaltteNotification | null {
  if (!raw || typeof raw.lyt_mid !== "string") return null;
  let buttons: LoyaltteNotification["buttons"] = [];
  if (typeof raw.lyt_buttons === "string") {
    try {
      const parsed = JSON.parse(raw.lyt_buttons) as unknown;
      if (Array.isArray(parsed)) buttons = parsed as LoyaltteNotification["buttons"];
    } catch {
      buttons = [];
    }
  }
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "aps" || k.startsWith("lyt_")) continue;
    if (typeof v === "string") data[k] = v;
  }
  return {
    messageId: raw.lyt_mid,
    deepLink: typeof raw.lyt_link === "string" ? raw.lyt_link : null,
    imageUrl: typeof raw.lyt_image === "string" ? raw.lyt_image : null,
    buttons,
    silent: raw.lyt_silent === "1",
    data,
  };
}

type Json = Record<string, unknown>;

function camel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camel);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Json).map(([k, v]) => [
        k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
        k === "data" ? v : camel(v),
      ]),
    );
  }
  return value;
}

/**
 * The SDK. Most apps use the shared instance through {@link Loyaltte}; create one directly for tests or when you need
 * more than one.
 */
export class LoyaltteClient {
  private config: Required<
    Pick<LoyaltteConfig, "appKey" | "endpoint" | "batchSize" | "flushIntervalMs">
  > &
    LoyaltteConfig;
  private storage: KeyValueStore;
  private http: typeof fetch;
  private queue: Json[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private installId: string | null = null;

  /**
   * @param config - See {@link LoyaltteConfig}.
   * @throws Error when `appKey` does not start with `lak_`, `endpoint` is empty, or no `fetch` is available.
   */
  constructor(config: LoyaltteConfig) {
    if (!config.appKey?.startsWith("lak_"))
      throw new Error("Loyaltte: appKey starts with lak_ (Settings › App push).");
    if (!config.endpoint) throw new Error("Loyaltte: endpoint is your Loyaltte API address.");
    this.config = {
      batchSize: 20,
      flushIntervalMs: 10_000,
      ...config,
      endpoint: config.endpoint.replace(/\/+$/, ""),
    };
    this.storage = config.storage ?? new MemoryStore();
    const f = config.fetch ?? (globalThis.fetch as typeof fetch | undefined);
    if (!f) throw new Error("Loyaltte: no fetch available; pass one in the config.");
    this.http = f;
  }

  /**
   * This install's id: made once and kept in storage. Also the anonymous id of its events.
   *
   * @returns The id (`inst_…`).
   */
  async getInstallId(): Promise<string> {
    if (this.installId) return this.installId;
    let id = await this.storage.getItem(KEY_INSTALL);
    if (!id) {
      id = randomId();
      await this.storage.setItem(KEY_INSTALL, id);
    }
    this.installId = id;
    return id;
  }

  private async post<T>(path: string, body: Json): Promise<T> {
    const res = await this.http(`${this.config.endpoint}/api/v1/sdk/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Loyaltte-SDK": `react-native/${SDK_VERSION}`,
      },
      body: JSON.stringify({ app_key: this.config.appKey, ...body }),
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as Json) : {};
    if (!res.ok) {
      const err = (parsed.error ?? {}) as { message?: string; code?: string };
      throw new LoyaltteError(err.message ?? `Loyaltte: HTTP ${res.status}`, res.status, err.code);
    }
    return camel(parsed) as T;
  }

  private platform(): Platform {
    const p = this.config.platform ?? detectPlatform();
    if (!p) throw new Error("Loyaltte: set platform: 'android' | 'ios' in init().");
    return p;
  }

  /** Registers (or updates) this install and its push token. Call it whenever
   * the token or the notification permission changes. */
  /**
   * Registers (or updates) this install and its push token. Call it whenever the token or the notification permission
   * changes.
   *
   * @param token - The FCM or APNs token, or `null` to register the install without one.
   * @param options - `permission` (default `"not_determined"`) and `provider` (default by platform).
   * @returns `deviceId`, whether a push can `reachable` this install, and whether it is `linked` to a customer.
   * @throws LoyaltteError for a refused call (a wrong key is 404 `NOT_FOUND`); Error when the platform cannot be detected.
   * @example
   * ```ts
   * await Loyaltte.registerPush(token, { permission: "granted" });
   * ```
   */
  async registerPush(
    token: string | null,
    options: { permission?: PushPermission; provider?: PushProvider } = {},
  ): Promise<{ deviceId: string; reachable: boolean; linked: boolean }> {
    const platform = this.platform();
    return this.post("devices", {
      install_id: await this.getInstallId(),
      platform,
      provider: options.provider ?? (platform === "ios" ? "apns" : "fcm"),
      token: token ?? "",
      push_permission: options.permission ?? "not_determined",
      app_version: this.config.appVersion,
      os_version: this.config.osVersion,
      locale: this.config.locale,
    });
  }

  /** Ties this install to a customer, with a signature made on your server.
   * Returns "not_member" for someone who isn't in your programme. */
  /**
   * Ties this install to a customer, with a signature made on your server.
   *
   * @param input - The `customerId`, `timestamp` and `signature` your server made.
   * @returns `status: "signed_in"`, or `"not_member"` for someone who is not in your programme. The session is kept in
   *   storage for the inbox and member card.
   * @throws LoyaltteError `FORBIDDEN` (403) for a wrong or stale signature, `CONFLICT` (409) when sign-in is not set up or
   *   is busy.
   * @example
   * ```ts
   * const signed = await mySignIn(); // { customerId, timestamp, signature }, from your server
   * const { status } = await Loyaltte.identify(signed);
   * ```
   */
  async identify(
    input: IdentifyInput,
  ): Promise<{ status: "signed_in" | "not_member"; firstName?: string }> {
    const result = await this.post<{
      status: "signed_in" | "not_member";
      session?: string;
      firstName?: string;
    }>("identify", {
      install_id: await this.getInstallId(),
      customer_id: input.customerId,
      timestamp: input.timestamp,
      signature: input.signature,
    });
    if (result.session) await this.storage.setItem(KEY_SESSION, result.session);
    return { status: result.status, firstName: result.firstName };
  }

  /**
   * On sign-out: forgets the session at once and tells Loyaltte to untie this install from the customer.
   *
   * @throws LoyaltteError when the server could not be told (the session is gone locally either way).
   */
  async signOut(): Promise<void> {
    const session = await this.storage.getItem(KEY_SESSION);
    await this.storage.removeItem(KEY_SESSION);
    await this.post("sign-out", { install_id: await this.getInstallId(), session });
  }

  /**
   * Queues an event, sent in batches. Never throws.
   *
   * @param type - The event name. Names Loyaltte writes itself (`push_*`, `app_signed_in`, `app_uninstalled`, `web.*`) are
   *   refused by the server.
   * @param properties - Simple key-values. Keys named like personal data are dropped by the server.
   * @example
   * ```ts
   * Loyaltte.track("product_viewed", { sku: "K-1", price: 499 });
   * ```
   */
  track(type: string, properties: Json = {}): void {
    this.queue.push({
      id: randomId().slice(5),
      type,
      occurred_at: new Date().toISOString(),
      properties,
    });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (this.queue.length >= this.config.batchSize) void this.flush().catch(() => undefined);
    else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush().catch(() => undefined);
      }, this.config.flushIntervalMs);
    }
  }

  /**
   * Sends queued events now, for example when the app goes to the background. A refused batch is dropped; a failed one
   * (network, 5xx, 429) is put back and the error is thrown.
   *
   * @throws LoyaltteError or the network error when the batch could not be delivered.
   */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.queue.length) {
      const batch = this.queue.splice(0, 100);
      try {
        await this.post("events", { install_id: await this.getInstallId(), events: batch });
      } catch (err) {
        if (err instanceof LoyaltteError && err.status < 500 && err.status !== 429) return; // refused: drop
        this.queue.unshift(...batch);
        throw err;
      }
    }
  }

  private async receipt(
    kind: "delivered" | "opened" | "dismissed",
    raw: Json | null | undefined,
    action?: string,
  ) {
    const n = parseNotification(raw);
    if (!n) return null;
    await this.post("receipts", {
      install_id: await this.getInstallId(),
      message_id: n.messageId,
      kind,
      action,
    });
    return n;
  }

  /**
   * Call when a push arrives (foreground or background handler). Records the `delivered` receipt.
   *
   * @param data - The push's data.
   * @returns The parsed notification, or `null` when it is not Loyaltte's.
   */
  handleNotificationReceived(data: Json | null | undefined): Promise<LoyaltteNotification | null> {
    return this.receipt("delivered", data);
  }

  /** Call when a push (or one of its buttons, b1..b3) is tapped. Returns
   * where to go: the button's link, else the push's own. */
  /**
   * Call when a push, or one of its buttons, is tapped. Records `opened`.
   *
   * @param data - The push's data.
   * @param options - `action`: the tapped button (`"b1"` to `"b3"`).
   * @returns The notification and where to go (the button's link, else the push's own), or `null` when it is not
   *   Loyaltte's. The link is untrusted: open it only if it is `https` or your own scheme.
   */
  async handleNotificationOpen(
    data: Json | null | undefined,
    options: { action?: string } = {},
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null> {
    const n = await this.receipt("opened", data, options.action);
    if (!n) return null;
    const button = n.buttons.find((b) => b.id === options.action);
    return { notification: n, deepLink: button?.deepLink || n.deepLink };
  }

  /**
   * Call when a push is swiped away. Records `dismissed`.
   *
   * @param data - The push's data.
   * @returns The parsed notification, or `null` when it is not Loyaltte's.
   */
  handleNotificationDismissed(data: Json | null | undefined): Promise<LoyaltteNotification | null> {
    return this.receipt("dismissed", data);
  }

  private async session(): Promise<string> {
    const s = await this.storage.getItem(KEY_SESSION);
    if (!s) throw new LoyaltteError("Loyaltte: call identify() first.", 401);
    return s;
  }

  /** The signed-in customer's inbox, newest first (50 a page; pass the last
   * message's createdAt as `before` for the next page). */
  /**
   * The signed-in customer's inbox, newest first (50 a page).
   *
   * @param before - The last message's `createdAt` of the page you have, for the next page.
   * @returns The page.
   * @throws LoyaltteError with status 401 before `identify`, 404 when the session ended (sign in again).
   */
  async getInbox(before?: string): Promise<Inbox> {
    return this.post("inbox", { session: await this.session(), before });
  }

  /**
   * Marks inbox messages read.
   *
   * @param ids - Message ids, or `"all"`.
   * @returns How many messages changed.
   * @throws LoyaltteError as {@link LoyaltteClient.getInbox}.
   */
  async markRead(ids: string[] | "all"): Promise<number> {
    const r = await this.post<{ updated: number }>("inbox/read", {
      session: await this.session(),
      ids,
    });
    return r.updated;
  }

  /**
   * Deletes inbox messages.
   *
   * @param ids - Message ids, or `"all"`.
   * @returns How many messages were deleted.
   * @throws LoyaltteError as {@link LoyaltteClient.getInbox}.
   */
  async deleteInboxMessages(ids: string[] | "all"): Promise<number> {
    const r = await this.post<{ updated: number }>("inbox/delete", {
      session: await this.session(),
      ids,
    });
    return r.updated;
  }

  /**
   * Points, tier, rewards and vouchers, the member code and the QR for the till. The QR rotates: ask again after
   * `memberCard.qr.refreshAfter`.
   *
   * @returns The {@link MemberCard}.
   * @throws LoyaltteError as {@link LoyaltteClient.getInbox}.
   */
  async getMember(): Promise<MemberCard> {
    return this.post("member", { session: await this.session() });
  }

  /**
   * This install stops getting pushes. ({@link LoyaltteClient.optIn} starts them again.) This SDK does not collect events
   * by itself, so nothing else changes.
   *
   * @throws LoyaltteError when the install is not registered (call `registerPush` first).
   */
  async optOut(): Promise<void> {
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: true });
  }

  /**
   * Reverses {@link LoyaltteClient.optOut}.
   *
   * @throws LoyaltteError when the install is not registered.
   */
  async optIn(): Promise<void> {
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: false });
  }
}

let shared: LoyaltteClient | null = null;

function client(): LoyaltteClient {
  if (!shared) throw new Error("Loyaltte: call Loyaltte.init({ appKey, endpoint }) first.");
  return shared;
}

/**
 * The app-wide instance: call {@link Loyaltte.init} once, then use the other functions from anywhere. Each one is the
 * same as the method of the same name on {@link LoyaltteClient}.
 */
export const Loyaltte = {
  /**
   * Creates the app-wide client. Call it once, early.
   *
   * @param config - See {@link LoyaltteConfig}.
   * @returns The client (also used by the other functions here).
   * @throws Error for a key that does not start with `lak_`, an empty endpoint, or no `fetch`.
   * @example
   * ```ts
   * Loyaltte.init({ appKey: "lak_…", endpoint: "https://api.loyaltte.com", platform: "android" });
   * ```
   */
  init(config: LoyaltteConfig): LoyaltteClient {
    shared = new LoyaltteClient(config);
    return shared;
  },
  /**
   * Registers this install and its push token. See {@link LoyaltteClient.registerPush}.
   */
  registerPush: (...a: Parameters<LoyaltteClient["registerPush"]>) => client().registerPush(...a),
  /**
   * Signs a customer in with your server's signature. See {@link LoyaltteClient.identify}.
   */
  identify: (input: IdentifyInput) => client().identify(input),
  /**
   * Signs the customer out. See {@link LoyaltteClient.signOut}.
   */
  signOut: () => client().signOut(),
  /**
   * Queues an event. See {@link LoyaltteClient.track}.
   */
  track: (type: string, properties?: Json) => client().track(type, properties),
  /**
   * Sends queued events now. See {@link LoyaltteClient.flush}.
   */
  flush: () => client().flush(),
  /**
   * Records that a push arrived. See {@link LoyaltteClient.handleNotificationReceived}.
   */
  handleNotificationReceived: (data: Json | null | undefined) =>
    client().handleNotificationReceived(data),
  /**
   * Records a tap on a push and returns where to go. See {@link LoyaltteClient.handleNotificationOpen}.
   */
  handleNotificationOpen: (data: Json | null | undefined, options?: { action?: string }) =>
    client().handleNotificationOpen(data, options),
  /**
   * Records that a push was swiped away. See {@link LoyaltteClient.handleNotificationDismissed}.
   */
  handleNotificationDismissed: (data: Json | null | undefined) =>
    client().handleNotificationDismissed(data),
  /**
   * The customer's inbox. See {@link LoyaltteClient.getInbox}.
   */
  getInbox: (before?: string) => client().getInbox(before),
  /**
   * Marks inbox messages read. See {@link LoyaltteClient.markRead}.
   */
  markRead: (ids: string[] | "all") => client().markRead(ids),
  /**
   * Deletes inbox messages. See {@link LoyaltteClient.deleteInboxMessages}.
   */
  deleteInboxMessages: (ids: string[] | "all") => client().deleteInboxMessages(ids),
  /**
   * The member card. See {@link LoyaltteClient.getMember}.
   */
  getMember: () => client().getMember(),
  /**
   * Stops pushes to this install. See {@link LoyaltteClient.optOut}.
   */
  optOut: () => client().optOut(),
  /**
   * Starts pushes again. See {@link LoyaltteClient.optIn}.
   */
  optIn: () => client().optIn(),
};
