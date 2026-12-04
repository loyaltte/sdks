import { LoyaltteError, type LoyaltteErrorCode } from "./errors";
import { parseNotification } from "./notification";
import { detectPlatform, isDevelopmentBuild } from "./rn";
import type {
  ConsentState,
  Engine,
  IdentifyInput,
  Inbox,
  KeyValueStore,
  LoyaltteConfig,
  LoyaltteEngine,
  LoyaltteListener,
  Subscription,
  LoyaltteNotification,
  LoyaltteStatus,
  MemberCard,
  Platform,
  PushPermission,
  PushProvider,
} from "./types";
import { SDK_VERSION } from "./version";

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

function codeFor(status: number, serverCode: string | undefined, path: string): LoyaltteErrorCode {
  if (status === 400 || status === 422) return "VALIDATION";
  if (status === 403) return serverCode === "MODULE_OFF" ? "MODULE_OFF" : "FORBIDDEN";
  if (status === 404) return /^(inbox|member)/.test(path) ? "SESSION_ENDED" : "INVALID_KEY";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVER_ERROR";
  return "UNKNOWN";
}

const NOT_ON_JS =
  "is available with the native engine only (the pure-JavaScript engine is for development and tests).";

/**
 * The pure-JavaScript engine: it talks to `/api/v1/sdk/*` over `fetch` itself, and keeps its queue in memory. It is what
 * 0.1 was, kept for development without the native module (Expo Go), for tests and for custom HTTP stacks. It is frozen: new
 * features land in the native cores, so it does not have consent, remote config or a persisted queue. Production apps use the
 * native engine through {@link Loyaltte}.
 */
export class LoyaltteClient implements LoyaltteEngine {
  /** Always `"js"`. */
  readonly engine: Engine = "js";
  private config: Required<
    Pick<LoyaltteConfig, "appKey" | "endpoint" | "batchSize" | "flushIntervalMs">
  > &
    LoyaltteConfig;
  private storage: KeyValueStore;
  private http: typeof fetch;
  private queue: Json[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private installId: string | null = null;
  private optedOut = false;

  /**
   * @param config - See {@link LoyaltteConfig}.
   * @throws Error when `appKey` does not start with `lak_`, `endpoint` is empty, or no `fetch` is available.
   */
  constructor(config: LoyaltteConfig) {
    validateConfig(config);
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
    let res: Response;
    try {
      res = await this.http(`${this.config.endpoint}/api/v1/sdk/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Loyaltte-SDK": `react-native/${SDK_VERSION}`,
        },
        body: JSON.stringify({ app_key: this.config.appKey, ...body }),
      });
    } catch (err) {
      throw new LoyaltteError(
        `Loyaltte: no connection (${(err as Error)?.message ?? "network error"})`,
        0,
        "NO_CONNECTION",
      );
    }
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as Json) : {};
    if (!res.ok) {
      const err = (parsed.error ?? {}) as { message?: string; code?: string };
      throw new LoyaltteError(
        err.message ?? `Loyaltte: HTTP ${res.status}`,
        res.status,
        codeFor(res.status, err.code, path),
        err.code,
      );
    }
    return camel(parsed) as T;
  }

  private platform(): Platform {
    const p = this.config.platform ?? detectPlatform();
    if (!p)
      throw new LoyaltteError(
        "Loyaltte: set platform: 'android' | 'ios' in init().",
        0,
        "INVALID_CONFIGURATION",
      );
    return p;
  }

  async registerPush(
    token: string | null,
    options: { permission?: PushPermission; provider?: PushProvider } = {},
  ): Promise<{ installId: string; reachable: boolean | null; linked: boolean; deviceId?: string }> {
    const platform = this.platform();
    const installId = await this.getInstallId();
    const r = await this.post<{ deviceId?: string; reachable: boolean; linked: boolean }>(
      "devices",
      {
        install_id: installId,
        platform,
        provider: options.provider ?? (platform === "ios" ? "apns" : "fcm"),
        token: token ?? "",
        push_permission: options.permission ?? "not_determined",
        app_version: this.config.appVersion,
        os_version: this.config.osVersion,
        locale: this.config.locale,
      },
    );
    return { installId, deviceId: r.deviceId, reachable: r.reachable, linked: r.linked };
  }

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
      bind: "install",
    });
    if (result.session) await this.storage.setItem(KEY_SESSION, result.session);
    return { status: result.status, firstName: result.firstName };
  }

  async signOut(): Promise<void> {
    const session = await this.storage.getItem(KEY_SESSION);
    await this.storage.removeItem(KEY_SESSION);
    await this.post("sign-out", { install_id: await this.getInstallId(), session });
  }

  track(type: string, properties: Json = {}): void {
    if (this.optedOut) return;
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

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.queue.length && !this.optedOut) {
      const batch = this.queue.splice(0, 100);
      try {
        await this.post("events", { install_id: await this.getInstallId(), events: batch });
      } catch (err) {
        if (
          err instanceof LoyaltteError &&
          err.status >= 400 &&
          err.status < 500 &&
          err.status !== 429
        )
          return; // refused: drop
        if (!this.optedOut) this.queue.unshift(...batch); // opted out meanwhile: never send these later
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
    if (this.optedOut) return n; // opted out: no receipts leave the phone
    await this.post("receipts", {
      install_id: await this.getInstallId(),
      message_id: n.messageId,
      kind,
      action,
    });
    return n;
  }

  handleNotificationReceived(data: Json | null | undefined): Promise<LoyaltteNotification | null> {
    return this.receipt("delivered", data);
  }

  async handleNotificationOpen(
    data: Json | null | undefined,
    options: { action?: string } = {},
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null> {
    const n = await this.receipt("opened", data, options.action);
    if (!n) return null;
    const button = n.buttons.find((b) => b.id === options.action);
    // unchecked in this frozen engine (0.1 behaviour): validate the link before opening it
    return { notification: n, deepLink: button?.deepLink || n.deepLink };
  }

  handleNotificationDismissed(data: Json | null | undefined): Promise<LoyaltteNotification | null> {
    return this.receipt("dismissed", data);
  }

  private async session(): Promise<string> {
    const s = await this.storage.getItem(KEY_SESSION);
    if (!s) throw new LoyaltteError("Loyaltte: call identify() first.", 401, "NOT_SIGNED_IN");
    return s;
  }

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

  async getMember(): Promise<MemberCard> {
    return this.post("member", { session: await this.session() });
  }

  async optOut(): Promise<void> {
    this.optedOut = true;
    this.queue = [];
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: true });
  }

  async optIn(): Promise<void> {
    this.optedOut = false;
    await this.post("opt-out", { install_id: await this.getInstallId(), opted_out: false });
  }

  consent(): Promise<ConsentState> {
    return Promise.reject(new LoyaltteError(`Loyaltte: consent() ${NOT_ON_JS}`, 0, "UNSUPPORTED"));
  }
  setChannelConsent(): Promise<ConsentState> {
    return Promise.reject(
      new LoyaltteError(`Loyaltte: setChannelConsent() ${NOT_ON_JS}`, 0, "UNSUPPORTED"),
    );
  }
  setPushEnabled(): Promise<void> {
    return Promise.reject(
      new LoyaltteError(`Loyaltte: setPushEnabled() ${NOT_ON_JS}`, 0, "UNSUPPORTED"),
    );
  }
  refreshConfig(): Promise<LoyaltteStatus> {
    return Promise.reject(
      new LoyaltteError(`Loyaltte: refreshConfig() ${NOT_ON_JS}`, 0, "UNSUPPORTED"),
    );
  }

  async getStatus(): Promise<LoyaltteStatus> {
    return {
      engine: "js",
      sdkVersion: SDK_VERSION,
      bridgeVersion: SDK_VERSION,
      installId: await this.getInstallId(),
      signedIn: (await this.storage.getItem(KEY_SESSION)) !== null,
      optedOut: this.optedOut,
      supported: null,
      minSupportedVersion: null,
      features: {},
    };
  }

  async refreshPushPermission(): Promise<void> {}

  addListener(_listener: LoyaltteListener): Subscription {
    return { remove() {} };
  }
}

/**
 * The checks every engine runs before it starts, so a leaked secret never gets as far as a request.
 *
 * @internal
 */
/** @internal */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "10.0.2.2", "10.0.3.2"]);

/** https only; plain http just for the emulator or simulator reaching your own machine, in development. The cores check again. */
export function checkEndpoint(endpoint: string): void {
  const m = /^(https?):\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(endpoint.trim());
  if (!m) throw new Error("Loyaltte: endpoint must be a URL such as https://api.loyaltte.com.");
  if (/^[^/]*@/.test(endpoint.trim().replace(/^https?:\/\//i, "")))
    throw new Error("Loyaltte: endpoint must not carry credentials.");
  const scheme = m[1]!.toLowerCase();
  const host = m[2]!.toLowerCase();
  if (scheme === "https") return;
  if (!(isDevelopmentBuild() && LOOPBACK.has(host)))
    throw new Error(
      "Loyaltte: endpoint must be https. (http is accepted only for localhost / 10.0.2.2 in a development build.)",
    );
}

export function validateConfig(config: LoyaltteConfig): void {
  if (typeof config.appKey === "string" && /^lyt_/.test(config.appKey))
    throw new Error(
      "Loyaltte: that is a SECRET key (lyt_…). Never put it in an app. Use the publishable key (lak_…) from Settings › App push.",
    );
  if (typeof config.appKey === "string" && /^lps_/.test(config.appKey))
    throw new Error(
      "Loyaltte: that is an identify secret (lps_…). It belongs on your server only. Use the publishable key (lak_…).",
    );
  if (!config.appKey?.startsWith("lak_"))
    throw new Error("Loyaltte: appKey starts with lak_ (Settings › App push).");
  if (!config.endpoint) throw new Error("Loyaltte: endpoint is your Loyaltte API address.");
  checkEndpoint(config.endpoint);
}
