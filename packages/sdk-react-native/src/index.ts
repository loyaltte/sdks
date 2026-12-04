/**
 * Loyaltte SDK for React Native, 0.2.1: a thin bridge over the native cores.
 *
 * The offline queue, batching, retries, consent storage and push handling live in the Android (Kotlin) and iOS (Swift)
 * SDKs; this package hands your calls to them through a TurboModule (React Native's New Architecture). Your app gets
 * the push token from whatever it already uses (@react-native-firebase/messaging, Expo Notifications, the AppDelegate…)
 * and hands it here; when a notification arrives or is tapped, your handler passes its data here.
 *
 *   Loyaltte.init({ appKey: "lak_…", endpoint: "https://api.loyaltte.com" })
 *   await Loyaltte.registerPush(token, { permission: "granted" })
 *   await Loyaltte.identify({ customerId, timestamp, signature })  // signed on your server, with Loyaltte.getInstallId()
 *   Loyaltte.track("product_viewed", { sku: "K-1" })
 *   await Loyaltte.handleNotificationOpen(remoteMessage.data, { action: "b1" })
 *   const { messages, unread } = await Loyaltte.getInbox()
 *   const card = await Loyaltte.getMember()
 *   await Loyaltte.optOut()
 *
 * Without the native module (Expo Go) a development build falls back, with a warning, to the pure-JavaScript engine
 * ({@link LoyaltteClient}); a release build refuses to start instead.
 */
import { LoyaltteError } from "./errors";
import { LoyaltteClient, validateConfig } from "./jsEngine";
import { NativeEngine } from "./nativeEngine";
import { isDevelopmentBuild, loadNativeModule } from "./rn";
import type { IdentifyInput, LoyaltteConfig, LoyaltteEngine, LoyaltteListener } from "./types";

export { SDK_VERSION } from "./version";
export { LoyaltteError, type LoyaltteErrorCode } from "./errors";
export { parseNotification } from "./notification";
export { LoyaltteClient } from "./jsEngine";
export type {
  ConsentState,
  Engine,
  IdentifyInput,
  Inbox,
  InboxMessage,
  KeyValueStore,
  LoyaltteConfig,
  LoyaltteEngine,
  LoyaltteListener,
  LoyaltteNotification,
  LoyaltteStatus,
  MemberCard,
  PausedReason,
  Platform,
  PushPermission,
  PushProvider,
  Subscription,
} from "./types";

type Json = Record<string, unknown>;

function missingNative(): LoyaltteError {
  return new LoyaltteError(
    "Loyaltte: the native module is not linked into this app. Rebuild the app after installing @loyaltte/sdk-react-native " +
      "(pod install, then a native build; Expo: npx expo prebuild with the config plugin). Expo Go cannot load it.",
    0,
    "NATIVE_MODULE_MISSING",
  );
}

function createEngine(config: LoyaltteConfig): LoyaltteEngine {
  validateConfig(config);
  if (config.engine === "js") return new LoyaltteClient(config);
  const native = loadNativeModule();
  if (native) return new NativeEngine(native, config);
  if (config.engine === "native" || !isDevelopmentBuild()) throw missingNative();
  console.warn(
    "[Loyaltte] The native module is not linked, so this development build uses the pure-JavaScript engine " +
      "(no persisted offline queue, no consent calls). A release build would refuse to start. Rebuild the app with the native module.",
  );
  return new LoyaltteClient(config);
}

let shared: LoyaltteEngine | null = null;

function engine(): LoyaltteEngine {
  if (!shared) throw new Error("Loyaltte: call Loyaltte.init({ appKey, endpoint }) first.");
  return shared;
}

/**
 * The app-wide instance: call {@link Loyaltte.init} once, then use the other functions from anywhere. Each one is the
 * same as the method of the same name on {@link LoyaltteEngine}.
 */
export const Loyaltte = {
  /**
   * Starts the SDK. Call it once, early (the top of `App.tsx`, or `index.js`).
   *
   * @param config - See {@link LoyaltteConfig}.
   * @returns The engine (also used by the other functions here).
   * @throws Error for a key that does not start with `lak_` (a secret key `lyt_…` or identify secret `lps_…` is refused),
   *   an empty or non-https endpoint; {@link LoyaltteError} `NATIVE_MODULE_MISSING` in a release build without the native module.
   * @example
   * ```ts
   * Loyaltte.init({ appKey: "lak_…", endpoint: "https://api.loyaltte.com" });
   * ```
   */
  init(config: LoyaltteConfig): LoyaltteEngine {
    const next = createEngine(config);
    if (shared instanceof NativeEngine) shared.dispose();
    shared = next;
    return shared;
  },
  /**
   * This install's id, which your server needs to sign a customer in. See {@link LoyaltteEngine.getInstallId}.
   */
  getInstallId: () => engine().getInstallId(),
  /**
   * Registers this install and its push token. See {@link LoyaltteEngine.registerPush}.
   */
  registerPush: (...a: Parameters<LoyaltteEngine["registerPush"]>) => engine().registerPush(...a),
  /**
   * Signs a customer in with your server's signature. See {@link LoyaltteEngine.identify}.
   */
  identify: (input: IdentifyInput) => engine().identify(input),
  /**
   * Signs the customer out. See {@link LoyaltteEngine.signOut}.
   */
  signOut: () => engine().signOut(),
  /**
   * Queues an event. See {@link LoyaltteEngine.track}.
   */
  track: (type: string, properties?: Json) => engine().track(type, properties),
  /**
   * Sends queued events now. See {@link LoyaltteEngine.flush}.
   */
  flush: () => engine().flush(),
  /**
   * Records that a push arrived. See {@link LoyaltteEngine.handleNotificationReceived}.
   */
  handleNotificationReceived: (data: Json | null | undefined) =>
    engine().handleNotificationReceived(data),
  /**
   * Records a tap on a push and returns where to go. See {@link LoyaltteEngine.handleNotificationOpen}.
   */
  handleNotificationOpen: (data: Json | null | undefined, options?: { action?: string }) =>
    engine().handleNotificationOpen(data, options),
  /**
   * Records that a push was swiped away. See {@link LoyaltteEngine.handleNotificationDismissed}.
   */
  handleNotificationDismissed: (data: Json | null | undefined) =>
    engine().handleNotificationDismissed(data),
  /**
   * The customer's inbox. See {@link LoyaltteEngine.getInbox}.
   */
  getInbox: (before?: string) => engine().getInbox(before),
  /**
   * Marks inbox messages read. See {@link LoyaltteEngine.markRead}.
   */
  markRead: (ids: string[] | "all") => engine().markRead(ids),
  /**
   * Deletes inbox messages. See {@link LoyaltteEngine.deleteInboxMessages}.
   */
  deleteInboxMessages: (ids: string[] | "all") => engine().deleteInboxMessages(ids),
  /**
   * The member card. See {@link LoyaltteEngine.getMember}.
   */
  getMember: () => engine().getMember(),
  /**
   * Stops pushes to this install, and event collection. See {@link LoyaltteEngine.optOut}.
   */
  optOut: () => engine().optOut(),
  /**
   * Starts pushes and events again. See {@link LoyaltteEngine.optIn}.
   */
  optIn: () => engine().optIn(),
  /**
   * The install's push state and the customer's channel choices. See {@link LoyaltteEngine.consent}.
   */
  consent: () => engine().consent(),
  /**
   * Records the customer's own choice per channel. See {@link LoyaltteEngine.setChannelConsent}.
   */
  setChannelConsent: (...a: Parameters<LoyaltteEngine["setChannelConsent"]>) =>
    engine().setChannelConsent(...a),
  /**
   * Turns pushes to this install on or off. See {@link LoyaltteEngine.setPushEnabled}.
   */
  setPushEnabled: (enabled: boolean) => engine().setPushEnabled(enabled),
  /**
   * What the SDK is doing now. See {@link LoyaltteEngine.getStatus}.
   */
  getStatus: () => engine().getStatus(),
  /**
   * Reads the server's config now. See {@link LoyaltteEngine.refreshConfig}.
   */
  refreshConfig: () => engine().refreshConfig(),
  /**
   * Tells Loyaltte the notification permission changed. See {@link LoyaltteEngine.refreshPushPermission}.
   */
  refreshPushPermission: () => engine().refreshPushPermission(),
  /**
   * Hears background errors, paused states, an ended session and an unsupported SDK version. See {@link LoyaltteEngine.addListener}.
   */
  addListener: (listener: LoyaltteListener) => engine().addListener(listener),
};
