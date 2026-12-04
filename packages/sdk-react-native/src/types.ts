import type { LoyaltteError } from "./errors";

/**
 * The platform this install runs on.
 */
export type Platform = "android" | "ios";
/**
 * Where a push token comes from: `"fcm"` (Firebase), `"apns"` (Apple) or `"hms"` (Huawei, stored by Loyaltte, which cannot
 * send to it yet). Defaults to `"apns"` on iOS and `"fcm"` on Android. The iOS core registers APNs tokens only: `"fcm"`
 * is refused there (`UNSUPPORTED`) by the native engine.
 */
export type PushProvider = "fcm" | "apns" | "hms";
/**
 * The notification permission as the app reports it with the push token. On Android the SDK reads the permission from the
 * system itself and ignores this; on iOS it is sent with the token (`"provisional"` is iOS only).
 */
export type PushPermission = "granted" | "provisional" | "denied" | "not_determined";
/**
 * Which engine runs the SDK: `"native"` is the Android/iOS core behind the bridge (the offline queue, retries, consent
 * storage and push handling live there); `"js"` is the pure-JavaScript client, only for development without the native
 * module (Expo Go) and tests.
 */
export type Engine = "native" | "js";

/**
 * Somewhere to keep the install id and the app session. Only the `"js"` engine uses it: the native engine keeps its own state
 * (Keychain / Android Keystore).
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
   * The publishable key (`lak_…`) from Settings › App push. It is safe to ship in the app. Must start with `lak_`; a
   * secret key (`lyt_live_…`) or an identify secret (`lps_…`) must never be in an app, and is refused.
   */
  appKey: string;
  /** Your Loyaltte API address, without /api/v1. Must be `https` (plain `http` only for the emulator reaching your machine, in a debug build). */
  endpoint: string;
  /**
   * Which engine to run. Default: `"native"` when the native module is linked; in development (`__DEV__`) without it
   * (Expo Go) the `"js"` engine is used with a warning; in a release build without it `init` throws `NATIVE_MODULE_MISSING`,
   * so an app can never ship without the offline queue by accident. Pass `"js"` to force the JavaScript client.
   */
  engine?: Engine;
  /**
   * Log what the native core does (Logcat tag `Loyaltte`, Xcode console). Off by default. Logs never contain keys, sessions,
   * signatures, tokens or event properties.
   */
  debug?: boolean;
  /**
   * Your app's version, sent with the push registration. iOS: defaults to the bundle's version. Android: the core reads it.
   */
  appVersion?: string;
  /**
   * iOS only: an App Group shared with your Notification Service Extension, so the extension can send delivery receipts.
   */
  appGroup?: string;
  /**
   * iOS only: a Keychain access group shared with the extension.
   */
  keychainAccessGroup?: string;
  /**
   * `"android"` or `"ios"`. Only the `"js"` engine needs it (it defaults to react-native's `Platform.OS`).
   *
   * @deprecated The native engine knows its platform; this is ignored there.
   */
  platform?: Platform;
  /**
   * The operating-system version, sent with the push registration by the `"js"` engine.
   *
   * @deprecated The native engine reads it from the system.
   */
  osVersion?: string;
  /**
   * The device locale, sent with the push registration by the `"js"` engine.
   *
   * @deprecated The native engine reads it from the system.
   */
  locale?: string;
  /**
   * Where the `"js"` engine keeps the install id (default: memory only).
   *
   * @deprecated The native engine stores its state itself (Keychain / Keystore); this is ignored there.
   */
  storage?: KeyValueStore;
  /**
   * For tests, or a custom HTTP stack, in the `"js"` engine.
   *
   * @deprecated The native engine has its own HTTP stack.
   */
  fetch?: typeof fetch;
  /**
   * Events are sent when this many are queued (the `"js"` engine, default 20).
   *
   * @deprecated The native engine takes batch size and interval from your Loyaltte settings (the server's config).
   */
  batchSize?: number;
  /**
   * Or this many milliseconds after the first queued event (the `"js"` engine, default 10,000).
   *
   * @deprecated The native engine takes batch size and interval from your Loyaltte settings (the server's config).
   */
  flushIntervalMs?: number;
}

/**
 * What your server returns to sign a customer in; pass it to {@link LoyaltteEngine.identify}.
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
   * Hex HMAC-SHA256 of `"<customerId>:<timestamp>:<installId>"` with your identify secret, made on your server (never in
   * the app). The install id comes from {@link LoyaltteEngine.getInstallId}; binding the signature to it makes a copied
   * signature useless on another phone. (0.1 signed the plain `"<customerId>:<timestamp>"`; the SDK now always binds.)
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
  /**
   * Where the message came from.
   *
   * @deprecated Only the `"js"` engine reports it; the native cores do not. It will be removed in 1.0.
   */
  source?: string;
  /**
   * ISO-8601 time; pass the last message's value as `before` for the next page.
   */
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
   * `true` when older messages exist: pass the last message's `createdAt` as `before` to {@link LoyaltteEngine.getInbox}.
   */
  more: boolean;
}

/**
 * The member card. The flat fields are the same on every SDK (`memberCode`, `qrPayload`, `tierName`, ...); `memberCard`
 * keeps the 0.1 shape (`code` and the rotating `qr`) so existing screens keep working.
 */
export interface MemberCard {
  firstName?: string | null;
  pointsBalance: number;
  /** What the points are worth, as the account formats it (for example `"310.00"`). */
  pointsValue?: string | null;
  currency: string;
  pointsExpiringSoon?: number | null;
  /** The tier, `{ name }` (the 0.1 server object where the engine has it). */
  tier?: { name?: string | null; [key: string]: unknown } | null;
  tierName?: string | null;
  rewards: unknown[];
  vouchers: unknown[];
  /** The code to read out at a till, for example `"K7MPQ-3XR9T"`. `null` when the account has it off. */
  memberCode?: string | null;
  /** The text to draw as a QR code at the till. It rotates: draw it fresh and call `getMember()` again after `qrRefreshAfter`. */
  qrPayload?: string | null;
  qrExpiresAt?: string | null;
  qrRefreshAfter?: string | null;
  sessionExpiresAt?: string | null;
  /** The 0.1 shape: the member `code` and the rotating `qr` (`token` is the same text as `qrPayload`). */
  memberCard?: {
    code?: string | null;
    qr?: { token: string; expiresAt?: string | null; refreshAfter?: string | null } | null;
  };
  [key: string]: unknown;
}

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
 * This install's push state and the signed-in customer's own yes or no per channel.
 */
export interface ConsentState {
  /** This install's push state, or `null` when the install is not registered yet. */
  push: { optedOut: boolean; reachable: boolean } | null;
  /** The signed-in customer's choice per channel (`sms`, `whatsapp`, `email`); empty when nobody is signed in. */
  channels: { channel: string; subscribed: boolean; status: string }[];
}

/**
 * What the SDK is doing right now.
 */
export interface LoyaltteStatus {
  /** Which engine runs: `"native"` (the Android/iOS core) or `"js"`. */
  engine: Engine;
  /** The native core's version (what Loyaltte shows per account as `android/<v>` or `ios/<v>`), or this package's for `"js"`. */
  sdkVersion: string;
  /** This package's version. */
  bridgeVersion: string;
  /** This install's id; give it to your server when it signs a customer in. */
  installId: string;
  /** A customer is signed in on this install. */
  signedIn: boolean;
  /** The customer opted out: no events are collected and no pushes arrive until `optIn()`. */
  optedOut: boolean;
  /** `false` when this SDK is older than the account's minimum; `null` when the server did not say. */
  supported: boolean | null;
  minSupportedVersion: string | null;
  /** The account's feature switches from the server's config (for example `events`, `push`). */
  features: Record<string, boolean>;
}

/**
 * Why the SDK stopped sending something by itself: `INVALID_KEY`, `EVENTS_OFF`, `PUSH_OFF` or `OPTED_OUT`.
 */
export type PausedReason = "INVALID_KEY" | "EVENTS_OFF" | "PUSH_OFF" | "OPTED_OUT";

/** Returned by `addListener`. */
export interface Subscription {
  /** Stops listening. Safe to call twice. */
  remove(): void;
}

/**
 * What the native core reports on its own, through {@link Loyaltte.addListener}. Every callback is optional.
 */
export interface LoyaltteListener {
  /** Something failed in the background (a batch was refused, retries ran out, an event was rejected). Never personal data. */
  onError?(error: LoyaltteError): void;
  /** The SDK stopped (`paused: true`) or resumed sending something by itself. */
  onPaused?(reason: PausedReason, paused: boolean): void;
  /** The session ended: ask your server for a new signature and call `identify` again. */
  onSessionEnded?(): void;
  /** This SDK is older than the account's minimum: it keeps working; update the app's dependency. */
  onUnsupportedVersion?(minSupportedVersion: string | null): void;
}

/**
 * The SDK as an object. {@link Loyaltte} is the shared instance of this; `LoyaltteClient` (the pure-JavaScript engine) and the
 * native bridge both implement it.
 */
export interface LoyaltteEngine {
  /** Which engine this is. */
  readonly engine: Engine;
  /**
   * This install's id: made once and kept. Also the anonymous id of its events, and part of what your server signs.
   *
   * @returns The id (`inst_…`).
   */
  getInstallId(): Promise<string>;
  /**
   * Registers (or updates) this install and its push token. Call it whenever the token or the notification permission
   * changes.
   *
   * @param token - The FCM, HMS or APNs (hex) token, or `null` to forget it.
   * @param options - `permission` and `provider` (default by platform).
   * @returns `reachable`: whether a push can reach this install (`null` when it could not be asked, for example offline;
   *   the registration is kept and sent later). `linked`: a customer is signed in. `installId`.
   * @throws LoyaltteError `NOT_INITIALIZED`, `UNSUPPORTED` (FCM tokens on iOS in the native engine), `INVALID_ARGUMENT`.
   */
  registerPush(
    token: string | null,
    options?: { permission?: PushPermission; provider?: PushProvider },
  ): Promise<{ installId: string; reachable: boolean | null; linked: boolean; deviceId?: string }>;
  /**
   * Ties this install to a customer, with a signature made on your server.
   *
   * @param input - The `customerId`, `timestamp` and `signature` your server made.
   * @returns `status: "signed_in"`, or `"not_member"` for someone who is not in your programme.
   * @throws LoyaltteError `FORBIDDEN` for a wrong, stale or borrowed signature, `CONFLICT` when sign-in is not set up or is busy, `NO_CONNECTION`.
   */
  identify(
    input: IdentifyInput,
  ): Promise<{ status: "signed_in" | "not_member"; firstName?: string }>;
  /**
   * On sign-out: forgets the session at once (even offline) and tells Loyaltte to untie this install from the customer.
   */
  signOut(): Promise<void>;
  /**
   * Queues an event, kept on the phone and sent in batches. Never throws.
   *
   * @param type - The event name. Names Loyaltte writes itself (`push_*`, `app_signed_in`, `app_uninstalled`, `web.*`) are refused.
   * @param properties - Simple key-values. Keys named like personal data are dropped.
   */
  track(type: string, properties?: Record<string, unknown>): void;
  /**
   * Sends queued events now.
   *
   * @throws LoyaltteError (the `"js"` engine) when the batch could not be delivered; the native engine returns when it
   *   is done or gave up, and keeps what it could not send.
   */
  flush(): Promise<void>;
  /**
   * Call when a push arrives. Records the `delivered` receipt.
   *
   * @param data - The push's data.
   * @returns The parsed notification, or `null` when it is not Loyaltte's.
   */
  handleNotificationReceived(
    data: Record<string, unknown> | null | undefined,
  ): Promise<LoyaltteNotification | null>;
  /**
   * Call when a push, or one of its buttons, is tapped. Records `opened`.
   *
   * @param data - The push's data.
   * @param options - `action`: the tapped button (`"b1"` to `"b3"`).
   * @returns The notification and where to go (the button's link, else the push's own), or `null` when it is not
   *   Loyaltte's. With the native engine the link is already checked: only `https` or your app's own scheme come back.
   */
  handleNotificationOpen(
    data: Record<string, unknown> | null | undefined,
    options?: { action?: string },
  ): Promise<{ notification: LoyaltteNotification; deepLink: string | null } | null>;
  /**
   * Call when a push is swiped away. Records `dismissed`.
   *
   * @param data - The push's data.
   * @returns The parsed notification, or `null` when it is not Loyaltte's.
   */
  handleNotificationDismissed(
    data: Record<string, unknown> | null | undefined,
  ): Promise<LoyaltteNotification | null>;
  /**
   * The signed-in customer's inbox, newest first (50 a page).
   *
   * @param before - The last message's `createdAt` of the page you have, for the next page.
   * @returns The page.
   * @throws LoyaltteError `NOT_SIGNED_IN`, `SESSION_ENDED` (sign in again), `NO_CONNECTION`.
   */
  getInbox(before?: string): Promise<Inbox>;
  /**
   * Marks inbox messages read.
   *
   * @param ids - Message ids, or `"all"`.
   * @returns How many messages changed.
   */
  markRead(ids: string[] | "all"): Promise<number>;
  /**
   * Deletes inbox messages.
   *
   * @param ids - Message ids, or `"all"`.
   * @returns How many messages were deleted.
   */
  deleteInboxMessages(ids: string[] | "all"): Promise<number>;
  /**
   * Points, tier, rewards and vouchers, the member code and the QR for the till. The QR rotates: ask again after
   * `qrRefreshAfter`.
   *
   * @returns The {@link MemberCard}.
   */
  getMember(): Promise<MemberCard>;
  /**
   * The customer opts out: this install stops getting pushes, and the native engine also stops collecting events and
   * empties its queue. Survives restarts; works offline (the server is told when it can be).
   */
  optOut(): Promise<void>;
  /**
   * Reverses {@link LoyaltteEngine.optOut}.
   */
  optIn(): Promise<void>;
  /**
   * This install's push state and the signed-in customer's own yes or no per channel. Native engine only.
   *
   * @returns The {@link ConsentState}.
   * @throws LoyaltteError `UNSUPPORTED` in the `"js"` engine.
   */
  consent(): Promise<ConsentState>;
  /**
   * Records the signed-in customer's own choice per channel. It is theirs to make: call it only when they chose. Native engine only.
   *
   * @param channels - For example `{ sms: false, email: true }`; channels you leave out are unchanged.
   * @returns The {@link ConsentState} after the change.
   * @throws LoyaltteError `NOT_SIGNED_IN`, `SESSION_ENDED`, `UNSUPPORTED` in the `"js"` engine.
   */
  setChannelConsent(
    channels: Partial<Record<"sms" | "whatsapp" | "email", boolean>>,
  ): Promise<ConsentState>;
  /**
   * Turns pushes to this install on or off (it stays registered). Works offline. Native engine only.
   *
   * @param enabled - `false` stops pushes to this install.
   * @throws LoyaltteError `UNSUPPORTED` in the `"js"` engine.
   */
  setPushEnabled(enabled: boolean): Promise<void>;
  /**
   * What the SDK is doing now: engine, versions, install id, whether a customer is signed in or opted out, and what the
   * server's config says about this version and the account's features.
   *
   * @returns The {@link LoyaltteStatus}.
   */
  getStatus(): Promise<LoyaltteStatus>;
  /**
   * Reads the server's config now (batch size, retry numbers, features, minimum version). Native engine only; the SDK also reads
   * it at start and at most once an hour.
   *
   * @returns The {@link LoyaltteStatus} after the refresh.
   * @throws LoyaltteError `NO_CONNECTION`, `INVALID_KEY`, `UNSUPPORTED` in the `"js"` engine.
   */
  refreshConfig(): Promise<LoyaltteStatus>;
  /**
   * Tells Loyaltte the notification permission changed (after the permission dialog, or in Settings) so it knows whether
   * this phone can be reached. Native engine; a no-op in the `"js"` engine (pass the permission to `registerPush`).
   */
  refreshPushPermission(): Promise<void>;
  /**
   * Hears what the native core reports on its own: background errors, paused states, an ended session, an unsupported SDK
   * version. Nothing happens in the `"js"` engine.
   *
   * @param listener - Any of the callbacks.
   * @returns A subscription: call `remove()` to stop listening.
   */
  addListener(listener: LoyaltteListener): Subscription;
}
