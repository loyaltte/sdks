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

/** Sent as X-Loyaltte-SDK on every call (D-321): Loyaltte shows the versions in use per account. */
export const SDK_VERSION = "0.1.0";

export type Platform = "android" | "ios";
export type PushProvider = "fcm" | "apns";
export type PushPermission = "granted" | "provisional" | "denied" | "not_determined";

/** Somewhere to keep the install id and the app session (AsyncStorage fits). */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface LoyaltteConfig {
  appKey: string;
  /** Your Loyaltte API address, without /api/v1. */
  endpoint: string;
  /** Defaults to react-native's Platform.OS when available. */
  platform?: Platform;
  appVersion?: string;
  osVersion?: string;
  locale?: string;
  /** Defaults to memory only: pass AsyncStorage so the install id survives restarts. */
  storage?: KeyValueStore;
  /** For tests, or a custom HTTP stack. */
  fetch?: typeof fetch;
  /** Events are sent in batches: after this many, or `flushIntervalMs`. */
  batchSize?: number;
  flushIntervalMs?: number;
}

export interface IdentifyInput {
  /** Your own customer id (on their Loyaltte profile) or their 10-digit mobile. */
  customerId: string;
  /** Unix seconds, signed together with the id on your server. */
  timestamp: number;
  /** Hex HMAC-SHA256 of "<customerId>:<timestamp>" with your app identify secret. */
  signature: string;
}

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

export interface Inbox {
  messages: InboxMessage[];
  unread: number;
  more: boolean;
}

/** The member card (points, tier, rewards, vouchers): the rewards site's own read. */
export type MemberCard = Record<string, unknown>;

/** What Loyaltte puts in every push's data. */
export interface LoyaltteNotification {
  messageId: string;
  deepLink: string | null;
  imageUrl: string | null;
  buttons: { id: string; label: string; deepLink: string }[];
  silent: boolean;
  /** The business's own data values. */
  data: Record<string, string>;
}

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

/** Reads Loyaltte's fields out of a push's data (FCM `data`, or the APNs payload). */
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

  /** This install's id: made once, kept in storage. Also the anonymous id of its events. */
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

  /** On sign-out: ends the session and unties the install. */
  async signOut(): Promise<void> {
    const session = await this.storage.getItem(KEY_SESSION);
    await this.storage.removeItem(KEY_SESSION);
    await this.post("sign-out", { install_id: await this.getInstallId(), session });
  }

  /** Queues an event (sent in batches). Never throws. */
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

  /** Sends queued events now (e.g. when the app goes to the background). */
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

  /** Call when a push arrives (foreground or background handler). */
  handleNotificationReceived(data: Json | null | undefined): Promise<LoyaltteNotification | null> {
    return this.receipt("delivered", data);
  }

  /** Call when a push (or one of its buttons, b1..b3) is tapped. Returns
   * where to go: the button's link, else the push's own. */
  async handleNotificationOpen(
    data: Json | null | undefined,
    options: { action?: string } = {},
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null> {
    const n = await this.receipt("opened", data, options.action);
    if (!n) return null;
    const button = n.buttons.find((b) => b.id === options.action);
    return { notification: n, deepLink: button?.deepLink || n.deepLink };
  }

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
  async getInbox(before?: string): Promise<Inbox> {
    return this.post("inbox", { session: await this.session(), before });
  }

  async markRead(ids: string[] | "all"): Promise<number> {
    const r = await this.post<{ updated: number }>("inbox/read", {
      session: await this.session(),
      ids,
    });
    return r.updated;
  }

  async deleteInboxMessages(ids: string[] | "all"): Promise<number> {
    const r = await this.post<{ updated: number }>("inbox/delete", {
      session: await this.session(),
      ids,
    });
    return r.updated;
  }

  /** Points, tier, rewards and vouchers: the same card as the website widget. */
  async getMember(): Promise<MemberCard> {
    return this.post("member", { session: await this.session() });
  }

  /** This install stops getting pushes (optIn() starts them again). */
  async optOut(): Promise<void> {
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: true });
  }

  async optIn(): Promise<void> {
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: false });
  }
}

let shared: LoyaltteClient | null = null;

function client(): LoyaltteClient {
  if (!shared) throw new Error("Loyaltte: call Loyaltte.init({ appKey, endpoint }) first.");
  return shared;
}

/** The app-wide instance. */
export const Loyaltte = {
  init(config: LoyaltteConfig): LoyaltteClient {
    shared = new LoyaltteClient(config);
    return shared;
  },
  registerPush: (...a: Parameters<LoyaltteClient["registerPush"]>) => client().registerPush(...a),
  identify: (input: IdentifyInput) => client().identify(input),
  signOut: () => client().signOut(),
  track: (type: string, properties?: Json) => client().track(type, properties),
  flush: () => client().flush(),
  handleNotificationReceived: (data: Json | null | undefined) =>
    client().handleNotificationReceived(data),
  handleNotificationOpen: (data: Json | null | undefined, options?: { action?: string }) =>
    client().handleNotificationOpen(data, options),
  handleNotificationDismissed: (data: Json | null | undefined) =>
    client().handleNotificationDismissed(data),
  getInbox: (before?: string) => client().getInbox(before),
  markRead: (ids: string[] | "all") => client().markRead(ids),
  deleteInboxMessages: (ids: string[] | "all") => client().deleteInboxMessages(ids),
  getMember: () => client().getMember(),
  optOut: () => client().optOut(),
  optIn: () => client().optIn(),
};
