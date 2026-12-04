import type { Spec } from "./NativeLoyaltte";
import { LoyaltteError, toLoyaltteError } from "./errors";
import { checkEndpoint, validateConfig } from "./jsEngine";
import { parseNotification } from "./notification";
import type {
  ConsentState,
  Engine,
  IdentifyInput,
  Inbox,
  LoyaltteConfig,
  LoyaltteEngine,
  LoyaltteListener,
  LoyaltteNotification,
  LoyaltteStatus,
  MemberCard,
  PausedReason,
  PushPermission,
  PushProvider,
  Subscription,
} from "./types";
import { SDK_VERSION } from "./version";

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return value && typeof value === "object" ? (value as Json) : {};
}

function normalizeInbox(raw: Json): Inbox {
  const messages = (Array.isArray(raw.messages) ? raw.messages : []).map((m) => {
    const x = obj(m);
    return {
      id: String(x.id ?? ""),
      title: String(x.title ?? ""),
      body: String(x.body ?? ""),
      imageUrl: typeof x.imageUrl === "string" ? x.imageUrl : null,
      deepLink: typeof x.deepLink === "string" ? x.deepLink : null,
      data: obj(x.data),
      messageId: typeof x.messageId === "string" ? x.messageId : null,
      createdAt: String(x.createdAt ?? ""),
      read: x.read === true,
    };
  });
  return { messages, unread: Number(raw.unread ?? 0), more: raw.more === true };
}

function normalizeMember(raw: Json): MemberCard {
  const tier = obj(raw.tier);
  const tierName =
    typeof raw.tierName === "string"
      ? raw.tierName
      : typeof tier.name === "string"
        ? tier.name
        : null;
  const qrPayload = typeof raw.qrPayload === "string" ? raw.qrPayload : null;
  return {
    ...raw,
    pointsBalance: Number(raw.pointsBalance ?? 0),
    currency: String(raw.currency ?? ""),
    rewards: Array.isArray(raw.rewards) ? raw.rewards : [],
    vouchers: Array.isArray(raw.vouchers) ? raw.vouchers : [],
    tier: raw.tier ? { ...tier, name: tierName } : tierName ? { name: tierName } : null,
    tierName,
    // the 0.1 shape, so screens written against it keep working
    memberCard: {
      code: typeof raw.memberCode === "string" ? raw.memberCode : null,
      qr: qrPayload
        ? {
            token: qrPayload,
            expiresAt: (raw.qrExpiresAt as string | null | undefined) ?? null,
            refreshAfter: (raw.qrRefreshAfter as string | null | undefined) ?? null,
          }
        : null,
    },
  } as MemberCard;
}

function normalizeConsent(raw: Json): ConsentState {
  const push = raw.push ? obj(raw.push) : null;
  return {
    push: push ? { optedOut: push.optedOut === true, reachable: push.reachable === true } : null,
    channels: (Array.isArray(raw.channels) ? raw.channels : []).map((c) => {
      const x = obj(c);
      return {
        channel: String(x.channel ?? ""),
        subscribed: x.subscribed === true,
        status: String(x.status ?? ""),
      };
    }),
  };
}

/**
 * The thin bridge: every call goes to the Android or iOS core through the TurboModule, which holds the offline queue,
 * batching, retries, consent and push handling. Nothing about the protocol lives here.
 *
 * @internal
 */
export class NativeEngine implements LoyaltteEngine {
  readonly engine: Engine = "native";
  private ready: Promise<void>;
  private listeners = new Set<LoyaltteListener>();
  private subscription: Subscription | null = null;

  constructor(
    private native: Spec,
    config: LoyaltteConfig,
  ) {
    validateConfig(config);
    checkEndpoint(config.endpoint);
    this.subscription = native.onLoyaltteEvent((event: unknown) => this.dispatch(obj(event)));
    this.ready = native.configure({
      appKey: config.appKey,
      endpoint: config.endpoint.trim().replace(/\/+$/, ""),
      debug: config.debug === true,
      appVersion: config.appVersion ?? null,
      appGroup: config.appGroup ?? null,
      keychainAccessGroup: config.keychainAccessGroup ?? null,
    });
    // surface a refused configuration on the first call; never as an unhandled rejection
    this.ready.catch(() => undefined);
  }

  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      await this.ready;
      return await run();
    } catch (err) {
      throw toLoyaltteError(err);
    }
  }

  private dispatch(event: Json): void {
    for (const l of [...this.listeners]) {
      try {
        switch (event.type) {
          case "error":
            l.onError?.(
              new LoyaltteError(
                String(event.message ?? "Loyaltte error"),
                typeof event.status === "number" ? event.status : 0,
                toLoyaltteError({ code: event.code, message: event.message }).code,
                typeof event.serverCode === "string" ? event.serverCode : undefined,
              ),
            );
            break;
          case "paused":
            l.onPaused?.(String(event.reason) as PausedReason, event.paused === true);
            break;
          case "sessionEnded":
            l.onSessionEnded?.();
            break;
          case "unsupportedVersion":
            l.onUnsupportedVersion?.(
              typeof event.minSupportedVersion === "string" ? event.minSupportedVersion : null,
            );
            break;
        }
      } catch {
        // a listener's own bug must never break the SDK
      }
    }
  }

  /** Stops hearing the native core (used when `init` runs again). */
  dispose(): void {
    this.subscription?.remove();
    this.subscription = null;
    this.listeners.clear();
  }

  addListener(listener: LoyaltteListener): Subscription {
    this.listeners.add(listener);
    return { remove: () => void this.listeners.delete(listener) };
  }

  getInstallId(): Promise<string> {
    return this.call(() => this.native.getInstallId());
  }

  registerPush(
    token: string | null,
    options: { permission?: PushPermission; provider?: PushProvider } = {},
  ): Promise<{ installId: string; reachable: boolean | null; linked: boolean; deviceId?: string }> {
    return this.call(async () => {
      const r = obj(
        await this.native.registerPush(token, options.provider ?? null, options.permission ?? null),
      );
      return {
        installId: String(r.installId ?? ""),
        reachable: typeof r.reachable === "boolean" ? r.reachable : null,
        linked: r.linked === true,
      };
    });
  }

  identify(
    input: IdentifyInput,
  ): Promise<{ status: "signed_in" | "not_member"; firstName?: string }> {
    return this.call(async () => {
      const r = obj(await this.native.identify(input.customerId, input.signature, input.timestamp));
      return {
        status: r.status === "signed_in" ? "signed_in" : "not_member",
        firstName: typeof r.firstName === "string" ? r.firstName : undefined,
      };
    });
  }

  signOut(): Promise<void> {
    return this.call(() => this.native.signOut());
  }

  track(type: string, properties: Json = {}): void {
    // in order, after init; never throws
    void this.ready.then(() => this.native.track(type, properties)).catch(() => undefined);
  }

  flush(): Promise<void> {
    return this.call(() => this.native.flush());
  }

  private async receipt(
    kind: "delivered" | "opened" | "dismissed",
    data: Json | null | undefined,
    action?: string,
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null> {
    const notification = parseNotification(data);
    if (!notification) return null;
    const link = await this.call(() =>
      this.native.handleNotification(kind, data as Json, action ?? null),
    );
    return { notification, deepLink: link ?? null };
  }

  async handleNotificationReceived(
    data: Json | null | undefined,
  ): Promise<LoyaltteNotification | null> {
    return (await this.receipt("delivered", data))?.notification ?? null;
  }

  handleNotificationOpen(
    data: Json | null | undefined,
    options: { action?: string } = {},
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null> {
    return this.receipt("opened", data, options.action);
  }

  async handleNotificationDismissed(
    data: Json | null | undefined,
  ): Promise<LoyaltteNotification | null> {
    return (await this.receipt("dismissed", data))?.notification ?? null;
  }

  getInbox(before?: string): Promise<Inbox> {
    return this.call(async () => normalizeInbox(obj(await this.native.getInbox(before ?? null))));
  }

  markRead(ids: string[] | "all"): Promise<number> {
    return this.call(() => this.native.markRead(ids === "all" ? null : ids));
  }

  deleteInboxMessages(ids: string[] | "all"): Promise<number> {
    return this.call(() => this.native.deleteMessages(ids === "all" ? null : ids));
  }

  getMember(): Promise<MemberCard> {
    return this.call(async () => normalizeMember(obj(await this.native.getMember())));
  }

  optOut(): Promise<void> {
    return this.call(() => this.native.optOut());
  }

  optIn(): Promise<void> {
    return this.call(() => this.native.optIn());
  }

  consent(): Promise<ConsentState> {
    return this.call(async () => normalizeConsent(obj(await this.native.consent())));
  }

  setChannelConsent(
    channels: Partial<Record<"sms" | "whatsapp" | "email", boolean>>,
  ): Promise<ConsentState> {
    return this.call(async () =>
      normalizeConsent(obj(await this.native.setChannelConsent(channels))),
    );
  }

  setPushEnabled(enabled: boolean): Promise<void> {
    return this.call(() => this.native.setPushEnabled(enabled));
  }

  private status(raw: Json): LoyaltteStatus {
    return {
      engine: "native",
      sdkVersion: String(raw.sdkVersion ?? ""),
      bridgeVersion: SDK_VERSION,
      installId: String(raw.installId ?? ""),
      signedIn: raw.signedIn === true,
      optedOut: raw.optedOut === true,
      supported: typeof raw.supported === "boolean" ? raw.supported : null,
      minSupportedVersion:
        typeof raw.minSupportedVersion === "string" ? raw.minSupportedVersion : null,
      features: obj(raw.features) as Record<string, boolean>,
    };
  }

  getStatus(): Promise<LoyaltteStatus> {
    return this.call(async () => this.status(obj(await this.native.getStatus())));
  }

  refreshConfig(): Promise<LoyaltteStatus> {
    return this.call(async () => this.status(obj(await this.native.refreshConfig())));
  }

  refreshPushPermission(): Promise<void> {
    return this.call(() => this.native.refreshPushPermission());
  }
}
